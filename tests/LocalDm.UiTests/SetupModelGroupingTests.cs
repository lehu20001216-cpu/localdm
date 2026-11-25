using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.UiTests;
public sealed class SetupModelGroupingTests
{
    [Fact]
    public async Task I005_ModelGroupsUseOnlyNativeProviderIdentity()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var env = new SetupHarness();
            await env.Setup.LoadAsync(CancellationToken.None);
            await env.Setup.RefreshModelsAsync(CancellationToken.None);
            Assert.Contains(env.Setup.ModelEntries, e => e.Provider == ModelProvider.ClaudeNative);
            Assert.Equal(2, env.Setup.ModelGroups.Count);
            Assert.Contains(env.Setup.ModelGroups, g => g.Provider == ModelProvider.ClaudeNative);
            Assert.Contains(env.Setup.ModelGroups, g => g.Provider == ModelProvider.CodexNative);
        });
    }
}
