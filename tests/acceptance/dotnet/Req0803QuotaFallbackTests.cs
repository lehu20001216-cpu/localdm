using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tests.ModelGateways;

namespace LocalDm.Acceptance.Tests;

// REQ-0803：模型额度用完时自动换到另一家接着回话，并在公屏说明。真的走命令行网关，只把进程换成假的。
public sealed class Req0803QuotaFallbackTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-req0803-" + Guid.NewGuid().ToString("N"));
    private readonly FakeCliRunner _claude = new();
    private readonly FakeCliRunner _codex = new();

    public Req0803QuotaFallbackTests() => Directory.CreateDirectory(_root);
    public void Dispose() { try { Directory.Delete(_root, true); } catch (IOException) { } }

    private static CliProcessEvent CodexError(string message) => new(StdoutLine: $$"""{"type":"error","message":"{{message}}"}""");

    private async Task<HostViewModel> NewHostAsync()
    {
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var gateway = new CompositeModelGateway(new ClaudeCliGateway(_claude, CliFixtures.Resolver), new CodexCliGateway(_codex, CliFixtures.Resolver));
        var settings = ToolSettings.Default with { ModelId = "codex/gpt-6.2-sol", ModelProvider = nameof(ModelProvider.CodexNative), AutoRead = false, TabletMentionOnly = false };
        var host = new HostViewModel(new HostDirector(gateway, new SilentTts()), () => settings, new HostIntentRouter(), new CommandDispatcher(store), store, new SilentTts());
        await host.LoadPackageAsync(LocalDm.Tests.SyntheticPackage.Create());
        return host;
    }

    private static async Task SendAsync(HostViewModel host, string text)
    {
        host.InputText = text;
        await host.SendAsync();
    }

    [Fact]
    public async Task REQ0803_额度用完自动换另一家并说明_下一句不再撞墙()
    {
        _codex.Enqueue(CodexError("You have hit your usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(CliFixtures.ClaudeResult("我在，接着来。"), CliFixtures.Exit());
        _claude.Enqueue(CliFixtures.ClaudeResult("第二句也在。"), CliFixtures.Exit());
        using var host = await NewHostAsync();

        await SendAsync(host, "还在吗");
        Assert.Contains(host.Messages, m => m.Text.Contains("我在，接着来。", StringComparison.Ordinal));
        Assert.Contains(host.Messages, m => !m.IsPlayer && m.Text.Contains("额度", StringComparison.Ordinal) && m.Text.Contains("Claude", StringComparison.Ordinal));
        Assert.Single(host.Messages, m => m.IsPlayer);

        await SendAsync(host, "那继续");
        Assert.Contains(host.Messages, m => m.Text.Contains("第二句也在。", StringComparison.Ordinal));
        Assert.Single(_codex.Requests);
        Assert.Single(host.Messages, m => !m.IsPlayer && m.Text.Contains("额度", StringComparison.Ordinal));
    }

    [Fact]
    public async Task REQ0803_两家都没额度就停下说明_不来回试()
    {
        _codex.Enqueue(CodexError("usage limit"), CliFixtures.Exit(1));
        _claude.Enqueue(new CliProcessEvent(StdoutLine: """{"type":"result","subtype":"error","is_error":true,"result":"usage limit reached"}"""), CliFixtures.Exit(1));
        using var host = await NewHostAsync();
        await SendAsync(host, "还在吗");
        Assert.Single(_codex.Requests);
        Assert.Single(_claude.Requests);
        Assert.False(host.IsBusy);
        Assert.Contains(host.Messages, m => !m.IsPlayer && m.Text.Contains("额度", StringComparison.Ordinal));
    }

    [Fact]
    public async Task REQ0803_不是额度问题不换模型()
    {
        _codex.Enqueue(CodexError("network unreachable"), CliFixtures.Exit(1));
        using var host = await NewHostAsync();
        await SendAsync(host, "还在吗");
        Assert.Empty(_claude.Requests);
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
