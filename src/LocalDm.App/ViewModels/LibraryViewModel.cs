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

    private void ReplaceRow(LibraryPackageRow updatedRow, bool refreshPackage)
    {
        ArgumentNullException.ThrowIfNull(updatedRow);
        for (var i = 0; i < Packages.Count; i++)
        {
            if (string.Equals(Packages[i].FilePath, updatedRow.FilePath, StringComparison.OrdinalIgnoreCase))
            {
                Packages[i] = updatedRow;
                break;
            }
        }

        AllPackages = AllPackages
            .Select(r => string.Equals(r.FilePath, updatedRow.FilePath, StringComparison.OrdinalIgnoreCase) ? updatedRow : r)
            .ToArray();

        if (_selected is not null && string.Equals(_selected.FilePath, updatedRow.FilePath, StringComparison.OrdinalIgnoreCase))
        {
            _selected = updatedRow;
        }

        if (refreshPackage) Tablet?.RefreshIfActivePackage(updatedRow.Package, updatedRow.FilePath);
        OnPropertyChanged(nameof(Packages));
    }

    /// <summary>用户选定一个剧本包后触发；参数是包本身。</summary>
    public event EventHandler<ScriptPackage>? PackageOpened;

    public ObservableCollection<LibraryPackageRow> Packages { get; } = [];

    /// <summary>目录里全部版本，含被「已装订」列表折叠起来的旧版本：恢复存档按包标识找包，要用它。</summary>
    public IReadOnlyList<LibraryPackageRow> AllPackages { get; private set; } = [];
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
            HasPackages = false;
            Selected = null;
            OpenCommand.RaiseCanExecuteChanged();
            return;
        }

        var files = Directory.GetFiles(_packagesDir, "*.json")
            .Where(file => !file.EndsWith(".flow.json", StringComparison.OrdinalIgnoreCase))
            .OrderBy(f => f, StringComparer.Ordinal)
            .ToArray();

        var loaded = new LibraryPackageRow?[files.Length];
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
                        ScriptPackage? package;
                        try
                        {
                            await using var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, useAsync: true);
                            package = await JsonSerializer.DeserializeAsync<ScriptPackage>(stream, cancellationToken: ct).ConfigureAwait(false);
                        }
                        catch (JsonException)
                        {
                            return;
                        }

                        if (package is null)
                        {
                            return;
                        }

                        loaded[index] = new LibraryPackageRow(
                            package.PackageId,
                            package.Title,
                            package.PlayerCount,
                            package.Version,
                            package.Validation == PackageValidationState.Ready ? "可以开局" : "需要复核",
                            package.Validation == PackageValidationState.Ready,
                            package.Spans.Count,
                            file,
                            package)
                        {
                            Artwork = PublicCoverStore.Load(_packagesDir, package),
                        };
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

        // 重新整理流程、准备平板材料都会生成新版本：同一本剧本只列最新一版，别让人面对 v1 v2 v3 三条。
        Packages.Clear();
        AllPackages = all;
        foreach (var row in all
                     .GroupBy(r => (r.Title, r.PlayerCount))
                     .Select(g => g.OrderByDescending(r => int.TryParse(r.Version, out var v) ? v : 0)
                         .ThenByDescending(r => File.GetLastWriteTimeUtc(r.FilePath)) // shortcut: 建包写死版本 "1"，靠文件时间分新旧；要改名拷贝包文件时再给包加递增序号
                         .First())
                     .OrderBy(r => r.Title, StringComparer.Ordinal))
        {
            Packages.Add(row);
        }

        HasPackages = Packages.Count > 0;
        Selected = Packages.FirstOrDefault(p => p.CanStart) ?? Packages.FirstOrDefault();
        OpenCommand.RaiseCanExecuteChanged();
        Status = HasPackages
            ? $"已注册 {Packages.Count} 个剧本包。"
            : "还没有可用的冻结剧本包。";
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
    public string Summary => $"{PlayerCount} 人 · {PageCount} 页来源 · {Readiness}";
}
