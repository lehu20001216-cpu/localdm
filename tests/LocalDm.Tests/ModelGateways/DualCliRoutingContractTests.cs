using LocalDm.Core.Domain;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class DualCliRoutingContractTests
{
    [Fact]
    public async Task ModelRouting_PreservesClaudeAndCodexExplicitRoutesWithoutSilentProviderFallback()
    {
        var codex = new FakeCliRunner();
        var claude = new FakeCliRunner();
        codex.Enqueue(new CliProcessEvent(StdoutLine: """{"type":"error","message":"usage limit"}"""), CliFixtures.Exit(1));
        claude.Enqueue(CliFixtures.ClaudeResult("合成响应"), CliFixtures.Exit());
        var gateway = new CompositeModelGateway(new FakeMagpie(),
            new ClaudeCliGateway(claude, CliFixtures.Resolver), new CodexCliGateway(codex, CliFixtures.Resolver));
        var request = CliFixtures.Request("codex/gpt-6.2-sol") with { ModelProvider = nameof(ModelProvider.CodexNative) };
        var error = await Assert.ThrowsAsync<DomainRuleException>(async () =>
        {
            await foreach (var chunk in gateway.StreamAsync(request, CancellationToken.None))
                Assert.Fail("失败请求不得返回其他通道的内容");
        });
        Assert.Equal(DomainErrorCode.MODEL_FAILED, error.Code);
        Assert.Empty(claude.Requests);
        Assert.Single(codex.Requests);
        Assert.Equal("合成响应", await gateway.CompleteAsync(
            request with { ModelId = "claude/sonnet-5.5", ModelProvider = nameof(ModelProvider.ClaudeNative) }, CancellationToken.None));
        Assert.Single(claude.Requests);
    }
}
