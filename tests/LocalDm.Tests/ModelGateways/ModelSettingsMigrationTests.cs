using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests.ModelGateways;

public sealed class ModelSettingsMigrationTests
{
    [Fact]
    public async Task SettingsMigration_RetiresOnlyMagpieConfigurationIdempotentlyAndPreservesBothCliProviders()
    {
        var root = Path.Combine(Path.GetTempPath(), "localdm-migration-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var path = Path.Combine(root, "settings.json");
            var store = new SettingsStore(path, Path.Combine(root, "secrets"));
            await File.WriteAllTextAsync(path, """{"MagpieBaseUri":"http://example.invalid","CallerKeyRef":"old-reference","ModelProvider":"Magpie","ModelId":"claude/sonnet-5.5","VoiceId":"voice","AutoRead":false,"UiScale":1.5}""", TestContext.Current.CancellationToken);
            var retired = await store.RetireLegacyModelSettingsAsync(TestContext.Current.CancellationToken);
            Assert.Null(retired.ModelId);
            Assert.Null(retired.ModelProvider);
            Assert.Null(retired.CallerKeyRef);
            Assert.Equal(ToolSettings.DefaultMagpieUri, retired.MagpieBaseUri);
            Assert.Equal("voice", retired.VoiceId);
            Assert.False(retired.AutoRead);
            Assert.Equal(1.5, retired.UiScale);
            var first = await File.ReadAllTextAsync(path, TestContext.Current.CancellationToken);
            Assert.DoesNotContain("CallerKeyRef", first, StringComparison.Ordinal);
            Assert.DoesNotContain("MagpieBaseUri", first, StringComparison.Ordinal);
            Assert.Equal(retired, await store.RetireLegacyModelSettingsAsync(TestContext.Current.CancellationToken));
            Assert.Equal(first, await File.ReadAllTextAsync(path, TestContext.Current.CancellationToken));
            foreach (var (id, provider) in new[] { ("claude/sonnet-5.5", "ClaudeNative"), ("codex/gpt-6.2-sol", "CodexNative") })
            {
                var chosen = retired with { ModelId = id, ModelProvider = provider };
                await store.SaveAsync(chosen, TestContext.Current.CancellationToken);
                Assert.Equal(chosen, await store.RetireLegacyModelSettingsAsync(TestContext.Current.CancellationToken));
            }
        }
        finally { Directory.Delete(root, recursive: true); }
    }
}
