using System.Collections.ObjectModel;
using System.IO;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.App.PcUi;

namespace LocalDm.App.ViewModels;

/// <summary>
/// 首页：已注册剧本列表、空状态和开局入口。
/// 只读已冻结包文件；默认不发起任何模型或文档工具请求。
/// </summary>
public sealed class LibraryViewModel : ObservableObject
{
    private readonly string _packagesDir;
    private string _emptyStateText = "还没有可用的冻结剧本包。请先准备一份剧本。";
    private bool _hasPackages;
    private string _status = string.Empty;
    private LibraryPackageRow? _selected;
    private int _loadGeneration;

    public LibraryViewModel(string packagesDir)
    {
        _packagesDir = packagesDir;
        OpenCommand = new RelayCommand(OpenSelectedAsync, () => CanOpen);
        ImportCommand = new RelayCommand(
            () => { ImportRequested?.Invoke(this, EventArgs.Empty); return Task.CompletedTask; },
            () => !IsImporting);
        ResumeImportCommand = new RelayCommand(
            () => { ResumeImportRequested?.Invoke(this, EventArgs.Empty); return Task.CompletedTask; });
    }

    /// <summary>打开导入向导。导入进行中再点也是回到向导，不会开第二个。</summary>
    public event EventHandler? ImportRequested;

    /// <summary>导入进行中从剧本库回到向导：只切回去，不重置向导。</summary>
    public event EventHandler? ResumeImportRequested;

    /// <summary>「重新整理流程」：带着这一行回到向导弹 ④，不重新识别。</summary>
    public event EventHandler<LibraryPackageRow>? FlowRefineRequested;

    /// <summary>正在导入时列表里那行字：第 N/M 页。空表示没有导入在跑。</summary>
    public string ImportingText
    {
        get => _importingText;
        private set
        {
            if (SetProperty(ref _importingText, value))
            {
                OnPropertyChanged(nameof(IsImporting));
                OpenCommand.RaiseCanExecuteChanged();
                ImportCommand.RaiseCanExecuteChanged();
            }
        }
    }

    private string _importingText = string.Empty;

    public bool IsImporting => !string.IsNullOrEmpty(ImportingText);

    /// <summary>向导报进度时调用；传空表示这次导入结束。</summary>
    public void SetImporting(string? text) => ImportingText = text ?? string.Empty;

    public RelayCommand ImportCommand { get; }

    public RelayCommand ResumeImportCommand { get; }

    /// <summary>「重新整理流程」：带着这一行回到向导第 ④ 步，不重新识别。</summary>
    public void RequestFlowRefine(LibraryPackageRow row)
    {
        if (row is not null && !string.IsNullOrEmpty(row.FilePath))
        {
            FlowRefineRequested?.Invoke(this, row);
        }
    }

    /// <summary>在 PC 预览页确认公开简介/角色介绍后，就地替换内存列表并同步刷新已装载的平板内容。</summary>
    public void ReplacePackageRow(LibraryPackageRow updatedRow) => ReplaceRow(updatedRow, refreshPackage: true);

    // 原画只改变本机投影，不能打断正在进行的平板会话或重新分发材料。
    internal void ReplaceCover(LibraryPackageRow row) => ReplaceRow(row, refreshPackage: false);

    /// <summary>目录重载、编辑或替换封面后触发，用于同步失效缓存投影。</summary>
    public event EventHandler? PackagesChanged;

    internal Func<string, ScriptPackage, PublicCover?> CoverLoader { get; init; } = PublicCoverStore.Load;

    private void ReplaceRow(LibraryPackageRow updatedRow, bool refreshPackage)
    {
        ArgumentNullException.ThrowIfNull(updatedRow);
        var normalizedRow = refreshPackage
            ? LibraryPreviewProjection.WithPrecomputedReadiness(updatedRow)
            : updatedRow;
        for (var i = 0; i < Packages.Count; i++)
        {
            if (string.Equals(Packages[i].FilePath, normalizedRow.FilePath, StringComparison.OrdinalIgnoreCase))
            {
                Packages[i] = normalizedRow;
                break;
            }
        }

        AllPackages = AllPackages
            .Select(r => string.Equals(r.FilePath, normalizedRow.FilePath, StringComparison.OrdinalIgnoreCase) ? normalizedRow : r)
            .ToArray();

        if (_selected is not null && string.Equals(_selected.FilePath, normalizedRow.FilePath, StringComparison.OrdinalIgnoreCase))
        {
            _selected = normalizedRow;
        }

        if (refreshPackage) Tablet?.RefreshIfActivePackage(normalizedRow.Package, normalizedRow.FilePath);
        OnPropertyChanged(nameof(Packages));
        PackagesChanged?.Invoke(this, EventArgs.Empty);
    }

    /// <summary>用户选定一个剧本包后触发；参数是包本身。</summary>
    public event EventHandler<ScriptPackage>? PackageOpened;

    public ObservableCollection<LibraryPackageRow> Packages { get; } = [];

    /// <summary>目录里全部版本，含被「已装订」列表折叠起来的旧版本：恢复存档按包标识找包，要用它。</summary>
    public IReadOnlyList<LibraryPackageRow> AllPackages { get; private set; } = [];
    /// <summary>本次扫描中因损坏、缺字段或无法读取而在内存中隔离的文件列表（绝不删除或改写原文件）。</summary>
    public IReadOnlyList<QuarantinedPackageEntry> QuarantinedPackages { get; private set; } = [];

    public int QuarantinedCount => QuarantinedPackages.Count;

    private TabletJoinViewModel? _tablet;
    public TabletJoinViewModel? Tablet
    {
        get => _tablet;
        set
        {
            if (ReferenceEquals(_tablet, value)) return;
            if (_tablet is not null) _tablet.PropertyChanged -= OnTabletPropertyChanged;
            _tablet = value;
            if (_tablet is not null) _tablet.PropertyChanged += OnTabletPropertyChanged;
            OnPropertyChanged();
            OnPropertyChanged(nameof(IsTabletPrimaryControlLocked));
            OnPropertyChanged(nameof(CanOpen));
            OpenCommand.RaiseCanExecuteChanged();
        }
    }

    private void OnTabletPropertyChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        if (string.IsNullOrEmpty(e.PropertyName) || e.PropertyName == nameof(TabletJoinViewModel.IsRunning))
        {
            OnPropertyChanged(nameof(IsTabletPrimaryControlLocked));
            OnPropertyChanged(nameof(CanOpen));
            OpenCommand.RaiseCanExecuteChanged();
        }
    }

    /// <summary>平板服务运行时由平板端主控开本，PC 端仅被动跟随。</summary>
    public bool IsTabletPrimaryControlLocked => _tablet is { IsRunning: true };

    internal PublicCover? PublicCoverFor(ScriptPackage? package)
    {
        if (package is not { Validation: PackageValidationState.Ready }) return null;
        return AllPackages.FirstOrDefault(row => row.CanStart && row.Package.PackageId == package.PackageId
            && row.Package.Version == package.Version && row.Package.Identity == package.Identity)?.ApprovedCover;
    }

    public LibraryPackageRow? Selected
    {
        get => _selected;
        set
        {
            if (SetProperty(ref _selected, value))
            {
                OpenCommand.RaiseCanExecuteChanged();
                OnPropertyChanged(nameof(CanOpen));
            }
        }
    }

    public bool CanOpen => !IsTabletPrimaryControlLocked && _selected?.CanStart == true;

    public bool HasPackages
    {
        get => _hasPackages;
        private set => SetProperty(ref _hasPackages, value);
    }

    public string EmptyStateText
    {
        get => _emptyStateText;
        private set => SetProperty(ref _emptyStateText, value);
    }

    public string Status
    {
        get => _status;
        private set => SetProperty(ref _status, value);
    }

    internal void SetStatus(string status) => Status = status;

    public RelayCommand OpenCommand { get; }

    public async Task LoadAsync(CancellationToken cancellationToken)
    {
        var loadGen = ++_loadGeneration;
        if (!Directory.Exists(_packagesDir))
        {
            Packages.Clear();
            AllPackages = [];
            QuarantinedPackages = [];
            OnPropertyChanged(nameof(QuarantinedPackages));
            OnPropertyChanged(nameof(QuarantinedCount));
            HasPackages = false;
            Selected = null;
            OpenCommand.RaiseCanExecuteChanged();
            Status = "还没有可用的冻结剧本包。";
            PackagesChanged?.Invoke(this, EventArgs.Empty);
            return;
        }

        string[] files;
        try
        {
            files = Directory.GetFiles(_packagesDir, "*.json")
                .Where(file => !file.EndsWith(".flow.json", StringComparison.OrdinalIgnoreCase))
                .OrderBy(f => f, StringComparer.Ordinal)
                .ToArray();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Packages.Clear();
            AllPackages = [];
            QuarantinedPackages = [new QuarantinedPackageEntry("packages", "DIRECTORY_UNREADABLE", "剧本包目录暂时无法读取，原文件未改动")];
            OnPropertyChanged(nameof(QuarantinedPackages));
            OnPropertyChanged(nameof(QuarantinedCount));
            HasPackages = false;
            Selected = null;
            OpenCommand.RaiseCanExecuteChanged();
            Status = "剧本包目录暂时无法读取，原文件未改动。";
            PackagesChanged?.Invoke(this, EventArgs.Empty);
            return;
        }

        var loaded = new LibraryPackageRow?[files.Length];
        var quarantined = new QuarantinedPackageEntry?[files.Length];
        try
        {
            await Task.Run(async () =>
            {
                await Parallel.ForEachAsync(
                    Enumerable.Range(0, files.Length),
                    new ParallelOptions
                    {
                        CancellationToken = cancellationToken,
                        MaxDegreeOfParallelism = Math.Min(4, Environment.ProcessorCount),
                    },
                    async (index, ct) =>
                    {
                        var file = files[index];
                        var fileName = Path.GetFileName(file);
                        try
                        {
                            ScriptPackage? package;
                            await using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, useAsync: true))
                            {
                                package = await JsonSerializer.DeserializeAsync<ScriptPackage>(stream, cancellationToken: ct).ConfigureAwait(false);
                            }

                            var validationError = ValidatePackageStructure(package);
                            if (validationError is not null)
                            {
                                quarantined[index] = new QuarantinedPackageEntry(fileName, validationError.Value.ReasonCode, validationError.Value.PublicReason);
                                return;
                            }

                            var validPackage = package!;
                            var canStart = validPackage.Validation == PackageValidationState.Ready;
                            var (readinessSummary, readinessBlockers) = LibraryPreviewProjection.ComputeReadiness(validPackage, canStart);
                            PublicCover? artwork = null;
                            try
                            {
                                artwork = CoverLoader(_packagesDir, validPackage);
                            }
                            catch (OperationCanceledException) when (ct.IsCancellationRequested)
                            {
                                throw;
                            }
                            catch (Exception)
                            {
                                // 封面读取、权限或解码异常时安全降级为无封面，绝不隔离合法剧本包。
                                artwork = null;
                            }
                            var lastWriteTicks = TryGetLastWriteTimeUtcTicks(file);

                            loaded[index] = new LibraryPackageRow(
                                validPackage.PackageId,
                                validPackage.Title,
                                validPackage.PlayerCount,
                                validPackage.Version,
                                canStart ? "可以开局" : "需要复核",
                                canStart,
                                validPackage.Spans.Count,
                                file,
                                validPackage)
                            {
                                Artwork = artwork,
                                PrecomputedReadinessSummary = readinessSummary,
                                PrecomputedReadinessBlockers = readinessBlockers,
                                HasPrecomputedReadiness = true,
                                ReadinessComputedForPackage = validPackage,
                                ReadinessComputedForCanStart = canStart,
                                FileLastWriteTimeUtcTicks = lastWriteTicks,
                            };
                        }
                        catch (OperationCanceledException) when (ct.IsCancellationRequested)
                        {
                            throw;
                        }
                        catch (JsonException)
                        {
                            quarantined[index] = new QuarantinedPackageEntry(fileName, "INVALID_JSON", "剧本包 JSON 格式损坏或截断，已跳过");
                        }
                        catch (UnauthorizedAccessException)
                        {
                            quarantined[index] = new QuarantinedPackageEntry(fileName, "ACCESS_DENIED", "剧本包文件无读取权限，已跳过");
                        }
                        catch (IOException)
                        {
                            quarantined[index] = new QuarantinedPackageEntry(fileName, "FILE_LOCKED_OR_IO", "剧本包文件正被占用或读取失败，已跳过");
                        }
                        catch (Exception ex) when (ex is NullReferenceException or ArgumentException or InvalidDataException or NotSupportedException or InvalidOperationException)
                        {
                            quarantined[index] = new QuarantinedPackageEntry(fileName, "CORRUPT_STRUCTURE", "剧本包结构或封面数据异常，已跳过");
                        }
                    }).ConfigureAwait(false);
            }, cancellationToken).ConfigureAwait(true);
        }
        catch (OperationCanceledException)
        {
            // 取消加载时保持现有列表与状态一致，不清空或半途覆写
            HasPackages = Packages.Count > 0;
            if (Selected is not null && !Packages.Contains(Selected))
            {
                Selected = Packages.FirstOrDefault();
            }
            OpenCommand.RaiseCanExecuteChanged();
            return;
        }

        if (loadGen != _loadGeneration || cancellationToken.IsCancellationRequested)
        {
            return;
        }

        var all = loaded.Where(row => row is not null).Cast<LibraryPackageRow>().ToList();
        var quarantinedList = quarantined.Where(entry => entry is not null).Cast<QuarantinedPackageEntry>().ToArray();

        // 重新整理流程、准备平板材料都会生成新版本：同一本剧本只列最新一版，别让人面对 v1 v2 v3 三条。
        Packages.Clear();
        AllPackages = all;
        QuarantinedPackages = quarantinedList;
        OnPropertyChanged(nameof(QuarantinedPackages));
        OnPropertyChanged(nameof(QuarantinedCount));

        foreach (var row in all
                     .GroupBy(r => (r.Title, r.PlayerCount))
                     .Select(g => g.OrderByDescending(r => int.TryParse(r.Version, out var v) ? v : 0)
                         .ThenByDescending(r => r.FileLastWriteTimeUtcTicks) // shortcut: 建包写死版本 "1"，靠文件时间分新旧；要改名拷贝包文件时再给包加递增序号
                         .First())
                     .OrderBy(r => r.Title, StringComparer.Ordinal))
        {
            Packages.Add(row);
        }

        HasPackages = Packages.Count > 0;
        Selected = Packages.FirstOrDefault(p => p.CanStart) ?? Packages.FirstOrDefault();
        OpenCommand.RaiseCanExecuteChanged();
        Status = FormatLibraryStatus(Packages.Count, quarantinedList.Length);
        if (quarantinedList.Length > 0)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Library", $"扫描剧本目录完成：已隔离 {quarantinedList.Length} 个损坏或无法读取的文件（原文件未改动）");
        }
        PackagesChanged?.Invoke(this, EventArgs.Empty);
    }

    private static (string ReasonCode, string PublicReason)? ValidatePackageStructure(ScriptPackage? package)
    {
        if (package is null)
        {
            return ("EMPTY_PACKAGE", "剧本包内容为空或格式无效，已跳过");
        }
        if (string.IsNullOrWhiteSpace(package.PackageId))
        {
            return ("MISSING_PACKAGE_ID", "剧本包缺少包标识字段，已跳过");
        }
        if (string.IsNullOrWhiteSpace(package.Title))
        {
            return ("MISSING_TITLE", "剧本包缺少剧本名称字段，已跳过");
        }
        if (string.IsNullOrWhiteSpace(package.Version))
        {
            return ("MISSING_VERSION", "剧本包缺少版本字段，已跳过");
        }
        if (package.Spans is null || package.Roles is null || package.Phases is null || package.Materials is null)
        {
            return ("MISSING_REQUIRED_COLLECTION", "剧本包缺少必要的结构字段，已跳过");
        }
        return null;
    }

    private static long TryGetLastWriteTimeUtcTicks(string filePath)
    {
        try
        {
            return File.GetLastWriteTimeUtc(filePath).Ticks;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            return 0;
        }
    }

    private static string FormatLibraryStatus(int packageCount, int quarantinedCount)
    {
        if (quarantinedCount <= 0)
        {
            return packageCount > 0
                ? $"已注册 {packageCount} 个剧本包。"
                : "还没有可用的冻结剧本包。";
        }

        return packageCount > 0
            ? $"已注册 {packageCount} 个剧本包（已隔离 {quarantinedCount} 个损坏或无法读取的文件，原文件未改动）。"
            : $"还没有可用的冻结剧本包（已隔离 {quarantinedCount} 个损坏或无法读取的文件，原文件未改动）。";
    }

    private Task OpenSelectedAsync()
    {
        if (IsTabletPrimaryControlLocked)
        {
            Status = "当前处于平板主控模式，请在平板端选本开局。";
            return Task.CompletedTask;
        }

        if (_selected is { CanStart: true, Package: { } package })
        {
            PackageOpened?.Invoke(this, package);
            Status = $"已选择「{package.Title}」，可以在主持台开局。";
        }

        return Task.CompletedTask;
    }

}

public sealed record QuarantinedPackageEntry(
    string FileName,
    string ReasonCode,
    string PublicReason);

public sealed record LibraryPackageRow(
    string PackageId,
    string Title,
    int PlayerCount,
    string Version,
    string Readiness,
    bool CanStart,
    int PageCount,
    string FilePath,
    ScriptPackage Package)
{
    internal PublicCover? Artwork { get; init; }
    internal PublicCover? ApprovedCover => CanStart && Artwork?.AppliesTo(Package) == true ? Artwork : null;
    internal string? PrecomputedReadinessSummary { get; init; }
    internal IReadOnlyList<string>? PrecomputedReadinessBlockers { get; init; }
    internal bool HasPrecomputedReadiness { get; init; }
    internal ScriptPackage? ReadinessComputedForPackage { get; init; }
    internal bool ReadinessComputedForCanStart { get; init; }
    internal bool HasValidPrecomputedReadiness =>
        HasPrecomputedReadiness
        && ReferenceEquals(ReadinessComputedForPackage, Package)
        && ReadinessComputedForCanStart == CanStart;
    internal long FileLastWriteTimeUtcTicks { get; init; }
    public string Summary => $"{PlayerCount} 人 · {PageCount} 页来源 · {Readiness}";
}
