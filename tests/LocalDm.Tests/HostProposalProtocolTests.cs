using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class HostProposalProtocolTests
{
    [Fact]
    public void Extracts_each_standalone_proposal_and_removes_its_line()
    {
        var cases = new (string Tag, HostProposalKind Kind, string? MaterialId, int? Minutes)[]
        {
            ("〔提议：回到上一环节〕", HostProposalKind.RevertPhase, null, null),
            ("〔提议：推进环节〕", HostProposalKind.AdvancePhase, null, null),
            ("〔提议：倒计时|分钟=12〕", HostProposalKind.StartCountdown, null, 12),
        };

        foreach (var (tag, kind, materialId, minutes) in cases)
        {
            var result = HostProposal.Extract("这是一句正常回复。\r\n  " + tag + "  \r\n");

            Assert.Equal("这是一句正常回复。", result.Text);
            Assert.Equal(kind, result.Proposal?.Kind);
            Assert.Equal(materialId, result.Proposal?.MaterialId);
            Assert.Equal(minutes, result.Proposal?.Minutes);
        }
    }


    [Fact]
    public void Legacy_vote_proposal_is_stripped_and_never_actionable()
    {
        var result = HostProposal.Extract("正文\n〔提议：重新录入票数〕");
        Assert.Equal("正文", result.Text);
        Assert.Null(result.Proposal);
    }
    [Fact]
    public void Inline_proposal_text_remains_normal_reply_text()
    {
        const string reply = "要不要〔提议：推进环节〕呢？";

        var result = HostProposal.Extract(reply);

        Assert.Null(result.Proposal);
        Assert.Equal(reply, result.Text);
    }


    [Fact]
    public void Proposal_marker_with_trailing_text_is_not_a_standalone_tag()
    {
        const string reply = "〔提议：推进环节〕还有普通回复文字";

        var result = HostProposal.Extract(reply);

        Assert.Null(result.Proposal);
        Assert.Equal(reply, result.Text);
    }


    [Fact]
    public void Countdown_parser_accepts_both_limits()
    {
        Assert.Equal(1, HostProposal.Extract("〔提议：倒计时|分钟=1〕").Proposal?.Minutes);
        Assert.Equal(120, HostProposal.Extract("〔提议：倒计时|分钟=120〕").Proposal?.Minutes);
    }

    [Theory]
    [InlineData("〔提议：发放材料|id=〕")]
    [InlineData("〔提议：发放材料|id=two words〕")]
    [InlineData("〔提议：发放材料|id=a|b〕")]
    [InlineData("〔提议：倒计时|分钟=0〕")]
    [InlineData("〔提议：倒计时|分钟=-5〕")]
    [InlineData("〔提议：倒计时|分钟=999〕")]
    [InlineData("〔提议：倒计时|分钟=5")]
    [InlineData("〔提议：倒计时|分钟=")]
    [InlineData("〔提议：未知动作〕")]
    public void Invalid_proposal_line_is_silently_discarded(string tag)
    {
        var result = HostProposal.Extract("正常回复。\n" + tag);

        Assert.Null(result.Proposal);
        Assert.Equal("正常回复。", result.Text);
    }

    [Fact]
    public async Task Leading_proposal_tag_is_not_read_aloud()
    {
        using var fixture = await CreateHostAsync(autoRead: true);
        var host = fixture.Host;
        await host.LoadDemoAsync();
        await ExecuteAndWaitAsync(host, GameCommandType.Start);
        fixture.Tts.SpokenTexts.Clear();

        fixture.Gateway.NextReply = "〔提议：倒计时|分钟=1〕\n已开始计时。";
        await SendAndWaitAsync(host, "开始一分钟倒计时");

        Assert.Equal(["已开始计时。"], fixture.Tts.SpokenTexts);
        Assert.True(host.HasPendingCorrection);
    }

    [Fact]
    public async Task Partial_trailing_proposal_line_is_not_shown_during_streaming()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await host.LoadDemoAsync();
        var continueStream = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.Gateway.Deltas = ["正常回复。\n〔提", "议：倒计时|分钟=5〕"];
        fixture.Gateway.ContinueAfterFirstDelta = continueStream;

        host.InputText = "请考虑计时";
        var sending = host.SendAsync();
        await WaitUntilAsync(() => host.Messages.Any(message => message.IsModelReply && message.Text.Contains("正常回复。", StringComparison.Ordinal)));

        var streamingReply = host.Messages.Last(message => message.IsModelReply);
        Assert.Equal("正常回复。", streamingReply.Text);

        continueStream.SetResult();
        await sending;
        await WaitUntilAsync(() => !host.IsBusy);

        var finalReply = host.Messages.Last(message => message.IsModelReply);
        Assert.Equal("正常回复。", finalReply.Text);
        Assert.True(host.HasPendingCorrection);
    }

    [Fact]
    public async Task Standalone_proposal_tag_is_hidden_and_waits_for_confirmation()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await host.LoadDemoAsync();
        await ExecuteAndWaitAsync(host, GameCommandType.Start);

        var revision = host.Session.Revision;
        fixture.Gateway.NextReply = "已记下。\n〔提议：推进环节〕";
        await SendAndWaitAsync(host, "请推进到下一环节");

        var reply = host.Messages.Last(message => message.Author == ChatAuthor.Host && message.IsModelReply);
        Assert.Equal("已记下。", reply.Text);
        Assert.True(host.HasPendingCorrection);
        Assert.True(host.ConfirmCorrectionCommand.CanExecute(null));
        Assert.Equal(revision, host.Session.Revision);

        host.ConfirmCorrectionCommand.Execute(null);
        await WaitUntilAsync(() => host.Session.Session!.CurrentPhaseId == "d-searchp");
        await WaitUntilAsync(() => !host.IsBusy);

        Assert.False(host.HasPendingCorrection);
        Assert.Equal("d-searchp", host.Session.Session!.CurrentPhaseId);
        Assert.NotEqual(revision, host.Session.Revision);
    }

    [Theory]
    [InlineData("bgm", "Cruel Night")]
    [InlineData("spoiler", "这一环的音频")]
    public async Task Audio_proposal_shows_a_readable_name_and_never_the_cue_id(string kind, string shown)
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        var package = SyntheticPackage.Create();
        var phase = package.Phases[0] with { AudioCues = [new PhaseAudioCue("cue-x-1", kind, "audio/01-Cruel Night.mp3")] };
        await host.LoadPackageAsync(package with { Phases = [phase, .. package.Phases.Skip(1)] });
        await ExecuteAndWaitAsync(host, GameCommandType.Start);

        fixture.Gateway.NextReply = "放一段音乐。\n〔提议：播音频|id=cue-x-1〕";
        await SendAndWaitAsync(host, "可以放音乐了");

        Assert.Equal($"DM 提议：播放「{shown}」。", host.PendingCorrectionText);
    }

    [Fact]
    public async Task Advance_proposal_stays_confirmable_when_required_checkpoint_is_unsolved()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        var package = SyntheticPackage.Create();
        var gated = package.Phases[0] with
        {
            Checkpoints = [new PhaseCheckpoint("cp-1", "目标", "轻提示", RequiredToAdvance: true)],
        };
        await host.LoadPackageAsync(package with { Phases = [gated, .. package.Phases.Skip(1)] });
        await ExecuteAndWaitAsync(host, GameCommandType.Start);
        await WaitUntilAsync(() => host.Session.CanOverrideCheckpointGate);

        fixture.Gateway.NextReply = "可以进入下一环节了。\n〔提议：推进环节〕";
        await SendAndWaitAsync(host, "我们聊完了");

        Assert.True(host.HasPendingCorrection);
        Assert.Equal(gated.PhaseId, host.Session.Session!.CurrentPhaseId);
        Assert.True(host.ConfirmCorrectionCommand.CanExecute(null));
        Assert.Contains("必过卡点", host.PendingCorrectionText, StringComparison.Ordinal);

        host.ConfirmCorrectionCommand.Execute(null);
        await WaitUntilAsync(() => host.Session.Session!.CurrentPhaseId == package.Phases[1].PhaseId);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.False(host.HasPendingCorrection);
    }

    [Fact]
    public async Task Unknown_material_id_is_discarded_without_changing_the_session()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await ReachSearchPhaseAsync(host);
        var revision = host.Session.Revision;
        var pendingBefore = host.Session.ReleasedMaterials.ToArray();

        fixture.Gateway.NextReply = "可以发材料。\n〔提议：发放材料|id=not-in-this-session〕";
        await SendAndWaitAsync(host, "请发放材料");

        Assert.False(host.HasPendingCorrection);
        Assert.Equal(revision, host.Session.Revision);
        Assert.Equal(pendingBefore, host.Session.ReleasedMaterials);
    }

    [Fact]
    public async Task Legacy_release_marker_is_hidden_and_never_actionable()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await ReachSearchPhaseAsync(host);
        var revision = host.Session.Revision;

        fixture.Gateway.NextReply = "现在发放第二份。\n〔提议：发放材料|id=线索包二〕";
        await SendAndWaitAsync(host, "请发放第二份材料");

        Assert.False(host.HasPendingCorrection);
        Assert.Equal(revision, host.Session.Revision);
        Assert.Contains("线索包二", host.Session.ReleasedMaterials);
        Assert.DoesNotContain(host.Messages, message => message.Text.Contains("〔提议：", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Previously_released_material_cannot_be_proposed_in_a_later_phase()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await ReachSearchPhaseAsync(host);
        await ExecuteAndWaitAsync(host, GameCommandType.Advance);
        var revision = host.Session.Revision;

        fixture.Gateway.NextReply = "再发一次。\n〔提议：发放材料|id=线索包一〕";
        await SendAndWaitAsync(host, "请发放第一份材料");

        Assert.False(host.HasPendingCorrection);
        Assert.Equal(revision, host.Session.Revision);
        Assert.Equal("讨论", host.Session.PhaseTitle);
    }

    [Fact]
    public async Task Revert_proposal_is_rejected_after_reveal()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await ReachRevealStateAsync(host);
        var phaseId = host.Session.Session!.CurrentPhaseId;
        var revision = host.Session.Revision;

        fixture.Gateway.NextReply = "刚才推进早了。\n〔提议：回到上一环节〕";
        await SendAndWaitAsync(host, "刚才按钮点错了");

        Assert.False(host.HasPendingCorrection);
        Assert.False(host.ConfirmCorrectionCommand.CanExecute(null));
        Assert.Equal(phaseId, host.Session.Session!.CurrentPhaseId);
        Assert.Equal("Revealed", host.Session.SessionStateText);
        Assert.Equal(revision, host.Session.Revision);
    }

    [Fact]
    public async Task Pending_proposal_expires_when_session_revision_changes()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await host.LoadDemoAsync();
        await ExecuteAndWaitAsync(host, GameCommandType.Start);

        fixture.Gateway.NextReply = "可以继续。\n〔提议：推进环节〕";
        await SendAndWaitAsync(host, "请推进环节");
        Assert.True(host.HasPendingCorrection);
        var phaseId = host.Session.Session!.CurrentPhaseId;
        var revision = host.Session.Revision;

        await ExecuteAndWaitAsync(host, GameCommandType.Pause);
        Assert.NotEqual(revision, host.Session.Revision);
        Assert.False(host.HasPendingCorrection);
        Assert.False(host.ConfirmCorrectionCommand.CanExecute(null));
        Assert.Equal(phaseId, host.Session.Session!.CurrentPhaseId);
        Assert.Equal("Paused", host.Session.SessionStateText);
    }

    [Fact]
    public async Task Countdown_starts_only_after_confirmation_and_does_not_change_revision()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await host.LoadDemoAsync();
        await ExecuteAndWaitAsync(host, GameCommandType.Start);
        var revision = host.Session.Revision;

        fixture.Gateway.NextReply = "开始计时。\n〔提议：倒计时|分钟=5〕";
        await SendAndWaitAsync(host, "开始五分钟倒计时");

        Assert.True(host.HasPendingCorrection);
        Assert.Equal(string.Empty, host.CountdownStatus);
        Assert.Equal(revision, host.Session.Revision);

        host.ConfirmCorrectionCommand.Execute(null);

        Assert.Contains("05:00", host.CountdownStatus, StringComparison.Ordinal);
        Assert.Equal(revision, host.Session.Revision);
        Assert.False(host.IsBusy);
    }

    [Fact]
    public async Task Countdown_is_cleared_when_reopening_the_session()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await host.LoadDemoAsync();
        await ExecuteAndWaitAsync(host, GameCommandType.Start);
        await StartCountdownAsync(host, fixture);

        await host.LoadPackageAsync(host.Session.Package!);

        Assert.False(host.IsCountdownActive);
        Assert.Equal(string.Empty, host.CountdownStatus);
    }

    [Fact]
    public async Task Countdown_is_cleared_when_switching_to_another_script()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await host.LoadDemoAsync();
        await ExecuteAndWaitAsync(host, GameCommandType.Start);
        await StartCountdownAsync(host, fixture);
        var otherPackage = LocalDm.App.Demo.DemoPackage.Create() with
        {
            PackageId = "other-script",
            Title = "另一份合成剧本",
        };

        await host.LoadPackageAsync(otherPackage);

        Assert.Equal("other-script", host.Session.Package?.PackageId);
        Assert.False(host.IsCountdownActive);
        Assert.Equal(string.Empty, host.CountdownStatus);
    }

    [Fact]
    public async Task Countdown_is_cleared_when_ending_and_archiving_the_session()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await host.LoadDemoAsync();
        await ExecuteAndWaitAsync(host, GameCommandType.Start);
        await StartCountdownAsync(host, fixture);

        await host.EndSessionAsync();

        Assert.False(host.IsCountdownActive);
        Assert.Equal(string.Empty, host.CountdownStatus);
    }

    [Fact]
    public async Task Invalid_proposal_only_reply_is_not_published_or_remembered()
    {
        using var fixture = await CreateHostAsync();
        var host = fixture.Host;
        await host.LoadDemoAsync();
        await ExecuteAndWaitAsync(host, GameCommandType.Start);
        var sessionId = host.Session.Session!.SessionId;
        var turnsBefore = (await fixture.LoadConversationAsync(sessionId))?.Turns.ToArray() ?? [];
        fixture.Gateway.NextReply = "〔提议：未知动作〕";

        await SendAndWaitAsync(host, "请执行未知动作");

        Assert.DoesNotContain(host.Messages, message => message.IsModelReply && message.Text == "好的，请在电脑上确认。");
        Assert.False(await fixture.HasPublicMessageAsync(sessionId, "好的，请在电脑上确认。"));
        var turnsAfter = (await fixture.LoadConversationAsync(sessionId))?.Turns.ToArray() ?? [];
        Assert.Equal(turnsBefore.Select(turn => (turn.Role, turn.Content)), turnsAfter.Select(turn => (turn.Role, turn.Content)));
        Assert.DoesNotContain(turnsAfter, turn => turn.Content == "好的，请在电脑上确认。");
    }

    private static async Task StartCountdownAsync(HostViewModel host, HostFixture fixture)
    {
        fixture.Gateway.NextReply = "开始计时。\n〔提议：倒计时|分钟=5〕";
        await SendAndWaitAsync(host, "开始五分钟倒计时");
        host.ConfirmCorrectionCommand.Execute(null);
        Assert.Contains("05:00", host.CountdownStatus, StringComparison.Ordinal);
    }

    private static async Task ReachSearchPhaseAsync(HostViewModel host)
    {
        await host.LoadDemoAsync();
        await ExecuteAndWaitAsync(host, GameCommandType.Start);
        await ExecuteAndWaitAsync(host, GameCommandType.Advance);
    }

    private static async Task ReachRevealStateAsync(HostViewModel host)
    {
        await ReachSearchPhaseAsync(host);
        await ExecuteAndWaitAsync(host, GameCommandType.Advance);
        await ExecuteAndWaitAsync(host, GameCommandType.Advance);
        await ExecuteAndWaitAsync(host, GameCommandType.Advance);
        await ExecuteAndWaitAsync(host, GameCommandType.Reveal);
    }

    private static async Task<HostFixture> CreateHostAsync(bool autoRead = false)
    {
        var root = Path.Combine(Path.GetTempPath(), "LocalDm.HostProposalTests." + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var store = new SessionStore(Path.Combine(root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = autoRead };
        var gateway = new ProposalGateway();
        var tts = new SilentTts();
        var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        return new HostFixture(root, host, store, gateway, tts);
    }

    private static async Task ExecuteAndWaitAsync(
        HostViewModel host,
        GameCommandType type)
    {
        await host.Session.ExecuteAsync(type);
        await WaitUntilAsync(() => !host.IsBusy);
    }

    private static async Task SendAndWaitAsync(HostViewModel host, string text)
    {
        host.InputText = text;
        await host.SendAsync();
        await WaitUntilAsync(() => !host.IsBusy);
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 100 && !condition(); i++)
        {
            await Task.Delay(20, TestContext.Current.CancellationToken);
        }

        Assert.True(condition(), "等待主持台回合结束超时。");
    }

    private sealed class HostFixture(string root, HostViewModel host, SessionStore store, ProposalGateway gateway, SilentTts tts) : IDisposable
    {
        public HostViewModel Host { get; } = host;
        public ProposalGateway Gateway { get; } = gateway;
        public SilentTts Tts { get; } = tts;

        public async Task<bool> HasPublicMessageAsync(string sessionId, string text)
        {
            var messages = await store.ReadPublicMessagesAsync(sessionId, 0, 500, CancellationToken.None);
            return messages.Any(message => message.Text == text);
        }

        public Task<DmConversationSnapshot?> LoadConversationAsync(string sessionId) =>
            store.LoadDmConversationAsync(sessionId, CancellationToken.None);

        public void Dispose()
        {
            Host.Dispose();
            store.Dispose();
            Directory.Delete(root, recursive: true);
        }
    }

    private sealed class ProposalGateway : IMagpieGateway
    {
        public IReadOnlyList<string>? Deltas { get; set; }

        public TaskCompletionSource? ContinueAfterFirstDelta { get; set; }

        public string NextReply { get; set; } = "这是测试用的公开主持文字。";

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            if (Deltas is not { } deltas)
            {
                var reply = NextReply;
                NextReply = "这是测试用的公开主持文字。";
                yield return new MagpieStreamChunk(reply);
                yield break;
            }

            Deltas = null;
            for (var i = 0; i < deltas.Count; i++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                yield return new MagpieStreamChunk(deltas[i]);
                if (i == 0 && ContinueAfterFirstDelta is { } gate)
                {
                    await gate.Task.WaitAsync(cancellationToken);
                }
            }
        }

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            var reply = NextReply;
            NextReply = "这是测试用的公开主持文字。";
            return Task.FromResult(reply);
        }
    }

    private sealed class SilentTts : ITtsService
    {
        public bool IsSpeaking => false;
        public List<string> SpokenTexts { get; } = [];

        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];

        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) { SpokenTexts.Add(item.SafeText); return Task.CompletedTask; }

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;

        public void Stop()
        {
        }
    }
}
