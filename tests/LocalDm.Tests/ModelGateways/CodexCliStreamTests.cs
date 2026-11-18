using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CodexCliStreamTests
{
    [Fact]
    public async Task I011_CodexJsonlDeduplicatesItemSnapshotsAndIgnoresLogs()
    {
        var r=new FakeCliRunner();
        r.Enqueue(new CliProcessEvent(StdoutLine:"ERROR non-json"),
           new CliProcessEvent(StdoutLine:"{\"type\":\"item.updated\",\"item\":{\"id\":\"a\",\"type\":\"agent_message\",\"text\":\"今\"}}"),
           CliFixtures.CodexResult("今天"),new CliProcessEvent(StdoutLine:"{\"type\":\"turn.completed\"}"),CliFixtures.Exit());
        var output="";
        await foreach(var chunk in new CodexCliGateway(r,CliFixtures.Resolver).StreamAsync(CliFixtures.Request("codex-cli/o3"),CancellationToken.None)) output+=chunk.Delta;
        Assert.Equal("今天",output);
    }
}
