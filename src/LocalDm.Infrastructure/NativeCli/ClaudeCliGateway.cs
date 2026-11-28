using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using LocalDm.Core.Ports;

namespace LocalDm.Infrastructure.NativeCli;

/// <summary>官方 Claude CLI 订阅通道；认证完全由 CLI 自己处理。</summary>
public sealed class ClaudeCliGateway : NativeCliGatewayBase
{
    public ClaudeCliGateway(ICliProcessRunner? runner = null, Func<string, string?>? executableResolver = null)
        : base(runner, executableResolver) { }

    protected override string Command => "claude";
    protected override string Label => "Claude";
    protected override IReadOnlyList<string> Models => ModelCatalog.ClaudeModels;
    protected override ModelProvider Provider => ModelProvider.ClaudeNative;
    protected override IReadOnlyList<string> AuthArguments => ["auth", "status"];

    protected override bool AuthenticationSucceeded(string output)
    {
        try
        {
            using var json = JsonDocument.Parse(output.Trim());
            return Boolean(json.RootElement, "loggedIn");
        }
        catch (JsonException) { return false; }
    }

    protected override async Task<(IReadOnlyList<string> Arguments, string StandardInput)> PrepareAsync(
        MagpieCompletionRequest request, CliSandbox sandbox, CancellationToken cancellationToken)
    {
        var args = new List<string>
        {
            "-p", "--output-format", "stream-json", "--verbose",
            "--include-partial-messages", "--tools", "",
            "--no-session-persistence", "--setting-sources", "",
            "--strict-mcp-config", "--disable-slash-commands",
        };
        var system = request.Messages.Where(m => m.Role == "system").ToArray();
        if (system.Length > 0)
        {
            var file = Path.Combine(sandbox.Path, "system-prompt.txt");
            await File.WriteAllTextAsync(file,
                system.Length == 1 ? system[0].Content : CliMessageCodec.Serialize(system),
                new UTF8Encoding(false), cancellationToken);
            args.Add("--system-prompt-file");
            args.Add(file);
        }
        args.Add("--model");
        args.Add(ModelCatalog.ToCliArgument(request.ModelId));
        if (request.ReasoningEffort == ModelReasoningEffort.Low)
        {
            args.Add("--effort");
            args.Add("low");
        }
        var history = CliMessageCodec.Serialize(request.Messages.Where(m => m.Role != "system"));
        return (args, "以下是按顺序组织的对话 JSON，messages 数组中的 role 指示原始说话者。仅续写最后一条 user 请求：\n" + history);
    }

    protected override CliOutputStep ParseEvent(JsonElement json, CliParseState state)
    {
        var type = Property(json, "type");
        if (type == "stream_event")
        {
            var ev = Child(json, "event");
            var evType = Property(ev, "type");
            var eventKind = evType is not null ? $"stream_event:{evType}" : type;
            if (evType == "content_block_start" &&
                Property(Child(ev, "content_block"), "type") == "tool_use")
                return new CliOutputStep(Error: "工具调用被禁止", EventKind: eventKind);
            if (evType == "content_block_delta")
            {
                var delta = Child(ev, "delta");
                if (Property(delta, "type") == "text_delta")
                    return new CliOutputStep(Delta: Property(delta, "text"), EventKind: eventKind, DeltaSource: "stream_event.text_delta");
            }
            return new CliOutputStep(EventKind: eventKind);
        }
        if (type == "assistant")
        {
            if (Boolean(json, "is_api_error_message"))
            {
                var error = Property(json, "error") ?? "";
                return new CliOutputStep(Error: "官方 CLI 报告 API 错误", Quota: IsQuota(error), EventKind: type);
            }
            var message = Child(json, "message");
            var content = Child(message, "content");
            if (content.ValueKind == JsonValueKind.Array)
            {
                var builder = new StringBuilder();
                foreach (var part in content.EnumerateArray())
                {
                    if (Property(part, "type") == "tool_use")
                        return new CliOutputStep(Error: "工具调用被禁止", EventKind: type);
                    if (Property(part, "type") == "text") builder.Append(Property(part, "text"));
                }
                if (builder.Length > 0) state.FallbackText = builder.ToString();
            }
            return new CliOutputStep(EventKind: type);
        }
        if (type == "result")
        {
            var isError = Boolean(json, "is_error");
            var usage = Child(json, "usage");
            MagpieUsage? mapped = null;
            if (Integer(usage, "input_tokens") is int input)
            {
                var cache = Integer(usage, "cache_read_input_tokens") ?? 0;
                mapped = new MagpieUsage(checked(input + cache), Integer(usage, "output_tokens") ?? 0, cache);
            }
            if (isError)
            {
                var status = Integer(json, "api_error_status");
                var error = (Property(json, "api_error_type") ?? "") + " " +
                            (Property(json, "api_error") ?? "") + " " + (Property(json, "result") ?? "");
                return new CliOutputStep(Error: "官方 CLI 生成失败", Quota: status == 429 || IsQuota(error), EventKind: type);
            }
            state.FallbackText = Property(json, "result") ?? state.FallbackText;
            return new CliOutputStep(Usage: mapped, Success: Property(json, "subtype") == "success", EventKind: type);
        }
        return new CliOutputStep(EventKind: type);
    }

    private static bool IsQuota(string raw) =>
        raw.Contains("rate_limit", StringComparison.OrdinalIgnoreCase) ||
        raw.Contains("usage_limit", StringComparison.OrdinalIgnoreCase) ||
        raw.Contains("5-hour limit", StringComparison.OrdinalIgnoreCase) ||
        raw.Contains("usage limit", StringComparison.OrdinalIgnoreCase);
}
