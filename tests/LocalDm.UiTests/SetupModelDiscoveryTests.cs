using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.UiTests;

public sealed class SetupModelDiscoveryTests
{
    [Fact]
    public async Task I001_AppStartupTriggersNonBlockingModelDiscovery()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var env = new SetupHarness();
            var pending = new TaskCompletionSource<IReadOnlyList<string>>(TaskCreationOptions.RunContinuationsAsynchronously);
            env.Gateway.List = _ => pending.Task;
            await env.Setup.LoadAsync(CancellationToken.None);
            Assert.True(env.Gateway.Calls > 0);
            Assert.False(pending.Task.IsCompleted);
            pending.SetResult(["claude/sonnet-5.5"]);
            await env.Setup.RefreshModelsAsync(CancellationToken.None);
            Assert.Contains("claude/sonnet-5.5", env.Setup.AvailableModels);
        });
    }

    [Fact]
    public async Task I002_StaleDiscoveryCannotOverwriteNewResultsOrViolateDispatcher()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var env = new SetupHarness();
            await env.Setup.LoadAsync(CancellationToken.None);
            var older = new TaskCompletionSource<IReadOnlyList<string>>(TaskCreationOptions.RunContinuationsAsynchronously);
            var newer = new TaskCompletionSource<IReadOnlyList<string>>(TaskCreationOptions.RunContinuationsAsynchronously);
            env.Gateway.List = _ => env.Gateway.Calls == 2 ? older.Task : newer.Task;
            var a = env.Setup.RefreshModelsAsync(CancellationToken.None);
            var b = env.Setup.RefreshModelsAsync(CancellationToken.None);
            newer.SetResult(["codex/gpt-6.2-sol"]);
            older.SetResult(["codex/gpt-6.1-sol"]);
            await Task.WhenAll(a, b);
            Assert.Contains("codex/gpt-6.2-sol", env.Setup.AvailableModels);
            Assert.DoesNotContain("codex/gpt-6.1-sol", env.Setup.AvailableModels);
        });
    }

    [Fact]
    public async Task I013_DiscoveryPreservesSavedSelectionAndUnsavedUserEdits()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var env = new SetupHarness();
            await env.Store.SaveAsync(ToolSettings.Default with { ModelId = "claude/opus-5.5" }, CancellationToken.None);
            await env.Setup.LoadAsync(CancellationToken.None);
            var pending = new TaskCompletionSource<IReadOnlyList<string>>(TaskCreationOptions.RunContinuationsAsynchronously);
            env.Gateway.List = _ => pending.Task;
            var refresh = env.Setup.RefreshModelsAsync(CancellationToken.None);
            env.Setup.ModelId = "codex/gpt-6-luna";
            env.Setup.ContextWindowTokens = 32768;
            pending.SetResult(["codex/gpt-6.2-sol"]);
            await refresh;
            Assert.Equal("codex/gpt-6-luna", env.Setup.ModelId);
            Assert.Equal(32768, env.Setup.ContextWindowTokens);
            Assert.Equal("claude/opus-5.5", env.Store.Load().ModelId);
        });
    }
}

internal sealed class SetupHarness : IDisposable
{
    private readonly string _path = Path.Combine(Path.GetTempPath(), "localdm-model-tests-" + Guid.NewGuid().ToString("N"));
    public SettingsStore Store { get; }
    public ModelDiscoveryGateway Gateway { get; } = new();
    public SetupViewModel Setup { get; }
    public SetupHarness()
    {
        Directory.CreateDirectory(_path);
        Store = new SettingsStore(Path.Combine(_path, "settings.json"), Path.Combine(_path, "secrets"));
        var tts = new FakeModelTts();
        Setup = new SetupViewModel(Store, Gateway, tts, new HostDirector(Gateway, tts));
    }
    public void Dispose() => Directory.Delete(_path, recursive: true);
}

internal sealed class ModelDiscoveryGateway : IMagpieGateway
{
    public int Calls { get; private set; }
    public Func<CancellationToken, Task<IReadOnlyList<string>>> List { get; set; } =
        _ => Task.FromResult<IReadOnlyList<string>>(["claude/sonnet-5.5"]);
    public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken ct)
    {
        Calls++;
        return List(ct);
    }
    public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken ct) =>
        Task.FromResult("ok");
    public Task<MagpieCompletion> CompleteWithUsageAsync(MagpieCompletionRequest request, CancellationToken ct) =>
        Task.FromResult(new MagpieCompletion("ok", null));
}

internal sealed class FakeModelTts : ITtsService
{
    public bool IsSpeaking => false;
    public IReadOnlyList<TtsVoice> GetChineseVoices() => [new() { Name = "测试音色", Culture = "zh-CN" }];
    public Task SpeakAsync(SpeechItem item, string? id, CancellationToken ct) => Task.CompletedTask;
    public Task ReplayAsync(SpeechItem item, string? id, CancellationToken ct) => Task.CompletedTask;
    public void Stop() { }
}
