using System.Runtime.CompilerServices;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

internal sealed class FakeCliRunner : ICliProcessRunner
{
    private readonly Queue<IReadOnlyList<CliProcessEvent>> _responses = new();
    public List<CliProcessRequest> Requests { get; } = [];
    public int Completed { get; private set; }
    public bool Block { get; set; }
    public Exception? Failure { get; set; }
    public void Enqueue(params CliProcessEvent[] events) => _responses.Enqueue(events);
    public async IAsyncEnumerable<CliProcessEvent> RunAsync(CliProcessRequest request, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        Requests.Add(request);
        try
        {
            if (Failure is { } failure) throw failure;
            if (Block) await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken);
            foreach (var line in _responses.Dequeue())
            {
                cancellationToken.ThrowIfCancellationRequested();
                yield return line;
            }
        }
        finally { Completed++; }
    }
}

internal static class CliFixtures
{
    public static Func<string, string?> Resolver => _ => "fake.exe";
    public static MagpieCompletionRequest Request(string model = "claude-cli/sonnet", string content = "合成测试") => new()
    {
        ModelId = model,
        Messages = [new MagpieMessage { Role = "system", Content = "仅输出测试文本" },
                    new MagpieMessage { Role = "user", Content = content }],
    };
    public static CliProcessEvent Exit(int code = 0) => new(ExitCode: code);
    public static CliProcessEvent ClaudeAuth() => new(StdoutLine: "{\"loggedIn\":true}");
    public static CliProcessEvent CodexAuth() => new(StdoutLine: "Logged in using ChatGPT");
    public static CliProcessEvent ClaudeResult(string text = "完成") =>
        new(StdoutLine: "{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"" + text + "\"}");
    public static CliProcessEvent CodexResult(string text = "完成") =>
        new(StdoutLine: "{\"type\":\"item.completed\",\"item\":{\"id\":\"a\",\"type\":\"agent_message\",\"text\":\"" + text + "\"}}");
}
