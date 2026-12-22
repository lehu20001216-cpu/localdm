using System.Collections.ObjectModel;
using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;
using LocalDm.App.PcUi;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;

namespace LocalDm.App.ViewModels;

/// <summary>向导的五步。任何一步都能退回上一步改。</summary>
public enum ImportWizardStep
{
    /// <summary>① 选文件夹。</summary>
    Folder = 0,

    /// <summary>② 分类确认。</summary>
    Groups = 1,

    /// <summary>③ 识别。</summary>
    Extracting = 2,

    /// <summary>④ 流程确认。</summary>
    Flow = 3,

    /// <summary>⑤ 完成。</summary>
    Done = 4,
}

/// <summary>下拉里的一个类别选项：值配中文名。界面上只说「组织者手册」「角色本」「线索卡」。</summary>
public sealed record ImportKindOption(string Label, ScriptGroupKind Value);

/// <summary>环节类别的中文名：对齐剧本里玩家看到的说法。</summary>
public sealed record ImportStepKindOption(string Label, ScriptStepKind Value);

/// <summary>
/// ② 页的一行：分组名、相对路径、页数、文件类型、猜的类别与依据。
///
/// 这里**没有**任何识别文字或图片：导入的人可能就是这局的玩家。
/// </summary>
public sealed class ImportGroupRow : ObservableObject
{
    private ScriptGroupKind _kind;

    public event EventHandler? Changed;

    public ImportGroupRow(ScriptGroup group)
    {
        Name = group.Name;
        RelativePath = group.RelativePath;
        PageCount = group.PageCount;
        IsPasswordProtected = group.IsPasswordProtected;
        FileTypeLabel = group.FileTypeLabel;
        GuessReason = group.GuessReason;
        _kind = group.Kind;
    }

    public string Name { get; }

    public string RelativePath { get; }

    public int PageCount { get; }

    public bool IsPasswordProtected { get; }

    public string FileTypeLabel { get; }

    /// <summary>软件为什么这么猜，例如「路径含“线索”」。只说名字与路径。</summary>
    public string GuessReason { get; }

    public IReadOnlyList<ImportKindOption> KindOptions { get; } =
    [
        new("组织者手册", ScriptGroupKind.Organizer),
        new("真相手册", ScriptGroupKind.Truth),
        new("角色本", ScriptGroupKind.Role),
        new("线索卡", ScriptGroupKind.Material),
        new("开本资料", ScriptGroupKind.OpeningMaterial),
        new("不进包", ScriptGroupKind.Ignore),
        new("待确认", ScriptGroupKind.Unconfirmed),
    ];

    public ScriptGroupKind Kind
    {
        get => _kind;
        set
        {
            if (SetProperty(ref _kind, value))
            {
                Changed?.Invoke(this, EventArgs.Empty);
            }
        }
    }

    public string Summary => IsPasswordProtected
        ? $"{RelativePath} · 受密码保护 · {FileTypeLabel}"
        : $"{RelativePath} · {PageCount} 页 · {FileTypeLabel}";
}

/// <summary>
/// ④ 页的一行：标题、类别、提示、条件、依据页。
///
/// 提示被剧透检查命中时，界面上只显示「已隐藏，请重写」，原文不上屏。
/// </summary>
public sealed class ImportFlowStepRow : ObservableObject
{
    private string _title = string.Empty;
    private ScriptStepKind _kind = ScriptStepKind.Talk;
    private string _hint = string.Empty;
    private string _conditionsText = string.Empty;
    private bool _isHidden;
    private bool _conditionsRemoved;
    private string? _sourceRef;

    public event EventHandler? Changed;

    private ScriptFlowStep? _source;

    /// <summary>
    /// 这一行的来源环节：AI 起草出来的，或从流程文件读出来的。
    ///
    /// 以它为底，只覆盖界面上能改的字段（标题、类别、提示、条件、依据页），
    /// 其余字段（步骤 ID、发放材料、按钮文字、是否提供「请主持人开场」）原样保留：
    /// 界面上没有这些字段的编辑入口，确认一次就清空它们，等于把已有流程改坏了。
    /// 确认页新增的行没有来源，为 null。
    /// </summary>
    public ScriptFlowStep? Source
    {
        get => _source;
        init => _source = value;
    }

    internal void UpdateAudioCues(IReadOnlyList<PhaseAudioCue>? audioCues)
    {
        _source = (_source ?? new ScriptFlowStep { StepId = string.Empty, Title = Title }) with
        {
            AudioCues = audioCues,
        };
    }

    /// <summary>这一环发哪些线索组：起草漏填（例如搜证挂了 0 份材料）时人在这里勾。</summary>
    public ObservableCollection<ImportMaterialChoice> MaterialChoices { get; } = [];

    public bool HasMaterialChoices => MaterialChoices.Count > 0;

    /// <summary>搜证环节一组线索都没挂：界面上点名提醒。</summary>
    public bool HasNoMaterials => Kind == ScriptStepKind.Search && MaterialChoices.Count > 0 && !MaterialChoices.Any(c => c.IsChecked);

    internal void SetMaterialOptions(IEnumerable<string> names)
    {
        var selected = MaterialChoices.Count > 0
            ? MaterialChoices.Where(c => c.IsChecked).Select(c => c.Name).ToHashSet(StringComparer.Ordinal)
            : (Source?.MaterialIds ?? []).ToHashSet(StringComparer.Ordinal);
        MaterialChoices.Clear();
        foreach (var name in names)
        {
            var choice = new ImportMaterialChoice(name) { IsChecked = selected.Contains(name) };
            choice.PropertyChanged += (_, _) => OnPropertyChanged(nameof(HasNoMaterials));
            MaterialChoices.Add(choice);
        }

        OnPropertyChanged(nameof(HasNoMaterials));
        OnPropertyChanged(nameof(HasMaterialChoices));
    }

    public string Title
    {
        get => _title;
        set
        {
            if (SetProperty(ref _title, value))
            {
                Changed?.Invoke(this, EventArgs.Empty);
            }
        }
    }

    public ScriptStepKind Kind
    {
        get => _kind;
        set
        {
            if (SetProperty(ref _kind, value))
            {
                OnPropertyChanged(nameof(KindLabel));
                OnPropertyChanged(nameof(HasNoMaterials));
                Changed?.Invoke(this, EventArgs.Empty);
            }
        }
    }

    public string KindLabel => Kind.ToString();

    /// <summary>类别下拉：值是枚举，显示中文名。</summary>
    public IReadOnlyList<ImportStepKindOption> KindOptions { get; } =
    [
        new("阅本", ScriptStepKind.Read),
        new("开场说明", ScriptStepKind.Intro),
        new("搜证", ScriptStepKind.Search),
        new("讨论", ScriptStepKind.Talk),
        new("投票", ScriptStepKind.Vote),
        new("揭秘", ScriptStepKind.Reveal),
        new("复盘", ScriptStepKind.Review),
    ];

    /// <summary>提示原文。被命中时只留在内存里给测试看，界面绑定的是 <see cref="DisplayHint"/>。</summary>
    public string Hint
    {
        get => _hint;
        set
        {
            if (SetProperty(ref _hint, value))
            {
                // 改了提示就要重新判定：不能靠上一次的结论一直停着。
                IsHidden = false;
                OnPropertyChanged(nameof(DisplayHint));
                Changed?.Invoke(this, EventArgs.Empty);
            }
        }
    }

    /// <summary>界面上显示的提示：命中过就只说「已隐藏」，不显示原文。</summary>
    public string DisplayHint => IsHidden ? "这条提示可能含剧情，已隐藏，请重写" : Hint;

    public bool IsHidden
    {
        get => _isHidden;
        internal set
        {
            if (SetProperty(ref _isHidden, value))
            {
                OnPropertyChanged(nameof(DisplayHint));
                OnPropertyChanged(nameof(IsEditable));
                Changed?.Invoke(this, EventArgs.Empty);
            }
        }
    }

    /// <summary>被隐藏的条目要重写或删掉才能继续；这里只用于界面提示。</summary>
    public bool IsEditable => !IsHidden;

    /// <summary>条件：每行一条，界面用多行文本框编辑。</summary>
    public string ConditionsText
    {
        get => _conditionsText;
        set
        {
            if (SetProperty(ref _conditionsText, value))
            {
                ConditionsRemoved = false; // 主持人动过条件，就算复核过了
            }
        }
    }

    /// <summary>照抄真相的条件被删掉了：要主持人补写或改动一下确认，不然流程条件悄悄少了。</summary>
    public bool ConditionsRemoved
    {
        get => _conditionsRemoved;
        internal set
        {
            if (SetProperty(ref _conditionsRemoved, value))
            {
                Changed?.Invoke(this, EventArgs.Empty);
            }
        }
    }

    /// <summary>依据页：只显示「手册第 N 页」，不显示那一页的任何内容。</summary>
    public string SourceRefDisplay =>
        string.IsNullOrWhiteSpace(_sourceRef) ? "缺依据" : _sourceRef!.Replace("组织者手册", "手册");

    public string? SourceRef
    {
        get => _sourceRef;
        internal set
        {
            if (SetProperty(ref _sourceRef, value))
            {
                OnPropertyChanged(nameof(SourceRefDisplay));
            }
        }
    }

    public IReadOnlyList<string> Conditions =>
        ConditionsText.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    /// <summary>
    /// 这一行 → 流程里的一个环节。以来源环节为底，只用界面能改的字段覆盖；
    /// 没有来源的新行按序号取 ID（重复时由 <see cref="ImportWizardViewModel.BuildFlow"/> 补后缀）。
    /// </summary>
    public ScriptFlowStep ToStep(int index)
    {
        var source = Source;
        // 用 with 而不是逐个抄字段：暗表、规则、答题这些界面上看不到的内容，漏抄就会悄悄丢掉。
        return (source ?? new ScriptFlowStep { StepId = string.Empty, Title = string.Empty }) with
        {
            StepId = string.IsNullOrWhiteSpace(source?.StepId) ? $"step-{index + 1}" : source!.StepId,
            Title = Title.Trim(),
            Kind = Kind,
            Hint = string.IsNullOrWhiteSpace(Hint) ? null : Hint.Trim(),
            Conditions = Conditions,
            SourceRef = string.IsNullOrWhiteSpace(SourceRef) ? null : SourceRef,
            MaterialIds = MaterialChoices.Count > 0
                ? [.. MaterialChoices.Where(c => c.IsChecked).Select(c => c.Name)]
                : source?.MaterialIds ?? [],
        };
    }
}

/// <summary>环节里可勾的一个线索组。</summary>
public sealed class ImportMaterialChoice(string name) : ObservableObject
{
    private bool _isChecked;

    public string Name { get; } = name;

    public bool IsChecked
    {
        get => _isChecked;
        set => SetProperty(ref _isChecked, value);
    }
}

/// <summary>
/// 手册分层的一行：只显示页号与它属于哪一层，不显示这一页的任何内容。
/// </summary>
public sealed class ImportLayeringPageRow : ObservableObject
{
    private string _layer;

    public event EventHandler? Changed;

    public ImportLayeringPageRow(int pageNumber, string layer)
    {
        PageNumber = pageNumber;
        _layer = layer;
    }

    public string GroupName { get; init; } = string.Empty;

    public string FileId { get; init; } = string.Empty;

    public string FileName { get; init; } = string.Empty;

    public int PageNumber { get; }

    /// <summary>这一页没有识别到文字；只有人把它改成「不入包」才算确认过。</summary>
    public bool HasNoText { get; init; }

    public string PageLabel => string.IsNullOrEmpty(GroupName)
        ? (string.IsNullOrEmpty(FileName) ? $"第 {PageNumber} 页" : $"{FileName} · 第 {PageNumber} 页")
        : (string.IsNullOrEmpty(FileName) ? $"{GroupName} · 第 {PageNumber} 页" : $"{GroupName} · {FileName} · 第 {PageNumber} 页");

    public IReadOnlyList<string> LayerOptions { get; } = ["公共流程", "真相", "主持人专用", "角色私有", "不入包"];

    /// <summary>真相 / 主持人专用 / 角色私有 / 不入包。切换只改分层，不显示内容。</summary>
    public string Layer
    {
        get => _layer;
        set
        {
            if (SetProperty(ref _layer, value))
            {
                Changed?.Invoke(this, EventArgs.Empty);
            }
        }
    }
}

/// <summary>流程起草依据页选项：只显示安全的文件名与页号，不显示任何正文。</summary>
public sealed class FlowDraftPageOption : ObservableObject
{
    private bool _isSelected;
    private readonly Action<FlowDraftPageOption, bool> _onSelectionChanged;

    public FlowDraftPageOption(
        string groupName,
        string fileId,
        int sourcePageNumber,
        string displayLabel,
        bool isSelected,
        Action<FlowDraftPageOption, bool> onSelectionChanged)
    {
        GroupName = groupName;
        FileId = fileId;
        SourcePageNumber = sourcePageNumber;
        DisplayLabel = displayLabel;
        _isSelected = isSelected;
        _onSelectionChanged = onSelectionChanged;
    }

    public string GroupName { get; }

    public string FileId { get; }

    public int SourcePageNumber { get; }

    public string DisplayLabel { get; }

    public bool IsSelected
    {
        get => _isSelected;
        set
        {
            if (SetProperty(ref _isSelected, value))
            {
                _onSelectionChanged(this, value);
            }
        }
    }
}

/// <summary>
/// 剧本导入向导。
///
/// 全程不显示剧本正文、卡面、真相或缩略图：② 页只有分组信息，
/// ④ 页只有流程与页号，带剧情的提示一律显示「已隐藏」。
/// </summary>
public sealed class ImportWizardViewModel : ObservableObject
{
    private readonly string _packagesDir;
    private readonly Func<ScriptImportService> _serviceFactory;
    private readonly FlowDrafter _drafter;
    private readonly PublicIntroExtractor? _introExtractor;
    private readonly Func<string?> _modelId;
    private readonly Func<string?>? _modelProvider;

    private ImportWizardStep _step = ImportWizardStep.Folder;
    private string _folderPath = string.Empty;
    private string _title = string.Empty;
    private int _playerCount = 5;
    private string _status = string.Empty;
    private string _progressText = string.Empty;
    private string _estimatedRemainingText = string.Empty;
    private string _failedPagesText = string.Empty;
    private bool _blankFilesConfirmed;
    private bool _busy;
    private ScriptScanResult? _scan;
    private ScriptExtraction? _extraction;
    private IReadOnlyList<string> _truthPageTexts = [];
    private string _layeringSummary = string.Empty;
    private string _readinessText = string.Empty;
    private bool _canStartAfterBuild;
    private string _importingText = string.Empty;
    private bool _publicLayerReviewConfirmed;
    private string? _confirmedSourceSignature;

    public ImportWizardViewModel(
        string dataRoot,
        string packagesDir,
        Func<ScriptImportService> serviceFactory,
        FlowDrafter drafter,
        Func<string?> modelId,
        Func<string?>? modelProvider = null,
        PublicIntroExtractor? introExtractor = null)
    {
        _packagesDir = packagesDir;
        _serviceFactory = serviceFactory;
        _drafter = drafter;
        _introExtractor = introExtractor;
        _modelId = modelId;
        _modelProvider = modelProvider;

        NextCommand = new RelayCommand(NextAsync, () => CanGoNext);
        BackCommand = new RelayCommand(BackAsync, () => CanGoBack);
        CancelCommand = new RelayCommand(() => { CancelExtraction(); return Task.CompletedTask; }, () => _step == ImportWizardStep.Extracting, allowReentry: true);
        ScanCommand = new RelayCommand(ScanAsync, () => !Busy && Directory.Exists(FolderPath));
        AddStepCommand = new RelayCommand(() => { AddStep(); return Task.CompletedTask; });
        BuildCommand = new RelayCommand(BuildAsync, () => CanBuild);
        OpenBuiltCommand = new RelayCommand(OpenBuiltAsync, () => !Busy && _canStartAfterBuild);
        SaveCardsAndOpenBuiltCommand = new RelayCommand(SaveCardsAndOpenBuiltAsync, () => !Busy && _canStartAfterBuild);
        SaveCardsCommand = new RelayCommand(SaveCardsAsync, () => !Busy && _built is not null);
        RedraftSelectedPagesCommand = new RelayCommand(() => RedraftFlowWithSelectedPagesAsync(), () => !Busy && _extraction is not null);
        ConfirmPublicLayerReviewCommand = new RelayCommand(() =>
        {
            PublicLayerReviewConfirmed = true;
            return Task.CompletedTask;
        }, () => !Busy);
        foreach (var command in new[] { NextCommand, BackCommand, BuildCommand, SaveCardsCommand, RedraftSelectedPagesCommand })
        {
            command.Completed += (_, _) => OnPropertyChanged(nameof(CanBuild));
        }
        Groups.CollectionChanged += (_, e) =>
        {
            PublicLayerReviewConfirmed = false;
            if (e.NewItems is not null)
            {
                foreach (ImportGroupRow row in e.NewItems)
                {
                    row.PropertyChanged += (_, args) =>
                    {
                        if (args.PropertyName == nameof(ImportGroupRow.Kind))
                        {
                            PublicLayerReviewConfirmed = false;
                        }
                    };
                }
            }
        };
    }

    /// <summary>本次导入建好的包可以打开了。</summary>
    public event EventHandler<ScriptPackage>? PackageBuilt;

    /// <summary>回到剧本库（关掉向导）。</summary>
    public event EventHandler? CloseRequested;

    public ObservableCollection<ImportGroupRow> Groups { get; } = [];

    public ObservableCollection<ImportFlowStepRow> FlowSteps { get; } = [];

    public ObservableCollection<ImportLayeringPageRow> LayeringPages { get; } = [];

    public ObservableCollection<FlowDraftPageOption> FlowDraftPageOptions { get; } = [];

    public RelayCommand RedraftSelectedPagesCommand { get; }

    public RelayCommand ConfirmPublicLayerReviewCommand { get; }

    public bool PublicLayerReviewConfirmed
    {
        get => _publicLayerReviewConfirmed;
        set
        {
            if (SetProperty(ref _publicLayerReviewConfirmed, value))
            {
                _confirmedSourceSignature = value ? ComputeExtractionSourceSignature(_extraction) : null;
                ConfirmPublicLayerReviewCommand.RaiseCanExecuteChanged();
            }
            else if (value)
            {
                _confirmedSourceSignature = ComputeExtractionSourceSignature(_extraction);
            }
        }
    }

    private static string? ComputeExtractionSourceSignature(ScriptExtraction? extraction)
    {
        if (extraction is null)
        {
            return null;
        }

        var files = string.Join('\n', extraction.Sources
            .OrderBy(s => s.FileId, StringComparer.Ordinal)
            .Select(s => $"{s.FileId}|{s.ContentHash}|{s.PageCount}"));
        var pages = string.Join(';', extraction.Pages
            .OrderBy(p => p.Group, StringComparer.Ordinal)
            .ThenBy(p => p.FileId, StringComparer.Ordinal)
            .ThenBy(p => p.PageNumber)
            .Select(p => $"{p.Group}:{p.FileId}:{p.PageNumber}"));
        return $"{files}\n---\n{pages}";
    }

    public ImportWizardStep Step
    {
        get => _step;
        private set
        {
            if (SetProperty(ref _step, value))
            {
                RaiseStepFlags();
            }
        }
    }

    public bool IsFolderStep => Step == ImportWizardStep.Folder;

    public bool IsGroupsStep => Step == ImportWizardStep.Groups;

    public bool IsExtractingStep => Step == ImportWizardStep.Extracting;

    public bool IsFlowStep => Step == ImportWizardStep.Flow;

    public bool IsDoneStep => Step == ImportWizardStep.Done;

    public string StepLabel => Step switch
    {
        ImportWizardStep.Folder => "第 1 步 / 共 5 步：选文件夹",
        ImportWizardStep.Groups => "第 2 步 / 共 5 步：确认分类",
        ImportWizardStep.Extracting => "第 3 步 / 共 5 步：识别",
        ImportWizardStep.Flow => "第 4 步 / 共 5 步：确认流程",
        _ => "第 5 步 / 共 5 步：完成",
    };

    public string FolderPath
    {
        get => _folderPath;
        set
        {
            if (SetProperty(ref _folderPath, value))
            {
                // 「下一步」能不能点取决于文件夹是否存在：只刷新 ScanCommand 的话，
                // 选完文件夹后「下一步」会一直是灰的。
                ScanCommand.RaiseCanExecuteChanged();
                NextCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public string Title
    {
        get => _title;
        set => SetProperty(ref _title, value);
    }

    public int PlayerCount
    {
        get => _playerCount;
        set
        {
            if (SetProperty(ref _playerCount, value))
            {
                NextCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public string Status
    {
        get => _status;
        private set => SetProperty(ref _status, value);
    }

    /// <summary>清除过期的状态提示（如重新编辑线索卡后）。</summary>
    public void ClearStatus() => Status = string.Empty;

    /// <summary>③ 页的进度：第 N / 共 M 页。不含任何识别文字。</summary>
    public string ProgressText
    {
        get => _progressText;
        private set => SetProperty(ref _progressText, value);
    }

    public string EstimatedRemainingText
    {
        get => _estimatedRemainingText;
        private set => SetProperty(ref _estimatedRemainingText, value);
    }

    public string FailedPagesText
    {
        get => _failedPagesText;
        private set => SetProperty(ref _failedPagesText, value);
    }

    public int ExtractedPageCount
    {
        get => _extractedPageCount;
        private set => SetProperty(ref _extractedPageCount, value);
    }

    public int TotalExtractPageCount
    {
        get => _totalExtractPageCount;
        private set => SetProperty(ref _totalExtractPageCount, value);
    }

    public string CurrentExtractPageLabel
    {
        get => _currentExtractPageLabel;
        private set => SetProperty(ref _currentExtractPageLabel, value);
    }

    private int _extractedPageCount;
    private int _totalExtractPageCount;
    private string _currentExtractPageLabel = string.Empty;

    /// <summary>剧本库列表里那行「正在导入：第 N/M 页」。</summary>
    public string ImportingText
    {
        get => _importingText;
        private set => SetProperty(ref _importingText, value);
    }

    public bool IsImporting => !string.IsNullOrEmpty(ImportingText);

    /// <summary>④ 页顶部常驻的那一行：提醒可能读到剧情。</summary>
    public string FlowNotice => "流程由 AI 起草，如果你在提示里读到了剧情，请直接删掉那一条。";

    /// <summary>手册分层摘要：只有页数与页号范围。</summary>
    public string LayeringSummary
    {
        get => _layeringSummary;
        private set => SetProperty(ref _layeringSummary, value);
    }

    /// <summary>没识别到文字、还没确认的手册页；全部确认后为空。</summary>
    public string LayeringNotice
    {
        get
        {
            var pending = LayeringPages
                .Where(page => page.HasNoText && page.Layer != "不入包")
                .Select(page => page.PageNumber)
                .ToArray();
            return pending.Length == 0
                ? string.Empty
                : $"{RangeText(pending)}没有识别到文字：确认没有内容的话，把它改成「不入包」，否则这本不能开局。";
        }
    }

    /// <summary>⑤ 页的就绪结论：只列类别与分组名。</summary>
    public string ReadinessText
    {
        get => _readinessText;
        private set => SetProperty(ref _readinessText, value);
    }

    public bool Busy
    {
        get => _busy;
        private set
        {
            if (SetProperty(ref _busy, value))
            {
                RaiseCommandStates();
            }
        }
    }

    public bool CanGoBack => Step is ImportWizardStep.Groups or ImportWizardStep.Flow && !Busy;

    public bool CanGoNext => !Busy && Step switch
    {
        ImportWizardStep.Folder => Directory.Exists(FolderPath) && PlayerCount is >= 4 and <= 6,
        // 有组还没选类别、或角色本比人数多，都不让往下走：多一份角色本会变成多一个角色。
        ImportWizardStep.Groups => Groups.Count(group => group.Kind is not ScriptGroupKind.Ignore and not ScriptGroupKind.OpeningMaterial) > 0
            && Groups.All(group => group.Kind != ScriptGroupKind.Unconfirmed)
            && Groups.Count(group => group.Kind == ScriptGroupKind.Role) <= PlayerCount,
        ImportWizardStep.Flow => CanBuild,
        _ => false,
    };

    /// <summary>④ 页能不能建包：没有隐藏条目、有标题、有且只有一个揭示环节。</summary>
    public bool CanBuild =>
        !Busy
        && FlowSteps.Count > 0
        && FlowSteps.All(row => !row.IsHidden && !row.ConditionsRemoved && !string.IsNullOrWhiteSpace(row.Title))
        && FlowSteps.Count(row => row.Kind == ScriptStepKind.Reveal) == 1
        && _extraction?.FailedPages.Count is null or 0
        && (_extraction?.BlankFiles.Count is null or 0 || BlankFilesConfirmed);

    /// <summary>④ 页上方的识别问题：工具报错的文件挡住建包；没识别出文字的文件要人确认是插图或空白页。</summary>
    public string ExtractionIssueText
    {
        get
        {
            if (_extraction is null)
            {
                return string.Empty;
            }

            var lines = new List<string>();
            if (_extraction.FailedPages.Count > 0)
            {
                lines.Add($"{_extraction.FailedPages.Count} 个文件识别出错，内容没进包，不能建包：{string.Join("、", _extraction.FailedPages)}。请回上一步重新识别，或把它们移出剧本文件夹。");
            }

            if (_extraction.BlankFiles.Count > 0)
            {
                lines.Add($"{_extraction.BlankFiles.Count} 个文件没有识别出文字，不会进包：{string.Join("、", _extraction.BlankFiles)}。");
            }

            return string.Join("\n", lines);
        }
    }

    /// <summary>识别出错、挡住建包的文件。</summary>
    public string FailedFilesText => _extraction?.FailedPages is { Count: > 0 } failed
        ? $"有 {failed.Count} 个文件没读出来：{string.Join("、", failed)}。回上一步重读，或把它们移出文件夹。"
        : string.Empty;

    public bool HasBlankFiles => _extraction?.BlankFiles.Count > 0;

    /// <summary>主持人确认这些没字的文件确实是插图或空白页；没确认前不能建包。</summary>
    public bool BlankFilesConfirmed
    {
        get => _blankFilesConfirmed;
        set
        {
            if (SetProperty(ref _blankFilesConfirmed, value))
            {
                OnPropertyChanged(nameof(CanBuild));
                RaiseCommandStates();
            }
        }
    }

    private void SetExtraction(ScriptExtraction? extraction)
    {
        var previousSignature = ComputeExtractionSourceSignature(_extraction);
        var nextSignature = ComputeExtractionSourceSignature(extraction);
        _extraction = extraction;
        _blankFilesConfirmed = false;
        if (extraction is null || !string.Equals(previousSignature, nextSignature, StringComparison.Ordinal))
        {
            PublicLayerReviewConfirmed = false;
            _confirmedSourceSignature = null;
        }
        OnPropertyChanged(nameof(BlankFilesConfirmed));
        OnPropertyChanged(nameof(ExtractionIssueText));
        OnPropertyChanged(nameof(HasBlankFiles));
        OnPropertyChanged(nameof(CanBuild));
    }

    private void LogExtractionSummary(ScriptExtraction extraction)
    {
        var groupCount = Groups.Count(group => group.Kind != ScriptGroupKind.Ignore);
        static string FormatLocations(IReadOnlyList<ImportIssueLocation> locations) => locations.Count == 0
            ? "无"
            : string.Join(", ", locations.OrderBy(item => item.GroupSequence).ThenBy(item => item.FirstPageSequence)
                .Select(item => item.FirstPageSequence == item.LastPageSequence
                    ? $"G{item.GroupSequence}:P{item.FirstPageSequence}"
                    : $"G{item.GroupSequence}:P{item.FirstPageSequence}-P{item.LastPageSequence}"));

        LocalDm.Core.Diagnostics.RunLog.Write(
            "Import",
            $"识别完成：{extraction.Pages.Count} 页有字，{extraction.FailedPages.Count} 个文件出错，{extraction.BlankFiles.Count} 个文件没字；"
            + $"分组 {groupCount}；失败页 {FormatLocations(extraction.FailedLocations)}；空白页 {FormatLocations(extraction.BlankLocations)}");
    }

    public RelayCommand NextCommand { get; }

    public RelayCommand BackCommand { get; }

    public RelayCommand CancelCommand { get; }

    public RelayCommand ScanCommand { get; }

    public RelayCommand AddStepCommand { get; }

    public RelayCommand BuildCommand { get; }

    public RelayCommand OpenBuiltCommand { get; }
    public RelayCommand SaveCardsAndOpenBuiltCommand { get; }

    private CancellationTokenSource? _extractionCts;

    /// <summary>从剧本库进入：回到第一步。</summary>
    public void Start()
    {
        Step = ImportWizardStep.Folder;
        ClearGroups();
        ClearFlowSteps();
        LayeringPages.Clear();
        _scan = null;
        SetExtraction(null);
        _truthPageTexts = [];
        Status = "选一个剧本文件夹，软件会先看目录结构，不读内容。";
        ProgressText = string.Empty;
        EstimatedRemainingText = string.Empty;
        FailedPagesText = string.Empty;
        ExtractedPageCount = 0;
        TotalExtractPageCount = 0;
        CurrentExtractPageLabel = string.Empty;
        ReadinessText = string.Empty;
        ReadinessLacks = [];
        _built = null;
        _builtPath = null;
        _builtReadiness = null;
        _canStartAfterBuild = false;
    }

    /// <summary>选好文件夹后由界面调用：默认标题取文件夹名，人数先在 4–6 里取 5。</summary>
    public void SetFolder(string folder)
    {
        FolderPath = folder;
        if (string.IsNullOrWhiteSpace(Title))
        {
            Title = Path.GetFileName(folder.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
        }
    }

    /// <summary>上一步：④ → ②，② → ①。</summary>
    public async Task BackAsync()
    {
        if (Step == ImportWizardStep.Flow)
        {
            Step = ImportWizardStep.Groups;
            return;
        }

        if (Step == ImportWizardStep.Groups)
        {
            Step = ImportWizardStep.Folder;
        }

        await Task.CompletedTask;
    }

    /// <summary>下一步：② 只扫描，③ 才开始识别。④ 不在这里做（由 Build 直接完成）。</summary>
    private async Task NextAsync()
    {
        switch (Step)
        {
            case ImportWizardStep.Folder:
                await ScanAsync();
                break;
            case ImportWizardStep.Groups:
                await ExtractAndDraftAsync();
                break;
            case ImportWizardStep.Flow:
                await BuildAsync();
                break;
        }
    }

    /// <summary>扫描文件夹，填 ② 页。只读目录结构。</summary>
    public async Task ScanAsync()
    {
        try
        {
            Busy = true;
            var scan = _serviceFactory().Scan(FolderPath);
            _scan = scan;
            ClearGroups();
            foreach (var group in scan.Groups)
            {
                AddGroup(new ImportGroupRow(group));
            }

            Step = ImportWizardStep.Groups;
            Status = BuildGroupWarnings(scan);
            LocalDm.Core.Diagnostics.RunLog.Write(
                "Import",
                $"分组：{scan.Groups.Count} 组，" + string.Join("，", scan.Groups.GroupBy(g => g.Kind).Select(g => $"{g.Key}×{g.Count()}")));
        }
        catch (DomainRuleException ex)
        {
            Status = ex.Message;
        }
        catch (Exception ex) when (ex is IOException or DirectoryNotFoundException or ArgumentException)
        {
            Status = "读不了这个文件夹：" + ex.Message;
        }
        finally
        {
            Busy = false;
        }
    }

    /// <summary>② 页的提醒：角色本数与人数不一致、受密码保护的 PDF。只提分组名。</summary>
    private string BuildGroupWarnings(ScriptScanResult scan)
    {
        var warnings = new List<string>();
        var passwordProtected = Groups
            .Where(group => group.IsPasswordProtected && group.Kind != ScriptGroupKind.Ignore)
            .Select(group => group.Name)
            .ToArray();
        if (passwordProtected.Length > 0)
        {
            warnings.Add($"检测到受密码保护的 PDF，无法导入（请先解除密码或改为“不进包”）：{string.Join("、", passwordProtected)}。");
        }

        var roleCount = Groups.Count(group => group.Kind == ScriptGroupKind.Role);
        var unconfirmed = Groups.Where(group => group.Kind == ScriptGroupKind.Unconfirmed).Select(group => group.Name).ToArray();
        if (unconfirmed.Length > 0)
        {
            warnings.Add($"这些分组没认出类别，选好才能继续：{string.Join("、", unconfirmed)}。");
        }

        if (roleCount > PlayerCount)
        {
            warnings.Add($"角色本分组有 {roleCount} 个，比 {PlayerCount} 人多，改掉多出来的才能继续。");
        }
        else if (roleCount != PlayerCount)
        {
            warnings.Add($"角色本分组有 {roleCount} 个，这本是 {PlayerCount} 人；确认一下有没有分错。");
        }

        return warnings.Count == 0 ? "分类看起来没问题，可以开始识别。" : string.Join(" ", warnings);
    }

    /// <summary>③ 识别 → 起草流程 → 剧透检查 → ④。</summary>
    public async Task ExtractAndDraftAsync()
    {
        if (_scan is null)
        {
            return;
        }

        var confirmed = Groups
            .Select(row => new ScriptGroup
            {
                Name = row.Name,
                RelativePath = row.RelativePath,
                Files = [],
                Kind = row.Kind,
                GuessReason = row.GuessReason,
            })
            .ToArray();

        // 文件清单从扫描结果拿回：界面行不带文件路径，免得路径与正文混在一起显示。
        var filesByName = _scan.Groups.ToDictionary(group => group.Name, group => group.Files, StringComparer.Ordinal);
        confirmed = confirmed
            .Select(row => row.Files.Count == 0 && filesByName.TryGetValue(row.Name, out var files)
                ? row with { Files = files }
                : row)
            .ToArray();

        Busy = true;
        ImportingText = "正在导入：准备识别";
        _extractionCts = new CancellationTokenSource();
        try
        {
            Step = ImportWizardStep.Extracting;
            ProgressText = "准备识别…";
            ExtractedPageCount = 0;
            TotalExtractPageCount = confirmed.Where(g => g.Kind is not (ScriptGroupKind.Ignore or ScriptGroupKind.OpeningMaterial)).Sum(g => g.PageCount);
            CurrentExtractPageLabel = string.Empty;
            CancelCommand.RaiseCanExecuteChanged();

            var progress = new Progress<ImportProgress>(report =>
            {
                ExtractedPageCount = report.Completed;
                TotalExtractPageCount = report.Total;
                CurrentExtractPageLabel = report.PageLabel ?? string.Empty;
                ProgressText = $"第 {report.Completed} / 共 {report.Total} 页";
                ImportingText = $"正在导入：第 {report.Completed}/{report.Total} 页";
                FailedPagesText = report.FailedCount == 0 ? string.Empty : $"失败 {report.FailedCount} 页";
                EstimatedRemainingText = report.EstimatedRemaining is { } left
                    ? $"预计还要 {(int)left.TotalMinutes} 分 {left.Seconds} 秒"
                    : string.Empty;
            });

            var service = _serviceFactory();
            var extraction = await service.ExtractAsync(FolderPath, confirmed, progress, _extractionCts.Token);
            if (extraction.IsBlocked)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("Import", "识别预检没过：" + extraction.BlockedCode);
                Status = "识别没有通过隐私预检或资料授权，已停下：" + extraction.BlockedReason;
                ImportingText = string.Empty;
                Step = ImportWizardStep.Groups;
                return;
            }

            SetExtraction(extraction);
            LogExtractionSummary(extraction);
            var nonRoleGroups = Groups
                .Where(row => row.Kind is ScriptGroupKind.Organizer or ScriptGroupKind.Truth)
                .Select(row => row.Name)
                .ToHashSet(StringComparer.Ordinal);
            _truthPageTexts = extraction.Pages
                .Where(page => nonRoleGroups.Contains(page.Group))
                .Select(page => page.Text)
                .ToArray();

            await DraftFlowAsync(_extractionCts.Token);
            _extractionCts.Token.ThrowIfCancellationRequested();
            Step = ImportWizardStep.Flow;
            LocalDm.Core.Diagnostics.RunLog.Write(
                "Import",
                $"起草流程：{FlowSteps.Count} 个环节，模型调用 {DraftAttempts} 次，"
                + $"搜证环节没挂线索 {FlowSteps.Count(s => s.HasNoMaterials)} 个，隐藏提示 {FlowSteps.Count(s => s.IsHidden)} 条"
                + (DraftFailureReason is null ? string.Empty : "，起草失败"));
            Status = DraftFailureReason is null
                ? "流程由 AI 起草，请逐条确认；带剧情的提示会显示「已隐藏」。"
                : "AI 没能起草流程：" + DraftFailureReason?.TrimEnd('。') + "。请自己填写环节。";
            ImportingText = string.Empty;
        }
        catch (OperationCanceledException)
        {
            Status = "已取消识别。已经识别完的页会留在缓存里，下次接着来。";
            ImportingText = string.Empty;
            Step = ImportWizardStep.Groups;
        }
        catch (Exception ex) when (ex is DomainRuleException or IOException)
        {
            Status = "识别失败：" + ex.Message;
            ImportingText = string.Empty;
            Step = ImportWizardStep.Groups;
        }
        finally
        {
            _extractionCts?.Dispose();
            _extractionCts = null;
            Busy = false;
            RaiseCommandStates();
        }
    }

    /// <summary>起草流程并按剧透检查标出要重写的条目。</summary>
    private async Task DraftFlowAsync(CancellationToken cancellationToken)
    {
        var preservedLayers = LayeringPages.ToDictionary(
            p => (p.GroupName, p.FileId, p.PageNumber),
            p => p.Layer);
        ClearFlowSteps();
        DraftFailureReason = null;
        DraftAttempts = 0;
        if (_extraction is null)
        {
            return;
        }

        var organizerGroupNames = Groups
            .Where(row => row.Kind == ScriptGroupKind.Organizer)
            .Select(row => row.Name)
            .ToHashSet(StringComparer.Ordinal);
        var truthGroupNames = Groups
            .Where(row => row.Kind == ScriptGroupKind.Truth)
            .Select(row => row.Name)
            .ToArray();
        var truthGroupSet = truthGroupNames.ToHashSet(StringComparer.Ordinal);
        var selectedFlowPages = _selectedFlowDraftPages;
        var fileById = _extraction.Sources.ToDictionary(f => f.FileId, f => Path.GetFileName(f.PrivatePath), StringComparer.Ordinal);
        FlowDraftPage[] draftPages;
        if (selectedFlowPages.Count > 0)
        {
            var picked = _extraction.Pages
                .Where(page => selectedFlowPages.Contains((page.Group, page.FileId, page.PageNumber)))
                .ToArray();
            draftPages = NumberDraftPages(picked, fileById);
        }
        else
        {
            var organizerPages = _extraction.Pages
                .Where(page => organizerGroupNames.Contains(page.Group))
                .ToArray();
            // 没有单独的组织者手册分组时，自动从真相手册/游戏说明分组提取流程依据页（FlowDrafter 会自动标出 truthPages 并过剧透检查）。
            var sourcePages = organizerPages.Length > 0
                ? organizerPages
                : _extraction.Pages.Where(page => truthGroupSet.Contains(page.Group)).ToArray();
            draftPages = NumberDraftPages(sourcePages, fileById);
        }
        var input = new FlowDraftInput
        {
            Title = Title,
            PlayerCount = PlayerCount,
            OrganizerGroupName = OrganizerGroupName ?? string.Empty,
            TruthGroupNames = truthGroupNames,
            OrganizerPages = draftPages,
            MaterialGroupNames = _extraction.Pages
                .Where(page => page.GroupKind == RealScriptPackageBuilder.ExtractedGroupKind.Material)
                .Select(page => page.Group)
                .Distinct(StringComparer.Ordinal)
                .ToArray(),
            RoleGroupNames = _extraction.Pages
                .Where(page => page.GroupKind == RealScriptPackageBuilder.ExtractedGroupKind.Role)
                .Select(page => page.Group)
                .Distinct(StringComparer.Ordinal)
                .ToArray(),
            Bgm = _extraction.Inventory?.Bgm,
        };

        var modelId = _modelId();
        if (string.IsNullOrWhiteSpace(modelId))
        {
            DraftFailureReason = "还没有选择主持模型";
            Status = "还没有选择主持模型：流程要等模型起草。请先在偏好设置里选模型。";
            AddBlankStep();
            UpdateLayeringPages(truthPages: [], ignoredPages: [], preservedLayers: preservedLayers);
            return;
        }

        var result = await _drafter.DraftAsync(input, modelId, cancellationToken, _modelProvider?.Invoke());
        DraftAttempts = result.Attempts;
        if (!result.Succeeded)
        {
            // 起草失败就给空白环节表，不套默认流程。
            DraftFailureReason = result.FailureReason;
            Status = "AI 没能起草流程：" + result.FailureReason?.TrimEnd('。') + "。请自己填写环节。";
            AddBlankStep();
            UpdateLayeringPages(truthPages: [], ignoredPages: [], preservedLayers: preservedLayers);
            return;
        }

        foreach (var step in result.Flow!.Steps)
        {
            AddFlowStep(new ImportFlowStepRow
            {
                Source = step,
                Title = step.Title,
                Kind = step.Kind,
                Hint = step.Hint ?? string.Empty,
                ConditionsText = string.Join('\n', step.Conditions),
                SourceRef = step.SourceRef,
            });
        }

        UpdateLayeringPages(result.Flow.Layering?.TruthPages ?? [], result.Flow.Layering?.IgnoredPages ?? [], preservedLayers: preservedLayers);
        ApplySpoilerCheck();
    }

    private static FlowDraftPage[] NumberDraftPages(
        IReadOnlyList<RealScriptPackageBuilder.ExtractedPage> pages,
        IReadOnlyDictionary<string, string> fileById)
    {
        if (pages.Count == 0)
        {
            return [];
        }

        // 多张独立图片每张的 PageNumber 都是 1：如果存在重复页号，按顺序编成 1..N，避免校验 maxPage 越界。
        var hasDuplicatePageNumbers = pages.Select(p => p.PageNumber).Distinct().Count() != pages.Count;
        var result = new FlowDraftPage[pages.Count];
        for (var i = 0; i < pages.Count; i++)
        {
            var page = pages[i];
            var pageNumber = hasDuplicatePageNumbers ? i + 1 : page.PageNumber;
            var fileName = fileById.GetValueOrDefault(page.FileId, page.FileId);
            var text = hasDuplicatePageNumbers
                ? $"[{page.Group} {fileName}]\n{page.Text}"
                : page.Text;
            result[i] = new FlowDraftPage(pageNumber, text);
        }

        return result;
    }

    public IReadOnlyList<string> AvailableRoleNames =>
        _extraction?.Pages
            .Where(page => page.GroupKind == RealScriptPackageBuilder.ExtractedGroupKind.Role)
            .Select(page => page.Group)
            .Distinct(StringComparer.Ordinal)
            .ToArray() ?? [];

    public IReadOnlyList<ImportInventoryEntry> RolePosterEntries =>
        _extraction?.Inventory?.Entries
            .Where(e => e.Disposition is ImportFileDisposition.RolePoster or ImportFileDisposition.CoverCandidate)
            .ToArray() ?? [];

    public BgmManifest? CurrentBgmManifest => _extraction?.Inventory?.Bgm;

    public IReadOnlyList<string> AvailableAudioPaths =>
        _extraction?.Inventory?.Entries
            .Where(e => e.Disposition == ImportFileDisposition.Audio)
            .Select(e => e.RelativePath)
            .ToArray() ?? [];

    public void AssignRolePoster(string relativePath, string? roleId)
    {
        if (_extraction?.Inventory is not { } inventory)
        {
            return;
        }

        var validRoles = AvailableRoleNames.ToHashSet(StringComparer.Ordinal);
        var assignments = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase)
        {
            [relativePath] = string.IsNullOrWhiteSpace(roleId) ? null : roleId.Trim(),
        };

        _extraction = _extraction with
        {
            Inventory = ImportInventoryBuilder.ApplyRolePosterAssignments(inventory, validRoles, assignments),
        };
        OnPropertyChanged(nameof(RolePosterEntries));
    }

    public void UpdateBgmOcrText(bool isTracklist, string editedText)
    {
        if (_extraction?.Inventory is not { } inventory)
        {
            return;
        }

        _extraction = _extraction with
        {
            Inventory = ImportInventoryBuilder.UpdateBgmManifest(
                inventory,
                editedTracklistText: isTracklist ? editedText : null,
                editedUsageText: isTracklist ? null : editedText),
        };
        SyncFlowAndInventoryWithBgm();
    }

    public void AssignBgmTrackAudio(int trackOrder, string? audioRelativePath)
    {
        if (_extraction?.Inventory is not { Bgm: { } } inventory)
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(audioRelativePath))
        {
            var cleared = inventory.Bgm.Tracks
                .Select(t => t.Index == trackOrder
                    ? t with { MatchedAudioRelativePath = null, MatchedAudioSha256 = null, IsManualMatch = false }
                    : t)
                .ToArray();
            _extraction = _extraction with
            {
                Inventory = inventory with { Bgm = inventory.Bgm with { Tracks = cleared } },
            };
            SyncFlowAndInventoryWithBgm();
            return;
        }

        var manualMatches = new Dictionary<int, string> { [trackOrder] = audioRelativePath.Trim() };
        _extraction = _extraction with
        {
            Inventory = ImportInventoryBuilder.UpdateBgmManifest(inventory, manualTrackMatches: manualMatches),
        };
        SyncFlowAndInventoryWithBgm();
    }

    private void SyncFlowAndInventoryWithBgm()
    {
        if (_extraction?.Inventory is not { Bgm: { } } inventory)
        {
            return;
        }

        if (FlowSteps.Count > 0)
        {
            var updatedFlow = BuildFlow();
            for (var i = 0; i < FlowSteps.Count && i < updatedFlow.Steps.Count; i++)
            {
                FlowSteps[i].UpdateAudioCues(updatedFlow.Steps[i].AudioCues);
            }

            var syntheticPhases = updatedFlow.Steps
                .Select(step => new ScriptPhase
                {
                    PhaseId = step.StepId,
                    Title = step.Title,
                    PublicSegmentIds = [],
                    AllowedActions = [],
                    Conditions = step.Conditions,
                    MaterialIds = step.MaterialIds,
                    IsVotePhase = step.Kind == ScriptStepKind.Vote,
                    IsRevealPhase = step.Kind == ScriptStepKind.Reveal,
                    SourceSpanIds = [],
                    AudioCues = step.AudioCues,
                })
                .ToArray();

            _extraction = _extraction with
            {
                Inventory = BgmUsageParser.AnnotateBgmUsage(inventory, syntheticPhases),
            };
        }

        OnPropertyChanged(nameof(CurrentBgmManifest));
        OnPropertyChanged(nameof(FlowSteps));
    }

    private static ScriptFlow ApplyBgmManifestToFlow(ScriptFlow flow, BgmManifest? bgm)
    {
        if (bgm is null || (bgm.Tracks.Count == 0 && string.IsNullOrWhiteSpace(bgm.UsageOcr?.EffectiveText)))
        {
            return flow;
        }

        var strippedSteps = flow.Steps
            .Select(step =>
            {
                if (step.AudioCues is not { Count: > 0 })
                {
                    return step;
                }

                var preserved = step.AudioCues
                    .Where(c => !string.Equals(c.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
                        || c.IsSpoilerCue
                        || c.IsPrivateCue)
                    .ToArray();
                return step with { AudioCues = preserved.Length > 0 ? preserved : null };
            })
            .ToArray();

        return BgmUsageParser.ApplyToFlow(flow with { Steps = strippedSteps }, bgm);
    }

    /// <summary>逐条过剧透检查：命中的只标隐藏，不显示原文。</summary>
    public void RecheckFlowEdits()
    {
        if (IsFlowStep && !Busy) ApplySpoilerCheck();
    }

    private void ApplySpoilerCheck()
    {
        var flow = BuildFlow();
        var hits = FlowSpoilerCheck.Check(flow, _truthPageTexts);
        foreach (var row in FlowSteps)
        {
            row.IsHidden = false;
        }

        foreach (var hit in hits.Where(hit => hit.StepIndex < FlowSteps.Count))
        {
            var row = FlowSteps[hit.StepIndex];
            if (hit.Field == "提示")
            {
                row.IsHidden = true;
            }
            else if (hit.Field == "标题")
            {
                row.Title = string.Empty; // 标题是可编辑文本框，不能留原文；空标题本身就挡住建包
            }
        }

        // 条件同理：照抄真相的那几条直接去掉，不显示原文。
        foreach (var group in hits.Where(hit => hit.Field.StartsWith("条件", StringComparison.Ordinal) && hit.StepIndex < FlowSteps.Count)
                     .GroupBy(hit => hit.StepIndex))
        {
            var row = FlowSteps[group.Key];
            var copied = group.Select(hit => int.Parse(hit.Field["条件 ".Length..], System.Globalization.CultureInfo.InvariantCulture) - 1).ToHashSet();
            row.ConditionsText = string.Join('\n', row.Conditions.Where((_, i) => !copied.Contains(i)));
            row.ConditionsRemoved = true;
        }

        OnPropertyChanged(nameof(CanBuild));
        RaiseCommandStates();
    }

    private readonly HashSet<(string Group, string FileId, int PageNumber)> _selectedFlowDraftPages = [];

    /// <summary>供人工勾选跨来源流程依据页（例如在无组织者手册时选取角色本的某一页）。</summary>
    public void SetFlowDraftPageSelected(string groupName, string fileId, int pageNumber, bool selected)
    {
        var key = (groupName, fileId, pageNumber);
        if (selected)
        {
            _selectedFlowDraftPages.Add(key);
        }
        else
        {
            _selectedFlowDraftPages.Remove(key);
        }
    }

    public Task RedraftFlowWithSelectedPagesAsync(CancellationToken cancellationToken = default) =>
        DraftFlowAsync(cancellationToken);

    /// <summary>④ 页的分层摘要：按 (GroupName, FileId, PageNumber) 独立收集每份 PDF/图片页，绝不合并不同文件的同页号。</summary>
    private void UpdateLayeringPages(
        IReadOnlyList<int> truthPages,
        IReadOnlyList<int> ignoredPages,
        ScriptLayering? existingLayering = null,
        IReadOnlyDictionary<(string Group, string FileId, int PageNumber), string>? preservedLayers = null)
    {
        var allPreserved = preservedLayers is not null && preservedLayers.Count > 0;
        if (!allPreserved)
        {
            PublicLayerReviewConfirmed = false;
        }
        LayeringPages.Clear();
        FlowDraftPageOptions.Clear();
        var reviewGroups = Groups
            .Where(row => row.Kind is ScriptGroupKind.Organizer or ScriptGroupKind.Truth or ScriptGroupKind.Role)
            .ToDictionary(row => row.Name, row => row.Kind, StringComparer.Ordinal);

        var fileById = _extraction?.Sources.ToDictionary(f => f.FileId, StringComparer.Ordinal)
            ?? new Dictionary<string, SourceFile>(StringComparer.Ordinal);
        var collected = new List<(string Group, ScriptGroupKind GroupKind, string FileId, string FileName, int PageNumber, bool HasNoText, bool MultiFileGroup)>();

        foreach (var (groupName, groupKind) in reviewGroups)
        {
            var groupExtracted = _extraction?.Pages
                .Where(page => string.Equals(page.Group, groupName, StringComparison.Ordinal))
                .ToArray() ?? [];
            var groupFileIds = groupExtracted
                .Select(page => page.FileId)
                .Distinct(StringComparer.Ordinal)
                .OrderBy(id => id, StringComparer.Ordinal)
                .ToArray();
            var multiFile = groupFileIds.Length > 1;
            var hasAmbiguousPageNumbers = groupExtracted
                .GroupBy(p => p.PageNumber)
                .Any(g => g.Select(p => p.FileId).Distinct(StringComparer.Ordinal).Count() > 1);

            foreach (var fileId in groupFileIds)
            {
                var filePages = groupExtracted
                    .Where(page => string.Equals(page.FileId, fileId, StringComparison.Ordinal))
                    .Select(page => page.PageNumber)
                    .Distinct()
                    .OrderBy(p => p)
                    .ToArray();
                var fileName = fileById.TryGetValue(fileId, out var src) ? Path.GetFileName(src.PrivatePath) : fileId;
                var noTextPages = src is not null && ScriptFileTypes.IsPdf(src.PrivatePath)
                    ? Enumerable.Range(1, src.PageCount).Except(filePages).Distinct().OrderBy(p => p).ToArray()
                    : Array.Empty<int>();

                foreach (var page in filePages.Concat(noTextPages).Distinct().OrderBy(p => p))
                {
                    collected.Add((groupName, groupKind, fileId, fileName, page, noTextPages.Contains(page), hasAmbiguousPageNumbers || (multiFile && src is not null && ScriptFileTypes.IsPdf(src.PrivatePath))));
                }
            }
        }

        foreach (var item in collected)
        {
            var isTruthGroup = item.GroupKind == ScriptGroupKind.Truth;
            var isRoleGroup = item.GroupKind == ScriptGroupKind.Role;
            bool MatchesRef(IReadOnlyList<ScriptPageRef>? refs) =>
                refs is not null && refs.Any(r =>
                    string.Equals(r.GroupName, item.Group, StringComparison.Ordinal)
                    && r.PageNumber == item.PageNumber
                    && (r.FileId is null || string.Equals(r.FileId, item.FileId, StringComparison.Ordinal)));

            var layer = preservedLayers is not null && preservedLayers.TryGetValue((item.Group, item.FileId, item.PageNumber), out var prevLayer)
                ? prevLayer
                : isTruthGroup || MatchesRef(existingLayering?.TruthPageRefs)
                ? "真相"
                : MatchesRef(existingLayering?.PublicPageRefs)
                    ? "公共流程"
                    : MatchesRef(existingLayering?.IgnoredPageRefs)
                        ? "不入包"
                        : MatchesRef(existingLayering?.HostOnlyPageRefs)
                            ? "主持人专用"
                            : isRoleGroup
                                ? "角色私有"
                                : !item.MultiFileGroup && existingLayering?.PublicPages.Contains(item.PageNumber) == true
                                    ? "公共流程"
                                    : !item.MultiFileGroup && truthPages.Contains(item.PageNumber)
                                        ? "真相"
                                        : !item.MultiFileGroup && ignoredPages.Contains(item.PageNumber)
                                            ? "不入包"
                                            : "主持人专用";
            var row = new ImportLayeringPageRow(item.PageNumber, layer)
            {
                GroupName = item.Group,
                FileId = item.FileId,
                FileName = item.MultiFileGroup ? item.FileName : string.Empty,
                HasNoText = item.HasNoText,
            };
            row.Changed += (_, _) =>
            {
                PublicLayerReviewConfirmed = false;
                OnPropertyChanged(nameof(LayeringNotice));
            };
            LayeringPages.Add(row);

            if (item.GroupKind is ScriptGroupKind.Organizer or ScriptGroupKind.Role)
            {
                var isSelected = _selectedFlowDraftPages.Contains((item.Group, item.FileId, item.PageNumber));
                var label = string.IsNullOrEmpty(item.FileName)
                    ? $"{item.Group} · 第 {item.PageNumber} 页"
                    : $"{item.Group} · {item.FileName} · 第 {item.PageNumber} 页";
                FlowDraftPageOptions.Add(new FlowDraftPageOption(
                    item.Group,
                    item.FileId,
                    item.PageNumber,
                    label,
                    isSelected,
                    (opt, sel) => SetFlowDraftPageSelected(opt.GroupName, opt.FileId, opt.SourcePageNumber, sel)));
            }
        }

        RedraftSelectedPagesCommand.RaiseCanExecuteChanged();
        var primaryPages = collected.Where(c => c.GroupKind == ScriptGroupKind.Organizer).Select(c => c.PageNumber).ToArray();
        LayeringSummary = BuildLayeringSummary(primaryPages.Length, truthPages, ignoredPages);
        OnPropertyChanged(nameof(LayeringNotice));
    }

    private static string BuildLayeringSummary(
        int totalPages,
        IReadOnlyList<int> truthPages,
        IReadOnlyList<int> ignoredPages)
    {
        if (totalPages == 0)
        {
            return "组织者手册还没有识别结果。";
        }

        var hostOnly = totalPages - truthPages.Count - ignoredPages.Count;
        var parts = new List<string> { $"组织者手册共 {totalPages} 页" };
        if (truthPages.Count > 0)
        {
            parts.Add($"真相 {truthPages.Count} 页（{RangeText(truthPages)}）");
        }

        if (ignoredPages.Count > 0)
        {
            parts.Add($"不入包 {ignoredPages.Count} 页（{RangeText(ignoredPages)}）");
        }

        parts.Add($"其余 {Math.Max(0, hostOnly)} 页为主持人专用页");
        return string.Join("：", [parts[0], string.Join("，", parts.Skip(1))]);
    }

    /// <summary>「第 8–11 页」这种范围写法：连续页合并成区间。</summary>
    private static string RangeText(IReadOnlyList<int> pages)
    {
        var sorted = pages.OrderBy(page => page).ToArray();
        var ranges = new List<string>();
        var start = sorted[0];
        var previous = sorted[0];
        for (var i = 1; i < sorted.Length; i++)
        {
            if (sorted[i] == previous + 1)
            {
                previous = sorted[i];
                continue;
            }

            ranges.Add(start == previous ? $"第 {start} 页" : $"第 {start}–{previous} 页");
            start = previous = sorted[i];
        }

        ranges.Add(start == previous ? $"第 {start} 页" : $"第 {start}–{previous} 页");
        return string.Join("、", ranges);
    }

    private void AddGroup(ImportGroupRow row)
    {
        row.Changed += OnGroupRowChanged;
        Groups.Add(row);
    }

    private void ClearGroups()
    {
        foreach (var group in Groups)
        {
            group.Changed -= OnGroupRowChanged;
        }

        Groups.Clear();
    }

    private void OnGroupRowChanged(object? sender, EventArgs e)
    {
        if (Step == ImportWizardStep.Groups && _scan is not null)
        {
            Status = BuildGroupWarnings(_scan);
        }

        OnPropertyChanged(nameof(CanGoNext));
        NextCommand.RaiseCanExecuteChanged();
    }

    private void AddFlowStep(ImportFlowStepRow row)
    {
        row.Changed += OnFlowStepRowChanged;
        row.SetMaterialOptions(MaterialGroupNames);
        FlowSteps.Add(row);
    }

    private IEnumerable<string> MaterialGroupNames =>
        Groups.Where(g => g.Kind == ScriptGroupKind.Material).Select(g => g.Name);

    private void ClearFlowSteps()
    {
        foreach (var step in FlowSteps)
        {
            step.Changed -= OnFlowStepRowChanged;
        }

        FlowSteps.Clear();
    }

    private void OnFlowStepRowChanged(object? sender, EventArgs e)
    {
        OnPropertyChanged(nameof(CanBuild));
        OnPropertyChanged(nameof(CanGoNext));
        BuildCommand.RaiseCanExecuteChanged();
        NextCommand.RaiseCanExecuteChanged();
    }

    /// <summary>起草失败或没有模型时给一张空白环节表：不套任何默认流程。</summary>
    private void AddBlankStep()
    {
        ClearFlowSteps();
        AddFlowStep(new ImportFlowStepRow { Title = string.Empty, Kind = ScriptStepKind.Read });
        AddFlowStep(new ImportFlowStepRow { Title = string.Empty, Kind = ScriptStepKind.Reveal });
        OnPropertyChanged(nameof(CanBuild));
        RaiseCommandStates();
    }

    private void AddStep()
    {
        AddFlowStep(new ImportFlowStepRow { Title = "新环节", Kind = ScriptStepKind.Talk });
        OnPropertyChanged(nameof(CanBuild));
        OnPropertyChanged(nameof(CanGoNext));
        NextCommand.RaiseCanExecuteChanged();
        BuildCommand.RaiseCanExecuteChanged();
        RaiseCommandStates();
    }

    /// <summary>删掉一行。删掉唯一的揭示环节要挡住。</summary>
    public bool CanDelete(ImportFlowStepRow row)
    {
        var reveals = FlowSteps.Count(step => step.Kind == ScriptStepKind.Reveal);
        return !(row.Kind == ScriptStepKind.Reveal && reveals <= 1);
    }

    public void DeleteStep(ImportFlowStepRow row)
    {
        if (!CanDelete(row))
        {
            Status = "不能删掉唯一的揭示环节。";
            return;
        }

        row.Changed -= OnFlowStepRowChanged;
        FlowSteps.Remove(row);
        OnPropertyChanged(nameof(CanBuild));
        OnPropertyChanged(nameof(CanGoNext));
        NextCommand.RaiseCanExecuteChanged();
        BuildCommand.RaiseCanExecuteChanged();
        RaiseCommandStates();
    }

    public void RemoveStep(ImportFlowStepRow row) => DeleteStep(row);

    /// <summary>上下移动。改完要重新过一遍剧透检查：位置变了，命中的环节也跟着变。</summary>
    public void MoveStep(ImportFlowStepRow row, int offset)
    {
        var index = FlowSteps.IndexOf(row);
        var target = index + offset;
        if (index < 0 || target < 0 || target >= FlowSteps.Count)
        {
            return;
        }

        FlowSteps.Move(index, target);
        ApplySpoilerCheck();
        OnPropertyChanged(nameof(CanBuild));
        OnPropertyChanged(nameof(CanGoNext));
        NextCommand.RaiseCanExecuteChanged();
        BuildCommand.RaiseCanExecuteChanged();
    }

    /// <summary>按界面上的环节与分层组装一份流程声明。</summary>
    public ScriptFlow BuildFlow()
    {
        var steps = MakeStepIdsUnique(FlowSteps.Select((row, index) => row.ToStep(index)));
        var primaryOrganizer = OrganizerGroupName;
        var truthGroups = Groups.Where(row => row.Kind == ScriptGroupKind.Truth).Select(row => row.Name).ToArray();
        string GroupOf(ImportLayeringPageRow page) =>
            !string.IsNullOrEmpty(page.GroupName) ? page.GroupName : (primaryOrganizer ?? string.Empty);
        string? FileOf(ImportLayeringPageRow page) =>
            string.IsNullOrEmpty(page.FileId) ? null : page.FileId;

        var publicRefs = LayeringPages
            .Where(page => page.Layer == "公共流程" && !string.IsNullOrEmpty(GroupOf(page)))
            .Select(page => new ScriptPageRef(GroupOf(page), page.PageNumber, FileOf(page)))
            .ToArray();
        var truthRefs = LayeringPages
            .Where(page => page.Layer == "真相" && !string.IsNullOrEmpty(GroupOf(page)))
            .Select(page => new ScriptPageRef(GroupOf(page), page.PageNumber, FileOf(page)))
            .ToArray();
        var hostOnlyRefs = LayeringPages
            .Where(page => page.Layer == "主持人专用" && !string.IsNullOrEmpty(GroupOf(page)))
            .Select(page => new ScriptPageRef(GroupOf(page), page.PageNumber, FileOf(page)))
            .ToArray();
        var ignoredRefs = LayeringPages
            .Where(page => page.Layer == "不入包" && !string.IsNullOrEmpty(GroupOf(page)))
            .Select(page => new ScriptPageRef(GroupOf(page), page.PageNumber, FileOf(page)))
            .ToArray();

        var hasAmbiguousPrimary = !string.IsNullOrEmpty(primaryOrganizer)
            && LayeringPages.Where(p => string.Equals(p.GroupName, primaryOrganizer, StringComparison.Ordinal))
                .GroupBy(p => p.PageNumber)
                .Any(g => g.Select(p => p.FileId).Where(id => !string.IsNullOrEmpty(id)).Distinct(StringComparer.Ordinal).Count() > 1);

        var publicPages = hasAmbiguousPrimary ? [] : LayeringPages.Where(page => page.Layer == "公共流程" && (string.IsNullOrEmpty(page.GroupName) || string.Equals(page.GroupName, primaryOrganizer, StringComparison.Ordinal))).Select(page => page.PageNumber).ToArray();
        var truthPages = hasAmbiguousPrimary ? [] : LayeringPages.Where(page => page.Layer == "真相" && (string.IsNullOrEmpty(page.GroupName) || string.Equals(page.GroupName, primaryOrganizer, StringComparison.Ordinal))).Select(page => page.PageNumber).ToArray();
        var ignoredPages = hasAmbiguousPrimary ? [] : LayeringPages.Where(page => page.Layer == "不入包" && (string.IsNullOrEmpty(page.GroupName) || string.Equals(page.GroupName, primaryOrganizer, StringComparison.Ordinal))).Select(page => page.PageNumber).ToArray();

        var confirmedForCurrentSources = PublicLayerReviewConfirmed
            && _extraction is not null
            && string.Equals(_confirmedSourceSignature, ComputeExtractionSourceSignature(_extraction), StringComparison.Ordinal);

        var layering = new ScriptLayering
        {
            OrganizerGroup = primaryOrganizer,
            TruthGroups = truthGroups,
            GroupKinds = Groups.ToDictionary(row => row.Name, row => row.Kind.ToString(), StringComparer.Ordinal),
            PublicPages = publicPages,
            TruthPages = truthPages,
            IgnoredPages = ignoredPages,
            PublicPageRefs = publicRefs,
            TruthPageRefs = truthRefs,
            HostOnlyPageRefs = hostOnlyRefs,
            IgnoredPageRefs = ignoredRefs,
            PublicLayerReviewConfirmed = confirmedForCurrentSources,
        };
        var reviewFingerprint = confirmedForCurrentSources && _extraction is not null
            ? ScriptLayering.ComputeReviewFingerprint(_extraction.Sources, layering)
            : null;

        var flow = new ScriptFlow
        {
            Steps = steps,
            Layering = layering with { PublicLayerReviewFingerprint = reviewFingerprint },
        };

        return ApplyBgmManifestToFlow(flow, _extraction?.Inventory?.Bgm);
    }

    /// <summary>
    /// 环节 ID 必须唯一（引擎按 ID 找下一环）。已有环节沿用原 ID，
    /// 新加的按序号取名，撞上了就依次加 “-2”“-3”，直到唯一。
    /// 不用哈希：同一份流程重建两次要得到同一个包标识。
    /// </summary>
    private static IReadOnlyList<ScriptFlowStep> MakeStepIdsUnique(IEnumerable<ScriptFlowStep> steps)
    {
        var used = new HashSet<string>(StringComparer.Ordinal);
        var result = new List<ScriptFlowStep>();
        foreach (var step in steps)
        {
            var id = step.StepId;
            if (used.Add(id))
            {
                result.Add(step);
                continue;
            }

            var suffix = 2;
            string candidate;
            do
            {
                candidate = $"{id}-{suffix++}";
            }
            while (!used.Add(candidate));

            result.Add(step with { StepId = candidate });
        }

        return result;
    }

    /// <summary>建包：登记、写包文件与流程文件，然后到 ⑤。</summary>
    public async Task BuildAsync()
    {
        if (_extraction is null)
        {
            Status = "还没有识别结果，不能建包。";
            return;
        }

        var flow = BuildFlow();
        if (flow.ValidationIssues.Count > 0)
        {
            Status = "环节声明还有问题：" + string.Join("、", flow.ValidationIssues);
            return;
        }

        Busy = true;
        Status = "正在装成一本，每页都要出图，要一两分钟。";
        try
        {
            var result = await _serviceFactory().BuildAsync(
                _extraction with { BlankFilesConfirmed = BlankFilesConfirmed }, Title, PlayerCount, flow, CancellationToken.None);
            var builtPackage = result.Build.Package;
            if (_introExtractor is not null && _modelId() is { Length: > 0 } modelId)
            {
                try
                {
                    var introInput = PublicIntroSourceSelector.BuildInput(builtPackage);
                    if (introInput.Pages.Count > 0)
                    {
                        Status = "装好了，正在写简介。";
                        var introResult = await _introExtractor.ExtractAsync(
                            introInput,
                            modelId,
                            CancellationToken.None,
                            _modelProvider?.Invoke());
                        if (introResult.Succeeded)
                        {
                            builtPackage = PublicIntroService.ApplyExtraction(
                                builtPackage,
                                introResult,
                                result.PackagePath,
                                Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(result.PackagePath)!)!, "assets"));
                            PublicIntroService.SavePackageAndSyncSidecar(builtPackage, result.PackagePath);
                        }
                        else
                        {
                            LocalDm.Core.Diagnostics.RunLog.Write("Import", "导入时抽取公开简介未完成：" + introResult.FailureReason);
                        }
                    }
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("Import", "导入时抽取公开简介异常：" + ex.GetType().Name);
                }
            }

            // 导入完成后立即在后台预生成原件与线索卡缩略图缓存，避免首次打开原件标签等待渲染。
            var packageForWarm = builtPackage;
            var packagePathForWarm = result.PackagePath;
            var canStartForWarm = result.Build.Readiness.CanStart;
            var readinessSummaryForWarm = canStartForWarm ? "可开局" : "待完善";
            _ = Task.Run(() =>
            {
                try
                {
                    PublicIntroService.PrewarmSourceThumbnails(packageForWarm);
                    var warmRow = new LibraryPackageRow(
                        packageForWarm.PackageId,
                        packageForWarm.Title,
                        packageForWarm.PlayerCount,
                        packageForWarm.Version,
                        readinessSummaryForWarm,
                        canStartForWarm,
                        packageForWarm.SourceFiles.Sum(f => f.PageCount),
                        packagePathForWarm,
                        packageForWarm);
                    LibraryClueSources.For(warmRow).PrewarmAll(warmRow);
                }
                catch (Exception ex)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("Import", "导入后预生成缩略图缓存异常：" + ex.GetType().Name);
                }
            });

            _built = builtPackage;
            _builtPath = result.PackagePath;
            _builtReadiness = result.Build.Readiness;
            _emptySearchSteps = [.. flow.Steps.Where(s => s.Kind == ScriptStepKind.Search && s.MaterialIds.Count == 0).Select(s => s.Title)];
            _canStartAfterBuild = result.Build.Readiness.CanStart;
            UpdateReadiness(builtPackage.Tablet ?? result.Tablet);
            // 卡片认完才翻到完成页：先翻过去的话，界面以为这本没有卡，会先闪一页「上架了」。
            await LoadCardGroupsAsync();
            Step = ImportWizardStep.Done;
            Status = "导入完成。";
            OnPropertyChanged(nameof(CanBuild));
            RaiseCommandStates();
        }
        catch (Exception ex) when (ex is DomainRuleException or IOException)
        {
            Status = "建包失败：" + ex.Message;
        }
        finally
        {
            Busy = false;
        }
    }

    private ScriptPackage? _built;
    private string? _builtPath;
    private ReadinessReport? _builtReadiness;
    private IReadOnlyList<string> _emptySearchSteps = [];

    /// <summary>⑤ 页的平板线索卡：每个线索组一行，确认版式、设领取者。</summary>
    public ObservableCollection<ImportCardGroupRow> CardGroups { get; } = [];

    public bool HasCardGroups => CardGroups.Count > 0;

    /// <summary>刚建好的包（完成页用）。</summary>
    public ScriptPackage? BuiltPackage => _built;

    public string? BuiltPackagePath => _builtPath;

    public bool CanStartAfterBuild => _canStartAfterBuild;

    public IReadOnlyList<string> ReadinessLacks { get; private set; } = [];

    internal string? ResolveGroupFirstFile(string groupName)
    {
        if (_scan is null || string.IsNullOrWhiteSpace(groupName)) return null;
        var group = _scan.Groups.FirstOrDefault(g => string.Equals(g.Name, groupName, StringComparison.Ordinal));
        return group?.Files.FirstOrDefault(f => !string.IsNullOrWhiteSpace(f) && File.Exists(f));
    }

    internal IReadOnlyList<(string Id, string Label, string FilePath, int PageNumber, bool Now)> GetExtractionPreviewWindow(int maxCount = 5)
    {
        if (_scan is null) return [];
        var activeKinds = Groups.ToDictionary(g => g.Name, g => g.Kind, StringComparer.Ordinal);
        var entries = new List<(string Id, string Label, string FilePath, int PageNumber)>();
        foreach (var group in _scan.Groups)
        {
            if (activeKinds.TryGetValue(group.Name, out var kind) && kind is ScriptGroupKind.Ignore or ScriptGroupKind.OpeningMaterial)
            {
                continue;
            }
            foreach (var file in group.Files)
            {
                if (string.IsNullOrWhiteSpace(file) || !File.Exists(file)) continue;
                var fileName = Path.GetFileName(file);
                entries.Add(($"{group.Name}:{fileName}:1", $"{group.Name} · {fileName}", file, 1));
            }
        }
        if (entries.Count == 0) return [];
        var currentIndex = Math.Clamp(ExtractedPageCount, 0, entries.Count - 1);
        if (!string.IsNullOrWhiteSpace(CurrentExtractPageLabel))
        {
            var matched = entries.FindIndex(e =>
                e.Label.Contains(CurrentExtractPageLabel, StringComparison.OrdinalIgnoreCase)
                || Path.GetFileName(e.FilePath).Equals(CurrentExtractPageLabel, StringComparison.OrdinalIgnoreCase));
            if (matched >= 0) currentIndex = matched;
        }
        var half = maxCount / 2;
        var start = Math.Max(0, Math.Min(currentIndex - half, Math.Max(0, entries.Count - maxCount)));
        var count = Math.Min(maxCount, entries.Count - start);
        var window = new List<(string Id, string Label, string FilePath, int PageNumber, bool Now)>(count);
        for (var i = 0; i < count; i++)
        {
            var item = entries[start + i];
            window.Add((item.Id, item.Label, item.FilePath, item.PageNumber, start + i == currentIndex));
        }
        return window;
    }

    internal (string FilePath, int PageNumber)? ResolveSourceRefPage(string? sourceRef)
    {
        if (_extraction is null || string.IsNullOrWhiteSpace(sourceRef)) return null;
        var match = System.Text.RegularExpressions.Regex.Match(sourceRef, @"(?:第\s*(\d+)\s*页|[pP]\.?\s*(\d+))");
        if (!match.Success) return null;
        var numText = match.Groups[1].Success ? match.Groups[1].Value : match.Groups[2].Value;
        if (!int.TryParse(numText, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var pageNumber) || pageNumber < 1)
        {
            return null;
        }
        var preferredGroups = Groups
            .Where(g => g.Kind is ScriptGroupKind.Organizer or ScriptGroupKind.Truth)
            .OrderBy(g => g.Kind == ScriptGroupKind.Organizer ? 0 : 1)
            .Select(g => g.Name)
            .ToArray();
        var fileById = _extraction.Sources.ToDictionary(s => s.FileId, StringComparer.Ordinal);
        foreach (var groupName in preferredGroups)
        {
            var pages = _extraction.Pages
                .Where(p => string.Equals(p.Group, groupName, StringComparison.Ordinal))
                .ToArray();
            if (pages.Length == 0) continue;
            var exact = pages.FirstOrDefault(p => p.PageNumber == pageNumber)
                ?? (pageNumber <= pages.Length ? pages[pageNumber - 1] : null);
            if (exact is not null && fileById.TryGetValue(exact.FileId, out var src) && !string.IsNullOrWhiteSpace(src.PrivatePath) && File.Exists(src.PrivatePath))
            {
                return (src.PrivatePath, Math.Clamp(exact.PageNumber, 1, Math.Max(1, src.PageCount)));
            }
        }
        return null;
    }

    internal string? ResolveRolePosterFile(string relativePath)
    {
        if (string.IsNullOrWhiteSpace(FolderPath) || string.IsNullOrWhiteSpace(relativePath)) return null;
        try
        {
            var root = Path.GetFullPath(FolderPath);
            var candidate = Path.GetFullPath(Path.Combine(root, relativePath.Replace('/', Path.DirectorySeparatorChar)));
            if (!candidate.StartsWith(root, StringComparison.OrdinalIgnoreCase)) return null;
            return File.Exists(candidate) ? candidate : null;
        }
        catch (Exception)
        {
            return null;
        }
    }

    public RelayCommand SaveCardsCommand { get; }

    /// <summary>
    /// 「这本可以开局」要把平板和搜证的问题一起说出来：
    /// 只看包能不能开局，会出现「可以开局」但搜证没材料、平板一张卡都打不开。只说组名、张数和原因类别。
    /// </summary>
    private void UpdateReadiness(TabletManifest? tablet)
    {
        if (_builtReadiness is not { } readiness)
        {
            return;
        }

        var problems = new List<string>();
        problems.AddRange(_emptySearchSteps.Select(title => $"搜证环节「{title}」没有挂任何线索"));
        if (tablet is not null && tablet.Cards.Count > 0)
        {
            var ready = tablet.Cards.Values.Count(c => c.PreparationState == TabletCardPreparationState.Ready);
            if (ready == 0)
            {
                problems.Add("平板上的线索卡一张都打不开");
            }

            foreach (var group in tablet.Groups.Values.Where(g => !g.IsReady).OrderBy(g => g.GroupName, StringComparer.Ordinal))
            {
                problems.Add($"线索组「{group.GroupName}」有 {group.NotReadyCardCount} 张没准备好（{NotReadyLabel(group.Reason)}）");
            }
        }

        var lacks = new List<string>();
        if (!readiness.CanStart)
        {
            lacks.AddRange(readiness.IssueCategories);
        }
        lacks.AddRange(problems);
        ReadinessLacks = lacks;

        var cards = tablet is null
            ? string.Empty
            : $"平板线索卡 {tablet.Cards.Values.Count(c => c.PreparationState == TabletCardPreparationState.Ready)} 张可用，其中专属 {tablet.Cards.Values.Count(c => c.RequiresGrant)} 张。";
        ReadinessText = readiness.CanStart
            ? (problems.Count == 0 ? "这本可以开局。" : "这本可以开局，但：" + string.Join("；", problems) + "。") + cards
            : "这本还不能开局，需要复核：" + string.Join("、", readiness.IssueCategories) + (problems.Count == 0 ? string.Empty : "；" + string.Join("；", problems));
        LocalDm.Core.Diagnostics.RunLog.Write("Import", "完成页：" + (readiness.CanStart ? "可以开局" : "需复核") + $"，问题 {problems.Count} 条，" + cards);
    }

    private static string NotReadyLabel(TabletNotReadyReason? reason) => reason switch
    {
        TabletNotReadyReason.CropUnconfirmed => "整版还没确认，在下面确认线索卡",
        TabletNotReadyReason.PairingConflict => "正反面配不上",
        TabletNotReadyReason.MissingFront => "只有卡背",
        TabletNotReadyReason.AssetMissing => "源文件缺失或被换过",
        TabletNotReadyReason.NameMissing => "缺名称",
        _ => "未知原因",
    };

    private async Task LoadCardGroupsAsync()
    {
        CardGroups.Clear();
        if (_built is null || _builtPath is null || _built.Materials.Count == 0)
        {
            OnPropertyChanged(nameof(HasCardGroups));
            return;
        }

        var package = _built;
        var assets = TabletMaterials.AssetsDirectory(_builtPath);
        try
        {
            var proposals = await Task.Run(() => CardSheetProposals.Propose(package, CardSheet.LoadAll(assets)));
            var roles = package.Roles.Select(r => r.RoleId).ToArray();
            foreach (var group in proposals.GroupBy(p => p.GroupName, StringComparer.Ordinal))
            {
                CardGroups.Add(new ImportCardGroupRow(group.Key, [.. group], roles));
                LocalDm.Core.Diagnostics.RunLog.Write(
                    "Import",
                    $"线索组 {group.Key} 检测到 {group.Count()} 版：" + string.Join("，", group.Select(p => $"{p.Detected.Rows}×{p.Detected.Columns}/{p.Detected.CardCount} 张{(p.Detected.FaceMirrored ? "/镜像" : string.Empty)}{(p.Saved is null ? string.Empty : "/已确认过")}")));
            }
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or DomainRuleException or System.Text.Json.JsonException)
        {
            Status = "线索卡版式检测失败：" + ex.Message;
            LocalDm.Core.Diagnostics.RunLog.Write("Import", "线索卡版式检测失败：" + ex.GetType().Name);
        }

        OnPropertyChanged(nameof(HasCardGroups));
    }

    /// <summary>把确认过的版式和领取者按源文件 hash 存起来，再按新版式重新准备平板材料。</summary>
    public Task SaveCardsAsync() => SaveCardsCoreAsync();

    private const string CardsSaved = "线索卡已确认，平板材料已重新准备。";

    private async Task<bool> SaveCardsCoreAsync()
    {
        if (Busy || _built is null || _builtPath is null)
        {
            return false;
        }

        Status = string.Empty;
        var package = _built;
        var path = _builtPath;
        var removeKeys = CardGroups.SelectMany(g => g.Sheets).SelectMany(s => s.Proposal.Keys).ToArray();
        var entries = new Dictionary<string, IReadOnlyList<CardSheet>>(StringComparer.OrdinalIgnoreCase);
        foreach (var sheet in CardGroups.SelectMany(g => g.Sheets))
        {
            if (sheet.ToSheet() is { } entry)
            {
                // PDF 的几版共用一个文件 hash，要并在同一个键下。
                entries[entry.Key] = entries.TryGetValue(entry.Key, out var existing) ? [.. existing, entry.Sheet] : [entry.Sheet];
            }
        }

        Busy = true;
        try
        {
            var tablet = await Task.Run(() =>
            {
                CardSheet.Save(TabletMaterials.AssetsDirectory(path), removeKeys, entries);
                return TabletMaterials.Reprepare(package, path).Tablet;
            });
            LocalDm.Core.Diagnostics.RunLog.Write("Import", $"线索卡版式已确认：{entries.Count} 个源文件，{CardGroups.Sum(g => g.CardCount)} 张");
            UpdateReadiness(tablet);
            Status = CardsSaved;
            return true;
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or DomainRuleException or UnauthorizedAccessException)
        {
            Status = "保存线索卡失败：" + ex.Message;
            LocalDm.Core.Diagnostics.RunLog.Write("Import", "保存线索卡失败：" + ex.GetType().Name);
            return false;
        }
        finally
        {
            Busy = false;
        }
    }

    /// <summary>原子执行保存线索卡（若存在）并在保存成功且仍可开局时打开建好的剧本包。</summary>
    public async Task SaveCardsAndOpenBuiltAsync()
    {
        if (Busy || _built is null || !_canStartAfterBuild)
        {
            return;
        }

        // 刚收过、之后没再改（改一下就会清掉提示），不用再等一两分钟
        if (HasCardGroups && Status != CardsSaved)
        {
            var saved = await SaveCardsCoreAsync();
            if (!saved || !_canStartAfterBuild)
            {
                return;
            }
        }

        await OpenBuiltAsync();
    }

    /// <summary>起草失败的原因（给界面与验收看）；成功时为 null。</summary>
    public string? DraftFailureReason { get; private set; }

    /// <summary>起草用了几次模型调用：1 表示第一次就成，2 表示重试过一次。没起草过为 0。</summary>
    public int DraftAttempts { get; private set; }

    private Task OpenBuiltAsync()
    {
        if (!Busy && _built is not null && _canStartAfterBuild)
        {
            PackageBuilt?.Invoke(this, _built);
        }

        return Task.CompletedTask;
    }

    /// <summary>关掉向导回剧本库。</summary>
    public void Close() => CloseRequested?.Invoke(this, EventArgs.Empty);

    private void CancelExtraction() => _extractionCts?.Cancel();

    private string? OrganizerGroupName =>
        Groups.FirstOrDefault(row => row.Kind == ScriptGroupKind.Organizer)?.Name;

    /// <summary>
    /// 从剧本库「重新整理流程」：不重新识别，直接跳到 ④。
    /// 素材从冻结包的来源路径找回，识别走缓存，不会重跑 OCR。
    /// </summary>
    public async Task OpenExistingFlowAsync(ScriptPackage package, ScriptFlow? flow)
    {
        Start();
        Title = package.Title;
        PlayerCount = package.PlayerCount;
        var storyRoot = CommonSourceRoot(package);
        if (storyRoot is null || flow?.Layering is null)
        {
            Status = "找不到这本剧本的原始文件夹，请重新导入一次。";
            return;
        }

        FolderPath = storyRoot;
        try
        {
            var scan = _serviceFactory().Scan(storyRoot);
            _scan = scan;
            ClearGroups();
            foreach (var group in scan.Groups)
            {
                var row = new ImportGroupRow(group);
                if (flow.Layering.GroupKinds.TryGetValue(group.Name, out var saved) && Enum.TryParse<ScriptGroupKind>(saved, out var savedKind))
                {
                    row.Kind = savedKind;
                }
                else if (string.Equals(group.Name, flow.Layering.OrganizerGroup, StringComparison.Ordinal))
                {
                    row.Kind = ScriptGroupKind.Organizer;
                }

                AddGroup(row);
            }
        }
        catch (DomainRuleException ex)
        {
            Status = ex.Message;
            return;
        }
        catch (Exception ex) when (ex is IOException or DirectoryNotFoundException or ArgumentException)
        {
            Status = "读不了这个文件夹：" + ex.Message;
            return;
        }

        await ExtractAndDraftFromExistingAsync(flow);
    }

    private async Task ExtractAndDraftFromExistingAsync(ScriptFlow existing)
    {
        if (_scan is null)
        {
            return;
        }

        var filesByName = _scan.Groups.ToDictionary(group => group.Name, group => group.Files, StringComparer.Ordinal);
        var confirmed = Groups
            .Select(row => new ScriptGroup
            {
                Name = row.Name,
                RelativePath = row.RelativePath,
                Files = filesByName.TryGetValue(row.Name, out var files) ? files : [],
                Kind = row.Kind,
                GuessReason = row.GuessReason,
            })
            .ToArray();

        Busy = true;
        try
        {
            var progress = new Progress<ImportProgress>(report =>
                ImportingText = $"正在导入：第 {report.Completed}/{report.Total} 页");
            var extraction = await _serviceFactory()
                .ExtractAsync(FolderPath, confirmed, progress, CancellationToken.None);
            if (extraction.IsBlocked)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("Import", "识别预检没过：" + extraction.BlockedCode);
                Status = "识别没有通过隐私预检或资料授权，已停下：" + extraction.BlockedReason;
                return;
            }

            SetExtraction(extraction);
            LogExtractionSummary(extraction);
            var nonRoleGroups = Groups
                .Where(row => row.Kind is ScriptGroupKind.Organizer or ScriptGroupKind.Truth)
                .Select(row => row.Name)
                .ToHashSet(StringComparer.Ordinal);
            _truthPageTexts = extraction.Pages
                .Where(page => nonRoleGroups.Contains(page.Group))
                .Select(page => page.Text)
                .ToArray();

            // 用已有的流程，不重新起草。
            ClearFlowSteps();
            foreach (var step in existing.Steps)
            {
                AddFlowStep(new ImportFlowStepRow
                {
                    Source = step,
                    Title = step.Title,
                    Kind = step.Kind,
                    Hint = step.Hint ?? string.Empty,
                    ConditionsText = string.Join('\n', step.Conditions),
                    SourceRef = step.SourceRef,
                });
            }

            UpdateLayeringPages(
                existing.Layering?.TruthPages ?? [],
                existing.Layering?.IgnoredPages ?? [],
                existing.Layering);
            ApplySpoilerCheck();
            Step = ImportWizardStep.Flow;
            Status = "改完环节后确认，会生成新版本的包。";
        }
        finally
        {
            Busy = false;
            ImportingText = string.Empty;
        }
    }

    /// <summary>冻结包来源文件的共同父目录：就是当初导入的那个剧本文件夹。</summary>
    private static string? CommonSourceRoot(ScriptPackage package)
    {
        var directories = package.SourceFiles
            .Select(file => Path.GetDirectoryName(file.PrivatePath))
            .Where(directory => !string.IsNullOrEmpty(directory))
            .Select(directory => directory!)
            .ToArray();
        if (directories.Length == 0)
        {
            return null;
        }

        var common = directories[0];
        foreach (var directory in directories.Skip(1))
        {
            while (!directory.StartsWith(common, StringComparison.OrdinalIgnoreCase))
            {
                var parent = Path.GetDirectoryName(common);
                if (parent is null)
                {
                    return null;
                }

                common = parent;
            }
        }

        return common;
    }

    /// <summary>读剧本包旁边那份流程文件；没有就返回 null（界面会提示只能重新起草）。</summary>
    public static ScriptFlow? LoadSavedFlow(string packagePath)
    {
        var flowPath = Path.ChangeExtension(packagePath, ".flow.json");
        if (!File.Exists(flowPath))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<ScriptFlow>(
                File.ReadAllText(flowPath),
                new JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true,
                    Converters = { new JsonStringEnumConverter() },
                });
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private void RaiseStepFlags()
    {
        OnPropertyChanged(nameof(IsFolderStep));
        OnPropertyChanged(nameof(IsGroupsStep));
        OnPropertyChanged(nameof(IsExtractingStep));
        OnPropertyChanged(nameof(IsFlowStep));
        OnPropertyChanged(nameof(IsDoneStep));
        OnPropertyChanged(nameof(StepLabel));
        OnPropertyChanged(nameof(CanGoBack));
        OnPropertyChanged(nameof(CanGoNext));
        RaiseCommandStates();
    }

    private void RaiseCommandStates()
    {
        NextCommand.RaiseCanExecuteChanged();
        BackCommand.RaiseCanExecuteChanged();
        CancelCommand.RaiseCanExecuteChanged();
        ScanCommand.RaiseCanExecuteChanged();
        BuildCommand.RaiseCanExecuteChanged();
        OpenBuiltCommand.RaiseCanExecuteChanged();
        SaveCardsAndOpenBuiltCommand.RaiseCanExecuteChanged();
        SaveCardsCommand.RaiseCanExecuteChanged();
        OnPropertyChanged(nameof(CanGoBack));
        OnPropertyChanged(nameof(CanGoNext));
        OnPropertyChanged(nameof(CanBuild));
        OnPropertyChanged(nameof(IsImporting));
    }
}
