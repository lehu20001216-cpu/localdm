using LocalDm.Core.Domain;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.App.ViewModels;

namespace LocalDm.UiTests;
public sealed class SetupModelSelectionTests
{
    [Fact]
    public async Task I003_DiscoveryPreservesSavedSelectionAndUnsavedUserEdits()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var env = new SetupHarness();
            await env.Store.SaveAsync(ToolSettings.Default with { ModelId = "saved/model" }, CancellationToken.None);
            await env.Setup.LoadAsync(CancellationToken.None);
            env.Gateway.List = _ => Task.FromResult<IReadOnlyList<string>>(["new/model"]);
            await env.Setup.RefreshModelsAsync(CancellationToken.None);
            Assert.Equal("saved/model", env.Setup.ModelId);
            Assert.Equal("saved/model", env.Store.Load().ModelId);
        });
    }

    [Fact]
    public async Task I004_FirstRunSelectsPreferredModelWithoutOverwritingOtherSettings()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var env = new SetupHarness();
            await env.Store.SaveAsync(ToolSettings.Default with { VoiceId = "custom", AutoRead = false }, CancellationToken.None);
            await env.Setup.LoadAsync(CancellationToken.None);
            await env.Setup.RefreshModelsAsync(CancellationToken.None);
            Assert.Equal("test/model", env.Setup.ModelId);
            Assert.Equal("test/model", env.Store.Load().ModelId);
            Assert.Equal("custom", env.Store.Load().VoiceId);
            Assert.False(env.Store.Load().AutoRead);
        });
    }

    [Fact]
    public void I013_DefaultSelectionRejectsSystemDroppingAndUnverifiedModels()
    {
        var entries = new[]
        {
            new ModelEntry("auto/choose", ModelProvider.Magpie, ModelAvailability.Verified, "Magpie", "API"),
            new ModelEntry("claude/sonnet-5.5", ModelProvider.ClaudeNative, ModelAvailability.Unverified, "Claude", "CLI")
        };
        Assert.Null(ModelCatalog.PreferredAvailable(entries));
    }
}
