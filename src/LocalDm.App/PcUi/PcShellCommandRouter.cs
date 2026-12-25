using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using System.Net.Http;
using System.Windows;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Tablet;
using LocalDm.Core.Updates;
using LocalDm.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Voice.Dictation;
using Microsoft.Win32;

namespace LocalDm.App.PcUi;

public sealed record PcAction(string Command, string Label, bool Enabled);
public sealed record PcPhaseRow(int Number, string Title, bool IsCurrent, bool IsPast, string Status);
public sealed record PcPrivateClueOption(string CardId, string Label, string GroupName, string? RecipientRoleId = null, string? ImageUrl = null, double? Ratio = null);
public sealed record PcReleasedMaterialImage(string MaterialId, string ImageUrl);
public sealed record PcPrivateClueReceipt(string RoleId, string CardId, string Label, string PhaseId);
public sealed record PcSessionState(bool HasSession, string? SessionId, int Revision, string State, string Label,
    string Title, string PhaseTitle, string Guidance, string Status, bool StatusIsSuccess,
    IReadOnlyList<PcPhaseRow> Phases, IReadOnlyList<string> Conditions,
    IReadOnlyList<string> PendingMaterials, IReadOnlyList<string> ReleasedMaterials,
    string? RevealedText, string? RestartWarning, IReadOnlyList<PcAction> Actions,
    string PrivateAudio = "",
    IReadOnlyList<PhaseSubmissionProgress>? SubmissionProgress = null,
    [property: JsonIgnore] IReadOnlyList<string>? BackfillableMaterialIds = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool CheckpointGateBlocked = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<string>? RoleIds = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<PcPrivateClueOption>? PrivateClueCards = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<PcPrivateClueReceipt>? PrivateClueReceipts = null,
    long? PhaseElapsedSeconds = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? PublicCoverHash = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] TabletPalettePair? PaletteOverrides = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<PcReleasedMaterialImage>? ReleasedMaterialImages = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? SeatedCount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? UnsealedPagesCount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? MessageCount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? SessionElapsedBaseSeconds = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? SessionClockRunning = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? SessionActiveSinceUtc = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? PhaseClockBaseElapsedSeconds = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<PhaseClueGroupItem>? PhaseNewClueGroups = null);
public sealed record PcMessageAudio(string Kind, string Label, string Url, double DurationSeconds);
public sealed record PcHostMessage(string Id, string Author, string Text, string SpeechState, string SpeechNote, bool CanReplay,
    PcMessageAudio? Audio = null, bool IsError = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? PhaseTitle = null);
public sealed record PcDictationClip(string Id, string Url, double DurationSeconds);
public sealed record PcBgmTrack(string Id, string Title, string PhaseTitle);
public sealed record PcCheckpointItem(int Index, string Label, bool Solved);
public sealed record PcHostState(bool IsBusy, bool IsGenerating, bool IsSpeaking, bool CanSend, bool DictationAvailable,
    bool IsListening, string DictationHint, string InputText, string Status, string ContextUsage,
    string? PendingCorrection, IReadOnlyList<PcHostMessage> Messages,
    IReadOnlyList<PcAction> Actions, string DictationPartial = "", double DictationLevel = 0,
    bool DictationProcessing = false, string CountdownStatus = "",
    int? CurrentSpeechSentenceIndex = null, string? CurrentSpeechSentenceText = null, int? CurrentSpeechSentenceStart = null,
    string? CurrentBgmName = null, bool BgmMuted = false, bool ScriptedPerformanceActive = false,
    bool CanReplayScript = false, bool CanSkipScript = false, bool CanToggleBgmMute = false,
    PcDictationClip? DictationClip = null, bool HasEarlierMessages = false, bool IsLoadingEarlierMessages = false,
    [property: JsonIgnore] string HostAutonomyMode = "Assisted",
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] CuePlaybackCursor? CuePlaybackCursor = null,
    bool CanResumeScript = false,
    bool CanSkipOneScriptStep = false,
    bool CanPauseScript = false,
    string? CurrentBgmId = null, bool BgmPaused = false, int BgmVolume = 100,
    IReadOnlyList<PcBgmTrack>? BgmTracks = null,
    string? SpeakingMessageId = null,
    IReadOnlyList<string>? HintTopics = null,
    IReadOnlyList<PcCheckpointItem>? CheckpointItems = null,
    bool ProactiveSpeechEnabled = false,
    bool TabletMentionOnly = false,
    bool SpeechPaused = false,
    IReadOnlyList<HintTopicState>? HintTopicStates = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] RoundCountdownSnapshot? Countdown = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ActiveModelId = null);
public sealed record PcHostFlowState(
    IReadOnlyList<string> BackfillableMaterialIds,
    bool CheckpointGateBlocked,
    string HostAutonomyMode,
    CuePlaybackCursor? CuePlaybackCursor,
    bool CanResumeScript,
    bool CanSkipOneScriptStep,
    bool CanPauseScript);
public sealed record PcModel(string Id, string Provider, string Label, string Availability, IReadOnlyList<string>? SupportedReasoningEfforts = null);
public sealed record PcVoice(string Id, string Label);
public sealed record PcDiagnosticItem(string Status, string ErrorCode, string Summary, string Detail, long ElapsedMs,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? SetupCommand = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? FolderPath = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<string>? MissingItems = null);
public sealed record PcDiagnosticsState(bool Checking,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? CheckedAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcDiagnosticItem? Mineru = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcDiagnosticItem? Ocr = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcDiagnosticItem? Dictation = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcDiagnosticItem? Voices = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcDiagnosticItem? Models = null);
public sealed record PcSetupState(string ModelId, string VoiceId, bool AutoRead, bool LightTheme, double Zoom,
    int ContextTokens, bool Busy, bool Discovering, string Status, IReadOnlyList<PcModel> Models,
    IReadOnlyList<PcVoice> Voices, string ChatWidth = "Standard", string MineruExecutable = "", string OcrPythonPath = "",
    string HostPrompt = "", string FlowPrompt = "", bool CanExportLogs = false,
    bool DictationAvailable = false, string DictationMode = "Vad", int DictationVadSilenceMs = ToolSettings.DefaultDictationVadSilenceMs,
    string DictationDevice = SetupViewModel.DefaultMicrophoneOption, IReadOnlyList<string>? Microphones = null,
    bool MicTesting = false, double MicLevel = 0, string? LastSelectedPackageId = null, string? CloudVoiceNote = null,
    string UpdateStatus = "尚未检查", bool UpdateCheckBusy = false, bool MineruAvailable = false, bool Motion = true,
    string VoiceStep = "", bool RecordingVoice = false, bool OwnVoice = false, bool Feedback = false,
    string? ExperienceJson = null, string ExperienceStatus = "", IReadOnlyList<string>? Presets = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcDiagnosticsState? Diagnostics = null,
    float SpeechSpeed = 1f);
public sealed record PcChoice(string Value, string Label);
public sealed record PcWizardGroup(string Name, int PageCount, string Kind, IReadOnlyList<PcChoice>? Options = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ImageUrl = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Note = null);
public sealed record PcCheckedRow(string Label, bool Checked);
public sealed record PcWizardFlow(string Title, string Kind, string Hint, bool Editable,
    string Conditions = "", bool ConditionsRemoved = false, bool CanDelete = false,
    IReadOnlyList<PcChoice>? Options = null, IReadOnlyList<PcCheckedRow>? Materials = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? SourceRef = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? SourceImageUrl = null);
public sealed record PcLayerRow(string Label, string Value, IReadOnlyList<string> Options);
public sealed record PcCardCell(string Label, bool Present, string Recipient,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ImageUrl = null);
public sealed record PcCardSheet(string Name, int Rows, int Columns, bool Mirrored, bool HasFace, IReadOnlyList<PcCardCell> Cells,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ImageUrl = null);
public sealed record PcCardGroup(string Name, bool RequiresGrant, bool Flipped, IReadOnlyList<string> Roles, IReadOnlyList<PcCardSheet> Sheets);
public sealed record PcWizardRolePoster(string RelativePath, string FileName, string? AssignedRoleId, IReadOnlyList<string> RoleOptions,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ImageUrl = null);
public sealed record PcWizardBgmTrack(int Order, string Title, string? Artist, string? MatchedAudioPath);
public sealed record PcWizardBgmReview(
    string? TracklistOcrText,
    string? UsageOcrText,
    IReadOnlyList<PcWizardBgmTrack> Tracks,
    IReadOnlyList<string> AudioOptions);
public sealed record PcWizardPreviewPage(string Id, string Label, string? ImageUrl, bool Now);
public sealed record PcWizardBuiltBook(
    string PackageId,
    string PackageVersion,
    string Identity,
    string Title,
    int PlayerCount,
    string? CoverUrl,
    string? Tone,
    bool CanStart,
    IReadOnlyList<string> Lacks,
    string Note);
public sealed record PcWizardState(string Step, string Label, bool FolderSelected, string Title, int PlayerCount,
    string Status, string Progress, string Readiness, bool Busy,
    IReadOnlyList<PcWizardGroup> Groups, IReadOnlyList<PcWizardFlow> Flow, IReadOnlyList<PcAction> Actions,
    IReadOnlyList<PcLayerRow>? Layers = null, IReadOnlyList<PcCheckedRow>? DraftPages = null,
    IReadOnlyList<PcCardGroup>? Cards = null, bool HasBlankFiles = false, bool BlankFilesConfirmed = false,
    bool PublicLayerReviewConfirmed = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcDiagnosticItem? Preflight = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<PcWizardRolePoster>? RolePosters = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcWizardBgmReview? BgmReview = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? DonePages = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? TotalPages = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? EstimatedRemaining = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? FailedPagesText = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<PcWizardPreviewPage>? PreviewPages = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcWizardBuiltBook? BuiltBook = null);
public sealed record PcTabletCard(string Label, bool Granted);
public sealed record PcTabletRole(string Label, bool Admin, IReadOnlyList<PcTabletCard> Cards);
public sealed record PcTabletDevice(string Id, string Label, string RoleName, bool Admin, bool Online);
public sealed record PcSeat(string RoleId, string Name, string? Image, bool Joined, bool Holding,
    bool Online, string? Device, bool Admin, string? DeviceId = null,
    int? ReadPage = null, int? TotalPages = null, bool? StopPointReady = null);
public static class PcSeats
{
    public static PcSeat[] Project(IReadOnlyList<TabletRole> roles, IReadOnlyList<string> claimed,
        IReadOnlyList<string> held, IReadOnlyList<LocalDm.Tablet.TabletSpikeState.ConnectedDevice> devices,
        Func<string, (int? ReadPage, int? TotalPages, bool? StopPointReady)>? readingProgressProvider = null)
        => roles.Select(role =>
        {
            var joined = claimed.Contains(role.RoleId);
            var device = joined ? devices.FirstOrDefault(d => d.RoleId == role.RoleId) : null;
            var progress = joined && readingProgressProvider is not null ? readingProgressProvider(role.RoleId) : default;
            return new PcSeat(role.RoleId, role.DisplayName, role.SeatImage, joined,
                !joined && held.Contains(role.RoleId), device?.Online == true, device?.Label, device?.IsAdmin == true, device?.Id,
                progress.ReadPage, progress.TotalPages, progress.StopPointReady);
        }).ToArray();
}
public sealed record PcTabletAddress(string Url, string Kind, string AdapterName, bool HasGateway, int Rank, bool Recommended);
public sealed record PcTabletTakeoverPin(string ActivePin, string Countdown, string StatusText, bool IsActive, bool IsLockedOut, int RemainingAttempts);
public sealed record PcTabletFirewall(string State, string StatusText, string HintText, string CommandText, bool IsBusy, bool CanConfigure);
public sealed record PcTabletState(bool Running, string Summary, string Status, string? Error,
    string LocalUrl, IReadOnlyList<string> JoinedRoles, IReadOnlyList<string>? Addresses = null,
    string? SelectedAddress = null, IReadOnlyList<PcTabletRole>? Roles = null, string GrantStatus = "",
    int AdminCount = 0, string? QrCodeDataUrl = null,
    IReadOnlyList<PcTabletDevice>? Devices = null, IReadOnlyList<PcSeat>? Seats = null,
    IReadOnlyList<PcTabletAddress>? AddressItems = null,
    PcTabletTakeoverPin? TakeoverPin = null,
    PcTabletFirewall? Firewall = null);
public sealed record PcShellSnapshot(string Page, PcSessionState Session, PcHostState Host, PcSetupState Setup,
    PcWizardState? Wizard, PcTabletState? Tablet);
public sealed record PcCommandReceipt(bool Accepted, string Command);

/// <summary>Explicit native command binding. The receipt acknowledges dispatch only, never game success.
/// Actual revision, public projection and ViewModel status determine completion.
/// Must be called on the WPF dispatcher; never serialize a ViewModel or a raw package.</summary>
public sealed class PcShellCommandRouter(ShellViewModel shell, Window? owner = null,
    Func<PcRequest, bool>? windowCommands = null, WindowsUpdateCheckEntry? updateCheckEntry = null,
    Func<string?, bool>? mineruAvailabilityProbe = null,
    Func<IDisposable>? suspendSnapshots = null)
{
    private IDisposable? SuspendSnapshots() => suspendSnapshots?.Invoke();
    private static readonly ConcurrentDictionary<string, string> CardTokenCache = new(StringComparer.Ordinal);
    private static long _cardTokenHashComputeCount;
    private static readonly string[] ExportedExperiencePresets = ExperiencePack.Presets.Select(x => x.Export()).ToArray();
    private readonly Func<string?, bool> _mineruAvailabilityProbe = mineruAvailabilityProbe ?? (static path => MineruPageExtractor.IsMineruExecutableAvailable(path));
    private string? _cachedMineruPath;
    private bool _hasCachedMineruAvailable;
    private bool _cachedMineruAvailable;

    internal static long CardTokenHashComputeCount => Volatile.Read(ref _cardTokenHashComputeCount);

    internal event Action<string>? StateChanged;

    internal void InvalidateMineruAvailabilityCache()
    {
        Volatile.Write(ref _hasCachedMineruAvailable, false);
    }

    private bool IsMineruAvailable(string? configuredPath)
    {
        var normalized = configuredPath?.Trim() ?? string.Empty;
        if (Volatile.Read(ref _hasCachedMineruAvailable) && string.Equals(_cachedMineruPath, normalized, StringComparison.Ordinal))
        {
            return _cachedMineruAvailable;
        }

        _cachedMineruAvailable = _mineruAvailabilityProbe(normalized);
        _cachedMineruPath = normalized;
        Volatile.Write(ref _hasCachedMineruAvailable, true);
        return _cachedMineruAvailable;
    }

    private sealed record WizardImageEntry(
        string Kind,
        string? FilePath = null,
        int PageNumber = 1,
        int GroupIndex = -1,
        int SheetIndex = -1,
        int CellIndex = -1);

    private readonly ConcurrentDictionary<string, WizardImageEntry> _wizardImageSources = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, byte[]?> _wizardImageBytes = new(StringComparer.OrdinalIgnoreCase);

    private void ClearWizardImageCache()
    {
        _wizardImageSources.Clear();
        _wizardImageBytes.Clear();
    }

    private string? RegisterWizardFileImage(string keySeed, string? filePath, int pageNumber = 1)
    {
        if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath)) return null;
        if (!ScriptFileTypes.IsImage(filePath) && !ScriptFileTypes.IsPdf(filePath)) return null;
        var token = CardToken("wiz:" + keySeed);
        if (_wizardImageSources.Count > 2048) ClearWizardImageCache();
        _wizardImageSources[token] = new WizardImageEntry("file", filePath, Math.Max(1, pageNumber));
        return "/wizard-image/" + token;
    }

    private string RegisterWizardSheetImage(string keySeed, int groupIndex, int sheetIndex)
    {
        var token = CardToken("wiz-sheet:" + keySeed);
        if (_wizardImageSources.Count > 2048) ClearWizardImageCache();
        _wizardImageSources[token] = new WizardImageEntry("sheet", GroupIndex: groupIndex, SheetIndex: sheetIndex);
        return "/wizard-image/" + token;
    }

    private string RegisterWizardCellImage(string keySeed, int groupIndex, int sheetIndex, int cellIndex)
    {
        var token = CardToken("wiz-cell:" + keySeed);
        if (_wizardImageSources.Count > 2048) ClearWizardImageCache();
        _wizardImageSources[token] = new WizardImageEntry("cell", GroupIndex: groupIndex, SheetIndex: sheetIndex, CellIndex: cellIndex);
        return "/wizard-image/" + token;
    }

    private string RegisterWizardBuiltCover(string keySeed)
    {
        var token = CardToken("wiz-cover:" + keySeed);
        if (_wizardImageSources.Count > 2048) ClearWizardImageCache();
        _wizardImageSources[token] = new WizardImageEntry("built-cover");
        return "/wizard-image/" + token;
    }

    /// <summary>直接读本机文件的图可以放到后台画，不碰界面对象。</summary>
    private readonly Lock _sheetImageGate = new();

    /// <summary>要现画的图（渲染 PDF、读整版大图、切卡），得放到后台，不然一屏卡片会把窗口卡住几秒。</summary>
    internal bool WizardImageIsSlow(string token) => _wizardImageSources.TryGetValue(token, out var entry) && entry.Kind != "built-cover";

    internal byte[]? WizardImage(string token)
    {
        if (string.IsNullOrWhiteSpace(token) || shell.Import is not { } wizard) return null;
        if (!_wizardImageSources.TryGetValue(token, out var entry)) return null;
        if (_wizardImageBytes.TryGetValue(token, out var cached)) return cached;

        byte[]? bytes = null;
        try
        {
            if (entry.Kind == "file" && !string.IsNullOrWhiteSpace(entry.FilePath) && File.Exists(entry.FilePath))
            {
                bytes = PublicIntroService.TryRenderPreview(entry.FilePath, entry.PageNumber);
            }
            else if (entry.Kind == "sheet"
                && entry.GroupIndex >= 0 && entry.GroupIndex < wizard.CardGroups.Count
                && entry.SheetIndex >= 0 && entry.SheetIndex < wizard.CardGroups[entry.GroupIndex].Sheets.Count)
            {
                var sheetRow = wizard.CardGroups[entry.GroupIndex].Sheets[entry.SheetIndex];
                // 只给有卡的那一块，前端画的刀缝才对得上
                var found = sheetRow.Proposal;
                var area = sheetRow.Group.Flipped && found.Face is not null ? found.Detected.FaceRegion : found.Detected.BackRegion;
                var whole = new GridLayout { Rows = 1, Columns = 1, Region = area, ValidSlots = [new GridSlot(0, 0)] };
                bytes = EncodeRasterAsJpeg(GridCardCropper.Crop(SheetImage(sheetRow), whole)[0].Image, maxDimension: 1200);
            }
            else if (entry.Kind == "cell"
                && entry.GroupIndex >= 0 && entry.GroupIndex < wizard.CardGroups.Count
                && entry.SheetIndex >= 0 && entry.SheetIndex < wizard.CardGroups[entry.GroupIndex].Sheets.Count)
            {
                var sheetRow = wizard.CardGroups[entry.GroupIndex].Sheets[entry.SheetIndex];
                if (entry.CellIndex >= 0 && entry.CellIndex < sheetRow.Cells.Count)
                {
                    var cellRow = sheetRow.Cells[entry.CellIndex];
                    var proposal = sheetRow.Proposal;
                    var flipped = sheetRow.Group.Flipped && proposal.Face is not null;
                    var region = flipped ? proposal.Detected.FaceRegion : proposal.Detected.BackRegion;
                    var layout = new GridLayout { Rows = sheetRow.Rows, Columns = sheetRow.Columns, Region = region, ValidSlots = [cellRow.Slot] };
                    var cut = GridCardCropper.Crop(SheetImage(sheetRow), layout)[0].Image;
                    bytes = EncodeRasterAsJpeg(cut, maxDimension: 360);
                }
            }
            else if (entry.Kind == "built-cover" && wizard.BuiltPackage is { } built)
            {
                bytes = shell.Library.PublicCoverFor(built)?.Jpeg;
            }
        }
        catch (Exception)
        {
            bytes = null;
        }

        if (bytes is not null && _wizardImageBytes.Count < 512)
        {
            _wizardImageBytes[token] = bytes;
        }
        return bytes;
    }

    // 同一版的几十格会同时来要图，大图只读一次
    private RasterImage SheetImage(ImportCardSheetRow sheet) { lock (_sheetImageGate) return sheet.ListedImage(); }

    private static byte[]? EncodeRasterAsJpeg(RasterImage image, int maxDimension)
    {
        if (image.Width <= 0 || image.Height <= 0) return null;
        var longest = Math.Max(image.Width, image.Height);
        var step = longest > maxDimension ? Math.Max(1, (int)Math.Ceiling((double)longest / maxDimension)) : 1;
        RasterImage target;
        if (step > 1)
        {
            target = new RasterImage(Math.Max(1, image.Width / step), Math.Max(1, image.Height / step));
            for (var y = 0; y < target.Height; y++)
            {
                for (var x = 0; x < target.Width; x++)
                {
                    target.Set(x, y, image.Get(x * step, y * step));
                }
            }
        }
        else
        {
            target = image;
        }

        var bitmap = System.Windows.Media.Imaging.BitmapSource.Create(
            target.Width,
            target.Height,
            96,
            96,
            System.Windows.Media.PixelFormats.Rgb24,
            null,
            target.Pixels,
            target.Width * 3);
        bitmap.Freeze();
        var encoder = new System.Windows.Media.Imaging.JpegBitmapEncoder { QualityLevel = 82 };
        encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(bitmap));
        using var stream = new MemoryStream();
        encoder.Save(stream);
        return stream.ToArray();
    }

    internal byte[]? SeatImage(string key) => shell.Library.Tablet?.SeatImage(key);

    // 卡面只给「当前可以私发」的那几张：先按同一份选项列表把 token 对回 cardId，再按平板同款就绪规则取图。
    // 取不到就 404，前端退回纯文字卡，不拿别的图顶替。
    internal byte[]? CardImage(string token)
    {
        var content = shell.Library.Tablet?.TabletContent;
        return ResolveCardImage(shell.Host.AvailablePrivateClueOptions, content, token);
    }

    // 公屏已公开材料是另一套授权：只认真正已经在公屏放出去的那几张，绝不能拿可私发的当公开图。
    internal byte[]? PublicCardImage(string token)
    {
        var content = shell.Library.Tablet?.TabletContent;
        return ResolveCardImage(shell.Host.PublishedClueCards, content, token);
    }

    internal static byte[]? ResolveCardImage(IReadOnlyList<PrivateClueOption> scope, ITabletContent? content, string token)
    {
        if (string.IsNullOrWhiteSpace(token) || content is null) return null;
        var match = scope.FirstOrDefault(option => string.Equals(CardToken(option.CardId), token, StringComparison.OrdinalIgnoreCase));
        if (match is null) return null;
        return content.TryGetCardImage(match.CardId, TabletCardSide.Front, out var bytes, out _, out _) ? bytes : null;
    }

    // 旧签名保留给已有调用方与测试：不传作用域时不取图。
    internal static byte[]? ResolveCardImage(IReadOnlyList<PrivateClueOption> scope, Func<string, byte[]?> load, string token)
    {
        if (string.IsNullOrWhiteSpace(token)) return null;
        var match = scope.FirstOrDefault(option => string.Equals(CardToken(option.CardId), token, StringComparison.OrdinalIgnoreCase));
        return match is null ? null : load(match.CardId);
    }

    internal static string CardToken(string cardId)
    {
        if (CardTokenCache.TryGetValue(cardId, out var cached)) return cached;
        Interlocked.Increment(ref _cardTokenHashComputeCount);
        var computed = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(cardId)));
        if (CardTokenCache.Count < 4096)
        {
            CardTokenCache.TryAdd(cardId, computed);
        }
        return computed;
    }

    // 来源只能是当前已装包的审核封面。快照不携带字节，实际取图时重新检查归属及授权。
    private PublicCover? ActiveCover()
    {
        var session = shell.Host.Session;
        return shell.IsHostActive && session.Projection is not null
            ? shell.Library.PublicCoverFor(session.Package) : null;
    }

    // 公屏材料只怌真实已公开的那几条；对不上就不发 URL，前端退回文字块。
    internal static IReadOnlyList<PcReleasedMaterialImage>? PublishedMaterialImages(
        IReadOnlyList<string> released, IReadOnlyList<PrivateClueOption> publishedCards)
    {
        if (released.Count == 0 || publishedCards.Count == 0) return null;
        var byGroupName = new Dictionary<string, PrivateClueOption>(publishedCards.Count, StringComparer.Ordinal);
        var byCardId = new Dictionary<string, PrivateClueOption>(publishedCards.Count, StringComparer.Ordinal);
        foreach (var card in publishedCards)
        {
            if (!string.IsNullOrEmpty(card.GroupName))
            {
                byGroupName.TryAdd(card.GroupName, card);
            }
            if (!string.IsNullOrEmpty(card.CardId))
            {
                byCardId.TryAdd(card.CardId, card);
            }
        }

        var rows = new List<PcReleasedMaterialImage>(released.Count);
        foreach (var materialId in released)
        {
            if (string.IsNullOrWhiteSpace(materialId)) continue;
            if (!byGroupName.TryGetValue(materialId, out var card) && !byCardId.TryGetValue(materialId, out card))
            {
                continue;
            }
            rows.Add(new PcReleasedMaterialImage(materialId, "/public-card-image/" + CardToken(card.CardId)));
        }
        return rows.Count == 0 ? null : rows;
    }

    // 点「进入复盘」后已结束推进，但仍在同一局主持页读公开正文。退回大厅后 ActiveCover 返回空。
    private static string? BackdropHash(string state, PublicCover? cover, bool hasRevealedText) =>
        state is nameof(SessionState.Playing) or nameof(SessionState.Paused) or nameof(SessionState.Revealed)
        || (state == nameof(SessionState.Completed) && hasRevealedText)
            ? cover?.Hash : null;

    internal byte[]? BackdropImage(string hash)
    {
        var session = shell.Host.Session;
        return ResolveBackdrop(session.SessionStateText, ActiveCover(), hash, session.HasRevealedText);
    }

    internal static byte[]? ResolveBackdrop(string state, PublicCover? approved, string hash, bool hasRevealedText = false) =>
        approved is not null && hash.Length == 64 &&
        string.Equals(hash, BackdropHash(state, approved, hasRevealedText), StringComparison.Ordinal)
            ? approved.Jpeg : null;

    private static readonly HttpClient UpdateHttpClient = new(new HttpClientHandler { AllowAutoRedirect = false });
    private readonly WindowsUpdateCheckEntry _updateCheckEntry = updateCheckEntry ??
        new WindowsUpdateCheckEntry(UpdateHttpClient, null, null);
    private CancellationTokenSource? _updateCheckCancellation;
    private string _updateStatus = "尚未检查";
    private bool _updateCheckBusy;

    public PcShellSnapshot Snapshot()
    {
        var host = shell.Host;
        var session = host.Session;
        var setup = shell.Setup;
        var wizard = shell.Import;
        var tablet = shell.Library.Tablet;
        var seats = tablet?.CurrentSeatState;
        var currentSession = session.Session;
        var clockAnchor = host.GetSessionClockAnchor();
        var sessionLabel = currentSession is null || currentSession.State == SessionState.Prepared
            ? string.Empty
            : FormatElapsed(clockAnchor.SessionBaseElapsedSeconds);
        long? sessionElapsedBaseSeconds = currentSession is null ? null : clockAnchor.SessionBaseElapsedSeconds;
        bool? sessionClockRunning = currentSession is null ? null : clockAnchor.ClockRunning;
        string? sessionActiveSinceUtc = clockAnchor.ActiveSinceUtc?.UtcDateTime.ToString("O");
        long? phaseClockBaseElapsedSeconds = currentSession is null ? null : clockAnchor.PhaseBaseElapsedSeconds;
        List<PcAction> flow = [];
        Add(flow, session.IsStartVisible, session.CanStart, "session.start", session.StartLabel);
        Add(flow, session.IsAdvanceVisible, session.CanAdvance, "session.advance", session.AdvanceLabel);
        Add(flow, session.IsRevertVisible, session.CanRevert, "session.revert", session.PreviousPhaseTitle is { } prevTitle ? $"退回 · {prevTitle}" : "退回上一环");
        Add(flow, session.IsRevealVisible, session.CanReveal, "session.reveal", session.RevealLabel);
        Add(flow, session.IsCompleteVisible, session.CanComplete, "session.complete", session.CompleteLabel);
        Add(flow, session.IsPauseResumeVisible, session.CanPauseResume, "session.pause-resume", session.PauseResumeLabel);
        Add(flow, session.IsRestartVisible, session.CanRestart, "session.restart", "重新开始");
        Add(flow, session.IsRestartConfirming, session.CanRestart, "session.confirm-restart", "确认重新开始");
        Add(flow, session.IsRestartConfirming, true, "session.cancel-restart", "取消重新开始");
        Add(flow, host.HasUndispatchedPrivateAudio, host.HasUndispatchedPrivateAudio, "session.dispatch-private-audio", "发本幕专属音频");
        Add(flow, host.HasPhaseAudioCue, host.HasPhaseAudioCue, "host.toggle-phase-audio",
            host.IsPhaseAudioPlaying ? "停止本幕音频" : "播放本幕音频");
        List<PcAction> hostActions = [];
        Add(hostActions, host.ShowOpeningSpeech, host.OpeningSpeechCommand.CanExecute(null), "host.opening", "请主持人开场");
        Add(hostActions, host.CurrentBgmName is not null, host.CanToggleBgmMute,
            "host.toggle-bgm", host.IsBgmMuted ? "恢复背景音乐" : "静音背景音乐");
        Add(hostActions, host.CanReplayPhaseScript, host.ReplayPhaseScriptCommand.CanExecute(null),
            "host.replay-script", "重播本幕台词");
        Add(hostActions, host.IsScriptedPerformanceActive, host.SkipPhaseScriptCommand.CanExecute(null),
            "host.skip-script", "跳过直读");
        Add(hostActions, host.CanResumeScript, host.ResumePhaseScriptCommand.CanExecute(null),
            "host.resume-script", "继续演出");
        Add(hostActions, host.CanSkipOneScriptStep, host.SkipOneScriptStepCommand.CanExecute(null),
            "host.skip-one-script", "跳过当前步");
        Add(hostActions, host.CanPauseScript, host.PausePhaseScriptCommand.CanExecute(null),
            "host.pause-script", "暂停演出");
        Add(hostActions, host.ShowSuggestions, host.AskStatusCommand.CanExecute(null), "host.ask-status", "询问状态");
        Add(hostActions, host.ShowSuggestions, host.AskRulesCommand.CanExecute(null), "host.ask-rules", "询问规则");
        Add(hostActions, host.CanRequestHint, host.RequestHintCommand.CanExecute(null), "host.request-hint", "要一条提示");
        Add(hostActions, true, host.CanCompact, "host.compact", "整理上下文");
        Add(hostActions, host.HasPendingCorrection, host.ConfirmCorrectionCommand.CanExecute(null), "host.confirm-correction", "就这么办");
        Add(hostActions, host.HasPendingCorrection, host.DismissCorrectionCommand.CanExecute(null), "host.dismiss-correction", "不用");
        var diagnostics = Volatile.Read(ref _diagnostics);
        PcWizardState? wizardState = null;
        if (wizard is not null)
        {
            if (shell.Current == shell.Import && diagnostics is null)
            {
                CheckDiagnostics();
                diagnostics = Volatile.Read(ref _diagnostics);
            }
            List<PcAction> actions = [];
            Add(actions, wizard.IsFolderStep, !wizard.Busy, "wizard.choose-folder", "选择目录");
            Add(actions, !wizard.IsDoneStep, wizard.CanGoNext, "wizard.next", "下一步");
            Add(actions, !wizard.IsFolderStep, wizard.CanGoBack, "wizard.back", "上一步");
            Add(actions, true, wizard.IsExtractingStep || !wizard.Busy, "wizard.cancel", "取消导入");
            Add(actions, wizard.IsFlowStep, wizard.CanBuild, "wizard.build", "构建剧本包");
            Add(actions, wizard.IsFlowStep, !wizard.Busy, "wizard.add-step", "添加环节");
            Add(actions, wizard.IsFlowStep, wizard.RedraftSelectedPagesCommand.CanExecute(null), "wizard.redraft", "按选页重新起草");
            Add(actions, wizard.IsFlowStep, wizard.ConfirmPublicLayerReviewCommand.CanExecute(null), "wizard.confirm-public", "确认公共层审核");
            Add(actions, wizard.IsDoneStep, wizard.OpenBuiltCommand.CanExecute(null), "wizard.finish", "打开已导入剧本");
            Add(actions, wizard.IsDoneStep && wizard.HasCardGroups, wizard.SaveCardsCommand.CanExecute(null), "wizard.save-cards", "保存额外材料");
            var folderSeed = wizard.FolderPath ?? string.Empty;
            var groupRows = wizard.Groups.Select(g =>
            {
                var firstFile = wizard.IsGroupsStep ? wizard.ResolveGroupFirstFile(g.Name) : null;
                var imageUrl = firstFile is not null
                    ? RegisterWizardFileImage($"group:{folderSeed}:{g.Name}:{firstFile}", firstFile, 1)
                    : null;
                return new PcWizardGroup(g.Name, g.PageCount, g.Kind.ToString(),
                    g.KindOptions.Select(o => new PcChoice(o.Value.ToString(), o.Label)).ToArray(),
                    imageUrl, g.Summary);
            }).ToArray();

            var flowRows = wizard.FlowSteps.Select(f =>
            {
                string? sourceImgUrl = null;
                if (wizard.IsFlowStep && !string.IsNullOrWhiteSpace(f.SourceRef))
                {
                    var resolved = wizard.ResolveSourceRefPage(f.SourceRef);
                    if (resolved is { } page)
                    {
                        sourceImgUrl = RegisterWizardFileImage($"src:{folderSeed}:{page.FilePath}:{page.PageNumber}", page.FilePath, page.PageNumber);
                    }
                }
                return new PcWizardFlow(f.IsHidden ? "待审核环节" : f.Title,
                    f.KindLabel, f.DisplayHint, f.IsEditable, f.IsHidden ? "" : f.ConditionsText,
                    f.ConditionsRemoved, wizard.CanDelete(f), f.KindOptions.Select(o => new PcChoice(o.Value.ToString(), o.Label)).ToArray(),
                    f.MaterialChoices.Select(c => new PcCheckedRow(c.Name, c.IsChecked)).ToArray(),
                    f.SourceRefDisplay, sourceImgUrl);
            }).ToArray();

            var builtPkg = wizard.BuiltPackage;
            var cardRows = wizard.CardGroups.Select((g, gi) => new PcCardGroup(g.Name, g.RequiresGrant, g.Flipped, g.RoleOptions,
                g.Sheets.Select((s, si) =>
                {
                    var sheetUrl = wizard.IsDoneStep
                        ? RegisterWizardSheetImage($"{builtPkg?.Identity ?? folderSeed}:{gi}:{si}:{g.Flipped}", gi, si)
                        : null;
                    return new PcCardSheet(s.Name, s.Rows, s.Columns, s.Mirrored, s.HasFace,
                        s.Cells.Select((c, ci) =>
                        {
                            var cellUrl = wizard.IsDoneStep && c.HasCard
                                ? RegisterWizardCellImage($"{builtPkg?.Identity ?? folderSeed}:{gi}:{si}:{ci}:{g.Flipped}:{s.Rows}x{s.Columns}", gi, si, ci)
                                : null;
                            return new PcCardCell(c.Label, c.HasCard, c.SelectedRole, cellUrl);
                        }).ToArray(),
                        sheetUrl);
                }).ToArray())).ToArray();

            IReadOnlyList<PcWizardPreviewPage>? previewPages = null;
            if (wizard.IsExtractingStep)
            {
                var window = wizard.GetExtractionPreviewWindow(5);
                var mapped = new List<PcWizardPreviewPage>(window.Count);
                foreach (var item in window)
                {
                    var url = RegisterWizardFileImage($"extract:{folderSeed}:{item.FilePath}:{item.PageNumber}", item.FilePath, item.PageNumber);
                    if (url is not null)
                    {
                        mapped.Add(new PcWizardPreviewPage(item.Id, item.Label, url, item.Now));
                    }
                }
                if (mapped.Count > 0) previewPages = mapped;
            }

            PcWizardBuiltBook? builtBook = null;
            if (wizard.IsDoneStep && builtPkg is not null)
            {
                var builtCover = shell.Library.PublicCoverFor(builtPkg);
                var builtCoverUrl = builtCover is not null
                    ? RegisterWizardBuiltCover($"{builtPkg.PackageId}:{builtPkg.Version}:{builtCover.Hash}")
                    : null;
                builtBook = new PcWizardBuiltBook(
                    builtPkg.PackageId,
                    builtPkg.Version,
                    builtPkg.Identity,
                    builtPkg.Title,
                    builtPkg.PlayerCount,
                    builtCoverUrl,
                    builtCover?.Palette?.Dark.High,
                    wizard.CanStartAfterBuild,
                    wizard.ReadinessLacks,
                    wizard.ReadinessText);
            }

            wizardState = new(wizard.Step.ToString(), wizard.StepLabel, !string.IsNullOrWhiteSpace(wizard.FolderPath),
                wizard.Title, wizard.PlayerCount, wizard.Status, wizard.ProgressText, wizard.ReadinessText,
                wizard.Busy, groupRows, flowRows, actions,
                wizard.LayeringPages.Select(p => new PcLayerRow(p.PageLabel, p.Layer, p.LayerOptions)).ToArray(),
                wizard.FlowDraftPageOptions.Select(p => new PcCheckedRow(p.DisplayLabel, p.IsSelected)).ToArray(),
                cardRows,
                wizard.HasBlankFiles, wizard.BlankFilesConfirmed, wizard.PublicLayerReviewConfirmed,
                diagnostics?.Mineru is { Status: not "ok" } preflight ? preflight : null,
                wizard.IsFlowStep && wizard.RolePosterEntries.Count > 0
                    ? wizard.RolePosterEntries.Select(entry =>
                    {
                        var posterPath = wizard.ResolveRolePosterFile(entry.RelativePath);
                        var posterUrl = posterPath is not null
                            ? RegisterWizardFileImage($"poster:{folderSeed}:{entry.RelativePath}", posterPath, 1)
                            : null;
                        return new PcWizardRolePoster(
                            entry.RelativePath,
                            entry.RelativePath.Split('/').LastOrDefault(s => s.Length > 0) ?? entry.RelativePath,
                            entry.AssignedRoleId,
                            wizard.AvailableRoleNames,
                            posterUrl);
                    }).ToArray()
                    : null,
                wizard.IsFlowStep && wizard.CurrentBgmManifest is { } bgm
                    ? new PcWizardBgmReview(
                        bgm.TracklistOcr?.EffectiveText,
                        bgm.UsageOcr?.EffectiveText,
                        bgm.Tracks.OrderBy(t => t.Index).Select(t => new PcWizardBgmTrack(t.Index, t.Title, t.Artist, t.MatchedAudioRelativePath)).ToArray(),
                        wizard.AvailableAudioPaths)
                    : null,
                wizard.IsExtractingStep ? wizard.ExtractedPageCount : null,
                wizard.IsExtractingStep ? wizard.TotalExtractPageCount : null,
                wizard.IsExtractingStep && !string.IsNullOrWhiteSpace(wizard.EstimatedRemainingText) ? wizard.EstimatedRemainingText : null,
                wizard.IsExtractingStep && !string.IsNullOrWhiteSpace(wizard.FailedPagesText) ? wizard.FailedPagesText
                    : wizard.IsFlowStep && wizard.FailedFilesText.Length > 0 ? wizard.FailedFilesText : null,
                previewPages,
                builtBook);
        }
        var cover = ActiveCover();
        var (seatedCount, unsealedPagesCount) = seats?.GetRestartSummary() ?? (0, 0);
        IReadOnlyList<PhaseClueGroupItem>? phaseNewClueGroups = session.Package is { } pkg && session.Projection is { } proj
            ? TabletQueries.ResolveCurrentPhaseNewClueGroups(host.WithTabletGroupNames(pkg), proj.CurrentPhase.PhaseId)
            : null;
        return new(shell.Current == shell.Import && wizard is not null ? "wizard" :
            shell.IsHostActive ? "host" : shell.IsSetupActive ? "settings" : "library",
            new(session.Projection is not null, session.Projection?.SessionId, session.Revision, session.SessionStateText,
                sessionLabel, session.PublicTitle, session.PhaseTitle, session.Hint, session.Status, session.StatusIsSuccess,
                session.PhaseRail.Select(p => new PcPhaseRow(p.Number, p.Title, p.IsCurrent, p.IsPast, p.Status)).ToArray(),
                session.PhaseConditions.ToArray(), [], session.ReleasedMaterials.ToArray(),
                session.HasRevealedText ? session.RevealedText : null, session.IsRestartConfirming ? session.RestartWarning : null, flow,
                host.PrivateAudioProgressText, session.SubmissionProgress.ToArray(),
                [], session.CheckpointGateBlocked,
                host.AvailableRoleIds is { Count: > 0 } roleIds ? roleIds : null,
                host.AvailablePrivateClueOptions is { Count: > 0 } clueOptions
                    ? clueOptions.Select(c => new PcPrivateClueOption(c.CardId, c.Label, c.GroupName, c.RecipientRoleId,
                        "/card-image/" + CardToken(c.CardId), c.Ratio)).ToArray()
                    : null,
                host.PrivateClueReceipts is { Count: > 0 } clueReceipts
                    ? clueReceipts.Select(r => new PcPrivateClueReceipt(r.RoleId, r.CardId, r.Label, r.PhaseId)).ToArray()
                    : null,
                clockAnchor.StablePhaseElapsedSeconds, BackdropHash(session.SessionStateText, cover, session.HasRevealedText), cover?.Palette,
                PublishedMaterialImages(session.ReleasedMaterials, host.PublishedClueCards),
                seatedCount, unsealedPagesCount, host.Messages.Count,
                sessionElapsedBaseSeconds, sessionClockRunning, sessionActiveSinceUtc, phaseClockBaseElapsedSeconds,
                phaseNewClueGroups),
            new(host.IsBusy, host.IsGenerating, host.IsSpeaking, host.CanSendWithModel, host.DictationAvailable,
                host.IsListening, host.DictationHint, host.InputText, host.Status, host.ContextUsageText,
                host.HasPendingCorrection ? host.PendingCorrectionText : null,
                host.Messages.Select(m => new PcHostMessage(m.Id, m.AuthorName, m.Text,
                    m.SpeechState.ToString(), m.SpeechNote, m.CanReplay && m.ReplayCommand?.CanExecute(null) == true,
                    MessageAudio(m), m.IsError, host.TryGetMessagePhaseTitle(m.Id))).ToArray(),
                hostActions, host.DictationPartial, host.DictationLevel, host.DictationProcessing, host.CountdownStatus,
                host.CurrentSpeechSentenceIndex, host.CurrentSpeechSentenceText, host.CurrentSpeechSentenceStart,
                host.CurrentBgmName, host.IsBgmMuted, host.IsScriptedPerformanceActive,
                host.CanReplayPhaseScript, host.IsScriptedPerformanceActive, host.CanToggleBgmMute,
                host.HasDictationClip && host.DictationClipId is { } clipId
                    ? new PcDictationClip(clipId, $"/audio/dictation/{Uri.EscapeDataString(clipId)}", host.DictationClipSeconds)
                    : null,
                host.HasEarlierMessages,
                host.IsLoadingEarlierMessages,
                host.HostAutonomyMode.ToString(),
                host.CuePlaybackCursor,
                host.CanResumeScript,
                host.CanSkipOneScriptStep,
                host.CanPauseScript,
                host.CurrentBgmId,
                host.IsBgmPaused,
                host.BgmVolume,
                host.BgmTracks.Select(t => new PcBgmTrack(t.Id, t.Title, t.PhaseTitle)).ToArray(),
                host.SpeakingMessageId,
                host.HintTopics,
                host.CheckpointItems.Select(c => new PcCheckpointItem(c.Index, c.Label, c.Solved)).ToArray(),
                host.ProactiveSpeechEnabled,
                host.TabletMentionOnly, host.IsSpeechPaused, host.HintTopicStates,
                host.ReadCountdownSnapshot(),
                host.ActiveFallbackModelId),
            new(setup.ModelId, setup.VoiceId, setup.AutoRead, setup.LightTheme, setup.UiScale, setup.ContextWindowTokens,
                setup.Busy, setup.Discovering, setup.Status,
                setup.NativeModels.Where(m => !string.IsNullOrWhiteSpace(m.ModelId)).Select(m =>
                    new PcModel(m.ModelId, m.ProviderLabel, m.DisplayName, m.Availability.ToString(), m.SupportedReasoningEfforts)).ToArray(),
                setup.AvailableVoices.Select(v => new PcVoice(v.Name, v.DisplayName)).ToArray(),
                setup.ChatWidthMode.ToString(), setup.MineruExecutable, setup.OcrPythonPath,
                setup.HostPromptText, setup.FlowDraftPromptText, setup.ExportLogsCommand.CanExecute(null),
                setup.HasDictation, setup.DictationMode.ToString(), setup.DictationVadSilenceMs,
                setup.SelectedMicrophone, setup.AvailableMicrophones.ToArray(),
                setup.IsTestingMic, setup.MicTestLevel, setup.LastSelectedPackageId, setup.CloudVoiceNote,
                _updateStatus, _updateCheckBusy,
                IsMineruAvailable(setup.MineruExecutable), setup.Motion,
                setup.VoiceStep, setup.CanCancelVoice, setup.HasOwnedVoice, setup.FeedbackEnabled,
                setup.CurrentSettings.Experience?.Export(), setup.ExperienceStatus,
                ExportedExperiencePresets, diagnostics, setup.SpeechSpeed),
            wizardState,
            tablet is null ? null : BuildTabletState(
                tablet,
                seats,
                LocalDm.Core.Tablet.ReadingRounds.At(session.Package?.Phases, currentSession?.CurrentPhaseId)));
    }

    private static PcTabletState BuildTabletState(TabletJoinViewModel tablet, TabletSpikeState? seats, int readingRound = 0)
    {
        var devices = tablet.ConnectedDevices
            .Select(d => new PcTabletDevice(d.Id, d.Label, d.RoleName, d.IsAdmin, d.Online))
            .ToArray();

        return new PcTabletState(
            tablet.IsRunning,
            tablet.JoinedSummary,
            tablet.Status,
            tablet.ErrorText,
            tablet.LocalUrl,
            tablet.JoinedRoles.Select(r => r.DisplayName).ToArray(),
            tablet.Addresses.ToArray(),
            tablet.SelectedAddress,
            tablet.JoinedRoles.Select(r =>
                new PcTabletRole(r.DisplayName, r.IsAdmin, r.PrivateCards.Select(c => new PcTabletCard(c.Label, c.IsGranted)).ToArray())).ToArray(),
            tablet.PrivateGrantStatus,
            tablet.AdminCount,
            tablet.QrCodeDataUrl,
            devices,
            PcSeats.Project(tablet.TabletContent.Roles, seats?.ClaimedRoles.ToArray() ?? [],
                seats?.HeldSeats ?? [], seats?.ConnectedDevices() ?? [],
                seats is null ? null : roleId => ProjectSeatReadingProgress(seats, roleId, readingRound)),
            tablet.AddressItems.Select(a => new PcTabletAddress(a.Url, a.Kind, a.AdapterName, a.HasGateway, a.Rank, a.Recommended)).ToArray(),
            new PcTabletTakeoverPin(
                tablet.ActiveTakeoverPin,
                tablet.TakeoverPinCountdown,
                tablet.TakeoverPinStatusText,
                tablet.IsTakeoverPinActive,
                tablet.IsTakeoverPinLockedOut,
                tablet.TakeoverPinRemainingAttempts),
            new PcTabletFirewall(
                tablet.FirewallState.ToString(),
                tablet.FirewallStatusText,
                tablet.FirewallHintText,
                tablet.FirewallCommandText,
                tablet.IsFirewallBusy,
                tablet.CanConfigureFirewall));
    }

    /// <summary>返回向后兼容的混合控流补充快照（供 host.flow-state 查询）。</summary>
    public PcHostFlowState FlowSnapshot()
    {
        var host = shell.Host;
        var session = host.Session;
        return new(
            [],
            session.CheckpointGateBlocked,
            host.HostAutonomyMode.ToString(),
            host.CuePlaybackCursor,
            host.CanResumeScript,
            host.CanSkipOneScriptStep,
            host.CanPauseScript);
    }

    private static void Add(List<PcAction> list, bool visible, bool enabled, string command, string label)
    { if (visible) list.Add(new(command, label, enabled)); }

    private static (int? ReadPage, int? TotalPages, bool? StopPointReady) ProjectSeatReadingProgress(
        LocalDm.Tablet.TabletSpikeState seats, string roleId, int readingRound = 0)
    {
        var (opened, stopPage, totalPages) = seats.GetReadingProgress(roleId, readingRound);
        return totalPages <= 0 ? default : (opened, totalPages, opened >= stopPage);
    }

    private static string FormatElapsed(long elapsedSeconds) =>
        $"{elapsedSeconds / 60}:{elapsedSeconds % 60:00}";

    /// <summary>
    /// 一条消息顶部该放什么声音：
    /// - 玩家原声（公屏里的 audio_clip 块）→ 真实音频，走同源的 <c>/audio/recording/…</c>；
    /// - 主持回复还没有落地的音频文件 → 只给重播指令，点一下让宿主重新开口。
    /// 两者在界面上是同一种单行胶囊，只有「能不能拖动」不同。
    /// </summary>
    private static PcMessageAudio? MessageAudio(ChatMessage message)
    {
        if (message.Blocks is { } blocks
            && blocks.OfType<AudioClipChatBlock>().LastOrDefault(c => !string.IsNullOrWhiteSpace(c.CueId)) is { } clip)
        {
            return new PcMessageAudio("recording", clip.Label, $"/audio/recording/{Uri.EscapeDataString(clip.CueId)}",
                clip.DurationSeconds ?? 0);
        }

        return message.CanReplay ? new PcMessageAudio("replay", "主持语音", "", 0) : null;
    }

    public object? Dispatch(PcRequest request)
    {
        var host = shell.Host; var session = host.Session; var setup = shell.Setup;
        var wizard = shell.Import; var tablet = shell.Library.Tablet;
        if (request.Command == PcCommand.StateGet) return Snapshot();
        if (request.Command == PcCommand.HostFlowState) return FlowSnapshot();
        if (request.Command == PcCommand.LibraryConfirmIntro) return ConfirmIntro(request.ConfirmIntro);
        if (request.Command == PcCommand.LibrarySaveStopPoints) return SaveStopPoints(request.SaveStopPoints);
        if (request.Command == PcCommand.LibraryReanalyzeStopPoints) return ReanalyzeStopPoints(request.Package);
        if (request.Command == PcCommand.LibraryReplaceRoleAvatar) return ReplaceRoleAvatar(request.ReplaceRoleAvatar);
        if (request.Command == PcCommand.LibraryCover)
            return owner is not null && shell.IsLibraryActive && !host.IsBusy && wizard?.Busy != true && request.Cover is { } cover
                ? _covers.Run(shell.Library, cover, PickCover) : null;
        bool accepted = request.Command switch
        {
            PcCommand.NavLibrary => NavigateAwayFromSetup(shell.ShowLibraryCommand),
            PcCommand.NavHost => NavigateAwayFromSetup(shell.ShowHostCommand),
            PcCommand.NavSettings => Run(shell.ShowSetupCommand),
            PcCommand.LibrarySelect => SelectPackage(request.Package),
            PcCommand.LibraryOpen => OpenPackage(request.Package),
            PcCommand.LibraryResume => ResumePackage(request.Package),
            PcCommand.HostSend => Send(request),
            PcCommand.HostStop => Run(host.StopCommand, host.IsBusy),
            PcCommand.HostAskStatus => Run(host.AskStatusCommand, host.ShowSuggestions),
            PcCommand.HostAskRules => Run(host.AskRulesCommand, host.ShowSuggestions),
            PcCommand.HostRequestHint => RequestHint(request.Text),
            PcCommand.HostSetCheckpoint => SetCheckpoint(request.CheckpointUpdate),
            PcCommand.HostSetProactive => SetProactive(request.ProactiveEnabled),
            PcCommand.HostSetMentionOnly => SetMentionOnly(request.MentionOnly),
            PcCommand.HostOpening => Run(host.OpeningSpeechCommand, host.ShowOpeningSpeech),
            PcCommand.HostToggleBgm => host.ToggleBgmMute(),
            PcCommand.HostToggleBgmPlay => host.ToggleBgmPlayPause(),
            PcCommand.HostTogglePhaseAudio => host.TogglePhaseAudio(),
            PcCommand.HostSelectBgm => host.SelectBgmTrack(request.Text),
            PcCommand.HostSetBgmVolume => request.BgmVolume is { } vol && host.SetBgmVolume(vol),
            PcCommand.HostReplayScript => Run(host.ReplayPhaseScriptCommand, host.CanReplayPhaseScript),
            PcCommand.HostSkipScript => Run(host.SkipPhaseScriptCommand, host.IsScriptedPerformanceActive),
            PcCommand.HostResumeScript => Run(host.ResumePhaseScriptCommand, host.CanResumeScript),
            PcCommand.HostSkipOneScript => Run(host.SkipOneScriptStepCommand, host.CanSkipOneScriptStep),
            PcCommand.HostPauseScript => Run(host.PausePhaseScriptCommand, host.CanPauseScript),
            PcCommand.HostCountdownStart => request.CountdownMinutes is { } startMins && host.StartCountdown(startMins),
            PcCommand.HostCountdownPause => host.PauseCountdown(),
            PcCommand.HostCountdownResume => host.ResumeCountdown(),
            PcCommand.HostCountdownExtend => request.CountdownMinutes is { } extMins && host.ExtendCountdown(extMins),
            PcCommand.HostCountdownReduce => request.CountdownMinutes is { } reduceMins && host.ReduceCountdown(reduceMins),
            PcCommand.HostCountdownCancel => host.CancelCountdown(),
            PcCommand.HostExportLog => ExportHostLog(host),
            PcCommand.HostSetSpeechSpeed => request.SpeechSpeed is { } speed && setup.SetSpeechSpeed(speed),
            PcCommand.HostSetAutonomyMode => SetAutonomyMode(request.Text),
            PcCommand.HostCompact => Run(host.CompactCommand, host.CanCompact),
            PcCommand.HostReplay => Replay(request.Text),
            PcCommand.HostLoadEarlierMessages => Run(host.LoadEarlierMessagesCommand, host.CanLoadEarlierMessages),
            PcCommand.HostConfirmCorrection => Run(host.ConfirmCorrectionCommand, host.HasPendingCorrection),
            PcCommand.HostDismissCorrection => Run(host.DismissCorrectionCommand, host.HasPendingCorrection),
            PcCommand.SessionStart => Run(session.StartCommand, session.CanStart),
            PcCommand.SessionAdvance => AdvanceSession(request.OverrideCheckpointGate),
            PcCommand.SessionRevert => Run(session.RevertCommand, session.CanRevert),
            PcCommand.SessionPauseResume => Run(session.PauseResumeCommand, session.CanPauseResume),
            PcCommand.SessionReveal => Run(session.RevealCommand, session.CanReveal),
            PcCommand.SessionRevealSubmission => RevealSubmission(request.SubmissionId, request.AllowPartial),
            PcCommand.SessionComplete => Run(session.CompleteCommand, session.CanComplete),
            PcCommand.SessionRestart => Run(session.RestartCommand, session.IsRestartVisible && session.CanRestart),
            PcCommand.SessionConfirmRestart => ConfirmRestart(request.KeepSeats),
            PcCommand.SessionCancelRestart => Run(session.CancelRestartCommand, session.IsRestartConfirming),
            PcCommand.SessionDispatchPrivateAudio => DispatchPrivateAudio(request.RoleId),
            PcCommand.SessionSendPrivateClue => SendPrivateClue(request.RoleId, request.CardId),
            PcCommand.SettingsRefreshModels => Run(setup.CheckConnectionCommand, !setup.Busy),
            PcCommand.SettingsCheckUpdates => CheckUpdates(),
            PcCommand.SettingsCancelUpdateCheck => CancelUpdateCheck(),
            PcCommand.SettingsExportExperience => ExportExperience(request.Text),
            PcCommand.SettingsExperience => CanEditSetup && setup.ApplyExperience(request.Text),
            PcCommand.SettingsFeedback => CanEditSetup && setup.ToggleFeedback(),
            PcCommand.SettingsRecordVoice => CanEditSetup && !host.IsListening && setup.ChangeVoice("record", consent: true),
            PcCommand.SettingsCancelVoice => shell.IsSetupActive && setup.CancelEnrollment(),
            PcCommand.SettingsFindVoice => CanEditSetup && setup.ChangeVoice("resume"),
            PcCommand.SettingsDeleteVoice => CanEditSetup &&
                session.Session?.State is not (SessionState.Playing or SessionState.Paused) && setup.ChangeVoice("delete"),
            PcCommand.SettingsCheckVoices => Run(setup.CheckVoicesCommand, !setup.Busy),
            PcCommand.SettingsPreviewVoice => Run(setup.PreviewVoiceCommand, !setup.Busy && !host.IsBusy),
            PcCommand.SettingsRefreshMicrophones => Run(setup.RefreshMicrophonesCommand, !setup.Busy),
            PcCommand.SettingsToggleMicTest => ToggleMicTest(request.Text),
            PcCommand.SettingsSave => Save(request.Settings),
            PcCommand.SettingsSavePreferences => SavePreferences(request.Settings),
            PcCommand.SettingsTheme => SaveTheme(request.LightTheme),
            PcCommand.SettingsPickMineru => PickExecutable(false),
            PcCommand.SettingsPickOcr => PickExecutable(true),
            PcCommand.SettingsClearMineru => ClearExecutable(false),
            PcCommand.SettingsClearOcr => ClearExecutable(true),
            PcCommand.SettingsExportLogs => ExportLogs(),
            PcCommand.SettingsCheckDiagnostics => CheckDiagnostics(),
            PcCommand.SettingsOpenDictationFolder => OpenDictationFolder(),
            PcCommand.SettingsOpenLogsFolder => OpenLogsFolder(),
            PcCommand.SettingsPreviewSelectedVoice => PreviewVoice(request.Text),
            PcCommand.TabletEdit => EditTablet(request.TabletEdit),
            PcCommand.WizardOpen => OpenWizard(host, wizard),
            PcCommand.WizardChooseFolder => ChooseFolder(),
            PcCommand.WizardDropFolder => OpenWizardWithHostDropFolder(host, wizard),
            PcCommand.WizardNext => wizard is not null && Run(wizard.NextCommand, wizard.CanGoNext),
            PcCommand.WizardBack => wizard is not null && Run(wizard.BackCommand, wizard.CanGoBack),
            PcCommand.WizardCancel => CancelWizard(),
            PcCommand.WizardBuild => wizard is not null && Run(wizard.BuildCommand, wizard.CanBuild),
            PcCommand.WizardFinish => wizard is not null && Run(
                wizard.HasCardGroups ? wizard.SaveCardsAndOpenBuiltCommand : wizard.OpenBuiltCommand,
                wizard.IsDoneStep && !wizard.Busy),
            PcCommand.WizardConfirmPublic => wizard is not null && Run(wizard.ConfirmPublicLayerReviewCommand, wizard.IsFlowStep && !wizard.Busy),
            PcCommand.WizardSaveCards => wizard is not null && Run(wizard.SaveCardsCommand, wizard.IsDoneStep),
            PcCommand.WizardEdit => EditWizard(request.Edit),
            PcCommand.WizardAddStep => wizard is not null && shell.Current == wizard && Run(wizard.AddStepCommand, wizard.IsFlowStep && !wizard.Busy),
            PcCommand.WizardRedraft => wizard is not null && shell.Current == wizard && Run(wizard.RedraftSelectedPagesCommand, wizard.IsFlowStep && !wizard.Busy),
            PcCommand.TabletToggle => tablet is not null && Run(tablet.ToggleCommand),
            PcCommand.TabletCopy => tablet is not null && Run(tablet.CopyCommand, tablet.IsRunning),
            PcCommand.TabletOpen => tablet is not null && Run(tablet.OpenCommand, tablet.IsRunning),
            PcCommand.VoiceToggle => Run(host.ToggleDictationCommand, host.DictationAvailable),
            PcCommand.VoiceCancel => CancelVoice(),
            PcCommand.VoiceStopReading => host.StopReadingOnly(),
            // 暂停/继续朗读：与平板同一套停表能力，电脑端只是没有单独按钮。
            PcCommand.VoicePauseReading => host.IsSpeechPaused ? host.ResumeSpeakingForTablet() : host.PauseSpeakingForTablet(),
            PcCommand.VoiceDiscardClip => DiscardDictationClip(),
            PcCommand.WindowZoom or PcCommand.WindowMinimize or PcCommand.WindowMaximize or PcCommand.WindowClose or PcCommand.WindowDrag =>
                windowCommands?.Invoke(request) == true,
            _ => false
        };
        return accepted ? new PcCommandReceipt(true, request.Command.ToString()) : null;
    }

    private bool RequestHint(string? topic)
    {
        var host = shell.Host;
        if (!host.CanRequestHint || !host.RequestHintCommand.CanExecute(null))
        {
            return false;
        }

        _ = ObserveSessionTaskAsync(host.RequestProgressiveHintAsync(topic), "获取提示未完成，请重试。");
        return true;
    }

    private static bool Run(RelayCommand command, bool allowed = true)
    {
        if (!allowed || !command.CanExecute(null)) return false;
        command.Execute(null); return true;
    }
    private bool SelectPackage(PcPackageKey? key)
    {
        if (key is null) return false;
        var matches = shell.Library.Packages.Where(r => r.Package.PackageId == key.PackageId &&
            r.Package.Version == key.PackageVersion && r.Package.Identity == key.Identity).Take(2).ToArray();
        if (matches.Length != 1) return false;
        shell.Library.Selected = matches[0];
        shell.Setup.RememberSelectedPackage(key.PackageId);
        return true;
    }

    private bool OpenPackage(PcPackageKey? key)
    {
        if (key is null || shell.Host.IsBusy || shell.Import?.Busy == true) return false;
        var matches = shell.Library.Packages.Where(r => r.Package.PackageId == key.PackageId &&
            r.Package.Version == key.PackageVersion && r.Package.Identity == key.Identity && r.CanStart).Take(2).ToArray();
        if (matches.Length != 1) return false;
        shell.Library.Selected = matches[0];
        shell.Setup.RememberSelectedPackage(key.PackageId);
        return Run(shell.Library.OpenCommand, shell.Library.CanOpen);
    }

    private bool ResumePackage(PcPackageKey? key)
    {
        if (key is null || shell.Host.IsBusy || shell.Import?.Busy == true) return false;
        var match = LibraryPreviewProjection.MatchSingle(shell.Library.Packages, key);
        if (match is null || string.IsNullOrWhiteSpace(match.FilePath)) return false;
        shell.Library.Selected = match;
        shell.Setup.RememberSelectedPackage(key.PackageId);
        shell.Library.RequestFlowRefine(match);
        if (Volatile.Read(ref _diagnostics) is null)
        {
            CheckDiagnostics();
        }
        return true;
    }

    private PcLibraryIntroReview? ConfirmIntro(PcConfirmIntroInput? input)
    {
        if (input is null || shell.Host.IsBusy || shell.Import?.Busy == true) return null;
        var match = LibraryPreviewProjection.MatchSingle(shell.Library.Packages, input.Package);
        if (match is null || string.IsNullOrWhiteSpace(match.FilePath)) return null;
        var updated = input.Kind == "synopsis"
            ? PublicIntroService.ConfirmSynopsis(match.Package, input.Text)
            : PublicIntroService.ConfirmRoleIntroduction(match.Package, input.RoleId, input.Text, input.ClearImage);
        PublicIntroService.SavePackageAndSyncSidecar(updated, match.FilePath);
        var updatedRow = match with { Package = updated };
        shell.Library.ReplacePackageRow(updatedRow);
        return LibraryPreviewProjection.CreateIntroReview(updatedRow);
    }

    private PcLibraryIntroReview? SaveStopPoints(PcSaveStopPointsInput? input)
    {
        if (input is null || shell.Host.IsBusy || shell.Import?.Busy == true) return null;
        var match = LibraryPreviewProjection.MatchSingle(shell.Library.Packages, input.Package);
        if (match is null || string.IsNullOrWhiteSpace(match.FilePath) || match.Package.Tablet is not { AssetRootFingerprint.Length: > 0 } manifest) return null;
        var rolePages = RoleBookSourceIndex.For(match.Package).Pages;
        if (!rolePages.TryGetValue(input.RoleId, out var pages) || pages.Count == 0) return null;

        var spanById = match.Package.Spans.ToDictionary(s => s.SpanId, StringComparer.Ordinal);
        var pageInputs = new List<RoleStopPointPageInput>(pages.Count);
        for (var i = 0; i < pages.Count; i++)
        {
            var pageText = string.Join("\n", pages[i].SpanIds
                .Select(id => spanById.TryGetValue(id, out var span) ? span.OriginalText : string.Empty)
                .Where(t => !string.IsNullOrWhiteSpace(t)));
            pageInputs.Add(new RoleStopPointPageInput(i + 1, pageText));
        }

        var assetsDir = TabletMaterials.AssetsDirectory(match.FilePath);
        var assetRoot = TabletPathValidation.ResolveAssetRoot(assetsDir, manifest.AssetRootFingerprint);
        var cachePath = Path.Combine(assetRoot, "stop-points.json");
        var fingerprint = RoleStopPointAnalyzer.ComputeContentFingerprint(match.Package.Identity, input.RoleId, pageInputs);
        var previous = RoleStopPointAnalyzer.TryLoadFromCache(cachePath, input.RoleId, fingerprint);
        var plan = RoleStopPointAnalyzer.BuildReviewedPlan(input.RoleId, pages.Count, fingerprint, input.EndPages, previous?.Stages);
        RoleStopPointAnalyzer.SaveToCache(cachePath, plan);
        return LibraryPreviewProjection.CreateIntroReview(match);
    }

    private PcLibraryIntroReview? ReanalyzeStopPoints(PcPackageKey? key)
    {
        if (key is null || shell.Host.IsBusy || shell.Import?.Busy == true) return null;
        var match = LibraryPreviewProjection.MatchSingle(shell.Library.Packages, key);
        if (match is null || string.IsNullOrWhiteSpace(match.FilePath) || match.Package.Tablet is not { AssetRootFingerprint.Length: > 0 } manifest) return null;
        var assetsDir = TabletMaterials.AssetsDirectory(match.FilePath);
        var assetRoot = TabletPathValidation.ResolveAssetRoot(assetsDir, manifest.AssetRootFingerprint);
        var cachePath = Path.Combine(assetRoot, "stop-points.json");
        var modelId = shell.Setup.SelectedNativeModel?.ModelId ?? shell.Setup.ModelId;
        var provider = shell.Setup.SelectedNativeModel?.Provider.ToString();
        if (!string.IsNullOrWhiteSpace(modelId))
        {
            var gateway = shell.Setup.Gateway;
            if (gateway is not null)
            {
                var analyzer = new RoleStopPointAnalyzer(gateway);
                var spanById = match.Package.Spans.ToDictionary(s => s.SpanId, StringComparer.Ordinal);
                var rolePageInputs = RoleBookSourceIndex.For(match.Package).Pages
                    .Where(kv => kv.Value.Count > 0)
                    .Select(kv => (RoleId: kv.Key, Inputs: kv.Value.Select((pg, i) => new RoleStopPointPageInput(
                        i + 1,
                        string.Join("\n", pg.SpanIds
                            .Select(id => spanById.TryGetValue(id, out var span) ? span.OriginalText : string.Empty)
                            .Where(t => !string.IsNullOrWhiteSpace(t))))).ToArray()))
                    .ToArray();
                var identity = match.Package.Identity;
                _ = Task.Run(async () =>
                {
                    foreach (var (roleId, pageInputs) in rolePageInputs)
                    {
                        try
                        {
                            _ = await analyzer.AnalyzeAsync(roleId, pageInputs, identity, modelId, provider, cachePath, forceReanalyze: true).ConfigureAwait(false);
                        }
                        catch (Exception)
                        {
                            // 单角色失败不中断其余角色分析。
                        }
                    }
                });
            }
        }
        return LibraryPreviewProjection.CreateIntroReview(match);
    }

    private PcLibraryIntroReview? ReplaceRoleAvatar(PcReplaceRoleAvatarInput? input)
    {
        if (input is null || shell.Host.IsBusy || shell.Import?.Busy == true) return null;
        var match = LibraryPreviewProjection.MatchSingle(shell.Library.Packages, input.Package);
        if (match is null || string.IsNullOrWhiteSpace(match.FilePath)) return null;
        var comma = input.DataUrl.IndexOf(',');
        if (comma <= 0) return null;
        var header = input.DataUrl[..comma];
        if (!header.EndsWith(";base64", StringComparison.OrdinalIgnoreCase)) return null;
        var ext = header.Contains("jpeg", StringComparison.OrdinalIgnoreCase) || header.Contains("jpg", StringComparison.OrdinalIgnoreCase)
            ? ".jpg"
            : header.Contains("webp", StringComparison.OrdinalIgnoreCase)
                ? ".webp"
                : ".png";
        byte[] bytes;
        try
        {
            bytes = Convert.FromBase64String(input.DataUrl[(comma + 1)..]);
        }
        catch (FormatException)
        {
            return null;
        }
        if (bytes.Length == 0 || bytes.Length > 7_000_000) return null;
        var assetsDir = TabletMaterials.AssetsDirectory(match.FilePath);
        var updated = PublicIntroService.ReplaceRoleAvatar(match.Package, input.RoleId, bytes, ext, assetsDir);
        PublicIntroService.SavePackageAndSyncSidecar(updated, match.FilePath);
        var updatedRow = match with { Package = updated };
        shell.Library.ReplacePackageRow(updatedRow);
        return LibraryPreviewProjection.CreateIntroReview(updatedRow);
    }
    /// <summary>丢掉输入栏上方那段试听原声；已经填进去的文字不动。</summary>
    private bool DiscardDictationClip()
    {
        if (!shell.Host.HasDictationClip) return false;
        shell.Host.DiscardDictationClip();
        return true;
    }

    private bool Send(PcRequest request)
    {
        if (!shell.Host.CanSendWithModel || request.Text is null || request.ModelId is null || request.Effort is null ||
            !ModelCatalog.TryResolveSelection(request.ModelId, null, out _)) return false;
        var effort = request.Effort == "default" ? null : request.Effort;
        if (effort is not null && !shell.Setup.NativeModels.Any(m => m.ModelId == request.ModelId &&
            m.Availability != ModelAvailability.Unavailable && m.SupportedReasoningEfforts is { } supported &&
            supported.Contains(effort, StringComparer.Ordinal))) return false;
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
    /// <summary>分发本幕专属音频：不带 roleId 发给全部未发收件人；带 roleId 仅发给指定角色。</summary>
    private bool DispatchPrivateAudio(string? roleId = null)
    {
        if (string.IsNullOrWhiteSpace(roleId))
        {
            if (!shell.Host.HasUndispatchedPrivateAudio) return false;
            _ = ObserveSessionTaskAsync(
                shell.Host.DispatchPhasePrivateAudioAsync(CancellationToken.None),
                "专属音频分发未完成，请重试。");
            return true;
        }

        if (!shell.Host.HasUndispatchedPrivateAudioForRole(roleId)) return false;
        _ = ObserveSessionTaskAsync(
            shell.Host.DispatchPhasePrivateAudioAsync(CancellationToken.None, roleId),
            "专属音频分发未完成，请重试。");
        return true;
    }

    private bool SendPrivateClue(string? roleId, string? cardId)
    {
        var session = shell.Host.Session;
        if (string.IsNullOrWhiteSpace(roleId) || string.IsNullOrWhiteSpace(cardId)) return false;
        if (session.Session is null || session.SessionStateText is not (nameof(SessionState.Playing) or nameof(SessionState.Paused) or nameof(SessionState.Revealed)))
            return false;
        _ = ObserveSessionTaskAsync(shell.Host.SendPrivateClueAsync(roleId, cardId, CancellationToken.None), "私发线索卡未完成，请重试。");
        return true;
    }

    private bool AdvanceSession(bool overrideCheckpointGate)
    {
        var session = shell.Host.Session;
        if (overrideCheckpointGate ? !session.CanOverrideCheckpointGate : !session.CanAdvance) return false;
        if (!overrideCheckpointGate) return Run(session.AdvanceCommand, session.CanAdvance);
        _ = ObserveSessionTaskAsync(session.AdvanceWithOverrideAsync(), "推进环节未完成，请重试。");
        return true;
    }

    private bool SetCheckpoint(PcSetCheckpointInput? input)
    {
        if (input is null || !shell.Host.CanSetCheckpoint(input.Index, input.Topic))
        {
            return false;
        }

        _ = ObserveSessionTaskAsync(
            shell.Host.SetCheckpointSolvedAsync(input.Index, input.Topic, input.Solved),
            "暗表进度更新未完成，请重试。");
        return true;
    }

    private bool SetProactive(bool? enabled)
    {
        if (enabled is null)
        {
            return false;
        }

        shell.Host.ProactiveSpeechEnabled = enabled.Value;
        return true;
    }

    private bool SetMentionOnly(bool? enabled)
    {
        if (enabled is null)
        {
            return false;
        }

        shell.Host.TabletMentionOnly = enabled.Value;
        return true;
    }

    private bool SetAutonomyMode(string? modeText)
    {
        if (string.IsNullOrWhiteSpace(modeText)
            || !Enum.TryParse<HostAutonomyMode>(modeText, ignoreCase: false, out var mode)
            || !Enum.IsDefined(mode))
        {
            return false;
        }

        shell.Host.HostAutonomyMode = mode;
        return true;
    }

    internal async Task ObserveSessionTaskAsync(Task task, string fallbackMessage)
    {
        try { await task; }
        catch (DomainRuleException ex) { shell.Host.ReportProblem(ex.PublicReason); }
        catch (Exception) { shell.Host.ReportProblem(fallbackMessage); }
    }

    private bool Replay(string? id)
    {
        var match = shell.Host.Messages.SingleOrDefault(m => m.Id == id);
        return match?.ReplayCommand is { } command && Run(command, match.CanReplay && !shell.Host.IsBusy);
    }
    private bool RevealSubmission(string? submissionId, bool allowPartial)
    {
        var host = shell.Host;
        var session = host.Session;
        if (string.IsNullOrWhiteSpace(submissionId) || host.IsBusy || session.Busy || !host.CanSendWithModel
            || session.SessionStateText is not (nameof(SessionState.Playing) or nameof(SessionState.Paused)))
            return false;
        if (!session.SubmissionProgress.Any(item => item.SubmissionId == submissionId
            && item.SubmittedCount >= 1
            && !item.Revealed
            && (item.AllCollected || allowPartial)))
        {
            return false;
        }

        _ = ObserveRevealSubmissionAsync(submissionId, allowPartial);
        return true;
    }

    private async Task ObserveRevealSubmissionAsync(string submissionId, bool allowPartial)
    {
        try { await shell.Host.RevealSecretSubmissionAsync(submissionId, allowPartial); }
        catch (DomainRuleException ex) { shell.Host.ReportProblem(ex.PublicReason); }
        catch (Exception) { shell.Host.ReportProblem("私密提交揭晓未完成，请同步后重试。"); }
    }

    private bool CheckUpdates()
    {
        if (_updateCheckBusy) return false;
        _updateCheckCancellation = new CancellationTokenSource();
        _updateCheckBusy = true;
        _updateStatus = "检查中";
        _ = ObserveUpdateCheckAsync(_updateCheckCancellation);
        return true;
    }

    private bool CancelUpdateCheck()
    {
        if (!_updateCheckBusy || _updateCheckCancellation is null) return false;
        _updateCheckCancellation.Cancel();
        return true;
    }

    private async Task ObserveUpdateCheckAsync(CancellationTokenSource cancellation)
    {
        try
        {
            var result = await _updateCheckEntry.CheckAsync(cancellation.Token);
            _updateStatus = result switch
            {
                UpdateAvailability.Disabled => "自动更新尚未配置",
                UpdateAvailability.UpdateAvailable => "发现可用更新",
                UpdateAvailability.UpToDate => "当前已是最新版本",
                UpdateAvailability.ManualUpgradeRequired => "需要手动升级",
                _ => "清单未通过验证"
            };
        }
        catch (OperationCanceledException) when (cancellation.IsCancellationRequested)
        {
            _updateStatus = "检查已取消；应用仍可继续使用";
        }
        catch (Exception)
        {
            _updateStatus = "检查失败；应用仍可继续使用";
        }
        finally
        {
            _updateCheckBusy = false;
            _updateCheckCancellation = null;
            cancellation.Dispose();
            StateChanged?.Invoke("UpdateStatus");
        }
    }

    private bool Save(PcSettingsInput? input)
    {
        var setup = shell.Setup;
        if (setup.Busy || shell.Host.IsBusy)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Settings", "设置页或主持台正在处理，设置未保存。");
            return false;
        }
        if (input is null || !ModelCatalog.TryResolveSelection(input.ModelId, null, out _) ||
            input.ContextTokens is < ToolSettings.MinContextWindowTokens or > ToolSettings.MaxContextWindowTokens ||
            !setup.AvailableVoices.Any(v => v.Name == input.VoiceId))
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Settings", $"设置校验未通过，未保存：ModelId={input?.ModelId} VoiceId={input?.VoiceId}");
            return false;
        }
        DictationMode? parsedDictationMode = null;
        if (input.DictationMode is { } dMode)
        {
            if (!Enum.TryParse<DictationMode>(dMode, out var candidateMode) || !Enum.IsDefined(candidateMode)) return false;
            parsedDictationMode = candidateMode;
        }
        if (input.DictationVadSilenceMs is { } vadMs &&
            vadMs is < ToolSettings.MinDictationVadSilenceMs or > ToolSettings.MaxDictationVadSilenceMs) return false;
        setup.ModelId = input.ModelId; setup.VoiceId = input.VoiceId; setup.AutoRead = input.AutoRead;
        setup.LightTheme = input.LightTheme; setup.UiScale = input.Zoom; setup.ContextWindowTokens = input.ContextTokens;
        if (input.Motion is { } motion) setup.Motion = motion;
        if (input.ChatWidth is { } width && Enum.TryParse<ChatWidthMode>(width, out var mode) && Enum.IsDefined(mode)) setup.ChatWidthMode = mode;
        if (parsedDictationMode is { } resolvedDictationMode) setup.DictationMode = resolvedDictationMode;
        if (input.DictationVadSilenceMs is { } validVadMs) setup.DictationVadSilenceMs = validVadMs;
        if (input.DictationDevice is { } device)
        {
            setup.SelectedMicrophone = device == SetupViewModel.DefaultMicrophoneOption ||
                setup.AvailableMicrophones.Contains(device, StringComparer.Ordinal)
                ? device : SetupViewModel.DefaultMicrophoneOption;
        }
        var saved = Run(setup.SaveCommand);
        if (saved)
        {
            shell.Host.ClearQuotaFallback();
        }
        LocalDm.Core.Diagnostics.RunLog.Write("Settings", saved ? $"已保存 ModelId={setup.ModelId}" : "设置未保存。");
        return saved;
    }

    private bool SavePreferences(PcSettingsInput? input)
    {
        var setup = shell.Setup;
        if (input is null || setup.Busy || shell.Host.IsBusy ||
            input.ContextTokens is < ToolSettings.MinContextWindowTokens or > ToolSettings.MaxContextWindowTokens)
        {
            return false;
        }
        DictationMode? parsedDictationMode = null;
        if (input.DictationMode is { } dMode)
        {
            if (!Enum.TryParse<DictationMode>(dMode, out var candidateMode) || !Enum.IsDefined(candidateMode)) return false;
            parsedDictationMode = candidateMode;
        }
        if (input.DictationVadSilenceMs is { } vadMs &&
            vadMs is < ToolSettings.MinDictationVadSilenceMs or > ToolSettings.MaxDictationVadSilenceMs) return false;
        ChatWidthMode? parsedChatWidth = null;
        if (input.ChatWidth is { } width)
        {
            if (!Enum.TryParse<ChatWidthMode>(width, out var candidateWidth) || !Enum.IsDefined(candidateWidth)) return false;
            parsedChatWidth = candidateWidth;
        }
        setup.AutoRead = input.AutoRead;
        setup.LightTheme = input.LightTheme;
        setup.UiScale = input.Zoom;
        setup.ContextWindowTokens = input.ContextTokens;
        if (input.Motion is { } motion) setup.Motion = motion;
        if (parsedChatWidth is { } resolvedWidth) setup.ChatWidthMode = resolvedWidth;
        if (parsedDictationMode is { } resolvedDictationMode) setup.DictationMode = resolvedDictationMode;
        if (input.DictationVadSilenceMs is { } validVadMs) setup.DictationVadSilenceMs = validVadMs;
        if (input.DictationDevice is { } device)
        {
            setup.SelectedMicrophone = device == SetupViewModel.DefaultMicrophoneOption ||
                setup.AvailableMicrophones.Contains(device, StringComparer.Ordinal)
                ? device : SetupViewModel.DefaultMicrophoneOption;
        }
        return Run(setup.SaveCommand);
    }

    private bool SaveTheme(bool? lightTheme)
    {
        var setup = shell.Setup;
        if (lightTheme is null || setup.Busy || shell.Host.IsBusy) return false;
        setup.LightTheme = lightTheme.Value;
        return Run(setup.SaveCommand);
    }

    private bool NavigateAwayFromSetup(RelayCommand command)
    {
        if (!command.CanExecute(null)) return false;
        shell.Setup.CancelEnrollment();
        shell.Setup.StopMicTest();
        command.Execute(null);
        return true;
    }

    private bool ToggleMicTest(string? device)
    {
        var setup = shell.Setup;
        if (setup.Busy || !setup.HasDictation || device is null) return false;
        if (!setup.IsTestingMic)
        {
            setup.SelectedMicrophone = device == SetupViewModel.DefaultMicrophoneOption ||
                setup.AvailableMicrophones.Contains(device, StringComparer.Ordinal)
                ? device : SetupViewModel.DefaultMicrophoneOption;
        }
        return Run(setup.ToggleMicTestCommand);
    }
    private bool CanEditSetup => shell.IsSetupActive && !shell.Setup.Busy && !shell.Host.IsBusy;

    private bool ExportExperience(string? raw)
    {
        if (!CanEditSetup || owner is null || ExperiencePack.Read(raw) is not { } pack) return false;
        using var _ = SuspendSnapshots();
        var dialog = new SaveFileDialog
        {
            Title = "导出主题包", FileName = "localdm-theme.json", DefaultExt = ".json",
            Filter = "主题包 (*.json)|*.json", OverwritePrompt = true, AddExtension = true,
        };
        if (dialog.ShowDialog(owner) != true) return true;
        if (!string.Equals(System.IO.Path.GetExtension(dialog.FileName), ".json", StringComparison.OrdinalIgnoreCase))
            return false;
        System.IO.File.WriteAllText(dialog.FileName, pack.Export());
        return true;
    }

    private readonly LibraryCoverPicker _covers = new();

    private string? PickCover()
    {
        if (owner is null) return null;
        using var _ = SuspendSnapshots();
        var dialog = new OpenFileDialog
        {
            Title = "请选择有权向全桌公开的封面或海报",
            Filter = "封面图片 (*.png;*.jpg;*.jpeg)|*.png;*.jpg;*.jpeg",
            CheckFileExists = true, Multiselect = false,
        };
        return dialog.ShowDialog(owner) == true && shell.IsLibraryActive && !shell.Host.IsBusy
            && shell.Import?.Busy != true ? dialog.FileName : null;
    }

    private bool PickExecutable(bool ocr)
    {
        if (!CanEditSetup || owner is null) return false;
        using var _ = SuspendSnapshots();
        var dialog = new OpenFileDialog { Title = ocr ? "选择 OCR 解释器" : "选择文档工具", Filter = "可执行文件 (*.exe)|*.exe",
            CheckFileExists = true, Multiselect = false };
        if (dialog.ShowDialog(owner) != true) return false;
        if (ocr) shell.Setup.OcrPythonPath = dialog.FileName;
        else
        {
            shell.Setup.MineruExecutable = dialog.FileName;
            InvalidateMineruAvailabilityCache();
        }
        return true;
    }

    private bool ClearExecutable(bool ocr)
    {
        if (!CanEditSetup) return false;
        if (ocr) shell.Setup.OcrPythonPath = "";
        else
        {
            shell.Setup.MineruExecutable = "";
            InvalidateMineruAvailabilityCache();
        }
        return true;
    }

    private bool ExportLogs()
    {
        if (!CanEditSetup || owner is null || !shell.Setup.ExportLogsCommand.CanExecute(null)) return false;
        using var _ = SuspendSnapshots();
        if (MessageBox.Show(owner, "诊断包可能包含私有会话记录。确认仅导出到本机桌面？", "导出诊断",
            MessageBoxButton.YesNo, MessageBoxImage.Warning) != MessageBoxResult.Yes) return false;
        return Run(shell.Setup.ExportLogsCommand);
    }

    private bool PreviewVoice(string? voice)
    {
        if (!CanEditSetup || !shell.Setup.AvailableVoices.Any(v => v.Name == voice)) return false;
        _ = ObservePreviewVoiceAsync(voice);
        return true;
    }

    private async Task ObservePreviewVoiceAsync(string? voice)
    {
        try { await shell.Setup.PreviewVoiceAsync(voice); }
        catch (DomainRuleException ex) { shell.Host.ReportProblem(ex.PublicReason); }
        catch (Exception) { shell.Host.ReportProblem("音色试听未完成，请重试。"); }
    }

    private bool ExportHostLog(HostViewModel host)
    {
        if (owner is null) return false;
        var text = host.BuildExportLogText();
        var rawTitle = host.Session.PublicTitle;
        var safeTitle = string.IsNullOrWhiteSpace(rawTitle)
            ? "本局"
            : string.Concat(rawTitle.Trim().Select(ch => System.IO.Path.GetInvalidFileNameChars().Contains(ch) ? '_' : ch));
        using var _ = SuspendSnapshots();
        var dialog = new SaveFileDialog
        {
            Title = "导出本局记录",
            FileName = $"{safeTitle}-本局记录.txt",
            DefaultExt = ".txt",
            Filter = "文本文件 (*.txt)|*.txt",
            OverwritePrompt = true,
            AddExtension = true,
        };
        if (dialog.ShowDialog(owner) != true) return true;
        if (!string.Equals(System.IO.Path.GetExtension(dialog.FileName), ".txt", StringComparison.OrdinalIgnoreCase))
            return false;
        System.IO.File.WriteAllText(dialog.FileName, text, new System.Text.UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
        return true;
    }

    private bool ConfirmRestart(bool keepSeats)
    {
        var session = shell.Host.Session;
        if (session.Projection is null || session.IsStartVisible || !session.CanRestart) return false;
        session.ConfirmRestart(keepSeats);
        return true;
    }

    private string? _pendingHostDropFolder;

    internal void SetPendingHostDropFolder(string? folderPath) =>
        Volatile.Write(ref _pendingHostDropFolder,
            !string.IsNullOrWhiteSpace(folderPath) && Directory.Exists(folderPath) ? folderPath : null);

    internal void ClearPendingHostDropFolder() =>
        Volatile.Write(ref _pendingHostDropFolder, null);

    private bool OpenWizardWithHostDropFolder(HostViewModel host, ImportWizardViewModel? wizard)
    {
        var folderPath = Interlocked.Exchange(ref _pendingHostDropFolder, null);
        if (string.IsNullOrWhiteSpace(folderPath) || !Directory.Exists(folderPath)) return false;
        if (!OpenWizard(host, wizard)) return false;
        if (shell.Import is not { IsFolderStep: true, Busy: false } activeWizard) return false;
        activeWizard.SetFolder(folderPath);
        return true;
    }

    private bool OpenWizard(HostViewModel host, ImportWizardViewModel? wizard)
    {
        if (!Run(shell.ShowImportCommand, !host.IsBusy && wizard?.Busy != true)) return false;
        if (Volatile.Read(ref _diagnostics) is null)
        {
            CheckDiagnostics();
        }
        return true;
    }

    private PcDiagnosticsState? _diagnostics;
    private int _diagnosticsBusy;

    private bool CheckDiagnostics()
    {
        if (Interlocked.CompareExchange(ref _diagnosticsBusy, 1, 0) != 0) return false;
        var prev = Volatile.Read(ref _diagnostics);
        InvalidateMineruAvailabilityCache();
        Volatile.Write(ref _diagnostics, new PcDiagnosticsState(Checking: true, CheckedAt: prev?.CheckedAt));
        StateChanged?.Invoke("Diagnostics");
        var mineruExe = shell.Setup.MineruExecutable;
        var ocrPython = shell.Setup.OcrPythonPath;
        var dataRoot = shell.Setup.DataRootPath;
        _ = ObserveDiagnosticsAsync(mineruExe, ocrPython, dataRoot);
        return true;
    }

    private static async Task<T> RunOnUiAsync<T>(Func<T> action)
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is not null && !dispatcher.CheckAccess())
        {
            return await dispatcher.InvokeAsync(action);
        }

        return action();
    }

    private async Task ObserveDiagnosticsAsync(string mineruExe, string ocrPython, string dataRoot)
    {
        var prevCheckedAt = Volatile.Read(ref _diagnostics)?.CheckedAt;
        PcDiagnosticItem? mineruItem = null;
        PcDiagnosticItem? ocrItem = null;
        PcDiagnosticItem? dictationItem = null;
        PcDiagnosticItem? voicesItem = null;
        PcDiagnosticItem? modelsItem = null;

        void PublishIncremental()
        {
            Volatile.Write(ref _diagnostics, new PcDiagnosticsState(
                Checking: true,
                CheckedAt: prevCheckedAt,
                Mineru: mineruItem,
                Ocr: ocrItem,
                Dictation: dictationItem,
                Voices: voicesItem,
                Models: modelsItem));
            StateChanged?.Invoke("Diagnostics");
        }

        try
        {
            var voicesSw = Stopwatch.StartNew();
            try
            {
                var voiceCount = await RunOnUiAsync(() =>
                {
                    shell.Setup.RefreshVoices();
                    return shell.Setup.AvailableVoices.Count;
                });
                voicesSw.Stop();
                voicesItem = new PcDiagnosticItem(
                    Status: voiceCount > 0 ? "ok" : "warn",
                    ErrorCode: voiceCount > 0 ? "OK" : "VOICES_NOT_FOUND",
                    Summary: voiceCount > 0 ? $"{voiceCount} 个可用音色已列出" : "未发现可用音色",
                    Detail: voiceCount > 0 ? $"已检测到 {voiceCount} 个可用语音通道。" : "本机未检测到可用中文音色。",
                    ElapsedMs: voicesSw.ElapsedMilliseconds);
            }
            catch (Exception)
            {
                voicesSw.Stop();
                voicesItem = new PcDiagnosticItem("error", "VOICES_CHECK_FAILED", "音色检测失败", "请稍后重试。", voicesSw.ElapsedMilliseconds);
            }
            PublishIncremental();

            var dictationSw = Stopwatch.StartNew();
            try
            {
                var dictationStore = new DictationModelStore(string.IsNullOrWhiteSpace(dataRoot)
                    ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LocalDm")
                    : dataRoot);
                var dictationReport = dictationStore.InspectDiagnostics();
                var micCount = await RunOnUiAsync(() =>
                {
                    shell.Setup.RefreshMicrophones();
                    return shell.Setup.AvailableMicrophones.Count;
                });
                dictationSw.Stop();
                dictationItem = new PcDiagnosticItem(
                    Status: dictationReport.Ready ? "ok" : "warn",
                    ErrorCode: dictationReport.Ready ? "OK" : "DICTATION_MODEL_MISSING",
                    Summary: $"{dictationReport.Summary} · {micCount} 个麦克风",
                    Detail: dictationReport.Ready
                        ? $"模型目录：{dictationReport.Destination}"
                        : $"请将 Qwen3-ASR 0.6B Int8 模型放入：{dictationReport.Destination}",
                    ElapsedMs: dictationSw.ElapsedMilliseconds,
                    FolderPath: dictationReport.Destination,
                    MissingItems: dictationReport.MissingItems.Count > 0 ? dictationReport.MissingItems : null);
            }
            catch (Exception)
            {
                dictationSw.Stop();
                dictationItem = new PcDiagnosticItem("error", "DICTATION_CHECK_FAILED", "听写检测失败", "请稍后重试。", dictationSw.ElapsedMilliseconds);
            }
            PublishIncremental();

            try
            {
                var appOwnedHome = string.IsNullOrWhiteSpace(dataRoot)
                    ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LocalDm", "mineru-home")
                    : Path.Combine(dataRoot, "mineru-home");
                var mineruReport = await MineruPageExtractor.CheckDiagnosticsAsync(mineruExe, appOwnedHome, ocrPython, CancellationToken.None);
                // 开机后头一次启动 MinerU 常常过 5 秒，再查一次就好，别让人看见一条自己会消失的报错。
                if (mineruReport.ErrorCode == "MINERU_TIMEOUT")
                {
                    mineruReport = await MineruPageExtractor.CheckDiagnosticsAsync(mineruExe, appOwnedHome, ocrPython, CancellationToken.None);
                }

                mineruItem = new PcDiagnosticItem(
                    Status: mineruReport.Status,
                    ErrorCode: mineruReport.ErrorCode,
                    Summary: mineruReport.Summary,
                    Detail: mineruReport.Detail,
                    ElapsedMs: mineruReport.ElapsedMs,
                    SetupCommand: mineruReport.SetupCommand);
                ocrItem = new PcDiagnosticItem(
                    Status: mineruReport.OcrAvailable ? "ok" : "warn",
                    ErrorCode: mineruReport.OcrAvailable ? "OK" : "OCR_NOT_CONFIGURED",
                    Summary: mineruReport.OcrSummary,
                    Detail: mineruReport.OcrDetail,
                    ElapsedMs: mineruReport.ElapsedMs);
            }
            catch (Exception)
            {
                mineruItem = new PcDiagnosticItem("error", "DIAGNOSTICS_FAILED", "文档解析检测失败", "请稍后重试。", 0);
                ocrItem = new PcDiagnosticItem("error", "DIAGNOSTICS_FAILED", "OCR 检测失败", "请稍后重试。", 0);
            }
            PublishIncremental();

            var modelsSw = Stopwatch.StartNew();
            try
            {
                await shell.Setup.RefreshModelsAsync(CancellationToken.None);
                var availableModels = await RunOnUiAsync(() =>
                    shell.Setup.NativeModels.Count(m => !string.IsNullOrWhiteSpace(m.ModelId) && m.Availability != ModelAvailability.Unavailable));
                modelsSw.Stop();
                modelsItem = new PcDiagnosticItem(
                    Status: availableModels > 0 ? "ok" : "warn",
                    ErrorCode: availableModels > 0 ? "OK" : "MODELS_NOT_FOUND",
                    Summary: availableModels > 0 ? $"发现 {availableModels} 个可用模型通道" : "未发现可用模型",
                    Detail: availableModels > 0 ? $"本机已就绪 {availableModels} 个候选模型通道。" : "未检测到可用的本机或 CLI 模型通道。",
                    ElapsedMs: modelsSw.ElapsedMilliseconds);
            }
            catch (Exception)
            {
                modelsSw.Stop();
                modelsItem = new PcDiagnosticItem("error", "MODELS_CHECK_FAILED", "模型检测失败", "请稍后重试。", modelsSw.ElapsedMilliseconds);
            }

            Volatile.Write(ref _diagnostics, new PcDiagnosticsState(
                Checking: false,
                CheckedAt: DateTimeOffset.Now.ToString("HH:mm:ss"),
                Mineru: mineruItem,
                Ocr: ocrItem,
                Dictation: dictationItem,
                Voices: voicesItem,
                Models: modelsItem));
        }
        catch (Exception)
        {
            Volatile.Write(ref _diagnostics, new PcDiagnosticsState(
                Checking: false,
                CheckedAt: DateTimeOffset.Now.ToString("HH:mm:ss"),
                Mineru: mineruItem ?? new PcDiagnosticItem("error", "DIAGNOSTICS_FAILED", "诊断执行失败", "请稍后重试。", 0),
                Ocr: ocrItem,
                Dictation: dictationItem,
                Voices: voicesItem,
                Models: modelsItem));
        }
        finally
        {
            InvalidateMineruAvailabilityCache();
            Volatile.Write(ref _diagnosticsBusy, 0);
            StateChanged?.Invoke("Diagnostics");
        }
    }

    internal Action<string>? OpenLogsFolderLauncherForTest { get; set; }

    internal static string ResolveLogsFolder(string? fallbackDataRoot = null)
    {
        if (!string.IsNullOrWhiteSpace(LocalDm.Core.Diagnostics.RunLog.Folder))
            return LocalDm.Core.Diagnostics.RunLog.Folder;
        var root = !string.IsNullOrWhiteSpace(fallbackDataRoot)
            ? fallbackDataRoot
            : LocalDm.Infrastructure.Storage.SessionContext.ResolveDataRoot();
        return Path.Combine(root, "logs");
    }

    internal static bool TryOpenLogsFolder(string? fallbackDataRoot = null, Action<string>? launcher = null)
    {
        try
        {
            var folder = ResolveLogsFolder(fallbackDataRoot);
            if (string.IsNullOrWhiteSpace(folder)) return false;
            Directory.CreateDirectory(folder);
            if (launcher is not null)
            {
                launcher(folder);
                return true;
            }
            var psi = new ProcessStartInfo("explorer.exe") { UseShellExecute = false };
            psi.ArgumentList.Add(folder);
            Process.Start(psi);
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    private bool OpenLogsFolder() =>
        TryOpenLogsFolder(shell.Setup.DataRootPath, OpenLogsFolderLauncherForTest);

    private bool OpenDictationFolder()
    {
        if (!shell.IsSetupActive) return false;
        var dataRoot = shell.Setup.DataRootPath;
        if (string.IsNullOrWhiteSpace(dataRoot)) return false;
        try
        {
            var store = new DictationModelStore(dataRoot);
            Directory.CreateDirectory(store.Destination);
            var psi = new ProcessStartInfo("explorer.exe") { UseShellExecute = false };
            psi.ArgumentList.Add(store.Destination);
            Process.Start(psi);
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    private bool EditTablet(PcTabletEdit? edit)
    {
        if (edit is null || shell.Library.Tablet is not { IsRunning: true } tablet) return false;
        var (op, row, column, desired) = edit;
        if (op == "address")
        {
            if (row < 0 || row >= tablet.Addresses.Count) return false;
            tablet.SelectedAddress = tablet.Addresses[row]; return true;
        }
        if (op == "generate-takeover-pin") return Run(tablet.GenerateTakeoverPinCommand);
        if (op == "revoke-takeover-pin") return Run(tablet.RevokeTakeoverPinCommand);
        if (op == "check-firewall") return Run(tablet.CheckFirewallCommand);
        if (op == "configure-firewall") return Run(tablet.ConfigureFirewallCommand);
        if (op == "copy-firewall-command") return Run(tablet.CopyFirewallCommand);
        if (op == "open-firewall-settings") return Run(tablet.OpenFirewallSettingsCommand);
        if (!shell.IsSetupActive && !shell.IsHostActive) return false;
        if (op == "clear-admins") return Run(tablet.ClearAdminsCommand, tablet.AdminCount > 0);
        if (op == "device-admin")
        {
            if (row < 0 || row >= tablet.ConnectedDevices.Count) return false;
            var device = tablet.ConnectedDevices[row];
            return device.IsAdmin == desired || tablet.SetDeviceAdmin(device.Id, desired);
        }
        if (row < 0 || row >= tablet.JoinedRoles.Count) return false;
        var role = tablet.JoinedRoles[row];
        if (op == "release-role") return Run(role.ReleaseCommand);
        if (op == "admin") return role.IsAdmin == desired || Run(role.ToggleAdminCommand);
        if (op != "grant" || column < 0 || column >= role.PrivateCards.Count) return false;
        var card = role.PrivateCards[column];
        return card.IsGranted == desired || Run(card.ToggleGrantCommand);
    }

    private bool EditWizard(PcWizardEdit? edit)
    {
        if (edit is null || shell.Import is not { Busy: false } wizard || shell.Current != wizard) return false;
        var (op, row, column, cell, value) = edit;
        static bool IsIndex(int index, int count) => index >= 0 && index < count;
        static bool Flag(string value) => value is "true" or "false";
        static bool Number(string value, int min, int max, out int number) =>
            int.TryParse(value, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out number)
            && number >= min && number <= max;
        if (wizard.IsFolderStep)
        {
            if (op == "title" && value.Length <= 256) { wizard.Title = value; return true; }
            if (op == "players" && Number(value, 4, 6, out var players)) { wizard.PlayerCount = players; return true; }
            if (op == "folder-path")
            {
                var candidate = value.Trim().Trim('"');
                if (string.IsNullOrWhiteSpace(candidate) || candidate.Length > 1024 || !Directory.Exists(candidate))
                {
                    return false;
                }
                ClearWizardImageCache();
                wizard.SetFolder(candidate);
                return true;
            }
            return false;
        }
        if (wizard.IsGroupsStep)
        {
            if (op == "blank-confirm" && wizard.HasBlankFiles && Flag(value))
            {
                wizard.BlankFilesConfirmed = value == "true";
                return true;
            }
            if (op != "group-kind" || !IsIndex(row, wizard.Groups.Count)) return false;
            var group = wizard.Groups[row];
            var option = group.KindOptions.FirstOrDefault(o => o.Value.ToString() == value);
            if (option is null) return false;
            group.Kind = option.Value; return true;
        }
        if (wizard.IsFlowStep)
        {
            if (op == "layer" && IsIndex(row, wizard.LayeringPages.Count))
            {
                var page = wizard.LayeringPages[row];
                if (!page.LayerOptions.Contains(value, StringComparer.Ordinal)) return false;
                // column 为 1：整份文件一起改
                foreach (var same in wizard.LayeringPages.Where(p => p == page || column == 1 && p.GroupName == page.GroupName && p.FileId == page.FileId && p.FileName == page.FileName).ToArray())
                    same.Layer = value;
                return true;
            }
            if (op == "draft-page" && IsIndex(row, wizard.FlowDraftPageOptions.Count) && Flag(value))
            {
                var page = wizard.FlowDraftPageOptions[row];
                foreach (var same in wizard.FlowDraftPageOptions.Where(p => p == page || column == 1 && p.GroupName == page.GroupName && p.FileId == page.FileId).ToArray())
                    same.IsSelected = value == "true";
                return true;
            }
            if (op == "blank-confirm" && wizard.HasBlankFiles && Flag(value))
            { wizard.BlankFilesConfirmed = value == "true"; return true; }
            if (op == "role-poster" && IsIndex(row, wizard.RolePosterEntries.Count))
            {
                var entry = wizard.RolePosterEntries[row];
                var roleId = string.IsNullOrWhiteSpace(value) ? null : value.Trim();
                if (roleId is not null && !wizard.AvailableRoleNames.Contains(roleId, StringComparer.Ordinal)) return false;
                wizard.AssignRolePoster(entry.RelativePath, roleId);
                return true;
            }
            if (op == "bgm-tracklist-ocr")
            {
                if (value.Length > 16384)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("PcIpc", $"拒绝 bgm-tracklist-ocr：文本长度 {value.Length} 超过 16384 字符上限");
                    throw new InvalidOperationException("bgm-ocr-text-too-long");
                }
                wizard.UpdateBgmOcrText(isTracklist: true, value);
                return true;
            }
            if (op == "bgm-usage-ocr")
            {
                if (value.Length > 16384)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("PcIpc", $"拒绝 bgm-usage-ocr：文本长度 {value.Length} 超过 16384 字符上限");
                    throw new InvalidOperationException("bgm-ocr-text-too-long");
                }
                wizard.UpdateBgmOcrText(isTracklist: false, value);
                return true;
            }
            if (op == "bgm-track-audio")
            {
                var audioPath = string.IsNullOrWhiteSpace(value) ? null : value.Trim();
                if (audioPath is not null && !wizard.AvailableAudioPaths.Contains(audioPath, StringComparer.Ordinal)) return false;
                wizard.AssignBgmTrackAudio(row, audioPath);
                return true;
            }
            if (!IsIndex(row, wizard.FlowSteps.Count)) return false;
            var step = wizard.FlowSteps[row];
            switch (op)
            {
                case "flow-title" when value.Length <= 256: step.Title = value; break;
                case "flow-hint" when value.Length <= 4096: step.Hint = value; break;
                case "flow-conditions" when value.Length <= 4096: step.ConditionsText = value; break;
                case "flow-kind":
                    var kind = step.KindOptions.FirstOrDefault(o => o.Value.ToString() == value);
                    if (kind is null) return false;
                    step.Kind = kind.Value; break;
                case "flow-material" when IsIndex(column, step.MaterialChoices.Count) && Flag(value):
                    step.MaterialChoices[column].IsChecked = value == "true"; break;
                case "flow-delete" when wizard.CanDelete(step):
                    wizard.DeleteStep(step); break;
                case "flow-move" when value is "up" or "down":
                    var offset = value == "up" ? -1 : 1;
                    if (!IsIndex(row + offset, wizard.FlowSteps.Count)) return false;
                    wizard.MoveStep(step, offset); break;
                default: return false;
            }
            wizard.RecheckFlowEdits();
            return true;
        }
        if (!wizard.IsDoneStep || !IsIndex(row, wizard.CardGroups.Count)) return false;
        var cards = wizard.CardGroups[row];
        if (op == "card-grant" && Flag(value)) { cards.RequiresGrant = value == "true"; wizard.ClearStatus(); return true; }
        if (op == "card-flip" && Flag(value)) { cards.Flipped = value == "true"; wizard.ClearStatus(); return true; }
        if (!IsIndex(column, cards.Sheets.Count)) return false;
        var sheet = cards.Sheets[column];
        // cell 为 1：同组的每一版都照这一版的横竖张数切
        if (op == "card-rows" && cell == 1 && Number(value, 1, 8, out var all))
        {
            sheet.Rows = all;
            foreach (var other in cards.Sheets) (other.Rows, other.Columns) = (sheet.Rows, sheet.Columns);
            wizard.ClearStatus(); return true;
        }
        if (op == "card-rows" && Number(value, 1, 8, out var rows)) { sheet.Rows = rows; wizard.ClearStatus(); return true; }
        if (op == "card-columns" && Number(value, 1, 8, out var columns)) { sheet.Columns = columns; wizard.ClearStatus(); return true; }
        if (op == "card-mirror" && sheet.HasFace && Flag(value)) { sheet.Mirrored = value == "true"; wizard.ClearStatus(); return true; }
        if (!IsIndex(cell, sheet.Cells.Count)) return false;
        var target = sheet.Cells[cell];
        if (op == "card-present" && Flag(value)) { target.HasCard = value == "true"; wizard.ClearStatus(); return true; }
        if (op == "card-recipient" && target.ShowRecipient && target.RoleOptions.Contains(value, StringComparer.Ordinal))
        { target.SelectedRole = value; wizard.ClearStatus(); return true; }
        return false;
    }

    private bool ChooseFolder()
    {
        if (shell.Import is not { IsFolderStep: true, Busy: false } wizard || owner is null) return false;
        using var _ = SuspendSnapshots();
        var dialog = new OpenFolderDialog { Title = "选择导入目录", Multiselect = false };
        if (dialog.ShowDialog(owner) != true) return false;
        ClearWizardImageCache();
        wizard.SetFolder(dialog.FolderName); return true;
    }
    private bool CancelWizard()
    {
        if (shell.Import is not { } wizard) return false;
        if (wizard.IsExtractingStep) return Run(wizard.CancelCommand);
        if (wizard.Busy) return false;
        ClearWizardImageCache();
        wizard.Close(); return true;
    }
    private bool CancelVoice()
    {
        if (!shell.Host.DictationAvailable) return false;
        shell.Host.CancelDictation(); return true;
    }
}
