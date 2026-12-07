using System.Text.Json;
using LocalDm.App.PcUi;

namespace LocalDm.Tests;

public sealed class PcRebuildShellCommandTests
{
    [Fact]
    public void HostAndWindowCommandsHaveExactSchemasAndNoGenericDispatch()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        bool Check(string name, object payload, out PcRequest? request) =>
            guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 3,
                JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid(), epoch, revision = 3, command = name, payload }),
                out request, out _);
        Assert.True(Check("host.send", new { text = "合成输入", modelId = "claude/sonnet-5.5", effort = "low" }, out var send));
        Assert.Equal(PcCommand.HostSend, send!.Command);
        Assert.Equal("合成输入", send.Text);
        Assert.False(Check("host.send", new { text = "合成输入", modelId = "claude/sonnet-5.5", effort = "low", shell = "synthetic" }, out _));
        Assert.False(Check("host.send", new { text = " ", modelId = "claude/sonnet-5.5", effort = "low" }, out _));
        Assert.False(Check("host.send", new { text = "合成输入", modelId = "claude/sonnet-5.5", effort = "low;synthetic" }, out _));
        Assert.True(Check("session.start", new { }, out var start));
        Assert.Equal(PcCommand.SessionStart, start!.Command);
        Assert.False(Check("session.start", new { revision = 99 }, out _));
        Assert.True(Check("session.reveal-submission", new { submissionId = "door-code" }, out var reveal));
        Assert.Equal(PcCommand.SessionRevealSubmission, reveal!.Command);
        Assert.Equal("door-code", reveal.SubmissionId);
        Assert.False(Check("session.reveal-submission", new { submissionId = " " }, out _));
        Assert.False(Check("session.reveal-submission", new { submissionId = "door-code", roleId = "role-a" }, out _));
        Assert.False(Check("file.read", new { path = "synthetic" }, out _));
        Assert.True(Check("window.zoom", new { zoom = 2.0 }, out var zoom));
        Assert.Equal(2.0, zoom!.Zoom);
        Assert.False(Check("window.zoom", new { zoom = 100 }, out _));
        Assert.True(Check("wizard.choose-folder", new { }, out _));
        Assert.False(Check("wizard.choose-folder", new { path = "synthetic" }, out _));
    }

    [Fact]
    public void ProductionEditsAreTypedBoundedAndCannotSupplyExecutablePaths()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        bool Check(string name, object payload, out PcRequest? request) =>
            guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 3,
                JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid(), epoch, revision = 3, command = name, payload }),
                out request, out _);
        Assert.True(Check("wizard.edit", new { operation = "group-kind", row = 0, column = 0, cell = 0, value = "Role" }, out var edit));
        Assert.Equal("group-kind", edit!.Edit!.Operation);
        Assert.False(Check("wizard.edit", new { operation = "group-kind", row = -1, column = 0, cell = 0, value = "Role" }, out _));
        Assert.False(Check("wizard.edit", new { operation = "arbitrary-method", row = 0, column = 0, cell = 0, value = "" }, out _));
        Assert.False(Check("wizard.edit", new { operation = "flow-hint", row = 0, column = 0, cell = 0, value = new string('a', 8193) }, out _));
        Assert.True(Check("tablet.edit", new { operation = "grant", row = 0, column = 0, desired = true }, out var grant));
        Assert.True(grant!.TabletEdit!.Desired);
        Assert.True(Check("tablet.edit", new { operation = "clear-admins", row = 0, column = 0, desired = false }, out var clearAdmins));
        Assert.Equal("clear-admins", clearAdmins!.TabletEdit!.Operation);
        Assert.True(Check("tablet.edit", new { operation = "device-admin", row = 0, column = 0, desired = true }, out var deviceAdmin));
        Assert.Equal("device-admin", deviceAdmin!.TabletEdit!.Operation);
        Assert.False(Check("tablet.edit", new { operation = "grant", row = 0, column = 0, desired = "true" }, out _));
        Assert.True(Check("tablet.floor-next", new { }, out var floorNext));
        Assert.Equal("TabletFloorNext", floorNext!.Command.ToString());
        Assert.False(Check("tablet.floor-next", new { roleName = "二号位" }, out _));
        Assert.True(Check("tablet.floor-select", new { roleName = "二号位" }, out var floorSelect));
        Assert.Equal("二号位", floorSelect!.Text);
        Assert.False(Check("tablet.floor-select", new { roleName = " " }, out _));
        Assert.False(Check("tablet.floor-select", new { roleName = "二号位", row = 1 }, out _));
        Assert.False(Check("settings.pick-ocr", new { path = "synthetic.exe" }, out _));
        Assert.True(Check("settings.pick-ocr", new { }, out _));
        Assert.True(Check("settings.refresh-microphones", new { }, out var refreshMic));
        Assert.Equal(PcCommand.SettingsRefreshMicrophones, refreshMic!.Command);
        Assert.False(Check("settings.refresh-microphones", new { extra = true }, out _));
        Assert.True(Check("settings.toggle-mic-test", new { device = "USB Mic" }, out var micTest));
        Assert.Equal(PcCommand.SettingsToggleMicTest, micTest!.Command);
        Assert.Equal("USB Mic", micTest.Text);
        Assert.False(Check("settings.toggle-mic-test", new { device = " " }, out _));
        Assert.False(Check("settings.toggle-mic-test", new { }, out _));
        Assert.True(Check("settings.save", new
        {
            modelId = "claude/sonnet-5.5",
            voiceId = "zh-CN-XiaoxiaoNeural",
            autoRead = true,
            lightTheme = false,
            zoom = 1.0,
            contextTokens = 32768,
            chatWidth = "Wide",
            dictationMode = "PushToTalk",
            dictationVadSilenceMs = 1200,
            dictationDevice = "USB Mic"
        }, out var saveDictation));
        Assert.Equal("PushToTalk", saveDictation!.Settings!.DictationMode);
        Assert.Equal(1200, saveDictation.Settings.DictationVadSilenceMs);
        Assert.Equal("USB Mic", saveDictation.Settings.DictationDevice);
        Assert.False(Check("settings.save", new
        {
            modelId = "claude/sonnet-5.5",
            voiceId = "zh-CN-XiaoxiaoNeural",
            autoRead = true,
            lightTheme = false,
            zoom = 1.0,
            contextTokens = 32768,
            dictationMode = "Unknown"
        }, out _));
        Assert.False(Check("settings.save", new
        {
            modelId = "claude/sonnet-5.5",
            voiceId = "zh-CN-XiaoxiaoNeural",
            autoRead = true,
            lightTheme = false,
            zoom = 1.0,
            contextTokens = 32768,
            dictationVadSilenceMs = 200
        }, out _));
        Assert.True(Check("host.send", new { text = "合成输入", modelId = "claude/sonnet-5.5", effort = "default" }, out _));
        Assert.True(Check("session.revert", new { }, out var revertReq));
        Assert.Equal(PcCommand.SessionRevert, revertReq!.Command);
        Assert.False(Check("session.revert", new { extra = true }, out _));
        Assert.True(Check("settings.theme", new { lightTheme = true }, out var themeReq));
        Assert.Equal(PcCommand.SettingsTheme, themeReq!.Command);
        Assert.True(themeReq.LightTheme);
        Assert.False(Check("settings.theme", new { }, out _));
    }

}
