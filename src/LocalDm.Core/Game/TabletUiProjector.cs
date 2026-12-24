using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Core.Game;

public static class TabletUiProjector
{
    public const string ControlsNote = "可在平板或电脑上操作";

    public static TabletUiProjection Project(
        ScriptPackage package,
        Session session,
        PublicFeedSnapshot feed,
        bool hostBusy,
        bool hostSpeaking,
        IReadOnlyDictionary<string, CheckpointProgress>? checkpointProgress = null)
    {
        if (!string.Equals(feed.SessionId, session.SessionId, StringComparison.Ordinal))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "公开消息不属于本局。");
        }

        var p = PublicSessionProjector.Project(package, session);
        var phase = package.Phases.First(x => x.PhaseId == p.CurrentPhase.PhaseId);

        var currentPhaseIndex = -1;
        for (var i = 0; i < p.PhaseTrack.Count; i++)
        {
            if (string.Equals(p.PhaseTrack[i].PhaseId, p.CurrentPhase.PhaseId, StringComparison.Ordinal))
            {
                currentPhaseIndex = i;
                break;
            }
        }

        var playing = string.Equals(p.State, nameof(SessionState.Playing), StringComparison.Ordinal);

        var startVisible = string.Equals(p.State, nameof(SessionState.Prepared), StringComparison.Ordinal);
        var start = new TabletUiControl
        {
            Kind = TabletUiControlKind.Start,
            Label = "开始这一局",
            Visible = startVisible,
            Enabled = startVisible && !hostBusy,
        };

        var advanceVisible = playing
            && p.CurrentPhase.AllowedActions.Contains(PublicAction.Advance)
            && !phase.IsRevealPhase;
        var advanceLabel = !string.IsNullOrWhiteSpace(p.CurrentPhase.AdvanceLabel)
            ? p.CurrentPhase.AdvanceLabel!
            : "结束本局";
        var remaining = GameEngine.RemainingRequired(phase, checkpointProgress?.Values);
        var advanceEligible = advanceVisible && !hostBusy;
        var advanceEnabled = advanceEligible && remaining == 0;
        var advance = new TabletUiControl
        {
            Kind = TabletUiControlKind.Advance,
            Label = advanceLabel,
            Visible = advanceVisible,
            Enabled = advanceEnabled,
        };

        var revealVisible = playing && phase.IsRevealPhase;
        var revealLabel = !string.IsNullOrWhiteSpace(p.CurrentPhase.RevealLabel)
            ? p.CurrentPhase.RevealLabel!
            : "公开真相";
        var reveal = new TabletUiControl
        {
            Kind = TabletUiControlKind.Reveal,
            Label = revealLabel,
            Visible = revealVisible,
            Enabled = revealVisible && !hostBusy,
        };

        var completeVisible = string.Equals(p.State, nameof(SessionState.Revealed), StringComparison.Ordinal)
            || (string.Equals(p.State, nameof(SessionState.Paused), StringComparison.Ordinal) && p.RevealedTexts is { Count: > 0 });
        var complete = new TabletUiControl
        {
            Kind = TabletUiControlKind.Complete,
            Label = "进入复盘",
            Visible = completeVisible,
            Enabled = completeVisible && !hostBusy,
        };

        var pauseResumeVisible = string.Equals(p.State, nameof(SessionState.Playing), StringComparison.Ordinal)
            || string.Equals(p.State, nameof(SessionState.Paused), StringComparison.Ordinal)
            || string.Equals(p.State, nameof(SessionState.Revealed), StringComparison.Ordinal);
        var pauseResumeLabel = string.Equals(p.State, nameof(SessionState.Paused), StringComparison.Ordinal)
            ? "继续本局"
            : "暂停本局";
        var pauseResume = new TabletUiControl
        {
            Kind = TabletUiControlKind.PauseResume,
            Label = pauseResumeLabel,
            Visible = pauseResumeVisible,
            Enabled = pauseResumeVisible && !hostBusy,
        };

        var revertVisible = playing && currentPhaseIndex > 0;
        var revertPhase = new TabletUiControl
        {
            Kind = TabletUiControlKind.RevertPhase,
            Label = "退回上一环",
            Visible = revertVisible,
            Enabled = revertVisible && !hostBusy,
        };

        var controls = new TabletUiControl[]
        {
            start,
            advance,
            reveal,
            complete,
            pauseResume,
            revertPhase,
        };

        var phases = new List<TabletUiPhaseItem>(p.PhaseTrack.Count);
        for (var i = 0; i < p.PhaseTrack.Count; i++)
        {
            var item = p.PhaseTrack[i];
            var status = i < currentPhaseIndex
                ? TabletUiPhaseStatus.Done
                : i == currentPhaseIndex
                    ? TabletUiPhaseStatus.Current
                    : TabletUiPhaseStatus.Upcoming;

            phases.Add(new TabletUiPhaseItem
            {
                PhaseId = item.PhaseId,
                Title = item.Title,
                Status = status,
            });
        }

        return new TabletUiProjection
        {
            SessionId = session.SessionId,
            Title = p.PublicTitle,
            State = p.State,
            Revision = p.Revision,
            PhaseId = p.CurrentPhase.PhaseId,
            PhaseTitle = p.CurrentPhase.Title,
            PhaseIndex = p.CurrentPhase.Index,
            PhaseCount = p.CurrentPhase.Count,
            Hint = p.CurrentPhase.Hint,
            Phases = phases,
            RemainingCheckpoints = advanceVisible ? remaining : 0,
            RemainingCheckpointLabels = advanceVisible ? GameEngine.RemainingRequiredLabels(phase, checkpointProgress?.Values) : [],
            CanOverrideCheckpointGate = advanceEligible && remaining > 0,
            CanAdvanceNow = advanceEnabled,
            PhaseNewClueGroups = TabletQueries.ResolveCurrentPhaseNewClueGroups(package, p.CurrentPhase.PhaseId),
            Controls = controls,
            ControlsNote = ControlsNote,
            ReleasedMaterialCount = p.ReleasedMaterialIds.Count,
            PreviousPhaseTitle = currentPhaseIndex > 0 && currentPhaseIndex - 1 < package.Phases.Count
                ? package.Phases[currentPhaseIndex - 1].Title
                : null,
            ReviewUnlocked = TruthAccess.IsUnlocked(session),
            RevealedTexts = p.RevealedTexts,
            Messages = feed.Messages,
            NextSequence = feed.NextSequence,
            HostBusy = hostBusy,
            HostSpeaking = hostSpeaking,
            HintTopics = phase.Checkpoints is { Count: > 0 }
                ? Hosting.PhaseHintSelector.AvailableHintTopics(phase, checkpointProgress)
                : [],
            HintTopicStates = phase.Checkpoints is { Count: > 0 }
                ? Hosting.PhaseHintSelector.HintTopicStates(phase, checkpointProgress)
                : [],
        };
    }
}
