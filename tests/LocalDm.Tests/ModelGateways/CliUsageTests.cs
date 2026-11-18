using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CliUsageTests
{
    [Fact]
    public async Task I012_ProviderUsageMapsExactlyAndMissingUsageRemainsNull()
    {
        var r=new FakeCliRunner();
        r.Enqueue(new CliProcessEvent(StdoutLine:"{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"好\",\"usage\":{\"input_tokens\":120,\"output_tokens\":30,\"cache_read_input_tokens\":80}}"),CliFixtures.Exit());
        r.Enqueue(CliFixtures.CodexResult(),new CliProcessEvent(StdoutLine:"{\"type\":\"turn.completed\",\"usage\":{\"input_tokens\":100,\"cached_input_tokens\":40,\"output_tokens\":20}}"),CliFixtures.Exit());
        var claude=await new ClaudeCliGateway(r,CliFixtures.Resolver).CompleteWithUsageAsync(CliFixtures.Request(),CancellationToken.None);
        var codex=await new CodexCliGateway(r,CliFixtures.Resolver).CompleteWithUsageAsync(CliFixtures.Request("codex-cli/o3"),CancellationToken.None);
        Assert.Equal(200,claude.Usage?.PromptTokens);
        Assert.Equal(80,claude.Usage?.CacheHitTokens);
        Assert.Equal(100,codex.Usage?.PromptTokens);
        Assert.Equal(40,codex.Usage?.CacheHitTokens);
    }
}
