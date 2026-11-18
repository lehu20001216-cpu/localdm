using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class ClaudeCliStreamTests
{
    [Fact]
    public async Task I010_ClaudeJsonlStreamsExactlyOnceAndRequiresSuccess()
    {
        var r=new FakeCliRunner();
        r.Enqueue(new CliProcessEvent(StdoutLine:"{\"type\":\"stream_event\",\"event\":{\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"你\"}}}"),
          new CliProcessEvent(StdoutLine:"{\"type\":\"stream_event\",\"event\":{\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"好\"}}}"),
          CliFixtures.ClaudeResult("你好"),CliFixtures.Exit());
        var output="";
        await foreach(var chunk in new ClaudeCliGateway(r,CliFixtures.Resolver).StreamAsync(CliFixtures.Request(),CancellationToken.None)) output+=chunk.Delta;
        Assert.Equal("你好",output);
    }
}
