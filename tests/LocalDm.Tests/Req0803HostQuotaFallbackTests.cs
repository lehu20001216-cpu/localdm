using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tests.ModelGateways;

namespace LocalDm.Tests;

public sealed class Req0803HostQuotaFallbackTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-req0803-unit-" + Guid.NewGuid().ToString("N"));
    private readonly FakeCliRunner _claude = new();
    private readonly FakeCliRunner _codex = new();
    private ToolSettings _settings = ToolSettings.Default;

    public Req0803HostQuotaFallbackTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, true); } catch (IOException) { }
    }

    private static CliProcessEvent CodexError(string message) =>
        new(StdoutLine: $$"""{"type":"error","message":"{{message}}"}""");

    private static CliProcessEvent ClaudeQuotaError() =>
        new(StdoutLine: """{"type":"result","subtype":"error","is_error":true,"result":"usage limit reached"}""");

    private async Task<HostViewModel> NewHostAsync(string modelId, ModelProvider provider)
    {
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var gateway = new CompositeModelGateway(
            new ClaudeCliGateway(_claude, CliFixtures.Resolver),
            new CodexCliGateway(_codex, CliFixtures.Resolver));
        _settings = ToolSettings.Default with
        {
            ModelId = modelId,
            ModelProvider = provider.ToString(),
            AutoRead = false,
            TabletMentionOnly = false,
        };
        var host = new HostViewModel(
            new HostDirector(gateway, new SilentTts()),
            () => _settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            new SilentTts());
        await host.LoadPackageAsync(SyntheticPackage.Create());
        return host;
    }

    private static async Task SendAsync(HostViewModel host, string text)
    {
        host.InputText = text;
        await host.SendAsync();
    }

    [Fact]
    public async Task ClaudeQuotaExhausted_FallsBackToCodexAndStaysOnCodex()
    {
        _claude.Enqueue(ClaudeQuotaError(), CliFixtures.Exit(1));
        _codex.Enqueue(CliFixtures.CodexResult("已切到 Codex 回复。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        _codex.Enqueue(CliFixtures.CodexResult("下一句继续用 Codex。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        using var host = await NewHostAsync("claude/sonnet-5.5", ModelProvider.ClaudeNative);

        await SendAsync(host, "你好");
        Assert.Contains(host.Messages, m => m.Text.Contains("已切到 Codex 回复。", StringComparison.Ordinal));
        Assert.Contains(host.Messages, m => !m.IsPlayer && m.Text.Contains("额度", StringComparison.Ordinal) && m.Text.Contains("Codex", StringComparison.Ordinal));
        Assert.Single(host.Messages, m => m.IsPlayer);

        await SendAsync(host, "继续");
        Assert.Contains(host.Messages, m => m.Text.Contains("下一句继续用 Codex。", StringComparison.Ordinal));
        Assert.Single(_claude.Requests);
        Assert.Single(host.Messages, m => !m.IsPlayer && m.Text.Contains("额度", StringComparison.Ordinal));
    }

    [Fact]
    public async Task PartialVisibleOutputBeforeQuotaError_DoesNotSwitchOrReplay()
    {
        _codex.Enqueue(
            CliFixtures.CodexResult("已经说出的半句"),
            CodexError("usage limit"),
            CliFixtures.Exit(1));
        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);

        await SendAsync(host, "还在吗");
        Assert.Single(_codex.Requests);
        Assert.Empty(_claude.Requests);
        Assert.False(host.IsBusy);
    }

    [Fact]
    public async Task FallbackProviderExhaustedOnSubsequentTurn_StopsWithoutBouncingBack()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("第一句成功。"), CliFixtures.Exit());
        _claude.Enqueue(ClaudeQuotaError(), CliFixtures.Exit(1));
        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);

        await SendAsync(host, "第一句");
        await SendAsync(host, "第二句");

        Assert.Single(_codex.Requests);
        Assert.Equal(2, _claude.Requests.Count);
        Assert.False(host.IsBusy);
        Assert.Null(host.ActiveFallbackModelId);

        _codex.Enqueue(CliFixtures.CodexResult("额度恢复了。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        await SendAsync(host, "第三句");
        Assert.Equal(2, _codex.Requests.Count);
        Assert.Equal(2, _claude.Requests.Count);
    }

    [Fact]
    public async Task PickingAnotherModelAndBack_UsesThePickedModel()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("第一句成功。"), CliFixtures.Exit());
        _claude.Enqueue(CliFixtures.ClaudeResult("第二句成功。"), CliFixtures.Exit());
        _codex.Enqueue(CliFixtures.CodexResult("换回来了。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);
        var codex = _settings;

        await SendAsync(host, "第一句");
        Assert.Equal(ModelCatalog.ClaudeModels[0], host.ActiveFallbackModelId);

        _settings = codex with { ModelId = "claude/sonnet-5.5", ModelProvider = nameof(ModelProvider.ClaudeNative) };
        await SendAsync(host, "第二句");
        Assert.Null(host.ActiveFallbackModelId);

        _settings = codex;
        await SendAsync(host, "第三句");
        Assert.Equal(2, _codex.Requests.Count);
        Assert.Equal(2, _claude.Requests.Count);
    }

    [Fact]
    public async Task MenuExplicitlySelectingOriginalModel_ClearsFallbackAndUsesOriginalModel()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("第一句由 Claude 兜底。"), CliFixtures.Exit());
        _claude.Enqueue(CliFixtures.ClaudeResult("第二句沿用菜单里的 Claude。"), CliFixtures.Exit());
        _codex.Enqueue(CliFixtures.CodexResult("第三句手动切回 Codex。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);

        await SendAsync(host, "第一句");
        var fallbackModel = host.ActiveFallbackModelId;
        Assert.Equal(ModelCatalog.ClaudeModels[0], fallbackModel);

        // 电脑输入框未改菜单时，传当前生效的回退模型 → 继续保持回退
        await host.SendWithModelAsync("第二句", fallbackModel!, null);
        Assert.Equal(fallbackModel, host.ActiveFallbackModelId);
        Assert.Single(_codex.Requests);
        Assert.Equal(2, _claude.Requests.Count);

        // 用户从菜单手动选回原模型 → 解除回退并真正发给原模型
        await host.SendWithModelAsync("第三句", "codex/gpt-6.2-sol", null);
        Assert.Null(host.ActiveFallbackModelId);
        Assert.Equal(2, _codex.Requests.Count);
        Assert.Equal(2, _claude.Requests.Count);
    }

    [Fact]
    public async Task CodexXHighEffortFallbackToClaude_SubsequentTurnClearsEffort()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("第一句切 Claude 成功。"), CliFixtures.Exit());
        _claude.Enqueue(CliFixtures.ClaudeResult("第二句不因 xhigh 报错。"), CliFixtures.Exit());
        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);

        await host.SendWithModelAsync("第一句", "codex/gpt-6.2-sol", "xhigh");
        Assert.Equal(ModelCatalog.ClaudeModels[0], host.ActiveFallbackModelId);

        // 即使携带不兼容档位继续走默认通道，也不应因 xhigh 报错
        await SendAsync(host, "第二句");
        Assert.Contains(host.Messages, m => m.Text.Contains("第二句不因 xhigh 报错。", StringComparison.Ordinal));
        Assert.Equal(2, _claude.Requests.Count);
    }

    [Fact]
    public async Task ManualSwitchToFallbackProviderInSettings_AllowsFallbackBackWhenExhausted()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("第一句自动切到 Claude。"), CliFixtures.Exit());
        _claude.Enqueue(ClaudeQuotaError(), CliFixtures.Exit(1));
        _codex.Enqueue(CliFixtures.CodexResult("手动改选 Claude 后再耗尽可切回 Codex。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);

        await SendAsync(host, "第一句");
        Assert.Equal(ModelCatalog.ClaudeModels[0], host.ActiveFallbackModelId);

        _settings = _settings with { ModelId = ModelCatalog.ClaudeModels[0], ModelProvider = nameof(ModelProvider.ClaudeNative) };
        await SendAsync(host, "第二句");
        Assert.Contains(host.Messages, m => m.Text.Contains("手动改选 Claude 后再耗尽可切回 Codex。", StringComparison.Ordinal));
        Assert.Equal(2, _codex.Requests.Count);
        Assert.Equal(2, _claude.Requests.Count);
    }

    [Fact]
    public async Task SwitchingPackage_ResetsQuotaFallback()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("第一局切 Claude。"), CliFixtures.Exit());
        _codex.Enqueue(CliFixtures.CodexResult("新局重新用 Codex。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);

        await SendAsync(host, "第一句");
        Assert.Equal(ModelCatalog.ClaudeModels[0], host.ActiveFallbackModelId);

        await host.LoadPackageAsync(SyntheticPackage.Create() with { PackageId = "pkg-next-session" });
        Assert.Null(host.ActiveFallbackModelId);

        await SendAsync(host, "新局第一句");
        Assert.Contains(host.Messages, m => m.Text.Contains("新局重新用 Codex。", StringComparison.Ordinal));
        Assert.Equal(2, _codex.Requests.Count);
        Assert.Single(_claude.Requests);
    }

    private sealed class SilentTts : ITtsService
    {
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public bool IsSpeaking => false;
    }
}
