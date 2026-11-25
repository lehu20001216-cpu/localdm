using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using LocalDm.Core.Ports;

namespace LocalDm.Infrastructure.NativeCli;

/// <summary>官方 Codex exec JSONL 通道，不读取本机凭据。</summary>
public sealed class CodexCliGateway : NativeCliGatewayBase
{
    public CodexCliGateway(ICliProcessRunner? runner = null, Func<string, string?>? executableResolver = null)
        : base(runner, executableResolver) { }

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
            "-m", ModelCatalog.ToCliArgument(request.ModelId)
        };
        if (request.ReasoningEffort is { } effort) { args.Add("-c"); args.Add("model_reasoning_effort=\"" + effort + "\""); }
        args.Add("-");
        var prompt = "以下是带原始角色的对话 JSON；不得执行工具、访问文件或运行命令，只输出最后一条 user 所需的纯文本：\n"
            + CliMessageCodec.Serialize(request.Messages);
        return Task.FromResult<(IReadOnlyList<string> Arguments, string StandardInput)>((args, prompt));
    }

    protected override CliOutputStep ParseEvent(JsonElement json, CliParseState state)
    {
        var type = Property(json, "type");
        if (type == "error" || type == "turn.failed")
        {
            var message = Property(json, "message")
                ?? Property(Child(json, "error"), "message") ?? "";
            return new CliOutputStep(Error: "官方 CLI 生成失败", Quota: IsQuota(message));
        }
        if (type == "response.output_text.delta")
        {
            if (state.ItemMode) return new CliOutputStep(); // alternate event dialect, avoid duplicate output
            state.ResponseMode = true;
            var delta = Property(json, "delta") ?? Property(Child(json, "delta"), "text");
            return new CliOutputStep(Delta: delta);
        }
        if (type is "item.started" or "item.updated" or "item.completed")
        {
            var item = Child(json, "item");
            var itemType = Property(item, "type");
            if (itemType is not (null or "reasoning" or "agent_message" or "error"))
                return new CliOutputStep(Error: "CLI 出现未授权的工具调用");
            if (itemType != "agent_message" || type == "item.started" || state.ResponseMode)
                return new CliOutputStep();
            state.ItemMode = true;
            var id = Property(item, "id") ?? "default";
            var current = Property(item, "text") ?? "";
            var previous = state.ItemText.GetValueOrDefault(id) ?? "";
            if (!current.StartsWith(previous, StringComparison.Ordinal))
                return new CliOutputStep(Error: "CLI 增量文本发生不可恢复的修改");
            state.ItemText[id] = current;
            return new CliOutputStep(Delta: current[previous.Length..]);
        }
        if (type == "turn.completed")
        {
            var usage = Child(json, "usage");
            MagpieUsage? mapped = null;
            if (Integer(usage, "input_tokens") is int input)
                mapped = new MagpieUsage(input, Integer(usage, "output_tokens") ?? 0,
                    Integer(usage, "cached_input_tokens"));
            return new CliOutputStep(Usage: mapped, Success: true);
        }
        return new CliOutputStep();
    }

    private static bool IsQuota(string text) =>
        text.Contains("usage limit", StringComparison.OrdinalIgnoreCase) ||
        text.Contains("rate limit", StringComparison.OrdinalIgnoreCase) ||
        text.Contains("quota", StringComparison.OrdinalIgnoreCase) ||
        text.Contains("429", StringComparison.OrdinalIgnoreCase);
}
