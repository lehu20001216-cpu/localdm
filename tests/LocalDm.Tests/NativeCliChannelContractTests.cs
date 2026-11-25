using System.Reflection;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Probe;
using LocalDm.Tests.ModelGateways;

namespace LocalDm.Tests;

public sealed class NativeCliChannelContractTests
{
    [Fact]
    public void I03_OnlyClaudeAndCodexCliRemainExecutableAcrossAppInfrastructureAndProbe()
    {
        Assert.Equal(new[] { "ClaudeNative", "CodexNative" }, Enum.GetNames<ModelProvider>());
        Assert.Null(typeof(CompositeModelGateway).Assembly.GetType("LocalDm.Infrastructure.Magpie.MagpieGateway"));
        Assert.Null(typeof(DmAcceptanceProbe).GetNestedType("TrackingMagpieGateway"));
        Assert.NotNull(typeof(DmAcceptanceProbe).GetNestedType("TrackingCliGateway"));
        Assert.False(ModelCatalog.TryResolveSelection("magpie/unsupported", null, out _));
        Assert.False(ModelCatalog.TryResolveSelection("claude/sonnet-5.5", "CodexNative", out _));
    }

    [Theory]
    [InlineData("claude/sonnet-5.5")]
    [InlineData("codex/gpt-6.2-sol")]
    public async Task I04_SelectedCliFailureNeverInvokesAnotherChannelIncludingProbe(string model)
    {
        var claude = new FakeCliRunner();
        var codex = new FakeCliRunner();
        var isClaude = model.StartsWith("claude/", StringComparison.Ordinal);
        var selected = isClaude ? claude : codex;
        var other = isClaude ? codex : claude;
        selected.Enqueue(CliFixtures.Exit(1));
        var gateway = new CompositeModelGateway(new ClaudeCliGateway(claude, CliFixtures.Resolver),
            new CodexCliGateway(codex, CliFixtures.Resolver));

        // 保持生产入口私有；测试同一调用路径，不另建模拟路由。
        var method = typeof(PlaytestProbe).GetMethod("InvokePlayerAsync",
            BindingFlags.Static | BindingFlags.NonPublic);
        Assert.NotNull(method);
        var task = Assert.IsAssignableFrom<Task<(string Reply, bool Ok)>>(
            method!.Invoke(null, new object[] { "合成测试", model, gateway }));
        var result = await task;
        Assert.False(result.Ok);
        Assert.Equal(string.Empty, result.Reply);
        Assert.NotEmpty(selected.Requests);
        Assert.Empty(other.Requests);
    }
}
