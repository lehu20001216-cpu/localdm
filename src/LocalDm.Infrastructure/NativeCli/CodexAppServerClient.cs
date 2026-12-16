using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.Infrastructure.NativeCli;

/// <summary>
/// 常驻 Codex app-server 通道（stdio JSON-RPC 2.0）：
/// 1) 进程只初始化一次，避免每轮 7~12s 的 CLI 冷启动；
/// 2) 接收 item/agentMessage/delta 实时流式增量，配合切句实现边生成边合成朗读；
/// 3) 每轮新建 ephemeral thread 且禁用工具/MCP/Hooks，保持与无状态消息列表语义等价与安全隔离；
/// 4) 启动或首次建线程失败时由上层无缝回退到 codex exec。
/// </summary>
public sealed class CodexAppServerClient : IDisposable
{
    internal static readonly TimeSpan DefaultTurnTimeout = TimeSpan.FromSeconds(120);
    private static readonly TimeSpan DefaultInterruptDrainTimeout = TimeSpan.FromSeconds(2);

    private readonly Func<string, string?> _resolve;
    private readonly IReadOnlyDictionary<string, string?> _env;
    private readonly IProcessJobTracker _jobTracker;
    private readonly Func<string, string, IReadOnlyDictionary<string, string?>, ICodexAppServerProcess> _processFactory;
    private readonly TimeSpan _turnTimeout;
    private readonly TimeSpan _interruptDrainTimeout;
    private readonly SemaphoreSlim _turnLock = new(1, 1);
    private readonly object _procGate = new();
    private ICodexAppServerProcess? _process;
    private CliSandbox? _sandbox;
    private int _nextRequestId;
    private bool _initialized;
    private string? _warmedThreadId;
    private string? _warmedModelArg;
    private string? _activeThreadId;
    private string? _activeModelArg;
    private string? _activeSystemHash;
    private string? _activeFirstPrompt;
    private string? _activeHistoryPrefixHash;
    private string? _activeLastAssistantReply;
    private int _activeAssistantCount;
    private int? _activePhaseNumber;
    private int _activeTurnCount;
    private bool _disposed;

    public CodexAppServerClient(
        Func<string, string?> executableResolver,
        IReadOnlyDictionary<string, string?> safeEnvironment,
        IProcessJobTracker? jobTracker = null)
    {
        _resolve = executableResolver;
        _env = safeEnvironment;
        _jobTracker = jobTracker ?? new WindowsProcessJobTracker();
        _processFactory = StartTrackedAppServerProcess;
        _turnTimeout = DefaultTurnTimeout;
        _interruptDrainTimeout = DefaultInterruptDrainTimeout;
    }

    internal CodexAppServerClient(
        Func<string, string?> executableResolver,
        IReadOnlyDictionary<string, string?> safeEnvironment,
        Func<string, string, IReadOnlyDictionary<string, string?>, ICodexAppServerProcess> processFactory,
        TimeSpan? turnTimeout = null,
        TimeSpan? interruptDrainTimeout = null,
        IProcessJobTracker? jobTracker = null)
    {
        _resolve = executableResolver;
        _env = safeEnvironment;
        _jobTracker = jobTracker ?? new WindowsProcessJobTracker();
        _processFactory = processFactory;
        _turnTimeout = turnTimeout ?? DefaultTurnTimeout;
        _interruptDrainTimeout = interruptDrainTimeout ?? DefaultInterruptDrainTimeout;
    }

    /// <summary>
    /// 后台预热常驻 app-server：只执行 initialize + 一次空的 thread/start，绝不发送任何 turn，不消耗模型额度。
    /// 与 StreamAsync 共用 _turnLock 保证互斥，任何失败只记 RunLog，不影响后续请求。
    /// </summary>
    public async Task WarmUpAsync(string modelId, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(modelId) || ModelCatalog.ProviderFor(modelId) != ModelProvider.CodexNative)
        {
            return;
        }

        string modelArg;
        try
        {
            modelArg = ModelCatalog.ToCliArgument(modelId);
        }
        catch (DomainRuleException)
        {
            return;
        }

        var executable = _resolve("codex");
        if (string.IsNullOrWhiteSpace(executable))
        {
            return;
        }

        var sw = Stopwatch.StartNew();
        await _turnLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            lock (_procGate)
            {
                if (_disposed)
                {
                    return;
                }

                if (_process is { HasExited: false } && _initialized &&
                    !string.IsNullOrEmpty(_warmedThreadId) &&
                    string.Equals(_warmedModelArg, modelArg, StringComparison.Ordinal))
                {
                    return;
                }
            }

            var wasInitialized = _initialized && _process is { HasExited: false };
            var proc = await EnsureInitializedAsync(executable, timing: null, cancellationToken).ConfigureAwait(false);
            var threadId = await StartEphemeralThreadAsync(proc, modelArg, timing: null, cancellationToken).ConfigureAwait(false);

            lock (_procGate)
            {
                if (ReferenceEquals(_process, proc))
                {
                    _warmedThreadId = threadId;
                    _warmedModelArg = modelArg;
                }
            }

            var methods = wasInitialized ? "thread/start" : "initialize,thread/start";
            RunLog.Write("CodexWarmup", $"ok elapsed={sw.ElapsedMilliseconds}ms methods={methods} model={modelArg}");
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // 取消不记为异常
        }
        catch (Exception ex)
        {
            ResetProcess();
            RunLog.Write("CodexWarmup", $"failed elapsed={sw.ElapsedMilliseconds}ms err={ex.GetType().Name}");
        }
        finally
        {
            _turnLock.Release();
        }
    }

    public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
        MagpieCompletionRequest request,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var modelArg = ModelCatalog.ToCliArgument(request.ModelId);
        var executable = _resolve("codex");
        if (string.IsNullOrWhiteSpace(executable))
        {
            throw new CodexAppServerFallbackException("未找到 codex 可执行文件。");
        }

        await _turnLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        var emittedAnyDelta = false;
        ICodexAppServerProcess? proc = null;
        string? threadId = null;
        string? turnId = null;
        var completed = false;
        var interruptHandled = false;
        try
        {
            using var turnTimeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            turnTimeoutCts.CancelAfter(_turnTimeout);
            var turnToken = turnTimeoutCts.Token;

            var systemHash = ComputeSystemHash(request.Messages);
            var currentPhaseMarker = ExtractPhaseMarker(request.Messages.Count > 0 ? request.Messages[^1].Content : null);
            var currentPhaseNumber = ParsePhaseNumber(currentPhaseMarker);
            var (assistantCount, lastAssistantContent) = InspectAssistantHistory(request.Messages);
            var reusedActiveThread = false;
            try
            {
                proc = await EnsureInitializedAsync(executable, request.Timing, turnToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                interruptHandled = true;
                throw new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "模型请求已取消。");
            }
            catch (OperationCanceledException)
            {
                interruptHandled = true;
                throw new CodexAppServerFallbackException("app-server 初始化超时。");
            }
            lock (_procGate)
            {
                var phaseValid = _activePhaseNumber is null || (currentPhaseNumber is not null && currentPhaseNumber >= _activePhaseNumber);
                bool historyMatchesActiveThread;
                if (_activeAssistantCount == 0 && _activeTurnCount == 2 && request.Messages.Count == 4)
                {
                    historyMatchesActiveThread = assistantCount == 1
                        && string.Equals(lastAssistantContent, _activeLastAssistantReply, StringComparison.Ordinal)
                        && _activeFirstPrompt is not null
                        && _activeFirstPrompt.Contains(request.Messages[1].Content, StringComparison.Ordinal);
                }
                else if (_activeTurnCount >= 4 && request.Messages.Count > _activeTurnCount)
                {
                    var prefixHash = ComputeMessagesHash(request.Messages, 1, _activeTurnCount - 1);
                    historyMatchesActiveThread = assistantCount == _activeAssistantCount + 1
                        && string.Equals(lastAssistantContent, _activeLastAssistantReply, StringComparison.Ordinal)
                        && string.Equals(prefixHash, _activeHistoryPrefixHash, StringComparison.Ordinal);
                }
                else
                {
                    historyMatchesActiveThread = false;
                }

                if (ReferenceEquals(_process, proc) &&
                    !string.IsNullOrEmpty(_activeThreadId) &&
                    string.Equals(_activeModelArg, modelArg, StringComparison.Ordinal) &&
                    string.Equals(_activeSystemHash, systemHash, StringComparison.Ordinal) &&
                    request.Messages.Count > _activeTurnCount &&
                    request.Messages.Count > 0 &&
                    request.Messages[^1].Role == "user" &&
                    phaseValid &&
                    historyMatchesActiveThread)
                {
                    threadId = _activeThreadId;
                    reusedActiveThread = true;
                }
                else if (ReferenceEquals(_process, proc) &&
                    !string.IsNullOrEmpty(_warmedThreadId) &&
                    string.Equals(_warmedModelArg, modelArg, StringComparison.Ordinal))
                {
                    threadId = _warmedThreadId;
                    _warmedThreadId = null;
                    _warmedModelArg = null;
                    ClearActiveThreadLocked();
                }
                else
                {
                    _warmedThreadId = null;
                    _warmedModelArg = null;
                    ClearActiveThreadLocked();
                }
            }

            if (reusedActiveThread)
            {
                request.Timing?.MarkFirstEvent("thread.reused");
            }
            else if (threadId is not null)
            {
                request.Timing?.MarkFirstEvent("thread.warmed");
            }
            else
            {
                try
                {
                    threadId = await StartEphemeralThreadAsync(proc, modelArg, request.Timing, turnToken).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    interruptHandled = true;
                    ResetProcess();
                    throw new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "模型请求已取消。");
                }
                catch (OperationCanceledException)
                {
                    interruptHandled = true;
                    ResetProcess();
                    throw new CodexAppServerFallbackException("app-server 创建线程超时。");
                }
                catch (Exception ex) when (ex is not DomainRuleException && ex is not CodexAppServerFallbackException)
                {
                    interruptHandled = true;
                    ResetProcess();
                    throw new CodexAppServerFallbackException("app-server 创建线程失败：" + ex.GetType().Name);
                }
            }

            var prompt = reusedActiveThread
                ? "以下是本轮新增输入（沿用同局上下文）；不得执行工具、访问文件或运行命令，只输出纯文本回复：\n"
                  + request.Messages[^1].Content
                : "以下是带原始角色的对话 JSON；不得执行工具、访问文件或运行命令，只输出最后一条 user 所需的纯文本：\n"
                  + CliMessageCodec.Serialize(request.Messages);

            var turnReqId = Interlocked.Increment(ref _nextRequestId);
            var effort = string.IsNullOrWhiteSpace(request.ReasoningEffort) ? null : request.ReasoningEffort;
            var turnPayload = new
            {
                jsonrpc = "2.0",
                id = turnReqId,
                method = "turn/start",
                @params = new
                {
                    threadId,
                    input = new[] { new { type = "text", text = prompt, text_elements = Array.Empty<object>() } },
                    effort,
                },
            };

            try
            {
                await WriteJsonLineAsync(proc, turnPayload, turnToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                interruptHandled = true;
                ResetProcess();
                throw new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "模型请求已取消。");
            }
            catch (OperationCanceledException)
            {
                interruptHandled = true;
                ResetProcess();
                throw new CodexAppServerFallbackException("app-server 发送请求超时。");
            }
            catch (Exception ex)
            {
                interruptHandled = true;
                ResetProcess();
                throw new CodexAppServerFallbackException("app-server 发送请求失败：" + ex.GetType().Name);
            }

            MagpieUsage? usage = null;
            var fallbackBuilder = new StringBuilder();
            var replyBuilder = new StringBuilder();

            while (!completed)
            {
                string? line;
                try
                {
                    line = await proc.ReadLineAsync(turnToken).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    interruptHandled = true;
                    await InterruptOrResetAsync(proc, threadId!, turnId).ConfigureAwait(false);
                    throw new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "模型请求已取消。");
                }
                catch (OperationCanceledException)
                {
                    interruptHandled = true;
                    ResetProcess();
                    if (!emittedAnyDelta)
                    {
                        throw new CodexAppServerFallbackException("app-server 响应超时（120 秒）。");
                    }

                    throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, "Codex 常驻通道请求超时（120 秒）。");
                }
                catch (Exception ex)
                {
                    interruptHandled = true;
                    ResetProcess();
                    if (!emittedAnyDelta)
                    {
                        throw new CodexAppServerFallbackException("app-server 读取失败：" + ex.GetType().Name);
                    }

                    throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, "Codex 常驻通道读取中断。");
                }

                if (line is null)
                {
                    interruptHandled = true;
                    ResetProcess();
                    if (!emittedAnyDelta)
                    {
                        throw new CodexAppServerFallbackException("app-server 意外退出。");
                    }

                    throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, "Codex 常驻通道提前退出。");
                }

                if (string.IsNullOrWhiteSpace(line) || !line.TrimStart().StartsWith('{'))
                {
                    continue;
                }

                AppServerStep step;
                try
                {
                    using var doc = JsonDocument.Parse(line);
                    step = ParseTurnMessage(doc.RootElement, turnReqId, emittedAnyDelta);
                }
                catch (JsonException)
                {
                    interruptHandled = true;
                    ResetProcess();
                    if (!emittedAnyDelta)
                    {
                        throw new CodexAppServerFallbackException("app-server 返回无效 JSON。");
                    }

                    throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, "Codex 常驻通道 JSON 格式无效。");
                }
                if (step.EventKind is not null)
                {
                    request.Timing?.MarkFirstEvent(step.EventKind);
                }

                if (step.TurnId is not null)
                {
                    turnId = step.TurnId;
                }

                if (step.FallbackError is not null)
                {
                    interruptHandled = true;
                    ResetProcess();
                    throw new CodexAppServerFallbackException(step.FallbackError);
                }

                if (step.DomainError is not null)
                {
                    lock (_procGate)
                    {
                        _activeThreadId = null;
                        _activeTurnCount = 0;
                    }
                    if (step.KillProcess)
                    {
                        interruptHandled = true;
                        ResetProcess();
                    }
                    else if (step.EventKind is "turn/completed" or "turn.start.ack")
                    {
                        interruptHandled = true;
                    }

                    throw new DomainRuleException(step.DomainErrorCode, step.DomainError);
                }

                if (!string.IsNullOrEmpty(step.Delta))
                {
                    emittedAnyDelta = true;
                    replyBuilder.Append(step.Delta);
                    request.Timing?.MarkDelta("agentMessage.delta");
                    yield return new MagpieStreamChunk(step.Delta);
                }

                if (!string.IsNullOrEmpty(step.FallbackItemText))
                {
                    fallbackBuilder.Append(step.FallbackItemText);
                }

                if (step.Usage is not null)
                {
                    usage = step.Usage;
                }

                if (step.Completed)
                {
                    completed = true;
                }
            }

            if (!emittedAnyDelta && fallbackBuilder.Length > 0)
            {
                emittedAnyDelta = true;
                replyBuilder.Append(fallbackBuilder);
                request.Timing?.MarkDelta("agentMessage.completed", isFallback: true);
                yield return new MagpieStreamChunk(fallbackBuilder.ToString());
            }

            if (!emittedAnyDelta)
            {
                lock (_procGate)
                {
                    _activeThreadId = null;
                    _activeTurnCount = 0;
                }
                throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, "Codex CLI 返回空内容。");
            }

            lock (_procGate)
            {
                if (ReferenceEquals(_process, proc))
                {
                    _activeThreadId = threadId;
                    _activeModelArg = modelArg;
                    _activeSystemHash = systemHash;
                    _activeFirstPrompt = request.Messages.Count == 2 ? request.Messages[1].Content : _activeFirstPrompt;
                    _activeHistoryPrefixHash = request.Messages.Count >= 4
                        ? ComputeMessagesHash(request.Messages, 1, request.Messages.Count - 1)
                        : null;
                    _activeLastAssistantReply = replyBuilder.ToString();
                    _activeAssistantCount = assistantCount;
                    _activePhaseNumber = currentPhaseNumber;
                    _activeTurnCount = request.Messages.Count;
                }
            }

            if (usage is not null)
            {
                yield return new MagpieStreamChunk(string.Empty, usage);
            }
        }
        finally
        {
            if (!completed)
            {
                lock (_procGate)
                {
                    ClearActiveThreadLocked();
                }
                if (!interruptHandled && proc is not null && threadId is not null)
                {
                    await InterruptOrResetAsync(proc, threadId, turnId).ConfigureAwait(false);
                }
            }
            _turnLock.Release();
        }
    }

    private async Task<ICodexAppServerProcess> EnsureInitializedAsync(
        string executable,
        TurnTimingRecorder? timing,
        CancellationToken cancellationToken)
    {
        ICodexAppServerProcess? proc;
        bool needInit;
        lock (_procGate)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            if (_process is { HasExited: false } && _initialized)
            {
                timing?.MarkProcessStarted();
                return _process;
            }

            if (_process is { HasExited: true })
            {
                CleanupProcessLocked();
            }

            if (_process is null)
            {
                _sandbox ??= CliSandbox.Create();
                var started = _processFactory(executable, _sandbox.Path, _env);
                _process = started;
                _initialized = false;
                _warmedThreadId = null;
                _warmedModelArg = null;
            }

            proc = _process;
            needInit = !_initialized;
        }

        timing?.MarkProcessStarted();
        if (!needInit)
        {
            return proc;
        }

        try
        {
            var initId = Interlocked.Increment(ref _nextRequestId);
            await WriteJsonLineAsync(proc, new
            {
                jsonrpc = "2.0",
                id = initId,
                method = "initialize",
                @params = new
                {
                    clientInfo = new { name = "localdm", title = "LocalDm", version = "1.0" },
                    capabilities = new { experimentalApi = true },
                },
            }, cancellationToken).ConfigureAwait(false);

            var initResp = await ReadResponseForIdAsync(proc, initId, cancellationToken).ConfigureAwait(false);
            if (initResp.TryGetProperty("error", out var err))
            {
                throw new CodexAppServerFallbackException("initialize 失败：" + ReadErrorMessage(err));
            }

            lock (_procGate)
            {
                if (ReferenceEquals(_process, proc))
                {
                    _initialized = true;
                }
            }

            return proc;
        }
        catch (OperationCanceledException)
        {
            ResetProcess();
            throw;
        }
        catch (Exception ex) when (ex is not CodexAppServerFallbackException)
        {
            ResetProcess();
            throw new CodexAppServerFallbackException("app-server 初始化异常：" + ex.GetType().Name);
        }
    }

    private async Task<string> StartEphemeralThreadAsync(
        ICodexAppServerProcess proc,
        string modelArg,
        TurnTimingRecorder? timing,
        CancellationToken cancellationToken)
    {
        var reqId = Interlocked.Increment(ref _nextRequestId);
        await WriteJsonLineAsync(proc, new
        {
            jsonrpc = "2.0",
            id = reqId,
            method = "thread/start",
            @params = new
            {
                model = modelArg,
                approvalPolicy = "never",
                sandbox = "read-only",
                ephemeral = true,
            },
        }, cancellationToken).ConfigureAwait(false);

        var resp = await ReadResponseForIdAsync(proc, reqId, cancellationToken).ConfigureAwait(false);
        timing?.MarkFirstEvent("thread.started");
        if (resp.TryGetProperty("error", out var err))
        {
            throw new InvalidOperationException(ReadErrorMessage(err));
        }

        return resp.GetProperty("result").GetProperty("thread").GetProperty("id").GetString()
            ?? throw new InvalidOperationException("missing thread id");
    }

    private async Task<JsonElement> ReadResponseForIdAsync(
        ICodexAppServerProcess proc,
        int expectedId,
        CancellationToken cancellationToken)
    {
        while (true)
        {
            var line = await proc.ReadLineAsync(cancellationToken).ConfigureAwait(false)
                ?? throw new EndOfStreamException("app-server stdout closed");
            if (string.IsNullOrWhiteSpace(line) || !line.TrimStart().StartsWith('{'))
            {
                continue;
            }

            JsonDocument doc;
            try
            {
                doc = JsonDocument.Parse(line);
            }
            catch (JsonException)
            {
                ResetProcess();
                throw new CodexAppServerFallbackException("app-server 响应 JSON 格式无效。");
            }

            using (doc)
            {
                if (doc.RootElement.TryGetProperty("id", out var idEl) &&
                    idEl.ValueKind == JsonValueKind.Number &&
                    idEl.TryGetInt32(out var idVal) &&
                    idVal == expectedId)
                {
                    return doc.RootElement.Clone();
                }
            }
        }
    }

    private static async Task WriteJsonLineAsync(ICodexAppServerProcess proc, object payload, CancellationToken cancellationToken)
    {
        var json = JsonSerializer.Serialize(payload);
        await proc.WriteLineAsync(json, cancellationToken).ConfigureAwait(false);
    }

    private async Task InterruptOrResetAsync(ICodexAppServerProcess proc, string threadId, string? turnId)
    {
        if (string.IsNullOrEmpty(turnId))
        {
            ResetProcess();
            return;
        }

        try
        {
            using var drainCts = new CancellationTokenSource(_interruptDrainTimeout);
            await WriteJsonLineAsync(proc, new
            {
                jsonrpc = "2.0",
                id = Interlocked.Increment(ref _nextRequestId),
                method = "turn/interrupt",
                @params = new { threadId, turnId },
            }, drainCts.Token).ConfigureAwait(false);

            while (true)
            {
                var line = await proc.ReadLineAsync(drainCts.Token).ConfigureAwait(false);
                if (line is null)
                {
                    ResetProcess();
                    return;
                }

                if (line.Contains("\"turn/completed\"", StringComparison.Ordinal))
                {
                    return;
                }
            }
        }
        catch
        {
            ResetProcess();
        }
    }

    private ICodexAppServerProcess StartTrackedAppServerProcess(
        string executable,
        string workingDirectory,
        IReadOnlyDictionary<string, string?> safeEnv)
    {
        var started = StartAppServerProcess(executable, workingDirectory, safeEnv);
        _jobTracker.Attach(started);
        return new ProcessCodexAppServerProcess(started);
    }

    private static Process StartAppServerProcess(
        string executable,
        string workingDirectory,
        IReadOnlyDictionary<string, string?> safeEnv)
    {
        IReadOnlyList<string> args =
        [
            "app-server", "--listen", "stdio://",
            "--disable", "apps", "--disable", "plugins", "--disable", "hooks", "--disable", "shell_tool",
            "-c", "features.rmcp_client=false",
            "-c", "mcp_servers={}",
            "-c", "notify=[]",
        ];

        var start = new ProcessStartInfo
        {
            WorkingDirectory = workingDirectory,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            StandardInputEncoding = new UTF8Encoding(false),
        };

        if (executable.EndsWith(".cmd", StringComparison.OrdinalIgnoreCase) ||
            executable.EndsWith(".bat", StringComparison.OrdinalIgnoreCase))
        {
            static bool Unsafe(string value) =>
                value.IndexOfAny(['&', '|', '<', '>', '^', '%', '!', '\r', '\n', '"']) >= 0;
            if (Unsafe(executable) || args.Any(Unsafe))
            {
                throw new CodexAppServerFallbackException("app-server cmd 路径含不安全字符。");
            }

            start.FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "cmd.exe");
            start.Arguments = "/d /s /c \"\"" + executable + "\" " +
                string.Join(" ", args.Select(a => "\"" + a + "\"")) + "\"";
        }
        else
        {
            start.FileName = executable;
            foreach (var arg in args)
            {
                start.ArgumentList.Add(arg);
            }
        }

        foreach (var (key, value) in safeEnv)
        {
            if (value is null) start.Environment.Remove(key);
            else start.Environment[key] = value;
        }

        var proc = Process.Start(start) ?? throw new CodexAppServerFallbackException("无法启动 codex app-server。");
        _ = Task.Run(async () =>
        {
            try
            {
                while (!proc.HasExited)
                {
                    if (await proc.StandardError.ReadLineAsync().ConfigureAwait(false) is null)
                    {
                        break;
                    }
                }
            }
            catch
            {
                // 忽略退出管道异常
            }
        });

        return proc;
    }

    private void ResetProcess()
    {
        lock (_procGate)
        {
            CleanupProcessLocked();
        }
    }

    private void CleanupProcessLocked()
    {
        _initialized = false;
        _warmedThreadId = null;
        _warmedModelArg = null;
        ClearActiveThreadLocked();
        var proc = _process;
        _process = null;
        if (proc is not null)
        {
            try
            {
                if (!proc.HasExited)
                {
                    proc.Kill();
                }
            }
            catch
            {
                // 忽略清理异常
            }

            proc.Dispose();
        }

        try
        {
            _sandbox?.Dispose();
        }
        catch
        {
            // 忽略沙箱残留
        }

        _sandbox = null;
    }

    public sealed record AppServerStep(
        string? EventKind = null,
        string? TurnId = null,
        string? Delta = null,
        string? FallbackItemText = null,
        MagpieUsage? Usage = null,
        bool Completed = false,
        string? FallbackError = null,
        string? DomainError = null,
        DomainErrorCode DomainErrorCode = DomainErrorCode.MODEL_FAILED,
        bool KillProcess = false);

    public static AppServerStep ParseTurnMessage(JsonElement root, int turnReqId, bool emittedAnyDelta)
    {
        if (root.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.Number && idEl.GetInt32() == turnReqId)
        {
            if (root.TryGetProperty("error", out var errEl))
            {
                var msg = ReadErrorMessage(errEl);
                return !emittedAnyDelta
                    ? new AppServerStep(EventKind: "turn.start.ack", FallbackError: "app-server turn/start 错误：" + msg)
                    : new AppServerStep(EventKind: "turn.start.ack", DomainError: ToPublicError(msg));
            }

            string? turnId = null;
            if (root.TryGetProperty("result", out var resEl) &&
                resEl.TryGetProperty("turn", out var turnObj) &&
                turnObj.TryGetProperty("id", out var tidEl))
            {
                turnId = tidEl.GetString();
            }

            return new AppServerStep(EventKind: "turn.start.ack", TurnId: turnId);
        }

        var method = root.TryGetProperty("method", out var mEl) && mEl.ValueKind == JsonValueKind.String
            ? mEl.GetString()
            : null;
        if (method is null)
        {
            return new AppServerStep();
        }

        var @params = root.TryGetProperty("params", out var pEl) && pEl.ValueKind == JsonValueKind.Object
            ? pEl
            : default;

        if (method == "item/agentMessage/delta")
        {
            var delta = @params.ValueKind == JsonValueKind.Object &&
                        @params.TryGetProperty("delta", out var dEl) &&
                        dEl.ValueKind == JsonValueKind.String
                ? dEl.GetString()
                : null;
            return new AppServerStep(EventKind: method, Delta: delta);
        }

        if (method is "item/started" or "item/completed")
        {
            var item = @params.ValueKind == JsonValueKind.Object && @params.TryGetProperty("item", out var itEl)
                ? itEl
                : default;
            var itemType = item.ValueKind == JsonValueKind.Object && item.TryGetProperty("type", out var itTypeEl)
                ? itTypeEl.GetString()
                : null;
            if (itemType is not (null or "reasoning" or "agentMessage" or "userMessage" or "hookPrompt"))
            {
                return new AppServerStep(
                    EventKind: method,
                    DomainError: "Codex CLI 请求失败（详情已隐藏以保护内容）。",
                    KillProcess: true);
            }

            var text = method == "item/completed" && itemType == "agentMessage" && !emittedAnyDelta &&
                item.TryGetProperty("text", out var txtEl) && txtEl.ValueKind == JsonValueKind.String
                ? txtEl.GetString()
                : null;
            return new AppServerStep(EventKind: method, FallbackItemText: text);
        }

        if (method == "thread/tokenUsage/updated")
        {
            MagpieUsage? usage = null;
            if (@params.ValueKind == JsonValueKind.Object &&
                @params.TryGetProperty("tokenUsage", out var tuEl) &&
                tuEl.TryGetProperty("last", out var lastEl))
            {
                var input = lastEl.TryGetProperty("inputTokens", out var inEl) && inEl.TryGetInt32(out var iv) ? iv : (int?)null;
                var output = lastEl.TryGetProperty("outputTokens", out var outEl) && outEl.TryGetInt32(out var ov) ? ov : 0;
                var cached = lastEl.TryGetProperty("cachedInputTokens", out var caEl) && caEl.TryGetInt32(out var cv) ? cv : (int?)null;
                if (input is int pt)
                {
                    usage = new MagpieUsage(pt, output, cached);
                }
            }

            return new AppServerStep(EventKind: method, Usage: usage);
        }

        if (method == "error")
        {
            var willRetry = @params.ValueKind == JsonValueKind.Object &&
                            @params.TryGetProperty("willRetry", out var wrEl) &&
                            wrEl.ValueKind == JsonValueKind.True;
            if (!willRetry)
            {
                var msg = ReadErrorMessage(@params);
                return !emittedAnyDelta
                    ? new AppServerStep(EventKind: method, FallbackError: "app-server 错误：" + msg)
                    : new AppServerStep(EventKind: method, DomainError: ToPublicError(msg));
            }

            return new AppServerStep(EventKind: method);
        }

        if (method == "turn/completed")
        {
            var turn = @params.ValueKind == JsonValueKind.Object && @params.TryGetProperty("turn", out var tEl)
                ? tEl
                : default;
            var status = turn.ValueKind == JsonValueKind.Object && turn.TryGetProperty("status", out var sEl)
                ? sEl.GetString()
                : null;
            if (status == "failed")
            {
                var errObj = turn.TryGetProperty("error", out var teEl) ? teEl : default;
                var msg = ReadErrorMessage(errObj);
                return !emittedAnyDelta
                    ? new AppServerStep(EventKind: method, FallbackError: "app-server turn failed: " + msg)
                    : new AppServerStep(EventKind: method, DomainError: ToPublicError(msg));
            }

            if (status == "interrupted")
            {
                return new AppServerStep(
                    EventKind: method,
                    DomainError: "模型请求已取消。",
                    DomainErrorCode: DomainErrorCode.REQUEST_CANCELLED);
            }

            return new AppServerStep(EventKind: method, Completed: true);
        }

        return new AppServerStep(EventKind: method);
    }

    private static string ToPublicError(string msg) => IsQuota(msg)
        ? "Codex 原生订阅额度已用完，请切换模型或等待额度恢复。"
        : "Codex CLI 请求失败（详情已隐藏以保护内容）。";

    private static string ReadErrorMessage(JsonElement err)
    {
        if (err.ValueKind != JsonValueKind.Object)
        {
            return string.Empty;
        }

        if (err.TryGetProperty("message", out var msg) && msg.ValueKind == JsonValueKind.String)
        {
            return msg.GetString() ?? string.Empty;
        }

        if (err.TryGetProperty("error", out var inner))
        {
            return ReadErrorMessage(inner);
        }

        return string.Empty;
    }

    private static bool IsQuota(string text) =>
        text.Contains("usage limit", StringComparison.OrdinalIgnoreCase) ||
        text.Contains("rate limit", StringComparison.OrdinalIgnoreCase) ||
        text.Contains("quota", StringComparison.OrdinalIgnoreCase) ||
        text.Contains("429", StringComparison.OrdinalIgnoreCase);

    public void Dispose()
    {
        lock (_procGate)
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            CleanupProcessLocked();
        }

        _jobTracker.Dispose();
        _turnLock.Dispose();
    }

    private static string? ComputeSystemHash(IReadOnlyList<MagpieMessage> messages)
    {
        if (messages.Count == 0 || messages[0].Role != "system")
        {
            return null;
        }

        var bytes = Encoding.UTF8.GetBytes(messages[0].Content);
        return Convert.ToHexString(SHA256.HashData(bytes));
    }

    private void ClearActiveThreadLocked()
    {
        _activeThreadId = null;
        _activeModelArg = null;
        _activeSystemHash = null;
        _activeFirstPrompt = null;
        _activeHistoryPrefixHash = null;
        _activeLastAssistantReply = null;
        _activeAssistantCount = 0;
        _activePhaseNumber = null;
        _activeTurnCount = 0;
    }

    private static string ComputeMessagesHash(IReadOnlyList<MagpieMessage> messages, int startInclusive, int endExclusive)
    {
        using var hasher = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        for (var i = startInclusive; i < endExclusive; i++)
        {
            hasher.AppendData(Encoding.UTF8.GetBytes(messages[i].Role));
            hasher.AppendData("\0"u8);
            hasher.AppendData(Encoding.UTF8.GetBytes(messages[i].Content));
            hasher.AppendData("\0"u8);
        }
        return Convert.ToHexString(hasher.GetHashAndReset());
    }

    private static string? ExtractPhaseMarker(string? userContent)
    {
        if (string.IsNullOrEmpty(userContent))
        {
            return null;
        }

        // 只从【当前局面】块之后解析当前环节，避免匹配到【本局备忘】里的旧环节文字
        var situationStart = userContent.IndexOf("【当前局面】", StringComparison.Ordinal);
        var searchFrom = situationStart >= 0 ? situationStart : 0;
        const string prefix = "当前环节：";
        var start = userContent.IndexOf(prefix, searchFrom, StringComparison.Ordinal);
        if (start < 0)
        {
            return null;
        }

        var end = userContent.IndexOf('\n', start);
        return end > start ? userContent[start..end].TrimEnd('\r') : userContent[start..];
    }

    private static (int Count, string? LastContent) InspectAssistantHistory(IReadOnlyList<MagpieMessage> messages)
    {
        var count = 0;
        string? last = null;
        foreach (var msg in messages)
        {
            if (msg.Role == "assistant")
            {
                count++;
                last = msg.Content;
            }
        }
        return (count, last);
    }

    private static int? ParsePhaseNumber(string? phaseMarker)
    {
        if (string.IsNullOrEmpty(phaseMarker))
        {
            return null;
        }

        const string prefix = "当前环节：第 ";
        var idx = phaseMarker.IndexOf(prefix, StringComparison.Ordinal);
        if (idx < 0)
        {
            return null;
        }

        var numStart = idx + prefix.Length;
        var slash = phaseMarker.IndexOf('/', numStart);
        if (slash <= numStart)
        {
            return null;
        }

        return int.TryParse(phaseMarker.AsSpan(numStart, slash - numStart), out var num) ? num : null;
    }
    private sealed class ProcessCodexAppServerProcess(Process process) : ICodexAppServerProcess
    {
        public bool HasExited => process.HasExited;

        public async ValueTask WriteLineAsync(string line, CancellationToken cancellationToken)
        {
            await process.StandardInput.WriteLineAsync(line.AsMemory(), cancellationToken).ConfigureAwait(false);
            await process.StandardInput.FlushAsync(cancellationToken).ConfigureAwait(false);
        }

        public ValueTask<string?> ReadLineAsync(CancellationToken cancellationToken) =>
            process.StandardOutput.ReadLineAsync(cancellationToken);

        public void Kill()
        {
            if (!process.HasExited)
            {
                process.Kill(entireProcessTree: true);
            }
        }

        public void Dispose() => process.Dispose();
    }
}

internal interface ICodexAppServerProcess : IDisposable
{
    bool HasExited { get; }
    ValueTask WriteLineAsync(string line, CancellationToken cancellationToken);
    ValueTask<string?> ReadLineAsync(CancellationToken cancellationToken);
    void Kill();
}

internal sealed class CodexAppServerFallbackException(string reason) : Exception(reason);
