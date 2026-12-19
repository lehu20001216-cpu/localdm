using System.Collections.Concurrent;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.App.PcUi;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.App;

public sealed class TabletAdministrationBridge : ITabletAdministration
{
    private readonly record struct TabletOptionCacheKey(
        string PackageId,
        string Version,
        string Identity,
        string CoverHash,
        long LastWriteTimeUtcTicks);

    private readonly LibraryViewModel _library;
    private readonly SessionViewModel _session;
    private readonly Dispatcher _dispatcher;
    private readonly Func<ScriptPackage, Task> _open;
    private readonly Func<ScriptPackage, Task> _restart;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly ConcurrentDictionary<TabletOptionCacheKey, TabletPackageOption> _optionCache = new();
    private long _cacheGeneration;
    public Func<Task>? EndSession { get; init; }
    public HostViewModel? Host { get; init; }
    internal Func<LibraryPackageRow, TabletPackageOption> ProjectTabletOption { get; init; } =
        LibraryPreviewProjection.CreateTabletOption;
    private readonly HashSet<string> _hostOperations = new(StringComparer.Ordinal);
    private int _hostGeneration = -1;

    public TabletAdministrationBridge(
        LibraryViewModel library, SessionViewModel session, Dispatcher dispatcher,
        Func<ScriptPackage, Task> open, Func<ScriptPackage, Task> restart)
    {
        _library = library;
        _session = session;
        _dispatcher = dispatcher;
        _open = open;
        _restart = restart;
        _library.PackagesChanged += OnLibraryPackagesChanged;
    }

    private void OnLibraryPackagesChanged(object? sender, EventArgs e)
    {
        Interlocked.Increment(ref _cacheGeneration);
        _optionCache.Clear();
    }

    internal int CachedOptionCount => _optionCache.Count;

    public static TabletHostActions ReadHostActions(HostViewModel host) => new(
        host.ShowOpeningSpeech && host.OpeningSpeechCommand.CanExecute(null),
        host.ShowSuggestions && host.AskStatusCommand.CanExecute(null),
        host.ShowSuggestions && host.AskRulesCommand.CanExecute(null),
        !host.IsBusy && host.Messages.Any(m => m.CanReplay && !m.IsLocalOnly && m.ReplayCommand?.CanExecute(null) == true),
        host.HasPendingCorrection && host.ConfirmCorrectionCommand.CanExecute(null),
        host.HasPendingCorrection && !host.IsBusy,
        host.PendingCorrectionId, host.HasPendingCorrection ? host.PendingCorrectionText : null);

    private TabletFlowActionResult ExecuteHostAction(string action, string? argument, TabletActionContext context)
    {
        var host = Host;
        if (host is null)
            return new(false, "BUSY", "主持暂不可操作。", 409);
        if (action == "set-autonomy")
        {
            if (string.IsNullOrWhiteSpace(argument)
                || !Enum.TryParse<HostAutonomyMode>(argument, ignoreCase: true, out var mode)
                || !Enum.IsDefined(mode))
            {
                return new(false, "INVALID_REQUEST", "无效的自主模式。", 400);
            }

            host.HostAutonomyMode = mode;
            return new(true, "COMMITTED", "自主模式已更新。", 200);
        }
        if (action == "pause-script")
        {
            if (!host.CanPauseScript)
                return new(false, "UNAVAILABLE", "当前没有正在播放的固定演出。", 409);
            host.PauseScriptedPerformance();
            return new(true, "COMMITTED", "固定演出已暂停。", 200);
        }
        if (host.IsBusy)
            return new(false, "BUSY", "主持暂不可操作。", 409);
        if (action is "confirm-correction" or "dismiss-correction" &&
            (argument is null || argument != host.PendingCorrectionId))
            return new(false, "STALE_CONTEXT", "纠错提议已变化，请重新同步。", 409);
        var last = host.Messages.LastOrDefault(m => m.CanReplay && !m.IsLocalOnly && m.ReplayCommand is not null);
        var command = action switch
        {
            "opening" when host.ShowOpeningSpeech => host.OpeningSpeechCommand,
            "ask-status" when host.ShowSuggestions => host.AskStatusCommand,
            "ask-rules" when host.ShowSuggestions => host.AskRulesCommand,
            "replay" => last?.ReplayCommand,
            "resume-script" when host.CanResumeScript => host.ResumePhaseScriptCommand,
            "skip-one-script" when host.CanSkipOneScriptStep => host.SkipOneScriptStepCommand,
            "confirm-correction" when host.HasPendingCorrection => host.ConfirmCorrectionCommand,
            "dismiss-correction" when host.HasPendingCorrection => host.DismissCorrectionCommand,
            _ => null
        };
        if (_hostGeneration != context.ContentGeneration)
        {
            _hostGeneration = context.ContentGeneration;
            _hostOperations.Clear();
        }
        if (_hostOperations.Contains(context.OperationId))
            return new(true, "COMMITTED", "操作已提交。", 200);
        if (command is null || !command.CanExecute(null))
            return new(false, "UNAVAILABLE", "当前没有可执行的主持操作。", 409);
        if (_hostOperations.Count >= 4096)
            return new(false, "LIMIT", "本局主持操作次数达到上限。", 409);
        _hostOperations.Add(context.OperationId);
        command.Execute(null);
        return new(true, "COMMITTED", "主持操作已提交。", 200);
    }

    public async Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken)
    {
        long generation = 0;
        var readyRows = await _dispatcher.InvokeAsync(
            () =>
            {
                generation = Volatile.Read(ref _cacheGeneration);
                return _library.Packages
                    .Where(p => p.CanStart && p.Package.Validation == PackageValidationState.Ready)
                    .ToArray();
            },
            DispatcherPriority.Normal,
            cancellationToken);

        if (readyRows.Length == 0)
        {
            if (Volatile.Read(ref _cacheGeneration) == generation)
            {
                _optionCache.Clear();
            }
            return [];
        }

        return await Task.Run<IReadOnlyList<TabletPackageOption>>(() =>
        {
            var options = new TabletPackageOption[readyRows.Length];
            var activeKeys = new HashSet<TabletOptionCacheKey>();
            for (var i = 0; i < readyRows.Length; i++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var row = readyRows[i];
                var cover = row.ApprovedCover;
                var key = BuildCacheKey(row, cover);
                activeKeys.Add(key);
                if (!_optionCache.TryGetValue(key, out var cached))
                {
                    var projected = ProjectTabletOption(row);
                    cached = cover is not null
                        ? projected with { PublicCoverBinding = CoverBinding(row.Package, cover.Hash) }
                        : projected;
                    if (Volatile.Read(ref _cacheGeneration) == generation)
                    {
                        _optionCache[key] = cached;
                        if (Volatile.Read(ref _cacheGeneration) != generation)
                        {
                            _optionCache.TryRemove(new KeyValuePair<TabletOptionCacheKey, TabletPackageOption>(key, cached));
                        }
                    }
                }
                options[i] = cached;
            }

            if (Volatile.Read(ref _cacheGeneration) == generation)
            {
                foreach (var existingKey in _optionCache.Keys)
                {
                    if (Volatile.Read(ref _cacheGeneration) != generation)
                    {
                        break;
                    }
                    if (!activeKeys.Contains(existingKey))
                    {
                        _optionCache.TryRemove(existingKey, out _);
                    }
                }
            }

            return options;
        }, cancellationToken).ConfigureAwait(false);
    }

    private static TabletOptionCacheKey BuildCacheKey(LibraryPackageRow row, PublicCover? cover)
    {
        long lastWriteTicks = row.FileLastWriteTimeUtcTicks;
        if (!string.IsNullOrWhiteSpace(row.FilePath))
        {
            try
            {
                lastWriteTicks = File.GetLastWriteTimeUtc(row.FilePath).Ticks;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                // Keep snapshot timestamp fallback when file stat fails.
            }
        }

        return new TabletOptionCacheKey(
            row.Package.PackageId,
            row.Package.Version,
            row.Package.Identity,
            cover?.Hash ?? string.Empty,
            lastWriteTicks);
    }

    // 冻结包身份、版本与本次核准成品共同绑定；不把原始审核字段投影到平板。
    internal static string CoverBinding(ScriptPackage package, string jpegHash) =>
        Convert.ToHexStringLower(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(
            new[] { package.PackageId, package.Version, package.Identity, jpegHash })));

    public bool HasWaitingPublicCover(TabletCoverPackageKey waitingPackage)
    {
        var current = _session.ReadSnapshot();
        return current.Session?.State == SessionState.Prepared && current.Package is { } package &&
            TabletCoverPackageKey.From(package) == waitingPackage && _library.PublicCoverFor(package) is not null;
    }

    public async Task<TabletApprovedCover?> ReadPublicCoverAsync(TabletCoverPackageKey? waitingPackage,
        string? lobbyPackageId, string? lobbyBinding, CancellationToken cancellationToken) =>
        await _dispatcher.InvokeAsync<TabletApprovedCover?>(() =>
        {
            if (waitingPackage is not null)
            {
                var current = _session.ReadSnapshot();
                if (current.Session is not { State: SessionState.Prepared } waiting || current.Package is not { } package ||
                    TabletCoverPackageKey.From(package) != waitingPackage ||
                    _library.PublicCoverFor(package) is not { } approved) return null;
                return new(CoverBinding(package, approved.Hash), approved.Jpeg, () =>
                {
                    var latest = _session.ReadSnapshot();
                    return latest.Session?.SessionId == waiting.SessionId &&
                        latest.Session?.State == SessionState.Prepared && latest.Package is { } stillWaiting &&
                        TabletCoverPackageKey.From(stillWaiting) == waitingPackage && approved.AppliesTo(stillWaiting);
                });
            }

            var matches = _library.Packages.Where(row => row.CanStart && row.PackageId == lobbyPackageId)
                .Take(2).ToArray();
            if (matches.Length != 1 || matches[0].ApprovedCover is not { } cover) return null;
            var selected = matches[0].Package;
            var binding = CoverBinding(selected, cover.Hash);
            if (binding != lobbyBinding) return null;
            bool IsStillSelectable() => _dispatcher.Invoke(() =>
            {
                var current = _library.Packages.Where(row => row.CanStart && row.PackageId == lobbyPackageId)
                    .Take(2).ToArray();
                return current.Length == 1 && TabletCoverPackageKey.From(current[0].Package) == TabletCoverPackageKey.From(selected)
                    && current[0].ApprovedCover == cover;
            });
            return new(binding, cover.Jpeg, IsStillSelectable);
        }, DispatcherPriority.Normal, cancellationToken);

    public async Task<TabletFlowActionResult> SetDeviceAdminAsync(TabletActionContext context, Func<AdminChangeFailure> apply,
        CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            return await _dispatcher.InvokeAsync(() =>
            {
                var p = _session.Projection;
                var lobby = context.PhaseId.Length == 0 && context.ExpectedRevision == 0;
                var current = lobby
                    ? (p?.SessionId ?? string.Empty) == context.SessionId
                    : p is not null && p.SessionId == context.SessionId && p.CurrentPhase.PhaseId == context.PhaseId && p.Revision == context.ExpectedRevision;
                if (!current) return new TabletFlowActionResult(false, "STALE_SESSION", "设备不在线或对局状态已变化。", 409);
                // 写盘失败要说清楚是存不进去，不能与「设备不在线」混成一个提示。
                return apply() switch
                {
                    AdminChangeFailure.None => new TabletFlowActionResult(true, "COMMITTED", "管理员权限已更新。", 200),
                    AdminChangeFailure.NotPersisted => new TabletFlowActionResult(false, "STORAGE_FAILED", "保存失败，本次改动没有生效：电脑磁盘写不进去。", 500),
                    _ => new TabletFlowActionResult(false, "STALE_SESSION", "设备不在线或对局状态已变化。", 409),
                };
            }, DispatcherPriority.Normal, cancellationToken);
        }
        finally { _gate.Release(); }
    }

    public async Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
        Func<bool> authorized, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var task = await _dispatcher.InvokeAsync(async () =>
            {
                var p = _session.Projection;
                var lobby = action == "open" && (p?.SessionId ?? string.Empty) == context.SessionId &&
                    context.PhaseId.Length == 0 && context.ExpectedRevision == 0;
                if (!authorized() || (!lobby && (p is null || p.SessionId != context.SessionId ||
                    p.CurrentPhase.PhaseId != context.PhaseId || p.Revision != context.ExpectedRevision)))
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("Tablet",
                        $"桥接拒绝 STALE_CONTEXT action={action} lobby={lobby} auth={authorized()} " +
                        $"projSess='{p?.SessionId}'/'{context.SessionId}' phase='{p?.CurrentPhase.PhaseId}'/'{context.PhaseId}' " +
                        $"rev={p?.Revision}/{context.ExpectedRevision}");
                    return new TabletFlowActionResult(false, "STALE_CONTEXT", "对局状态或管理员权限已变化，请刷新后重试。", 409);
                }
                if (_session.Busy)
                    return new TabletFlowActionResult(false, "BUSY", "主持正在忙，请稍候。", 409);
                if (action is "opening" or "ask-status" or "ask-rules" or "replay" or "resume-script" or "skip-one-script" or "pause-script" or "set-autonomy" or "confirm-correction" or "dismiss-correction")
                    return ExecuteHostAction(action, packageId, context);
                if (action == "end")
                {
                    if (EndSession is null) return new TabletFlowActionResult(false, "UNAVAILABLE", "当前不能结束本局。", 409);
                    await EndSession();
                    return new TabletFlowActionResult(true, "COMMITTED", "已结束本局，返回大厅。", 200);
                }
                var package = action == "restart" ? _session.Package : _library.Packages.FirstOrDefault(x => x.CanStart && x.PackageId == packageId)?.Package;
                if (package is null)
                    return new TabletFlowActionResult(false, "NOT_FOUND", "剧本不可用。", 404);
                if (action == "restart") await _restart(package); else await _open(package);
                return new TabletFlowActionResult(true, "COMMITTED", "操作完成，请重新认领角色。", 200);
            }, DispatcherPriority.Normal, cancellationToken);
            return await task;
        }
        catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"桥接执行异常 action={action} err={ex.GetType().Name}: {LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(ex.Message)}");
            return new TabletFlowActionResult(false, "FAILED", "操作未完成，请刷新后检查本局状态。", 409);
        }
        finally { _gate.Release(); }
    }

    public async Task<TabletReconcileResult> ReconcileAsync(
        TabletReconcileRequest request,
        Func<bool> authorized,
        CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var task = await _dispatcher.InvokeAsync(async () =>
            {
                if (!authorized())
                    return new TabletReconcileResult(false, "NOT_ADMIN", "只有管理员可以对齐对局状态。", 403);
                if (_session.Busy)
                    return new TabletReconcileResult(false, "BUSY", "主持正在忙，请稍候。", 409);

                var currentPackage = _session.Package;
                var currentProjection = _session.Projection;
                var currentStoryId = currentPackage is not null ? PackageTabletContent.ReaderStoryId(currentPackage) : null;
                var requestedPhaseId = string.IsNullOrWhiteSpace(request.PhaseId) ? null : request.PhaseId.Trim();
                var matchesCurrent = currentPackage is not null && currentProjection is not null && (
                    (!string.IsNullOrWhiteSpace(request.PackageId) && string.Equals(currentPackage.PackageId, request.PackageId, StringComparison.Ordinal)) ||
                    (!string.IsNullOrWhiteSpace(request.StoryId) && string.Equals(currentStoryId, request.StoryId, StringComparison.Ordinal)));

                if (matchesCurrent && currentPackage is not null && currentProjection is not null)
                {
                    var hasRequestedPhase = requestedPhaseId is not null &&
                        currentPackage.Phases.Any(p => string.Equals(p.PhaseId, requestedPhaseId, StringComparison.Ordinal));
                    var needsPhaseAlign = hasRequestedPhase &&
                        !string.Equals(currentProjection.CurrentPhase.PhaseId, requestedPhaseId, StringComparison.Ordinal);

                    if (!needsPhaseAlign)
                    {
                        return new TabletReconcileResult(
                            true,
                            "ALREADY_ALIGNED",
                            "电脑端已与平板当前剧本及阶段对齐。",
                            200,
                            Aligned: true,
                            PackageId: currentPackage.PackageId,
                            StoryId: currentStoryId,
                            SessionId: currentProjection.SessionId,
                            PhaseId: currentProjection.CurrentPhase.PhaseId,
                            StoryState: TabletStoryState.Ready.ToString());
                    }

                    var phaseAligned = await _session.ReconcilePhaseAsync(requestedPhaseId!, cancellationToken);
                    var updatedProjection = _session.Projection;
                    if (!phaseAligned || updatedProjection is null)
                    {
                        return new TabletReconcileResult(false, "FAILED", "阶段对齐未完成，请刷新后重试。", 409);
                    }

                    return new TabletReconcileResult(
                        true,
                        "RECONCILED",
                        "已按平板当前阶段重新对齐。",
                        200,
                        Aligned: true,
                        PackageId: currentPackage.PackageId,
                        StoryId: currentStoryId,
                        SessionId: updatedProjection.SessionId,
                        PhaseId: updatedProjection.CurrentPhase.PhaseId,
                        StoryState: TabletStoryState.Ready.ToString());
                }

                var targetRow = _library.Packages.FirstOrDefault(x =>
                    x.CanStart && (
                        (!string.IsNullOrWhiteSpace(request.PackageId) && string.Equals(x.PackageId, request.PackageId, StringComparison.Ordinal)) ||
                        (!string.IsNullOrWhiteSpace(request.StoryId) && string.Equals(PackageTabletContent.ReaderStoryId(x.Package), request.StoryId, StringComparison.Ordinal))));
                if (targetRow is null)
                {
                    return new TabletReconcileResult(false, "NOT_FOUND", "电脑端未找到平板当前激活的剧本。", 404);
                }

                await _open(targetRow.Package);
                var openedPackage = _session.Package;
                var openedProjection = _session.Projection;
                if (openedPackage is null ||
                    openedProjection is null ||
                    !string.Equals(openedPackage.PackageId, targetRow.Package.PackageId, StringComparison.Ordinal))
                {
                    return new TabletReconcileResult(false, "FAILED", "剧本打开未完成，请刷新后重试。", 409);
                }

                if (requestedPhaseId is not null &&
                    targetRow.Package.Phases.Any(p => string.Equals(p.PhaseId, requestedPhaseId, StringComparison.Ordinal)) &&
                    !string.Equals(openedProjection.CurrentPhase.PhaseId, requestedPhaseId, StringComparison.Ordinal))
                {
                    var phaseAligned = await _session.ReconcilePhaseAsync(requestedPhaseId, cancellationToken);
                    if (!phaseAligned || _session.Projection is null)
                    {
                        return new TabletReconcileResult(false, "FAILED", "阶段对齐未完成，请刷新后重试。", 409);
                    }
                }
                var alignedProjection = _session.Projection;
                if (alignedProjection is null)
                {
                    return new TabletReconcileResult(false, "FAILED", "对局状态未就绪，请刷新后重试。", 409);
                }
                var alignedStoryId = PackageTabletContent.ReaderStoryId(targetRow.Package);
                return new TabletReconcileResult(
                    true,
                    "RECONCILED",
                    "已按平板当前剧本与阶段重新对齐。",
                    200,
                    Aligned: true,
                    PackageId: targetRow.Package.PackageId,
                    StoryId: alignedStoryId,
                    SessionId: alignedProjection.SessionId,
                    PhaseId: alignedProjection.CurrentPhase.PhaseId,
                    StoryState: TabletStoryState.Ready.ToString());
            }, DispatcherPriority.Normal, cancellationToken);
            return await task;
        }
        catch (Exception) when (!cancellationToken.IsCancellationRequested)
        {
            return new TabletReconcileResult(false, "FAILED", "重连对齐未完成，请刷新后重试。", 409);
        }
        finally { _gate.Release(); }
    }
}
