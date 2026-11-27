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
            await env.Store.SaveAsync(ToolSettings.Default with { ModelId = "claude/opus-5.5" }, CancellationToken.None);
            await env.Setup.LoadAsync(CancellationToken.None);
            env.Gateway.List = _ => Task.FromResult<IReadOnlyList<string>>(["codex/gpt-6.2-sol"]);
            await env.Setup.RefreshModelsAsync(CancellationToken.None);
            Assert.Equal("claude/opus-5.5", env.Setup.ModelId);
            Assert.Equal("claude/opus-5.5", env.Store.Load().ModelId);
        });
    }

    [Fact]
    public async Task I004_FirstRunRequiresExplicitModelWithoutOverwritingOtherSettings()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var env = new SetupHarness();
            await env.Store.SaveAsync(ToolSettings.Default with { VoiceId = "custom", AutoRead = false }, CancellationToken.None);
            await env.Setup.LoadAsync(CancellationToken.None);
            await env.Setup.RefreshModelsAsync(CancellationToken.None);
            Assert.True(string.IsNullOrWhiteSpace(env.Setup.ModelId));
            Assert.True(string.IsNullOrWhiteSpace(env.Store.Load().ModelId));
            Assert.Contains("claude/sonnet-5.5", env.Setup.AvailableModels);
            Assert.Equal("custom", env.Store.Load().VoiceId);
            Assert.False(env.Store.Load().AutoRead);
        });
    }

    [Fact]
    public void I013_DefaultSelectionRejectsSystemDroppingAndUnverifiedModels()
    {
        var entries = new[]
        {
            new ModelEntry("auto/choose", ModelProvider.ClaudeNative, ModelAvailability.Verified, "Invalid", "CLI"),
            new ModelEntry("claude/sonnet-5.5", ModelProvider.ClaudeNative, ModelAvailability.Unverified, "Claude", "CLI")
        };
        Assert.Null(ModelCatalog.PreferredAvailable(entries));
    }
}
