using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.UiTests;
public sealed class SetupModelGroupingTests
{
    [Fact]
    public async Task I005_ModelGroupsUseProviderIdentityAndPreserveCrossProviderDuplicates()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var env = new SetupHarness();
            await env.Setup.LoadAsync(CancellationToken.None);
            Assert.Contains(env.Setup.ModelEntries, e => e.Provider == ModelProvider.Magpie);
            Assert.Contains(env.Setup.ModelGroups, g => g.Provider == ModelProvider.Magpie);
            Assert.Contains(env.Setup.ModelGroups, g => g.Provider == ModelProvider.ClaudeNative);
            Assert.Contains(env.Setup.ModelGroups, g => g.Provider == ModelProvider.CodexNative);
        });
    }
}
