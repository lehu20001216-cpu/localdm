using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Text.Encodings.Web;
using System.Threading;
using System.Threading.Tasks;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.Infrastructure.NativeCli;

/// <summary>结构化消息交给官方 CLI，绝不将内容拼接为 shell 命令。</summary>
public static class CliMessageCodec
{
    public static string Serialize(IEnumerable<MagpieMessage> messages)
    {
        var data = messages.Select(m =>
        {
            if (m.Role is not ("system" or "user" or "assistant"))
                throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "CLI 收到不支持的消息角色。");
            return new { role = m.Role, content = m.Content };
        }).ToArray();
        // Keep CJK text literal in UTF-8 stdin; JSON role delimiters remain escaped.
        return JsonSerializer.Serialize(new { messages = data }, new JsonSerializerOptions
        {
            Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        });
    }
}

public sealed class CliSandbox : IDisposable
{
    private CliSandbox(string path) => Path = path;
    public string Path { get; }
    public static CliSandbox Create()
    {
        var root = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "LocalDm-CliSandbox");
        System.IO.Directory.CreateDirectory(root);
        if ((File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0)
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, "CLI 沙箱根目录不安全。");
        var path = System.IO.Path.Combine(root, Guid.NewGuid().ToString("N"));
        System.IO.Directory.CreateDirectory(path);
        return new CliSandbox(path);
    }
    public void Dispose()
    {
        if (!System.IO.Directory.Exists(Path)) return;
        try { System.IO.Directory.Delete(Path, recursive: true); }
        catch (IOException)
        {
            // An undeleted prompt is sensitive: do not report this request as clean.
            EnsurePromptRemoved();
        }
        catch (UnauthorizedAccessException) { EnsurePromptRemoved(); }
    }

    private void EnsurePromptRemoved()
    {
        var prompt = System.IO.Path.Combine(Path, "system-prompt.txt");
        try { if (File.Exists(prompt)) File.Delete(prompt); }
        catch (Exception) { /* sanitized check below */ }
        if (File.Exists(prompt))
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED,
                "CLI 临时系统提示词清理失败，请检查临时文件目录。");
    }
}

public sealed class CliParseState
{
    public Dictionary<string, string> ItemText { get; } = new(StringComparer.Ordinal);
    public bool ItemMode { get; set; }
    public bool ResponseMode { get; set; }
    public string? FallbackText { get; set; }
}

public sealed record CliOutputStep(
    string? Delta = null,
    MagpieUsage? Usage = null,
    bool Success = false,
    string? Error = null,
    bool Quota = false,
    string? EventKind = null,
    string? DeltaSource = null);

public sealed record CliCapabilityReport(string? Version, bool? SupportsEffortFlag, IReadOnlyList<string>? AdvertisedEfforts,
    bool ModelEntitlementsVerified);

public abstract class NativeCliGatewayBase : IMagpieGateway
{
    protected readonly ICliProcessRunner Runner;
    private readonly Func<string, string?> _resolve;
    protected NativeCliGatewayBase(ICliProcessRunner? runner, Func<string, string?>? executableResolver)
    {
        Runner = runner ?? new CliProcessRunner();
        _resolve = executableResolver ?? CliExecutableLocator.Find;
    }
    protected abstract string Command { get; }
    protected abstract string Label { get; }
    protected abstract IReadOnlyList<string> Models { get; }
    protected abstract ModelProvider Provider { get; }
    protected abstract IReadOnlyList<string> AuthArguments { get; }
    protected abstract bool AuthenticationSucceeded(string output);
    protected abstract Task<(IReadOnlyList<string> Arguments, string StandardInput)> PrepareAsync(
        MagpieCompletionRequest request, CliSandbox sandbox, CancellationToken cancellationToken);
    protected abstract CliOutputStep ParseEvent(JsonElement json, CliParseState state);

    protected static IReadOnlyDictionary<string, string?> SafeEnvironment { get; } =
        new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase)
        {
            ["ANTHROPIC_API_KEY"] = null,
            ["ANTHROPIC_AUTH_TOKEN"] = null,
            ["ANTHROPIC_BASE_URL"] = null,
            ["OPENAI_API_KEY"] = null,
            ["OPENAI_BASE_URL"] = null,
            ["CLAUDE_CODE_USE_BEDROCK"] = null,
            ["CLAUDE_CODE_USE_VERTEX"] = null,
        };

    /// <summary>Read the installed CLI's own version and help. This is a capability probe, not an inference or entitlement check.</summary>
    public async Task<CliCapabilityReport> DiscoverCapabilitiesAsync(CancellationToken cancellationToken)
    {
        var executable = _resolve(Command);
        if (string.IsNullOrWhiteSpace(executable)) return new(null, null, null, false);
        using var sandbox = CliSandbox.Create();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(12));
        async Task<string?> ReadAsync(IReadOnlyList<string> args)
        {
            var output = new StringBuilder();
            int? exit = null;
            await foreach (var item in Runner.RunAsync(new CliProcessRequest(executable, args, sandbox.Path,
                EnvironmentOverrides: SafeEnvironment), timeout.Token))
            {
                if (item.StdoutLine is { } line && output.Length < 65536)
                    output.AppendLine(line[..Math.Min(line.Length, 65536 - output.Length)]);
                if (item.ExitCode is int code) exit = code;
            }
            return exit == 0 ? output.ToString() : null;
        }
        try
        {
            var rawVersion = await ReadAsync(["--version"]);
            var versionMatch = System.Text.RegularExpressions.Regex.Match(rawVersion ?? "", @"\b\d+\.\d+\.\d+(?:[-.][A-Za-z0-9]+)*\b");
            var version = versionMatch.Success ? versionMatch.Value : null;
            var help = await ReadAsync(Provider == ModelProvider.ClaudeNative ? ["--help"] : ["exec", "--help"]);
            if (version is null || help is null) return new(version, null, null, false);
            if (Provider == ModelProvider.CodexNative)
            {
                // Codex exposes this as a legacy config override; its help mentions it in the
                // --remote description, not as a value enum. Per-model values come from the
                // catalog contract, so don't manufacture a help-derived list.
                var supportsEffort = help.Contains("-c, --config <key=value>", StringComparison.Ordinal)
                    && help.Contains("model_reasoning_effort", StringComparison.Ordinal);
                return supportsEffort ? new(version, true, null, false) : new(version, null, null, false);
            }

            var lines = help.Split('\n');
            var option = lines.FirstOrDefault(line => System.Text.RegularExpressions.Regex.IsMatch(
                line, @"^\s*--effort(?:\s|$)", System.Text.RegularExpressions.RegexOptions.CultureInvariant));
            if (option is null) return new(version, null, null, false);
            var advertised = new[] { "low", "medium", "high", "xhigh", "max" }.Where(level =>
                System.Text.RegularExpressions.Regex.IsMatch(option, @"\b" + level + @"\b")).ToArray();
            return new(version, true, advertised.Length > 0 ? advertised : null, false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception) { return new(null, null, null, false); }
    }

    public async Task<bool> IsLoggedInAsync(CancellationToken cancellationToken)
    {
        var executable = _resolve(Command);
        if (string.IsNullOrWhiteSpace(executable)) return false;
        using var sandbox = CliSandbox.Create();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(15));
        var output = new StringBuilder();
        int? exitCode = null;
        try
        {
            await foreach (var item in Runner.RunAsync(
                new CliProcessRequest(executable, AuthArguments, sandbox.Path, EnvironmentOverrides: SafeEnvironment),
                timeout.Token))
            {
                var text = item.StdoutLine ?? item.StderrLine;
                if (text is not null && output.Length < 16384)
                    output.AppendLine(text[..Math.Min(text.Length, 16384 - output.Length)]);
                if (item.ExitCode is int code) exitCode = code;
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception) { return false; }
        return exitCode == 0 && AuthenticationSucceeded(output.ToString());
    }

    public async Task<IReadOnlyList<ModelEntry>> DiscoverModelsAsync(CancellationToken cancellationToken)
    {
        if (!await IsLoggedInAsync(cancellationToken))
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, Label + " CLI 未安装或未登录。");
        return Models.Select(id => new ModelEntry(id, Provider, ModelAvailability.Unverified,
            id + "（未验证）", "CLI 已登录；未验证此模型的订阅权限")).ToArray();
    }

    public async Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
        (await DiscoverModelsAsync(cancellationToken)).Select(m => m.ModelId).ToArray();

    public async Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
        (await CompleteWithUsageAsync(request, cancellationToken)).Content;

    public async Task<MagpieCompletion> CompleteWithUsageAsync(
        MagpieCompletionRequest request, CancellationToken cancellationToken)
    {
        var text = new StringBuilder();
        MagpieUsage? usage = null;
        await foreach (var chunk in StreamAsync(request, cancellationToken))
        {
            text.Append(chunk.Delta);
            if (chunk.Usage is not null) usage = chunk.Usage;
        }
        if (string.IsNullOrWhiteSpace(text.ToString()))
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, Label + " CLI 未返回有效文本。");
        return new MagpieCompletion(text.ToString(), usage);
    }

    public virtual async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
        MagpieCompletionRequest request,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        // 旧配置仍可调用；白名单中的原生 ID 必须来自正确的 CLI。
        if (ModelCatalog.ProviderFor(request.ModelId) != Provider)
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, Label + " CLI 模型来源无效。");
        _ = ModelCatalog.ToCliArgument(request.ModelId);
        ModelCatalog.ValidateReasoningEffort(request.ModelId, request.ReasoningEffort);
        var executable = _resolve(Command);
        if (string.IsNullOrWhiteSpace(executable))
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, Label + " CLI 未安装或无法找到。");
        using var sandbox = CliSandbox.Create();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(120));
        IReadOnlyList<string> arguments;
        string standardInput;
        try
        {
            (arguments, standardInput) = await PrepareAsync(request, sandbox, timeout.Token);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "模型请求已取消。");
        }
        catch (OperationCanceledException)
        {
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, Label + " CLI 请求超时。");
        }

        var state = new CliParseState();
        bool succeeded = false;
        bool emitted = false;
        int? exitCode = null;
        MagpieUsage? usage = null;
        await using var enumerator = Runner.RunAsync(new CliProcessRequest(
            executable, arguments, sandbox.Path, standardInput, SafeEnvironment, request.Timing), timeout.Token)
            .GetAsyncEnumerator(timeout.Token);
        while (true)
        {
            bool hasNext;
            try { hasNext = await enumerator.MoveNextAsync(); }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "模型请求已取消。");
            }
            catch (OperationCanceledException)
            {
                throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, Label + " CLI 请求超时（120 秒）。");
            }
            catch (DomainRuleException) { throw; }
            catch (Exception)
            {
                throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, Label + " CLI 进程执行失败。");
            }
            if (!hasNext) break;
            var item = enumerator.Current;
            if (item.ExitCode is int code) { exitCode = code; continue; }
            if (string.IsNullOrWhiteSpace(item.StdoutLine) || !item.StdoutLine.TrimStart().StartsWith('{')) continue;
            CliOutputStep step;
            try
            {
                using var json = JsonDocument.Parse(item.StdoutLine);
                step = ParseEvent(json.RootElement, state);
            }
            catch (JsonException)
            {
                throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, Label + " CLI JSONL 格式无效。");
            }
            request.Timing?.MarkFirstEvent(step.EventKind);
            if (step.Error is not null)
                throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, step.Quota
                    ? Label + " 原生订阅额度已用完，请切换模型或等待额度恢复。"
                    : Label + " CLI 请求失败（详情已隐藏以保护内容）。");
            if (step.Usage is not null) usage = step.Usage;
            if (step.Success) succeeded = true;
            if (!string.IsNullOrEmpty(step.Delta))
            {
                emitted = true;
                request.Timing?.MarkDelta(step.DeltaSource);
                yield return new MagpieStreamChunk(step.Delta);
            }
        }
        if (!succeeded || exitCode != 0)
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, Label + " CLI 未正常完成生成。");
        if (!emitted && !string.IsNullOrEmpty(state.FallbackText))
        {
            emitted = true;
            request.Timing?.MarkDelta("fallback", isFallback: true);
            yield return new MagpieStreamChunk(state.FallbackText);
        }
        if (!emitted)
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, Label + " CLI 返回空内容。");
        if (usage is not null) yield return new MagpieStreamChunk(string.Empty, usage);
    }

    protected static string? Property(JsonElement value, string key)
    {
        if (value.ValueKind != JsonValueKind.Object || !value.TryGetProperty(key, out var child)) return null;
        return child.ValueKind == JsonValueKind.String ? child.GetString() : null;
    }

    protected static int? Integer(JsonElement value, string key) =>
        value.ValueKind == JsonValueKind.Object &&
        value.TryGetProperty(key, out var element) &&
        element.ValueKind == JsonValueKind.Number &&
        element.TryGetInt32(out var result) ? result : null;

    protected static bool Boolean(JsonElement value, string key) =>
        value.ValueKind == JsonValueKind.Object &&
        value.TryGetProperty(key, out var element) &&
        element.ValueKind == JsonValueKind.True;

    protected static JsonElement Child(JsonElement value, string key) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(key, out var element) ? element : default;
}
