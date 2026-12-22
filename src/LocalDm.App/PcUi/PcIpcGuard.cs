using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace LocalDm.App.PcUi;

public enum PcCommand
{
    LibraryList, LibraryPreview, LibraryIntroReview, LibraryPreviewSource, LibraryConfirmIntro, LibrarySelect, LibraryOpen, StateGet, NavLibrary, NavHost, NavSettings,
    HostSend, HostStop, HostAskStatus, HostAskRules, HostRequestHint, HostSetCheckpoint, HostSetProactive, HostSetMentionOnly, HostOpening, HostToggleBgm, HostToggleBgmPlay, HostTogglePhaseAudio, HostSelectBgm, HostSetBgmVolume, HostReplayScript, HostSkipScript, HostResumeScript, HostSkipOneScript, HostPauseScript, HostSetAutonomyMode, HostFlowState, HostCompact, HostReplay, HostLoadEarlierMessages,
    SessionStart, SessionAdvance, SessionRevert, SessionPauseResume = 40, SessionReveal, SessionRevealSubmission, SessionComplete,
    SessionRestart = 45, SessionConfirmRestart, SessionCancelRestart, SessionDispatchPrivateAudio, SessionSendPrivateClue, HostConfirmCorrection, HostDismissCorrection,
    SettingsRefreshModels, SettingsSave, SettingsSavePreferences, SettingsTheme, SettingsCheckVoices, SettingsCheckUpdates, SettingsCancelUpdateCheck, SettingsPreviewVoice, SettingsRefreshMicrophones, SettingsToggleMicTest,
    WizardOpen, WizardChooseFolder, WizardDropFolder, WizardNext, WizardBack, WizardCancel, WizardBuild, WizardFinish, WizardConfirmPublic, WizardSaveCards,
    WizardEdit, WizardAddStep, WizardRedraft, SettingsPickMineru, SettingsPickOcr, SettingsClearMineru, SettingsClearOcr, SettingsExportLogs, SettingsPreviewSelectedVoice, TabletEdit,
    TabletToggle = 82, TabletCopy, TabletOpen, VoiceToggle, VoiceCancel, VoiceStopReading, VoicePauseReading, VoiceDiscardClip,
    WindowZoom, WindowMinimize, WindowMaximize, WindowClose, WindowDrag,
    SettingsRecordVoice, SettingsCancelVoice, SettingsFindVoice, SettingsDeleteVoice, SettingsFeedback, SettingsExperience, SettingsExportExperience, LibraryCover,
    SettingsCheckDiagnostics, SettingsOpenDictationFolder, LibraryResume,
    HostCountdownStart, HostCountdownPause, HostCountdownResume, HostCountdownExtend, HostCountdownReduce, HostCountdownCancel, HostExportLog, HostSetSpeechSpeed,
    LibrarySaveStopPoints, LibraryReanalyzeStopPoints, LibraryReplaceRoleAvatar,
    SettingsOpenLogsFolder
}
public sealed record PcPackageKey(string PackageId, string PackageVersion, string Identity);
public sealed record PcSourcePreviewInput(PcPackageKey Package, string FileId, int PageNumber);
public sealed record PcConfirmIntroInput(PcPackageKey Package, string Kind, string RoleId, string Text, bool ClearImage);
public sealed record PcSaveStopPointsInput(PcPackageKey Package, string RoleId, IReadOnlyList<int> EndPages);
public sealed record PcReplaceRoleAvatarInput(PcPackageKey Package, string RoleId, string DataUrl);
public sealed record PcSettingsInput(string ModelId, string VoiceId, bool AutoRead, bool LightTheme, double Zoom, int ContextTokens,
    string? ChatWidth = null, string? DictationMode = null, int? DictationVadSilenceMs = null, string? DictationDevice = null,
    bool? Motion = null);
public sealed record PcTabletEdit(string Operation, int Row, int Column, bool Desired);
public sealed record PcSetCheckpointInput(int Index, string Topic, bool Solved);
public sealed record PcWizardEdit(string Operation, int Row, int Column, int Cell, string Value);
public sealed record PcRequest(Guid RequestId, Guid Epoch, long Revision, PcCommand Command, PcPackageKey? Package,
    string? Text = null, string? ModelId = null, string? Effort = null, double? Zoom = null, PcSettingsInput? Settings = null, PcWizardEdit? Edit = null, PcTabletEdit? TabletEdit = null,
    PcSourcePreviewInput? SourcePreview = null, PcConfirmIntroInput? ConfirmIntro = null, PcSaveStopPointsInput? SaveStopPoints = null, PcReplaceRoleAvatarInput? ReplaceRoleAvatar = null, bool? LightTheme = null,
    string? SubmissionId = null, IReadOnlyList<string>? MaterialIds = null, bool OverrideCheckpointGate = false,
    string? RoleId = null, string? CardId = null, int? BgmVolume = null, PcSetCheckpointInput? CheckpointUpdate = null, bool? ProactiveEnabled = null, bool? MentionOnly = null, PcCoverInput? Cover = null, bool KeepSeats = false,
    int? CountdownMinutes = null, bool AllowPartial = false, float? SpeechSpeed = null);

/// <summary>Per-document read-only protocol boundary. Host must supply trusted context.
/// This parser does not grant navigation or frame access.</summary>
public sealed class PcIpcGuard
{
    public const string DocumentUri = "https://paletale.local/index.html";
    private static readonly IReadOnlyDictionary<string, PcCommand> EmptyCommands = new Dictionary<string, PcCommand>(StringComparer.Ordinal)
    {
        ["state.get"] = PcCommand.StateGet,
        ["nav.library"] = PcCommand.NavLibrary, ["nav.host"] = PcCommand.NavHost, ["nav.settings"] = PcCommand.NavSettings,
        ["host.stop"] = PcCommand.HostStop, ["host.ask-status"] = PcCommand.HostAskStatus,
        ["host.ask-rules"] = PcCommand.HostAskRules,
        ["host.opening"] = PcCommand.HostOpening,
        ["host.toggle-bgm"] = PcCommand.HostToggleBgm,
        ["host.toggle-bgm-play"] = PcCommand.HostToggleBgmPlay,
        ["host.toggle-phase-audio"] = PcCommand.HostTogglePhaseAudio,
        ["host.replay-script"] = PcCommand.HostReplayScript,
        ["host.skip-script"] = PcCommand.HostSkipScript,
        ["host.resume-script"] = PcCommand.HostResumeScript,
        ["host.skip-one-script"] = PcCommand.HostSkipOneScript,
        ["host.pause-script"] = PcCommand.HostPauseScript,
        ["host.countdown-pause"] = PcCommand.HostCountdownPause,
        ["host.countdown-resume"] = PcCommand.HostCountdownResume,
        ["host.countdown-cancel"] = PcCommand.HostCountdownCancel,
        ["host.export-log"] = PcCommand.HostExportLog,
        ["host.flow-state"] = PcCommand.HostFlowState,
        ["host.compact"] = PcCommand.HostCompact, ["host.confirm-correction"] = PcCommand.HostConfirmCorrection,
        ["host.dismiss-correction"] = PcCommand.HostDismissCorrection,
        ["host.load-earlier-messages"] = PcCommand.HostLoadEarlierMessages,
        ["session.start"] = PcCommand.SessionStart,
        ["session.revert"] = PcCommand.SessionRevert,
        ["session.pause-resume"] = PcCommand.SessionPauseResume,
        ["session.reveal"] = PcCommand.SessionReveal, ["session.complete"] = PcCommand.SessionComplete,
        ["session.restart"] = PcCommand.SessionRestart,
        ["session.cancel-restart"] = PcCommand.SessionCancelRestart,
        ["settings.refresh-models"] = PcCommand.SettingsRefreshModels, ["settings.check-voices"] = PcCommand.SettingsCheckVoices,
        ["settings.check-updates"] = PcCommand.SettingsCheckUpdates, ["settings.cancel-update-check"] = PcCommand.SettingsCancelUpdateCheck,
        ["settings.cancel-enrollment"] = PcCommand.SettingsCancelVoice,
        ["settings.refresh-enrollment"] = PcCommand.SettingsFindVoice,
        ["settings.delete-enrollment"] = PcCommand.SettingsDeleteVoice,
        ["settings.toggle-feedback"] = PcCommand.SettingsFeedback,
        ["settings.preview-voice"] = PcCommand.SettingsPreviewVoice,
        ["settings.refresh-microphones"] = PcCommand.SettingsRefreshMicrophones,
        ["settings.pick-mineru"] = PcCommand.SettingsPickMineru, ["settings.pick-ocr"] = PcCommand.SettingsPickOcr,
        ["settings.clear-mineru"] = PcCommand.SettingsClearMineru, ["settings.clear-ocr"] = PcCommand.SettingsClearOcr,
        ["settings.export-logs"] = PcCommand.SettingsExportLogs,
        ["settings.check-diagnostics"] = PcCommand.SettingsCheckDiagnostics,
        ["settings.open-dictation-folder"] = PcCommand.SettingsOpenDictationFolder,
        ["settings.open-logs-folder"] = PcCommand.SettingsOpenLogsFolder,
        ["wizard.open"] = PcCommand.WizardOpen, ["wizard.choose-folder"] = PcCommand.WizardChooseFolder, ["wizard.drop-folder"] = PcCommand.WizardDropFolder,
        ["wizard.next"] = PcCommand.WizardNext, ["wizard.back"] = PcCommand.WizardBack,
        ["wizard.cancel"] = PcCommand.WizardCancel, ["wizard.build"] = PcCommand.WizardBuild,
        ["wizard.finish"] = PcCommand.WizardFinish, ["wizard.confirm-public"] = PcCommand.WizardConfirmPublic,
        ["wizard.save-cards"] = PcCommand.WizardSaveCards,
        ["wizard.add-step"] = PcCommand.WizardAddStep, ["wizard.redraft"] = PcCommand.WizardRedraft,
        ["tablet.toggle"] = PcCommand.TabletToggle, ["tablet.copy"] = PcCommand.TabletCopy, ["tablet.open"] = PcCommand.TabletOpen,
        ["voice.toggle"] = PcCommand.VoiceToggle, ["voice.cancel"] = PcCommand.VoiceCancel,
        ["voice.stop-reading"] = PcCommand.VoiceStopReading,
        ["voice.pause-reading"] = PcCommand.VoicePauseReading,
        ["voice.discard-clip"] = PcCommand.VoiceDiscardClip,
        ["window.minimize"] = PcCommand.WindowMinimize, ["window.maximize"] = PcCommand.WindowMaximize,
        ["window.close"] = PcCommand.WindowClose, ["window.drag"] = PcCommand.WindowDrag,
    };
    public const int ReplayCapacity = 4096;
    private readonly Guid _epoch;
#if DEBUG
    private readonly string? _devOrigin;
#endif
    public bool NeedsEpochRotation { get { lock (_gate) return _accepted.Count >= ReplayCapacity; } }
    private readonly HashSet<Guid> _accepted = [];
    private readonly object _gate = new();
    public PcIpcGuard(Guid epoch)
    {
        if (epoch == Guid.Empty) throw new ArgumentException("Empty document epoch.", nameof(epoch));
        _epoch = epoch;
    }
#if DEBUG
    internal PcIpcGuard(Guid epoch, string? devOrigin) : this(epoch)
    {
        if (!string.IsNullOrWhiteSpace(devOrigin))
        {
            if (!Uri.TryCreate(devOrigin, UriKind.Absolute, out var uri)
                || uri.Scheme != Uri.UriSchemeHttp
                || !uri.IsLoopback
                || uri.UserInfo.Length != 0)
            {
                throw new ArgumentException("Dev IPC origin must be a loopback http:// origin.", nameof(devOrigin));
            }
            _devOrigin = uri.GetLeftPart(UriPartial.Authority);
        }
    }
#endif
    private bool IsAllowedDocumentOrigin(string? value)
    {
#if DEBUG
        if (_devOrigin is not null)
        {
            return Uri.TryCreate(value, UriKind.Absolute, out var uri)
                && uri.Scheme == Uri.UriSchemeHttp
                && uri.IsLoopback
                && uri.UserInfo.Length == 0
                && string.Equals(uri.GetLeftPart(UriPartial.Authority), _devOrigin, StringComparison.OrdinalIgnoreCase);
        }
#endif
        return string.Equals(value, DocumentUri, StringComparison.Ordinal);
    }

    private const int MaxEnvelopeLength = 65536;
    private const int MaxWizardEditEnvelopeLength = 131_072;
    private const int MaxAvatarEnvelopeLength = 10_200_000;

    public bool TryAccept(string? sender, string? topDocument, long revision, string? json,
        out PcRequest? request, out string error)
    {
        request = null;
        error = "origin-denied";
        if (!IsAllowedDocumentOrigin(sender) || !IsAllowedDocumentOrigin(topDocument)) return false;
        error = "invalid-envelope";
        if (json is null || json.Length > MaxAvatarEnvelopeLength || revision < 0) return false;
        try
        {
            using var parsed = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 8 });
            var root = parsed.RootElement;
            if (!ExactKeys(root, "version", "requestId", "epoch", "revision", "command", "payload") ||
                !root.GetProperty("version").TryGetInt32(out var version) || version != 1 ||
                !ReadGuid(root.GetProperty("requestId"), out var id) ||
                !ReadGuid(root.GetProperty("epoch"), out var epoch) ||
                !root.GetProperty("revision").TryGetInt64(out var requestRevision) ||
                root.GetProperty("command").ValueKind != JsonValueKind.String) return false;
            var commandName = root.GetProperty("command").GetString();
            var maxEnvelopeLength = commandName switch
            {
                "library.replace-role-avatar" => MaxAvatarEnvelopeLength,
                "wizard.edit" => MaxWizardEditEnvelopeLength,
                _ => MaxEnvelopeLength,
            };
            if (json.Length > maxEnvelopeLength)
                return false;
            error = "stale-context";
            if (epoch != _epoch || requestRevision != revision) return false;
            var payload = root.GetProperty("payload");
            PcCommand command;
            PcPackageKey? key = null;
            string? text = null, modelId = null, effort = null;
            double? zoom = null;
            bool? themeLight = null;
            PcSettingsInput? settings = null;
            PcWizardEdit? edit = null;
            PcTabletEdit? tabletEdit = null;
            PcSourcePreviewInput? sourcePreview = null;
            PcConfirmIntroInput? confirmIntro = null;
            PcSaveStopPointsInput? saveStopPoints = null;
            PcReplaceRoleAvatarInput? replaceRoleAvatar = null;
            PcCoverInput? coverInput = null;
            string? submissionId = null;
            IReadOnlyList<string>? materialIds = null;
            var overrideCheckpointGate = false;
            var keepSeats = false;
            string? targetRoleId = null;
            string? targetCardId = null;
            int? bgmVolume = null;
            PcSetCheckpointInput? checkpointUpdate = null;
            bool? proactiveEnabled = null;
            bool? mentionOnly = null;
            int? countdownMinutes = null;
            var allowPartial = false;
            float? speechSpeed = null;
            error = "invalid-command";
            switch (root.GetProperty("command").GetString())
            {
                case "library.list":
                    command = PcCommand.LibraryList;
                    if (!ExactKeys(payload)) return false;
                    break;
                case "library.preview":
                case "library.intro-review":
                case "library.select":
                case "library.open":
                case "library.resume":
                    command = root.GetProperty("command").GetString() switch
                    {
                        "library.preview" => PcCommand.LibraryPreview,
                        "library.intro-review" => PcCommand.LibraryIntroReview,
                        "library.select" => PcCommand.LibrarySelect,
                        "library.resume" => PcCommand.LibraryResume,
                        _ => PcCommand.LibraryOpen,
                    };
                    if (!ReadPackageKey(payload, out key)) return false;
                    break;
                case "library.cover":
                    command = PcCommand.LibraryCover;
                    if (!ExactKeys(payload, "package", "action", "index", "ticket")
                        || !ReadPackageKey(payload.GetProperty("package"), out var coverKey)
                        || !ReadText(payload.GetProperty("action"), 8, out var coverAction)
                        || coverAction is not ("browse" or "pick" or "apply" or "reset")
                        || !payload.GetProperty("index").TryGetInt32(out var coverIndex) || coverIndex is < 0 or > 10000
                        || coverAction != "browse" && coverIndex != 0
                        || payload.GetProperty("ticket").GetString() is not { } ticket
                        || (coverAction == "apply" ? !Guid.TryParseExact(ticket, "N", out _) : ticket.Length != 0))
                        return false;
                    coverInput = new PcCoverInput(coverKey!, coverAction, coverIndex, ticket);
                    break;
                case "library.preview-source":
                    command = PcCommand.LibraryPreviewSource;
                    if (!ExactKeys(payload, "package", "fileId", "pageNumber") ||
                        !ReadPackageKey(payload.GetProperty("package"), out var srcPkg) ||
                        !ReadText(payload.GetProperty("fileId"), 256, out var fileId) ||
                        !payload.GetProperty("pageNumber").TryGetInt32(out var pageNumber) || pageNumber is < 1 or > 10000)
                        return false;
                    sourcePreview = new PcSourcePreviewInput(srcPkg!, fileId, pageNumber);
                    break;
                case "library.confirm-intro":
                    command = PcCommand.LibraryConfirmIntro;
                    if (!ExactKeys(payload, "package", "kind", "roleId", "text", "clearImage") ||
                        !ReadPackageKey(payload.GetProperty("package"), out var confirmPkg) ||
                        !ReadText(payload.GetProperty("kind"), 16, out var introKind) ||
                        introKind is not ("synopsis" or "role") ||
                        payload.GetProperty("roleId").ValueKind != JsonValueKind.String ||
                        !ReadText(payload.GetProperty("text"), 4000, out var introText) ||
                        !ReadBool(payload.GetProperty("clearImage"), out var clearImage))
                        return false;
                    var roleId = payload.GetProperty("roleId").GetString() ?? "";
                    if (roleId.Length > 256 || roleId.Any(char.IsControl) || (introKind == "role" && string.IsNullOrWhiteSpace(roleId)))
                        return false;
                    confirmIntro = new PcConfirmIntroInput(confirmPkg!, introKind, roleId, introText, clearImage);
                    break;
                case "library.save-stop-points":
                    command = PcCommand.LibrarySaveStopPoints;
                    if (!ExactKeys(payload, "package", "roleId", "endPages") ||
                        !ReadPackageKey(payload.GetProperty("package"), out var stopPkg) ||
                        !ReadText(payload.GetProperty("roleId"), 256, out var stopRoleId) ||
                        string.IsNullOrWhiteSpace(stopRoleId) ||
                        payload.GetProperty("endPages").ValueKind != JsonValueKind.Array)
                        return false;
                    var endPages = new List<int>();
                    foreach (var el in payload.GetProperty("endPages").EnumerateArray())
                    {
                        if (!el.TryGetInt32(out var ep) || ep < 1 || ep > 10000) return false;
                        endPages.Add(ep);
                    }
                    if (endPages.Count == 0 || endPages.Count > 50) return false;
                    saveStopPoints = new PcSaveStopPointsInput(stopPkg!, stopRoleId, endPages);
                    break;
                case "library.reanalyze-stop-points":
                    command = PcCommand.LibraryReanalyzeStopPoints;
                    if (!ExactKeys(payload, "package") ||
                        !ReadPackageKey(payload.GetProperty("package"), out key))
                        return false;
                    break;
                case "library.replace-role-avatar":
                    command = PcCommand.LibraryReplaceRoleAvatar;
                    if (!ExactKeys(payload, "package", "roleId", "dataUrl") ||
                        !ReadPackageKey(payload.GetProperty("package"), out var avPkg) ||
                        !ReadText(payload.GetProperty("roleId"), 256, out var avRoleId) ||
                        string.IsNullOrWhiteSpace(avRoleId) ||
                        payload.GetProperty("dataUrl").ValueKind != JsonValueKind.String)
                        return false;
                    var dataUrl = payload.GetProperty("dataUrl").GetString() ?? "";
                    if (dataUrl.Length == 0 || dataUrl.Length > 10_000_000 ||
                        !dataUrl.StartsWith("data:image/", StringComparison.OrdinalIgnoreCase))
                        return false;
                    replaceRoleAvatar = new PcReplaceRoleAvatarInput(avPkg!, avRoleId, dataUrl);
                    break;
                case "host.send":
                    command = PcCommand.HostSend;
                    if (!ExactKeys(payload, "text", "modelId", "effort") ||
                        !ReadText(payload.GetProperty("text"), 16000, out text) ||
                        !ReadModel(payload.GetProperty("modelId"), out modelId) ||
                        !ReadText(payload.GetProperty("effort"), 8, out effort) ||
                        effort is not ("default" or "low" or "medium" or "high" or "xhigh")) return false;
                    break;
                case "host.request-hint":
                    command = PcCommand.HostRequestHint;
                    if (!HasRequiredAndOptionalKeys(payload, [], ["topic"])) return false;
                    if (payload.TryGetProperty("topic", out var topicProp)
                        && !ReadText(topicProp, 60, out text)) return false;
                    break;
                case "host.set-checkpoint":
                    command = PcCommand.HostSetCheckpoint;
                    if (!ExactKeys(payload, "index", "topic", "solved")
                        || payload.GetProperty("index").ValueKind != JsonValueKind.Number
                        || !payload.GetProperty("index").TryGetInt32(out var cpIndex)
                        || cpIndex < 0
                        || !ReadText(payload.GetProperty("topic"), 256, out var cpTopic)
                        || !ReadBool(payload.GetProperty("solved"), out var cpSolved))
                        return false;
                    checkpointUpdate = new PcSetCheckpointInput(cpIndex, cpTopic, cpSolved);
                    break;
                case "session.confirm-restart":
                    command = PcCommand.SessionConfirmRestart;
                    if (!HasRequiredAndOptionalKeys(payload, [], ["keepSeats"])) return false;
                    if (payload.TryGetProperty("keepSeats", out var keepSeatsProp)
                        && !ReadBool(keepSeatsProp, out keepSeats)) return false;
                    break;
                case "host.replay":
                command = PcCommand.HostReplay;
                    if (!ExactKeys(payload, "text") || !ReadText(payload.GetProperty("text"),
                    128, out text)) return false;
                    break;
                case "session.advance":
                    command = PcCommand.SessionAdvance;
                    if (!HasRequiredAndOptionalKeys(payload, [], ["overrideCheckpointGate"])) return false;
                    if (payload.TryGetProperty("overrideCheckpointGate", out var overrideProp)
                        && !ReadBool(overrideProp, out overrideCheckpointGate)) return false;
                    break;
                case "host.set-autonomy-mode":
                    command = PcCommand.HostSetAutonomyMode;
                    if (!ExactKeys(payload, "mode")
                        || !ReadText(payload.GetProperty("mode"), 32, out text)
                        || text is not ("Manual" or "Assisted" or "AutoPilot")) return false;
                    break;
                case "host.set-proactive":
                    command = PcCommand.HostSetProactive;
                    if (!ExactKeys(payload, "enabled") || !ReadBool(payload.GetProperty("enabled"), out var enabledValue))
                        return false;
                    proactiveEnabled = enabledValue;
                    break;
                case "host.set-mention-only":
                    command = PcCommand.HostSetMentionOnly;
                    if (!ExactKeys(payload, "enabled") || !ReadBool(payload.GetProperty("enabled"), out var mentionOnlyValue))
                        return false;
                    mentionOnly = mentionOnlyValue;
                    break;
                case "host.select-bgm":
                    command = PcCommand.HostSelectBgm;
                    if (!ExactKeys(payload, "trackId")
                        || !ReadText(payload.GetProperty("trackId"), 256, out text)) return false;
                    break;
                case "host.set-bgm-volume":
                    command = PcCommand.HostSetBgmVolume;
                    if (!ExactKeys(payload, "volume")
                        || !payload.GetProperty("volume").TryGetInt32(out var parsedVolume)
                        || parsedVolume is < 0 or > 100) return false;
                    bgmVolume = parsedVolume;
                    break;
                case "host.countdown-start":
                case "host.countdown-extend":
                    command = root.GetProperty("command").GetString() == "host.countdown-start"
                        ? PcCommand.HostCountdownStart
                        : PcCommand.HostCountdownExtend;
                    if (!ExactKeys(payload, "minutes")
                        || payload.GetProperty("minutes").ValueKind != JsonValueKind.Number
                        || !payload.GetProperty("minutes").TryGetInt32(out var parsedMinutes)
                        || parsedMinutes is < 1 or > 120) return false;
                    countdownMinutes = parsedMinutes;
                    break;
                case "host.countdown-reduce":
                    command = PcCommand.HostCountdownReduce;
                    if (!HasRequiredAndOptionalKeys(payload, [], ["minutes"])) return false;
                    if (payload.TryGetProperty("minutes", out var reduceMinutesProp))
                    {
                        if (reduceMinutesProp.ValueKind != JsonValueKind.Number
                            || !reduceMinutesProp.TryGetInt32(out var parsedReduceMinutes)
                            || parsedReduceMinutes is < 1 or > 60) return false;
                        countdownMinutes = parsedReduceMinutes;
                    }
                    else
                    {
                        countdownMinutes = 5;
                    }
                    break;
                case "host.set-speech-speed":
                    command = PcCommand.HostSetSpeechSpeed;
                    if (!ExactKeys(payload, "speed")
                        || payload.GetProperty("speed").ValueKind != JsonValueKind.Number
                        || !payload.GetProperty("speed").TryGetDouble(out var parsedSpeed)
                        || !double.IsFinite(parsedSpeed)
                        || parsedSpeed is < 0.8 or > 1.5) return false;
                    speechSpeed = (float)parsedSpeed;
                    break;
                case "session.reveal-submission":
                    command = PcCommand.SessionRevealSubmission;
                    if (!HasRequiredAndOptionalKeys(payload, ["submissionId"], ["allowPartial"])
                        || !ReadText(payload.GetProperty("submissionId"), 256, out submissionId)) return false;
                    if (payload.TryGetProperty("allowPartial", out var allowPartialProp)
                        && !ReadBool(allowPartialProp, out allowPartial)) return false;
                    break;
                case "session.dispatch-private-audio":
                    command = PcCommand.SessionDispatchPrivateAudio;
                    if (!HasRequiredAndOptionalKeys(payload, [], ["roleId"])) return false;
                    if (payload.TryGetProperty("roleId", out var privateAudioRoleProp)
                        && !ReadText(privateAudioRoleProp, 256, out targetRoleId)) return false;
                    break;
                case "session.send-private-clue":
                    command = PcCommand.SessionSendPrivateClue;
                    if (!ExactKeys(payload, "roleId", "cardId") ||
                        !ReadText(payload.GetProperty("roleId"), 256, out targetRoleId) ||
                        !ReadText(payload.GetProperty("cardId"), 256, out targetCardId)) return false;
                    break;
                case "window.zoom":
                    command = PcCommand.WindowZoom;
                    if (!ExactKeys(payload, "zoom") || !ReadZoom(payload.GetProperty("zoom"), out var z)) return false;
                    zoom = z;
                    break;
                case "wizard.edit":
                    command = PcCommand.WizardEdit;
                    if (!ExactKeys(payload, "operation", "row", "column", "cell", "value") ||
                        !ReadText(payload.GetProperty("operation"), 32, out var op) ||
                        op is not ("title" or "players" or "folder-path" or "group-kind" or "flow-title" or "flow-kind" or "flow-hint" or
                            "flow-conditions" or "flow-material" or "flow-delete" or "flow-move" or "layer" or "draft-page" or
                            "blank-confirm" or "role-poster" or "bgm-tracklist-ocr" or "bgm-usage-ocr" or "bgm-track-audio" or
                            "card-grant" or "card-flip" or "card-rows" or "card-columns" or "card-mirror" or
                            "card-present" or "card-recipient") ||
                        !payload.GetProperty("row").TryGetInt32(out var row) || row is < 0 or > 100000 ||
                        !payload.GetProperty("column").TryGetInt32(out var column) || column is < 0 or > 100000 ||
                        !payload.GetProperty("cell").TryGetInt32(out var cell) || cell is < 0 or > 100000 ||
                        payload.GetProperty("value").ValueKind != JsonValueKind.String) return false;
                    var editValue = payload.GetProperty("value").GetString() ?? "";
                    var maxEditLength = op is "bgm-tracklist-ocr" or "bgm-usage-ocr" ? 16384 : 8192;
                    if (editValue.Length > maxEditLength || editValue.Any(c => char.IsControl(c) && c is not ('\r' or '\n' or '\t'))) return false;
                    edit = new(op, row, column, cell, editValue);
                    break;
                case "settings.export-experience":
                    command = PcCommand.SettingsExportExperience;
                    if (!ExactKeys(payload, "text") || !ReadText(payload.GetProperty("text"), 8192, out text)) return false;
                    break;
                case "settings.experience":
                    command = PcCommand.SettingsExperience;
                    if (!ExactKeys(payload, "text") || !ReadText(payload.GetProperty("text"), 8192, out text)) return false;
                    break;
                case "settings.enroll":
                    command = PcCommand.SettingsRecordVoice;
                    if (!ExactKeys(payload, "consent") || payload.GetProperty("consent").ValueKind != JsonValueKind.True)
                        return false;
                    break;
                case "settings.preview-selected-voice":
                    command = PcCommand.SettingsPreviewSelectedVoice;
                    if (!ExactKeys(payload, "text") || !ReadText(payload.GetProperty("text"), 256, out text)) return false;
                    break;
                case "settings.toggle-mic-test":
                    command = PcCommand.SettingsToggleMicTest;
                    if (!ExactKeys(payload, "device") || !ReadText(payload.GetProperty("device"), 256, out text)) return false;
                    break;
                case "tablet.edit":
                    command = PcCommand.TabletEdit;
                    if (!ExactKeys(payload, "operation", "row", "column", "desired") ||
                        !ReadText(payload.GetProperty("operation"), 32, out var tabletOp) ||
                        tabletOp is not ("address" or "release-role" or "admin" or "grant" or "clear-admins" or "device-admin"
                            or "generate-takeover-pin" or "revoke-takeover-pin"
                            or "check-firewall" or "configure-firewall" or "copy-firewall-command" or "open-firewall-settings") ||
                        !payload.GetProperty("row").TryGetInt32(out var tabletRow) || tabletRow is < 0 or > 100000 ||
                        !payload.GetProperty("column").TryGetInt32(out var tabletColumn) || tabletColumn is < 0 or > 100000 ||
                        !ReadBool(payload.GetProperty("desired"), out var desired)) return false;
                    tabletEdit = new(tabletOp, tabletRow, tabletColumn, desired);
                    break;
                case "settings.save":
                    command = PcCommand.SettingsSave;
                    if (!HasRequiredAndOptionalKeys(payload,
                            ["modelId", "voiceId", "autoRead", "lightTheme", "zoom", "contextTokens"],
                            ["chatWidth", "dictationMode", "dictationVadSilenceMs", "dictationDevice", "motion"]) ||
                        !ReadModel(payload.GetProperty("modelId"), out modelId) ||
                        !ReadText(payload.GetProperty("voiceId"), 256, out var voice) ||
                        !ReadBool(payload.GetProperty("autoRead"), out var autoRead) ||
                        !ReadBool(payload.GetProperty("lightTheme"), out var lightTheme) ||
                        !ReadZoom(payload.GetProperty("zoom"), out var settingZoom) ||
                        !payload.GetProperty("contextTokens").TryGetInt32(out var tokens) ||
                        tokens is < 8192 or > 2000000) return false;
                    string? width = null;
                    if (payload.TryGetProperty("chatWidth", out var widthProp) &&
                        (!ReadText(widthProp, 16, out width) || width is not ("Standard" or "Wide" or "Full"))) return false;
                    string? dictationMode = null;
                    if (payload.TryGetProperty("dictationMode", out var modeProp) &&
                        (!ReadText(modeProp, 32, out dictationMode) || dictationMode is not ("Vad" or "PushToTalk"))) return false;
                    int? dictationVadSilenceMs = null;
                    if (payload.TryGetProperty("dictationVadSilenceMs", out var vadProp))
                    {
                        if (!vadProp.TryGetInt32(out var vadMs) || vadMs is < 300 or > 3000) return false;
                        dictationVadSilenceMs = vadMs;
                    }
                    string? dictationDevice = null;
                    if (payload.TryGetProperty("dictationDevice", out var deviceProp) &&
                        !ReadText(deviceProp, 256, out dictationDevice)) return false;
                    bool? motion = null;
                    if (payload.TryGetProperty("motion", out var motionProp))
                    {
                        if (!ReadBool(motionProp, out var motionValue)) return false;
                        motion = motionValue;
                    }
                    settings = new(modelId, voice, autoRead, lightTheme, settingZoom, tokens, width,
                        dictationMode, dictationVadSilenceMs, dictationDevice, motion);
                    break;
                case "settings.save-preferences":
                    command = PcCommand.SettingsSavePreferences;
                    if (!HasRequiredAndOptionalKeys(payload,
                            ["autoRead", "lightTheme", "zoom", "contextTokens"],
                            ["chatWidth", "dictationMode", "dictationVadSilenceMs", "dictationDevice", "motion"]) ||
                        !ReadBool(payload.GetProperty("autoRead"), out var prefAutoRead) ||
                        !ReadBool(payload.GetProperty("lightTheme"), out var prefLightTheme) ||
                        !ReadZoom(payload.GetProperty("zoom"), out var prefZoom) ||
                        !payload.GetProperty("contextTokens").TryGetInt32(out var prefTokens) ||
                        prefTokens is < 8192 or > 2000000) return false;
                    string? prefWidth = null;
                    if (payload.TryGetProperty("chatWidth", out var prefWidthProp) &&
                        (!ReadText(prefWidthProp, 16, out prefWidth) || prefWidth is not ("Standard" or "Wide" or "Full"))) return false;
                    string? prefDictationMode = null;
                    if (payload.TryGetProperty("dictationMode", out var prefModeProp) &&
                        (!ReadText(prefModeProp, 32, out prefDictationMode) || prefDictationMode is not ("Vad" or "PushToTalk"))) return false;
                    int? prefDictationVadSilenceMs = null;
                    if (payload.TryGetProperty("dictationVadSilenceMs", out var prefVadProp))
                    {
                        if (!prefVadProp.TryGetInt32(out var prefVadMs) || prefVadMs is < 300 or > 3000) return false;
                        prefDictationVadSilenceMs = prefVadMs;
                    }
                    string? prefDictationDevice = null;
                    if (payload.TryGetProperty("dictationDevice", out var prefDeviceProp) &&
                        !ReadText(prefDeviceProp, 256, out prefDictationDevice)) return false;
                    bool? prefMotion = null;
                    if (payload.TryGetProperty("motion", out var prefMotionProp))
                    {
                        if (!ReadBool(prefMotionProp, out var prefMotionValue)) return false;
                        prefMotion = prefMotionValue;
                    }
                    settings = new(string.Empty, string.Empty, prefAutoRead, prefLightTheme, prefZoom, prefTokens, prefWidth,
                        prefDictationMode, prefDictationVadSilenceMs, prefDictationDevice, prefMotion);
                    break;
                case "settings.theme":
                    command = PcCommand.SettingsTheme;
                    if (!ExactKeys(payload, "lightTheme") || !ReadBool(payload.GetProperty("lightTheme"), out var onlyLight))
                        return false;
                    themeLight = onlyLight;
                    break;
                default:
                    if (!EmptyCommands.TryGetValue(root.GetProperty("command").GetString() ?? "", out command) ||
                        !ExactKeys(payload)) return false;
                    break;
            }
            lock (_gate)
            {
                error = "replay-or-capacity";
                if (_accepted.Count >= ReplayCapacity || !_accepted.Add(id)) return false;
            }
            request = new PcRequest(id, epoch, revision, command, key, text, modelId, effort, zoom, settings, edit,
                tabletEdit, sourcePreview, confirmIntro, saveStopPoints, replaceRoleAvatar, themeLight, submissionId, materialIds, overrideCheckpointGate,
                targetRoleId, targetCardId, bgmVolume, checkpointUpdate, proactiveEnabled, mentionOnly, coverInput, keepSeats,
                countdownMinutes, allowPartial, speechSpeed);
            error = "";
            return true;
        }
        catch (JsonException) { error = "invalid-envelope"; return false; }
        catch (InvalidOperationException) { error = "invalid-envelope"; return false; }
    }

    private static bool ReadPackageKey(JsonElement element, out PcPackageKey? key)
    {
        key = null;
        if (!ExactKeys(element, "packageId", "packageVersion", "identity") ||
            !ReadKey(element.GetProperty("packageId"), out var packageId) ||
            !ReadKey(element.GetProperty("packageVersion"), out var packageVersion) ||
            !ReadKey(element.GetProperty("identity"), out var identity))
        {
            return false;
        }

        key = new PcPackageKey(packageId, packageVersion, identity);
        return true;
    }

    private static bool ExactKeys(JsonElement value, params string[] expected)
    {
        if (value.ValueKind != JsonValueKind.Object) return false;
        var names = value.EnumerateObject().Select(p => p.Name).ToArray();
        return names.Length == expected.Length &&
            names.Distinct(StringComparer.Ordinal).Count() == expected.Length &&
            names.All(n => expected.Contains(n, StringComparer.Ordinal));
    }
    private static bool HasRequiredAndOptionalKeys(JsonElement value, string[] required, string[] optional)
    {
        if (value.ValueKind != JsonValueKind.Object) return false;
        var names = value.EnumerateObject().Select(p => p.Name).ToArray();
        if (names.Distinct(StringComparer.Ordinal).Count() != names.Length) return false;
        return required.All(r => names.Contains(r, StringComparer.Ordinal)) &&
            names.All(n => required.Contains(n, StringComparer.Ordinal) || optional.Contains(n, StringComparer.Ordinal));
    }
    private static bool ReadGuid(JsonElement value, out Guid id)
    {
        id = Guid.Empty;
        return value.ValueKind == JsonValueKind.String &&
            Guid.TryParseExact(value.GetString(), "D", out id) && id != Guid.Empty;
    }
    private static bool ReadText(JsonElement value, int maximum, out string text)
    {
        text = value.ValueKind == JsonValueKind.String ? value.GetString() ?? "" : "";
        return text.Length <= maximum && !string.IsNullOrWhiteSpace(text) &&
            !text.Any(c => char.IsControl(c) && c is not ('\r' or '\n' or '\t'));
    }
    private static bool ReadModel(JsonElement value, out string model) =>
        ReadText(value, 128, out model) &&
        System.Text.RegularExpressions.Regex.IsMatch(model, @"^(claude|codex|claude-cli|codex-cli)/[a-z0-9.-]+$");
    private static bool ReadZoom(JsonElement value, out double zoom)
    {
        zoom = 0;
        return value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out zoom) &&
            double.IsFinite(zoom) && zoom is >= 0.8 and <= 2.0;
    }
    private static bool ReadBool(JsonElement value, out bool result)
    {
        result = value.ValueKind == JsonValueKind.True;
        return value.ValueKind is JsonValueKind.True or JsonValueKind.False;
    }
    private static bool ReadKey(JsonElement value, out string key)
    {
        key = value.ValueKind == JsonValueKind.String ? value.GetString() ?? "" : "";
        return key.Length is > 0 and <= 256 && !string.IsNullOrWhiteSpace(key) &&
            !key.Any(c => char.IsControl(c) || c is '/' or '\\' or ':');
    }
}
