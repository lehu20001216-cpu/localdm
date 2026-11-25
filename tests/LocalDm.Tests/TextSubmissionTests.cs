using System.IO;
using LocalDm.App.Input;
using LocalDm.Core.Hosting;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

/// <summary>T050：回车发送、Shift+Enter 换行、发送只一次、状态意图只提案、DPAPI 不落明文。</summary>
public sealed class TextSubmissionTests
{
    [Fact]
    public void Plain_enter_sends_once()
    {
        Assert.True(HostInputController.ShouldSendOnEnterArgs(System.Windows.Input.Key.Enter, composing: false, shift: false));
    }

    [Fact]
    public void Shift_enter_inserts_newline()
    {
        Assert.False(HostInputController.ShouldSendOnEnterArgs(System.Windows.Input.Key.Enter, composing: false, shift: true));
    }

    [Fact]
    public void Ime_composition_never_sends_on_enter()
    {
        Assert.False(HostInputController.ShouldSendOnEnterArgs(System.Windows.Input.Key.Enter, composing: true, shift: false));
    }

    [Fact]
    public void Ime_processed_key_never_sends()
    {
        // WPF 约定：IME 处于活动状态时，KeyDown/KeyUp 的 Key 取值为 Key.ImeProcessed，
        // 而 ImeProcessedKey 给的是原始按键。所以判据必须落在 Key 上。
        Assert.NotEqual(System.Windows.Input.Key.Enter, System.Windows.Input.Key.ImeProcessed);
        Assert.False(HostInputController.ShouldSendOnEnterArgs(System.Windows.Input.Key.ImeProcessed, composing: false, shift: false));
    }

    [Fact]
    public void Other_keys_never_send()
    {
        Assert.False(HostInputController.ShouldSendOnEnterArgs(System.Windows.Input.Key.A, composing: false, shift: false));
    }

    [Fact]
    public void State_intent_is_only_a_proposal()
    {
        var controller = new HostInputController(new HostIntentRouter());

        // 整句说出来才是命令：「请进入下一环节」是在问，不是在下令。
        var intent = controller.ResolveIntent("进入下一环节");

        Assert.Equal(HostIntentKind.ProposeCommand, intent.Kind);
        Assert.NotNull(intent.ProposedAction);
    }

    [Fact]
    public void Normal_question_is_a_public_request()
    {
        var controller = new HostInputController(new HostIntentRouter());

        var intent = controller.ResolveIntent("这间房间有什么线索");

        Assert.Equal(HostIntentKind.PublicQuestion, intent.Kind);
    }

    [Fact]
    public async Task Caller_key_is_never_written_in_plain_text()
    {
        var root = Path.Combine(Path.GetTempPath(), "localdm-secrets-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var settingsPath = Path.Combine(root, "settings.json");
            var store = new SettingsStore(settingsPath, Path.Combine(root, "secrets"));
            const string plainKey = "sk-plain-text-should-never-appear-1234567890";

            var legacyDirectory = Path.Combine(root, "secrets");
            Directory.CreateDirectory(legacyDirectory);
            var legacyFile = Path.Combine(legacyDirectory, "legacy.bin");
            byte[] legacyBytes = [1, 2, 3, 4];
            await File.WriteAllBytesAsync(legacyFile, legacyBytes, TestContext.Current.CancellationToken);
            await File.WriteAllTextAsync(settingsPath, """{"ModelProvider":"Magpie","CallerKeyRef":"legacy.bin","ModelId":"magpie/example"}""", TestContext.Current.CancellationToken);
            await store.RetireLegacyModelSettingsAsync(TestContext.Current.CancellationToken);
            var saved = await File.ReadAllTextAsync(settingsPath, TestContext.Current.CancellationToken);
            Assert.DoesNotContain(plainKey, saved, StringComparison.Ordinal);
            Assert.DoesNotContain("legacy.bin", saved, StringComparison.Ordinal);
            Assert.Equal(legacyBytes, await File.ReadAllBytesAsync(legacyFile, TestContext.Current.CancellationToken));
            Assert.Null(typeof(SettingsStore).GetMethod("SaveCallerKey"));
            Assert.Null(typeof(SettingsStore).GetMethod("LoadCallerKey"));
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }
}
