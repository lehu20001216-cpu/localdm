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

    public Req0803HostQuotaFallbackTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, true); } catch (IOException) { }
    }

    private static CliProcessEvent CodexError(string message) =>
        new(StdoutLine: $$"""{"type":"error","message":"{{message}}"}""");

    private static CliProcessEvent ClaudeQuotaError() =>
        new(StdoutLine: """{"type":"result","subtype":"error","is_error":true,"result":"usage limit reached"}""");

    private async Task<HostViewModel> NewHostAsync(string modelId, ModelProvider provider, Func<ToolSettings>? settingsProvider = null)
    {
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var gateway = new CompositeModelGateway(
            new ClaudeCliGateway(_claude, CliFixtures.Resolver),
            new CodexCliGateway(_codex, CliFixtures.Resolver));
        var settings = ToolSettings.Default with
        {
            ModelId = modelId,
            ModelProvider = provider.ToString(),
            AutoRead = false,
            TabletMentionOnly = false,
        };
        var host = new HostViewModel(
            new HostDirector(gateway, new SilentTts()),
            settingsProvider ?? (() => settings),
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
    }

    [Fact]
    public async Task CodexWithXhighEffort_FallsBackToClaudeAndSecondTurnStillSucceeds()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("第一句由 Claude 回复。"), CliFixtures.Exit());
        _claude.Enqueue(CliFixtures.ClaudeResult("第二句仍由 Claude 回复。"), CliFixtures.Exit());
        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);

        await host.SendWithModelAsync("第一句", "codex/gpt-6.2-sol", "xhigh");
        Assert.Contains(host.Messages, m => m.Text.Contains("第一句由 Claude 回复。", StringComparison.Ordinal));

        await host.SendWithModelAsync("第二句", "codex/gpt-6.2-sol", "xhigh");
        Assert.Contains(host.Messages, m => m.Text.Contains("第二句仍由 Claude 回复。", StringComparison.Ordinal));
        Assert.Single(_codex.Requests);
        Assert.Equal(2, _claude.Requests.Count);
        Assert.False(host.IsBusy);
    }

    [Fact]
    public async Task ManualSwitchToFallbackProviderInSettings_CanFallbackBackToOtherProvider()
    {
        var currentSettings = ToolSettings.Default with
        {
            ModelId = "codex/gpt-6.2-sol",
            ModelProvider = nameof(ModelProvider.CodexNative),
            AutoRead = false,
            TabletMentionOnly = false,
        };
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("自动切到 Claude。"), CliFixtures.Exit());
        _claude.Enqueue(ClaudeQuotaError(), CliFixtures.Exit(1));
        _codex.Enqueue(CliFixtures.CodexResult("手动选 Claude 后再切回 Codex。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());

        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative, () => currentSettings);

        await SendAsync(host, "第一句");
        Assert.Contains(host.Messages, m => m.Text.Contains("自动切到 Claude。", StringComparison.Ordinal));

        // 用户在设置页手动改选 Claude
        currentSettings = currentSettings with
        {
            ModelId = "claude/sonnet-5.5",
            ModelProvider = nameof(ModelProvider.ClaudeNative),
        };

        await SendAsync(host, "第二句");
        Assert.Contains(host.Messages, m => m.Text.Contains("手动选 Claude 后再切回 Codex。", StringComparison.Ordinal));
        Assert.Equal(2, _codex.Requests.Count);
        Assert.Equal(2, _claude.Requests.Count);
        Assert.False(host.IsBusy);
    }

    [Fact]
    public async Task SessionTransitions_ClearQuotaFallbackAndRetryPreferredModel()
    {
        // 1. 触发 Codex -> Claude 切换
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("局一改用 Claude。"), CliFixtures.Exit());
        // 2. 换剧本后应重新走首选 Codex
        _codex.Enqueue(CliFixtures.CodexResult("换本后回到 Codex。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        // 3. 再次触发 Codex -> Claude，然后结束本局并重进，应重新走首选 Codex
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("局二改用 Claude。"), CliFixtures.Exit());
        _codex.Enqueue(CliFixtures.CodexResult("结束重进后回到 Codex。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        // 4. 再次触发 Codex -> Claude，然后重开本局，应重新走首选 Codex
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("局三改用 Claude。"), CliFixtures.Exit());
        _codex.Enqueue(CliFixtures.CodexResult("重开本局后回到 Codex。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());

        var pkgA = SyntheticPackage.Create();
        var pkgB = pkgA with { PackageId = "pkg-other-req0803", Title = "另一本剧本" };
        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);

        // 局一：触发切换
        await SendAsync(host, "第一句");
        Assert.Contains(host.Messages, m => m.Text.Contains("局一改用 Claude。", StringComparison.Ordinal));

        // 换剧本（BindConversationSession）
        await host.LoadPackageAsync(pkgB);
        await SendAsync(host, "换本第一句");
        Assert.Contains(host.Messages, m => m.Text.Contains("换本后回到 Codex。", StringComparison.Ordinal));

        // 再次触发切换后结束本局（EndSessionAsync）
        await SendAsync(host, "再次撞额度");
        Assert.Contains(host.Messages, m => m.Text.Contains("局二改用 Claude。", StringComparison.Ordinal));
        await host.EndSessionAsync();
        await host.LoadPackageAsync(pkgB);
        await SendAsync(host, "结束后新局");
        Assert.Contains(host.Messages, m => m.Text.Contains("结束重进后回到 Codex。", StringComparison.Ordinal));

        // 再次触发切换后重开本局（RestartPackageAsync）
        await SendAsync(host, "重开前撞额度");
        Assert.Contains(host.Messages, m => m.Text.Contains("局三改用 Claude。", StringComparison.Ordinal));
        await host.RestartPackageAsync(pkgB);
        await SendAsync(host, "重开后新局");
        Assert.Contains(host.Messages, m => m.Text.Contains("重开本局后回到 Codex。", StringComparison.Ordinal));

        Assert.Equal(6, _codex.Requests.Count);
        Assert.Equal(3, _claude.Requests.Count);
    }

    [Fact]
    public async Task ClearQuotaFallback_AllowsManualSwitchBackToOriginalModelAndNotifiesPropertyChanged()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("自动切到 Claude。"), CliFixtures.Exit());
        _codex.Enqueue(CliFixtures.CodexResult("手动切回 Codex 生效。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());

        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);
        var changed = new List<string?>();
        host.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(HostViewModel.ActiveQuotaFallbackModelId))
            {
                changed.Add(host.ActiveQuotaFallbackModelId);
            }
        };

        await SendAsync(host, "第一句");
        Assert.Equal(ModelCatalog.ClaudeModels[0], host.ActiveQuotaFallbackModelId);
        Assert.Equal([ModelCatalog.ClaudeModels[0]], changed);

        host.ClearQuotaFallback();
        Assert.Null(host.ActiveQuotaFallbackModelId);
        Assert.Equal([ModelCatalog.ClaudeModels[0], null], changed);

        await SendAsync(host, "手动切回 Codex 后再试");
        Assert.Contains(host.Messages, m => m.Text.Contains("手动切回 Codex 生效。", StringComparison.Ordinal));
        Assert.Equal(2, _codex.Requests.Count);
        Assert.Single(_claude.Requests);
        Assert.False(host.IsBusy);
    }

    [Fact]
    public async Task BothProvidersExhaustedAcrossTurns_ClearsFallbackSoNextRetryCanRecover()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("第一句切到 Claude 成功。"), CliFixtures.Exit());
        _claude.Enqueue(ClaudeQuotaError(), CliFixtures.Exit(1));
        _codex.Enqueue(CliFixtures.CodexResult("额度恢复后重试成功。"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());

        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);

        await SendAsync(host, "第一句");
        Assert.Equal(ModelCatalog.ClaudeModels[0], host.ActiveQuotaFallbackModelId);

        // 第二句 Claude 也耗尽额度：本轮不回弹，但清除切模型状态以便后续重试
        await SendAsync(host, "第二句");
        Assert.Single(_codex.Requests);
        Assert.Equal(2, _claude.Requests.Count);
        Assert.Null(host.ActiveQuotaFallbackModelId);
        Assert.Contains(host.Messages, m => !m.IsPlayer && m.Text.Contains("Codex", StringComparison.Ordinal) && m.Text.Contains("Claude", StringComparison.Ordinal) && m.Text.Contains("额度", StringComparison.Ordinal));
        Assert.False(host.IsBusy);

        // 第三句用户重试：重新尝试首选模型 Codex，恢复后可继续主持
        await SendAsync(host, "第三句重试");
        Assert.Contains(host.Messages, m => m.Text.Contains("额度恢复后重试成功。", StringComparison.Ordinal));
        Assert.Equal(2, _codex.Requests.Count);
        Assert.Equal(2, _claude.Requests.Count);
        Assert.False(host.IsBusy);
    }

    [Fact]
    public async Task BothProvidersExhaustedOnSameTurn_RetrySucceedsWhenEitherProviderRecovers()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(ClaudeQuotaError(), CliFixtures.Exit(1));
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("重试后 Claude 恢复并回复。"), CliFixtures.Exit());

        using var host = await NewHostAsync("codex/gpt-6.2-sol", ModelProvider.CodexNative);

        await SendAsync(host, "第一句两家都没额度");
        Assert.Single(_codex.Requests);
        Assert.Single(_claude.Requests);
        Assert.Null(host.ActiveQuotaFallbackModelId);
        Assert.False(host.IsBusy);

        await SendAsync(host, "稍后重试");
        Assert.Contains(host.Messages, m => m.Text.Contains("重试后 Claude 恢复并回复。", StringComparison.Ordinal));
        Assert.Equal(2, _codex.Requests.Count);
        Assert.Equal(2, _claude.Requests.Count);
        Assert.Equal(ModelCatalog.ClaudeModels[0], host.ActiveQuotaFallbackModelId);
        Assert.False(host.IsBusy);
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
