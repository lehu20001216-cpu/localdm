using System;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.Infrastructure.NativeCli;

/// <summary>官方 Codex exec JSONL 与常驻 app-server 通道，不读取本机凭据。</summary>
public sealed class CodexCliGateway : NativeCliGatewayBase, IDisposable
{
    private readonly CodexAppServerClient? _appServer;

    public CodexCliGateway(
        ICliProcessRunner? runner = null,
        Func<string, string?>? executableResolver = null,
        IProcessJobTracker? jobTracker = null)
        : base(runner, executableResolver)
    {
        if (runner is null)
        {
            _appServer = new CodexAppServerClient(executableResolver ?? CliExecutableLocator.Find, SafeEnvironment, jobTracker);
        }
    }

    public Task WarmUpAsync(string modelId, CancellationToken cancellationToken) =>
        _appServer?.WarmUpAsync(modelId, cancellationToken) ?? Task.CompletedTask;

    public override async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
        MagpieCompletionRequest request,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        if (_appServer is null || !request.Stream)
        {
            await foreach (var chunk in base.StreamAsync(request, cancellationToken).ConfigureAwait(false))
            {
                yield return chunk;
            }

            yield break;
        }

        ArgumentNullException.ThrowIfNull(request);
        if (ModelCatalog.ProviderFor(request.ModelId) != Provider)
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, Label + " CLI 模型来源无效。");

        var fallbackToExec = false;
        await using (var reader = _appServer.StreamAsync(request, cancellationToken).GetAsyncEnumerator(cancellationToken))
        {
            while (true)
            {
                bool hasNext;
                try
                {
                    hasNext = await reader.MoveNextAsync().ConfigureAwait(false);
                }
                catch (CodexAppServerFallbackException ex)
                {
                    RunLog.Write("CodexCli", "app-server 不可用，回退到 codex exec：" + ex.Message);
                    fallbackToExec = true;
                    break;
                }

                if (!hasNext)
                {
                    break;
                }

                yield return reader.Current;
            }
        }

        if (fallbackToExec)
        {
            await foreach (var chunk in base.StreamAsync(request, cancellationToken).ConfigureAwait(false))
            {
                yield return chunk;
            }
        }
    }

    public void Dispose() => _appServer?.Dispose();

    protected override string Command => "codex";
    protected override string Label => "Codex";
    protected override IReadOnlyList<string> Models => ModelCatalog.CodexModels;
    protected override ModelProvider Provider => ModelProvider.CodexNative;
    protected override IReadOnlyList<string> AuthArguments => ["login", "status"];

    protected override bool AuthenticationSucceeded(string output) =>
        output.Contains("Logged in", StringComparison.OrdinalIgnoreCase);

    protected override Task<(IReadOnlyList<string> Arguments, string StandardInput)> PrepareAsync(
        MagpieCompletionRequest request, CliSandbox sandbox, CancellationToken cancellationToken)
    {
        var args = new List<string>
        {
            "exec", "--json", "--ephemeral", "--skip-git-repo-check",
            "--ignore-user-config", "--ignore-rules", "-s", "read-only",
            "--disable", "apps", "--disable", "plugins", "--disable", "hooks", "--disable", "shell_tool",
        };
        if (request.ReasoningEffort == ModelReasoningEffort.Low)
        {
            args.Add("-c");
            args.Add("model_reasoning_effort=low");
        }
        args.Add("-m");
        args.Add(ModelCatalog.ToCliArgument(request.ModelId));
        args.Add("-");
        var prompt = "以下是带原始角色的对话 JSON；不得执行工具、访问文件或运行命令，只输出最后一条 user 所需的纯文本：\n"
            + CliMessageCodec.Serialize(request.Messages);
        return Task.FromResult<(IReadOnlyList<string>, string)>((args, prompt));
    }

    protected override CliOutputStep ParseEvent(JsonElement json, CliParseState state)
    {
        var type = Property(json, "type");
        if (type == "error" || type == "turn.failed")
        {
            var message = Property(json, "message")
                ?? Property(Child(json, "error"), "message") ?? "";
            return new CliOutputStep(Error: "官方 CLI 生成失败", Quota: IsQuota(message), EventKind: type);
        }
        if (type == "response.output_text.delta")
        {
            if (state.ItemMode) return new CliOutputStep(EventKind: type); // alternate event dialect, avoid duplicate output
            state.ResponseMode = true;
            var delta = Property(json, "delta") ?? Property(Child(json, "delta"), "text");
            return new CliOutputStep(Delta: delta, EventKind: type, DeltaSource: "response.output_text.delta");
        }
        if (type is "item.started" or "item.updated" or "item.completed")
        {
            var item = Child(json, "item");
            var itemType = Property(item, "type");
            var eventKind = itemType is not null ? $"{type}:{itemType}" : type;
            if (itemType is not (null or "reasoning" or "agent_message" or "error"))
                return new CliOutputStep(Error: "CLI 出现未授权的工具调用", EventKind: eventKind);
            if (itemType != "agent_message" || type == "item.started" || state.ResponseMode)
                return new CliOutputStep(EventKind: eventKind);
            state.ItemMode = true;
            var id = Property(item, "id") ?? "default";
            var current = Property(item, "text") ?? "";
            var previous = state.ItemText.GetValueOrDefault(id) ?? "";
            if (!current.StartsWith(previous, StringComparison.Ordinal))
                return new CliOutputStep(Error: "CLI 增量文本发生不可恢复的修改", EventKind: eventKind);
            state.ItemText[id] = current;
            return new CliOutputStep(Delta: current[previous.Length..], EventKind: eventKind, DeltaSource: type);
        }
        if (type == "turn.completed")
        {
            var usage = Child(json, "usage");
            MagpieUsage? mapped = null;
            if (Integer(usage, "input_tokens") is int input)
                mapped = new MagpieUsage(input, Integer(usage, "output_tokens") ?? 0,
                    Integer(usage, "cached_input_tokens"));
            return new CliOutputStep(Usage: mapped, Success: true, EventKind: type);
        }
        return new CliOutputStep(EventKind: type);
    }

    private static bool IsQuota(string text) =>
        text.Contains("usage limit", StringComparison.OrdinalIgnoreCase) ||
        text.Contains("rate limit", StringComparison.OrdinalIgnoreCase) ||
        text.Contains("quota", StringComparison.OrdinalIgnoreCase) ||
        text.Contains("429", StringComparison.OrdinalIgnoreCase);
}
