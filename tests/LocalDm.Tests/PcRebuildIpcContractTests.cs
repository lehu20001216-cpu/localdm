using System.Text.Json;
using LocalDm.App.PcUi;

namespace LocalDm.Tests;

public sealed class PcRebuildIpcContractTests
{
    private const string Origin = "https://paletale.local/index.html";
    private static string Request(Guid id, Guid epoch, long revision, string command = "library.list", string payload = "{}") =>
        $$"""{"version":1,"requestId":"{{id:D}}","epoch":"{{epoch:D}}","revision":{{revision}},"command":"{{command}}","payload":{{payload}}}""";

    [Fact]
    public void Voice_wizard_requires_explicit_consent_and_no_client_voice_id()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        bool Accept(string payload, string command = "settings.enroll") =>
            guard.TryAccept(Origin, Origin, 1, Request(Guid.NewGuid(), epoch, 1, command, payload), out _, out _);
        Assert.False(Accept("{}"));
        Assert.False(Accept("""{"consent":false}"""));
        Assert.False(Accept("""{"consent":true,"path":"local"}"""));
        Assert.True(Accept("""{"consent":true}"""));
        Assert.False(Accept("""{"voice_id":"not-owned"}""", "settings.delete-enrollment"));
        Assert.True(Accept("{}", "settings.delete-enrollment"));
        Assert.True(Accept("""{"text":"default"}""", "settings.experience"));
        Assert.True(Accept("""{"text":"{}"}""", "settings.export-experience"));
        Assert.False(Accept("""{"text":"{}","path":"local"}""", "settings.export-experience"));
        Assert.False(Accept("""{"text":"{}","extra":"unknown"}""", "settings.experience"));
        Assert.False(Accept("""{"text":null}""", "settings.experience"));
    }

    [Fact]
    public void I15_TypedIpcRejectsInvalidCommandsParametersReplayAndStaleSessionResponses()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        var id = Guid.NewGuid();
        var valid = Request(id, epoch, 7);
        Assert.True(guard.TryAccept(Origin, Origin, 7, valid, out var request, out _));
        Assert.Equal(PcCommand.LibraryList, request!.Command);
        Assert.False(guard.TryAccept(Origin, Origin, 7, valid, out _, out _));
        Assert.False(guard.TryAccept(Origin, Origin, 8, Request(Guid.NewGuid(), epoch, 7), out _, out _));
        Assert.False(guard.TryAccept(Origin, Origin, 7, Request(Guid.NewGuid(), Guid.NewGuid(), 7), out _, out _));
        Assert.False(guard.TryAccept(Origin, Origin, 7, Request(Guid.NewGuid(), epoch, 7, "shell.exec"), out _, out _));
        Assert.False(guard.TryAccept(Origin, Origin, 7, Request(Guid.NewGuid(), epoch, 7, payload: """{"path":"synthetic"}"""), out _, out _));
        Assert.False(guard.TryAccept(Origin, Origin, 7, valid.Replace("\"version\":1", "\"version\":1,\"version\":1"), out _, out _));
        Assert.False(guard.TryAccept(Origin, Origin, 7, new string('x', 65537), out _, out _));
        Assert.True(guard.TryAccept(Origin, Origin, 7, Request(Guid.NewGuid(), epoch, 7, "library.preview",
            """{"packageId":"synthetic","packageVersion":"1","identity":"synthetic-hash"}"""), out var preview, out _));
        Assert.Equal("synthetic", preview!.Package!.PackageId);
    }

    [Theory]
    [InlineData("host.toggle-bgm", PcCommand.HostToggleBgm)]
    [InlineData("host.toggle-bgm-play", PcCommand.HostToggleBgmPlay)]
    [InlineData("host.replay-script", PcCommand.HostReplayScript)]
    [InlineData("host.skip-script", PcCommand.HostSkipScript)]
    [InlineData("host.export-log", PcCommand.HostExportLog)]
    [InlineData("settings.check-updates", PcCommand.SettingsCheckUpdates)]
    [InlineData("settings.cancel-update-check", PcCommand.SettingsCancelUpdateCheck)]
    public void Scripted_performance_controls_use_the_empty_payload_contract(string command, PcCommand expected)
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);

        Assert.True(guard.TryAccept(Origin, Origin, 0, Request(Guid.NewGuid(), epoch, 0, command), out var parsed, out _));
        Assert.Equal(expected, parsed!.Command);
    }

    [Fact]
    public void Bgm_select_and_volume_commands_validate_payloads_and_reject_out_of_range()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);

        Assert.True(guard.TryAccept(Origin, Origin, 0,
            Request(Guid.NewGuid(), epoch, 0, "host.select-bgm", """{"trackId":"bgm-1-continue"}"""),
            out var selectReq, out _));
        Assert.Equal(PcCommand.HostSelectBgm, selectReq!.Command);
        Assert.Equal("bgm-1-continue", selectReq.Text);

        Assert.True(guard.TryAccept(Origin, Origin, 0,
            Request(Guid.NewGuid(), epoch, 0, "host.set-bgm-volume", """{"volume":65}"""),
            out var volReq, out _));
        Assert.Equal(PcCommand.HostSetBgmVolume, volReq!.Command);
        Assert.Equal(65, volReq.BgmVolume);

        Assert.False(guard.TryAccept(Origin, Origin, 0,
            Request(Guid.NewGuid(), epoch, 0, "host.set-bgm-volume", """{"volume":101}"""),
            out _, out _));
    }

    [Fact]
    public void Countdown_reduce_command_validates_minutes_and_defaults_to_five()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);

        Assert.True(guard.TryAccept(Origin, Origin, 0,
            Request(Guid.NewGuid(), epoch, 0, "host.countdown-reduce", "{}"),
            out var defaultReq, out _));
        Assert.Equal(PcCommand.HostCountdownReduce, defaultReq!.Command);
        Assert.Equal(5, defaultReq.CountdownMinutes);

        Assert.True(guard.TryAccept(Origin, Origin, 0,
            Request(Guid.NewGuid(), epoch, 0, "host.countdown-reduce", """{"minutes":5}"""),
            out var explicitReq, out _));
        Assert.Equal(PcCommand.HostCountdownReduce, explicitReq!.Command);
        Assert.Equal(5, explicitReq.CountdownMinutes);

        Assert.False(guard.TryAccept(Origin, Origin, 0,
            Request(Guid.NewGuid(), epoch, 0, "host.countdown-reduce", """{"minutes":0}"""),
            out _, out _));
        Assert.False(guard.TryAccept(Origin, Origin, 0,
            Request(Guid.NewGuid(), epoch, 0, "host.countdown-reduce", """{"minutes":61}"""),
            out _, out _));
        Assert.False(guard.TryAccept(Origin, Origin, 0,
            Request(Guid.NewGuid(), epoch, 0, "host.countdown-reduce", """{"minutes":5,"extra":1}"""),
            out _, out _));
    }

    [Fact]
    public void FormatBgmDisplayName_extracts_clean_title_and_hides_internal_ids()
    {
        Assert.Equal(
            "暗流涌动",
            LocalDm.App.ViewModels.HostViewModel.FormatBgmDisplayName(
                new LocalDm.Core.Domain.PhaseAudioCue("bgm-1-continue", "bgm", "audio/bgm-01-暗流涌动.mp3")));
        Assert.Equal(
            "第一幕 · 配乐",
            LocalDm.App.ViewModels.HostViewModel.FormatBgmDisplayName(
                new LocalDm.Core.Domain.PhaseAudioCue("bgm-1-continue", "bgm", "bgm-1-continue.mp3"),
                "第一幕"));
    }

    [Fact]
    public void ReplayCapacityRotatesWithoutAcceptingOldEpochOrRevision()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        var first = Request(Guid.NewGuid(), epoch, 7);
        Assert.True(guard.TryAccept(Origin, Origin, 7, first, out _, out _));
        for (var i = 1; i < PcIpcGuard.ReplayCapacity; i++)
            Assert.True(guard.TryAccept(Origin, Origin, 7, Request(Guid.NewGuid(), epoch, 7), out _, out _));
        Assert.True(guard.NeedsEpochRotation);
        Assert.False(guard.TryAccept(Origin, Origin, 7, first, out _, out _));
        var nextEpoch = Guid.NewGuid();
        var next = new PcIpcGuard(nextEpoch);
        Assert.False(next.TryAccept(Origin, Origin, 7, first, out _, out _));
        Assert.False(next.TryAccept(Origin, Origin, 8, Request(Guid.NewGuid(), nextEpoch, 7), out _, out _));
        var fresh = Request(Guid.NewGuid(), nextEpoch, 8);
        Assert.True(next.TryAccept(Origin, Origin, 8, fresh, out _, out _));
        Assert.False(next.TryAccept(Origin, Origin, 8, fresh, out _, out _));
        Assert.False(next.NeedsEpochRotation);
    }

    [Theory]
    [InlineData("https://paletale.local.evil/index.html", Origin)]
    [InlineData(Origin, "https://paletale.local/other.html")]
    [InlineData("https://paletale.local/index.html?x=1", Origin)]
    [InlineData("http://paletale.local/index.html", Origin)]
    [InlineData("file:///synthetic/index.html", Origin)]
    public void UntrustedDocumentsCannotReachCommandParsing(string sender, string top)
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        Assert.False(guard.TryAccept(sender, top, 0, Request(Guid.NewGuid(), epoch, 0), out _, out var error));
        Assert.Equal("origin-denied", error);
    }
}
