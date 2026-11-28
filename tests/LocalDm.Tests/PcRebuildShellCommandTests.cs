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
        Assert.False(Check("tablet.edit", new { operation = "grant", row = 0, column = 0, desired = "true" }, out _));
        Assert.False(Check("settings.pick-ocr", new { path = "synthetic.exe" }, out _));
        Assert.True(Check("settings.pick-ocr", new { }, out _));
        Assert.True(Check("host.send", new { text = "合成输入", modelId = "claude/sonnet-5.5", effort = "default" }, out _));
    }

}
