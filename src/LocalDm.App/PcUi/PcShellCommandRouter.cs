using System.Windows;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.NativeCli;
using Microsoft.Win32;

namespace LocalDm.App.PcUi;

public sealed record PcAction(string Command, string Label, bool Enabled);
public sealed record PcPhaseRow(int Number, string Title, bool IsCurrent, bool IsPast, string Status);
public sealed record PcSessionState(bool HasSession, string? SessionId, int Revision, string State, string Label,
    string Title, string PhaseTitle, string Guidance, string Status, bool StatusIsSuccess,
    IReadOnlyList<PcPhaseRow> Phases, IReadOnlyList<string> Conditions,
    IReadOnlyList<string> PendingMaterials, IReadOnlyList<string> ReleasedMaterials,
    string? RevealedText, string? RestartWarning, IReadOnlyList<PcAction> Actions);
public sealed record PcHostMessage(string Id, string Author, string Text, string SpeechState, string SpeechNote, bool CanReplay);
public sealed record PcHostState(bool IsBusy, bool IsGenerating, bool IsSpeaking, bool CanSend, bool DictationAvailable,
    bool IsListening, string DictationHint, string InputText, string Status, string ContextUsage,
    string? PendingCorrection, IReadOnlyList<PcHostMessage> Messages,
    IReadOnlyList<PcAction> Actions, string DictationPartial = "", double DictationLevel = 0, bool DictationProcessing = false);
public sealed record PcModel(string Id, string Provider, string Label, string Availability, IReadOnlyList<string>? SupportedReasoningEfforts = null);
public sealed record PcVoice(string Id, string Label);
public sealed record PcSetupState(string ModelId, string VoiceId, bool AutoRead, bool LightTheme, double Zoom,
    int ContextTokens, bool Busy, bool Discovering, string Status, IReadOnlyList<PcModel> Models,
    IReadOnlyList<PcVoice> Voices);
public sealed record PcWizardGroup(string Name, int PageCount, string Kind);
public sealed record PcWizardFlow(string Title, string Kind, string Hint, bool Editable);
public sealed record PcWizardState(string Step, string Label, bool FolderSelected, string Title, int PlayerCount,
    string Status, string Progress, string Readiness, bool Busy,
    IReadOnlyList<PcWizardGroup> Groups, IReadOnlyList<PcWizardFlow> Flow, IReadOnlyList<PcAction> Actions);
public sealed record PcTabletState(bool Running, string Summary, string Status, string? Error,
    string LocalUrl, IReadOnlyList<string> JoinedRoles);
public sealed record PcShellSnapshot(string Page, PcSessionState Session, PcHostState Host, PcSetupState Setup,
    PcWizardState? Wizard, PcTabletState? Tablet);
public sealed record PcCommandReceipt(bool Accepted, string Command);

/// <summary>Explicit native command binding. The receipt acknowledges dispatch only, never game success.
/// Actual revision, public projection and ViewModel status determine completion.
/// Must be called on the WPF dispatcher; never serialize a ViewModel or a raw package.</summary>
public sealed class PcShellCommandRouter(ShellViewModel shell, Window? owner = null,
    Func<PcRequest, bool>? windowCommands = null)
{
    public PcShellSnapshot Snapshot()
    {
        var host = shell.Host;
        var session = host.Session;
        var setup = shell.Setup;
        var wizard = shell.Import;
        var tablet = shell.Library.Tablet;
        List<PcAction> flow = [];
        Add(flow, session.IsStartVisible, session.CanStart, "session.start", session.StartLabel);
        Add(flow, session.IsAdvanceVisible, session.CanAdvance, "session.advance", session.AdvanceLabel);
        Add(flow, session.IsReleaseVisible, session.CanReleaseMaterials, "session.release", session.ReleaseLabel);
        Add(flow, session.IsVoteVisible, !session.Busy, "session.vote", session.SubmitVoteLabel);
        Add(flow, session.IsRevealVisible, session.CanReveal, "session.reveal", session.RevealLabel);
        Add(flow, session.IsCompleteVisible, session.CanComplete, "session.complete", session.CompleteLabel);
        Add(flow, session.IsPauseResumeVisible, session.CanPauseResume, "session.pause-resume", session.PauseResumeLabel);
        Add(flow, session.IsRestartVisible, session.CanRestart, "session.restart", "重新开始");
        Add(flow, session.IsRestartConfirming, session.CanRestart, "session.confirm-restart", "确认重新开始");
        Add(flow, session.IsRestartConfirming, true, "session.cancel-restart", "取消重新开始");
        List<PcAction> hostActions = [];
        Add(hostActions, host.ShowOpeningSpeech, host.OpeningSpeechCommand.CanExecute(null), "host.opening", "请主持人开场");
        Add(hostActions, host.ShowSuggestions, host.AskStatusCommand.CanExecute(null), "host.ask-status", "询问状态");
        Add(hostActions, host.ShowSuggestions, host.AskRulesCommand.CanExecute(null), "host.ask-rules", "询问规则");
        Add(hostActions, true, host.CanCompact, "host.compact", "整理上下文");
        Add(hostActions, host.HasPendingCorrection, host.ConfirmCorrectionCommand.CanExecute(null), "host.confirm-correction", "确认更正");
        Add(hostActions, host.HasPendingCorrection, host.DismissCorrectionCommand.CanExecute(null), "host.dismiss-correction", "取消更正");
        PcWizardState? wizardState = null;
        if (wizard is not null)
        {
            List<PcAction> actions = [];
            Add(actions, wizard.IsFolderStep, !wizard.Busy, "wizard.choose-folder", "选择目录");
            Add(actions, !wizard.IsDoneStep, wizard.CanGoNext, "wizard.next", "下一步");
            Add(actions, !wizard.IsFolderStep, wizard.CanGoBack, "wizard.back", "上一步");
            Add(actions, true, wizard.IsExtractingStep || !wizard.Busy, "wizard.cancel", "取消导入");
            Add(actions, wizard.IsFlowStep, wizard.CanBuild, "wizard.build", "构建剧本包");
            Add(actions, wizard.IsFlowStep, wizard.ConfirmPublicLayerReviewCommand.CanExecute(null), "wizard.confirm-public", "确认公共层审核");
            Add(actions, wizard.IsDoneStep, wizard.OpenBuiltCommand.CanExecute(null), "wizard.finish", "打开已导入剧本");
            Add(actions, wizard.IsDoneStep && wizard.HasCardGroups, wizard.SaveCardsCommand.CanExecute(null), "wizard.save-cards", "保存额外材料");
            wizardState = new(wizard.Step.ToString(), wizard.StepLabel, !string.IsNullOrWhiteSpace(wizard.FolderPath),
                wizard.Title, wizard.PlayerCount, wizard.Status, wizard.ProgressText, wizard.ReadinessText,
                wizard.Busy, wizard.Groups.Select(g => new PcWizardGroup(g.Name, g.PageCount, g.Kind.ToString())).ToArray(),
                wizard.FlowSteps.Select(f => new PcWizardFlow(f.IsHidden ? "待审核环节" : f.Title,
                    f.KindLabel, f.DisplayHint, f.IsEditable)).ToArray(), actions);
        }
        return new(shell.Current == shell.Import && wizard is not null ? "wizard" :
            shell.IsHostActive ? "host" : shell.IsSetupActive ? "settings" : "library",
            new(session.Projection is not null, session.Projection?.SessionId, session.Revision, session.SessionStateText,
                session.SessionStateLabel, session.PublicTitle, session.PhaseTitle, session.Hint, session.Status, session.StatusIsSuccess,
                session.PhaseRail.Select(p => new PcPhaseRow(p.Number, p.Title, p.IsCurrent, p.IsPast, p.Status)).ToArray(),
                session.PhaseConditions.ToArray(), session.PendingMaterials.ToArray(), session.ReleasedMaterials.ToArray(),
                session.HasRevealedText ? session.RevealedText : null, session.IsRestartConfirming ? session.RestartWarning : null, flow),
            new(host.IsBusy, host.IsGenerating, host.IsSpeaking, host.CanSendWithModel, host.DictationAvailable,
                host.IsListening, host.DictationHint, host.InputText, host.Status, host.ContextUsageText,
                host.HasPendingCorrection ? host.PendingCorrectionText : null,
                host.Messages.Select(m => new PcHostMessage(m.Id, m.AuthorName, m.Text,
                    m.SpeechState.ToString(), m.SpeechNote, m.CanReplay && m.ReplayCommand?.CanExecute(null) == true)).ToArray(), hostActions, host.DictationPartial, host.DictationLevel, host.DictationProcessing),
            new(setup.ModelId, setup.VoiceId, setup.AutoRead, setup.LightTheme, setup.UiScale, setup.ContextWindowTokens,
                setup.Busy, setup.Discovering, setup.Status,
                setup.NativeModels.Where(m => !string.IsNullOrWhiteSpace(m.ModelId)).Select(m =>
                    new PcModel(m.ModelId, m.ProviderLabel, m.DisplayName, m.Availability.ToString(), m.SupportedReasoningEfforts)).ToArray(),
                setup.AvailableVoices.Select(v => new PcVoice(v.Name, v.DisplayName)).ToArray()),
            wizardState,
            tablet is null ? null : new(tablet.IsRunning, tablet.JoinedSummary, tablet.Status,
                tablet.ErrorText, tablet.LocalUrl, tablet.JoinedRoles.Select(r => r.DisplayName).ToArray()));
    }

    private static void Add(List<PcAction> list, bool visible, bool enabled, string command, string label)
    { if (visible) list.Add(new(command, label, enabled)); }

    public object? Dispatch(PcRequest request)
    {
        var host = shell.Host; var session = host.Session; var setup = shell.Setup;
        var wizard = shell.Import; var tablet = shell.Library.Tablet;
        if (request.Command == PcCommand.StateGet) return Snapshot();
        bool accepted = request.Command switch
        {
            PcCommand.NavLibrary => Run(shell.ShowLibraryCommand),
            PcCommand.NavHost => Run(shell.ShowHostCommand, shell.HasSession),
            PcCommand.NavSettings => Run(shell.ShowSetupCommand),
            PcCommand.LibraryOpen => OpenPackage(request.Package),
            PcCommand.HostSend => Send(request),
            PcCommand.HostStop => Run(host.StopCommand, host.IsBusy),
            PcCommand.HostAskStatus => Run(host.AskStatusCommand, host.ShowSuggestions),
            PcCommand.HostAskRules => Run(host.AskRulesCommand, host.ShowSuggestions),
            PcCommand.HostOpening => Run(host.OpeningSpeechCommand, host.ShowOpeningSpeech),
            PcCommand.HostCompact => Run(host.CompactCommand, host.CanCompact),
            PcCommand.HostReplay => Replay(request.Text),
            PcCommand.HostConfirmCorrection => Run(host.ConfirmCorrectionCommand, host.HasPendingCorrection),
            PcCommand.HostDismissCorrection => Run(host.DismissCorrectionCommand, host.HasPendingCorrection),
            PcCommand.SessionStart => Run(session.StartCommand, session.CanStart),
            PcCommand.SessionAdvance => Run(session.AdvanceCommand, session.CanAdvance),
            PcCommand.SessionRelease => Run(session.ReleaseMaterialsCommand, session.CanReleaseMaterials),
            PcCommand.SessionPauseResume => Run(session.PauseResumeCommand, session.CanPauseResume),
            PcCommand.SessionReveal => Run(session.RevealCommand, session.CanReveal),
            PcCommand.SessionComplete => Run(session.CompleteCommand, session.CanComplete),
            PcCommand.SessionVote => Vote(request.Text),
            PcCommand.SessionRestart => Run(session.RestartCommand, session.IsRestartVisible && session.CanRestart),
            PcCommand.SessionConfirmRestart => Run(session.ConfirmRestartCommand, session.IsRestartConfirming && session.CanRestart),
            PcCommand.SessionCancelRestart => Run(session.CancelRestartCommand, session.IsRestartConfirming),
            PcCommand.SettingsRefreshModels => Run(setup.CheckConnectionCommand, !setup.Busy),
            PcCommand.SettingsCheckVoices => Run(setup.CheckVoicesCommand, !setup.Busy),
            PcCommand.SettingsPreviewVoice => Run(setup.PreviewVoiceCommand, !setup.Busy && !host.IsBusy),
            PcCommand.SettingsSave => Save(request.Settings),
            PcCommand.WizardOpen => Run(shell.ShowImportCommand, !host.IsBusy && wizard?.Busy != true),
            PcCommand.WizardChooseFolder => ChooseFolder(),
            PcCommand.WizardNext => wizard is not null && Run(wizard.NextCommand, wizard.CanGoNext),
            PcCommand.WizardBack => wizard is not null && Run(wizard.BackCommand, wizard.CanGoBack),
            PcCommand.WizardCancel => CancelWizard(),
            PcCommand.WizardBuild => wizard is not null && Run(wizard.BuildCommand, wizard.CanBuild),
            PcCommand.WizardFinish => wizard is not null && Run(wizard.OpenBuiltCommand, wizard.IsDoneStep),
            PcCommand.WizardConfirmPublic => wizard is not null && Run(wizard.ConfirmPublicLayerReviewCommand, wizard.IsFlowStep && !wizard.Busy),
            PcCommand.WizardSaveCards => wizard is not null && Run(wizard.SaveCardsCommand, wizard.IsDoneStep),
            PcCommand.TabletToggle => tablet is not null && Run(tablet.ToggleCommand),
            PcCommand.TabletCopy => tablet is not null && Run(tablet.CopyCommand, tablet.IsRunning),
            PcCommand.TabletOpen => tablet is not null && Run(tablet.OpenCommand, tablet.IsRunning),
            PcCommand.VoiceToggle => Run(host.ToggleDictationCommand, host.DictationAvailable),
            PcCommand.VoiceCancel => CancelVoice(),
            PcCommand.VoiceStopReading => host.StopReadingOnly(),
            PcCommand.WindowZoom or PcCommand.WindowMinimize or PcCommand.WindowMaximize or PcCommand.WindowClose =>
                windowCommands?.Invoke(request) == true,
            _ => false
        };
        return accepted ? new PcCommandReceipt(true, request.Command.ToString()) : null;
    }

    private static bool Run(RelayCommand command, bool allowed = true)
    {
        if (!allowed || !command.CanExecute(null)) return false;
        command.Execute(null); return true;
    }
    private bool OpenPackage(PcPackageKey? key)
    {
        if (key is null || shell.Host.IsBusy || shell.Import?.Busy == true) return false;
        var matches = shell.Library.Packages.Where(r => r.Package.PackageId == key.PackageId &&
            r.Package.Version == key.PackageVersion && r.Package.Identity == key.Identity && r.CanStart).Take(2).ToArray();
        if (matches.Length != 1) return false;
        shell.Library.Selected = matches[0];
        return Run(shell.Library.OpenCommand, shell.Library.CanOpen);
    }
    private bool Send(PcRequest request)
    {
        if (!shell.Host.CanSendWithModel || request.Text is null || request.ModelId is null || request.Effort is null ||
            !ModelCatalog.TryResolveSelection(request.ModelId, null, out _)) return false;
        var effort = request.Effort == "default" ? null : request.Effort;
        if (effort is not null && !shell.Setup.NativeModels.Any(m => m.ModelId == request.ModelId &&
            m.Availability != ModelAvailability.Unavailable && m.SupportedReasoningEfforts.Contains(effort, StringComparer.Ordinal))) return false;
        try { ModelCatalog.ValidateReasoningEffort(request.ModelId, effort); }
        catch (DomainRuleException) { return false; }
        _ = ObserveSendAsync(request.Text, request.ModelId, effort);
        return true;
    }
    private async Task ObserveSendAsync(string text, string model, string? effort)
    {
        try { await shell.Host.SendWithModelAsync(text, model, effort); }
        catch (DomainRuleException ex) { shell.Host.ReportProblem(ex.PublicReason); }
        catch (Exception) { shell.Host.ReportProblem("主持请求未完成，请重试。"); }
    }
    private bool Replay(string? id)
    {
        var match = shell.Host.Messages.SingleOrDefault(m => m.Id == id);
        return match?.ReplayCommand is { } command && Run(command, match.CanReplay && !shell.Host.IsBusy);
    }
    private bool Vote(string? text)
    {
        var session = shell.Host.Session;
        if (text is null || !session.IsVoteVisible || session.Busy) return false;
        session.VoteInput = text;
        return Run(session.SubmitVoteCommand, session.CanSubmitVote);
    }
    private bool Save(PcSettingsInput? input)
    {
        var setup = shell.Setup;
        if (input is null || setup.Busy || shell.Host.IsBusy || !ModelCatalog.TryResolveSelection(input.ModelId, null, out _) ||
            input.ContextTokens is < ToolSettings.MinContextWindowTokens or > ToolSettings.MaxContextWindowTokens ||
            !setup.AvailableVoices.Any(v => v.Name == input.VoiceId)) return false;
        setup.ModelId = input.ModelId; setup.VoiceId = input.VoiceId; setup.AutoRead = input.AutoRead;
        setup.LightTheme = input.LightTheme; setup.UiScale = input.Zoom; setup.ContextWindowTokens = input.ContextTokens;
        return Run(setup.SaveCommand);
    }
    private bool ChooseFolder()
    {
        if (shell.Import is not { IsFolderStep: true, Busy: false } wizard || owner is null) return false;
        var dialog = new OpenFolderDialog { Title = "选择导入目录", Multiselect = false };
        if (dialog.ShowDialog(owner) != true) return false;
        wizard.SetFolder(dialog.FolderName); return true;
    }
    private bool CancelWizard()
    {
        if (shell.Import is not { } wizard) return false;
        if (wizard.IsExtractingStep) return Run(wizard.CancelCommand);
        if (wizard.Busy) return false;
        wizard.Close(); return true;
    }
    private bool CancelVoice()
    {
        if (!shell.Host.DictationAvailable) return false;
        shell.Host.CancelDictation(); return true;
    }
}
