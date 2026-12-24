using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.Core.Game;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.App;

/// <summary>
/// 网页线程读公开消息并生成平板投影。
/// 绑定固定 <see cref="SessionViewModel"/> 时直接读取无锁原子快照，不再经过 WPF Dispatcher 排队；
/// 仅旧式委托构造保留 Dispatcher 兜底兼容。
/// </summary>
public sealed class CurrentSessionTabletUiSource : ITabletUiSource
{
    private readonly IPublicFeedSource _feed;
    private readonly Func<SessionViewModel> _session;
    private readonly SessionViewModel? _directSession;
    private readonly Dispatcher? _dispatcher;

    public CurrentSessionTabletUiSource(IPublicFeedSource feed, SessionViewModel session, Dispatcher? dispatcher = null)
    {
        _feed = feed ?? throw new ArgumentNullException(nameof(feed));
        ArgumentNullException.ThrowIfNull(session);
        _directSession = session;
        _session = () => session;
        _dispatcher = dispatcher;
    }

    public CurrentSessionTabletUiSource(IPublicFeedSource feed, Func<SessionViewModel> session, Dispatcher dispatcher)
    {
        _feed = feed ?? throw new ArgumentNullException(nameof(feed));
        _session = session ?? throw new ArgumentNullException(nameof(session));
        _dispatcher = dispatcher;
    }

    public HostViewModel? Host { get; init; }
    public Func<TabletPalettePair?>? Palette { get; init; }
    public Func<ScriptPackage, TabletPalettePair?>? PublicPalette { get; init; }
    public Func<string?>? HostModelId { get; init; }

    // 顶栏是当前默认模型，不能拿它替代历史回复的实际来源。
    private string? PublicModelLabel() =>
        PublicHostModel.Format(LocalDm.Infrastructure.NativeCli.ModelCatalog.Canonicalize(HostModelId?.Invoke()));

    public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
        ReadAsync(after, hostBusy, hostSpeaking, includeMessages: true, cancellationToken);

    public async Task<TabletUiProjection?> ReadAsync(
        long after,
        bool hostBusy,
        bool hostSpeaking,
        bool includeMessages,
        CancellationToken cancellationToken)
    {
        PublicFeedSnapshot? snapshot = null;
        if (includeMessages)
        {
            snapshot = await _feed.ReadAsync(after, cancellationToken);
            if (string.IsNullOrEmpty(snapshot.SessionId)) return null;
        }

        if (_directSession is not null)
        {
            var read = _directSession.ReadSnapshot();
            if (read.Package is not { } package || read.Session is not { } current
                || string.IsNullOrEmpty(current.SessionId)
                || (snapshot is not null && !string.Equals(current.SessionId, snapshot.SessionId, StringComparison.Ordinal)))
            {
                return null;
            }

            IReadOnlyDictionary<string, CheckpointProgress>? progressMap = null;
            var phase = package.Phases.FirstOrDefault(p => string.Equals(p.PhaseId, current.CurrentPhaseId, StringComparison.Ordinal));
            if (phase?.Checkpoints is { Count: > 0 } && _feed is CurrentSessionPublicFeedSource pub && pub.Store is { } store)
            {
                var rows = await store.ReadCheckpointProgressAsync(current.SessionId, cancellationToken);
                if (rows.Count > 0)
                {
                    progressMap = rows
                        .Where(r => string.Equals(r.PhaseId, phase.PhaseId, StringComparison.Ordinal))
                        .ToDictionary(r => r.CheckpointId, StringComparer.Ordinal);
                }
            }

            var effectiveSnapshot = snapshot ?? new PublicFeedSnapshot
            {
                SessionId = current.SessionId,
                PhaseId = current.CurrentPhaseId ?? string.Empty,
                PhaseTitle = phase?.Title ?? string.Empty,
                Messages = [],
                NextSequence = 0,
            };
            var result = TabletUiProjector.Project(Host?.WithTabletGroupNames(package) ?? package, current, effectiveSnapshot, hostBusy, hostSpeaking, progressMap);
            return result with
            {
                HostModelLabel = PublicModelLabel(),
                PaletteOverrides = Palette?.Invoke() ?? PublicPalette?.Invoke(package),
                HostActions = Host?.ReadTabletHostActionsSnapshot(),
                HostAutonomyMode = Host?.ReadTabletAutonomyMode() ?? HostAutonomyMode.Assisted,
                CuePlaybackCursor = Host?.ReadTabletCuePlaybackCursor(),
                Countdown = Host?.ReadCountdownSnapshot(),
                PhaseElapsedSeconds = Host?.ReadPhaseElapsedSeconds(),
            };
        }

        // 旧式委托兼容路径：包与会话在 UI 线程上一起读。
        return await _dispatcher!.InvokeAsync<TabletUiProjection?>(() =>
        {
            var view = _session();
            if (view.Package is not { } package || view.Session is not { } current
                || string.IsNullOrEmpty(current.SessionId)
                || (snapshot is not null && !string.Equals(current.SessionId, snapshot.SessionId, StringComparison.Ordinal)))
            {
                return null;
            }

            var effectiveSnapshot = snapshot ?? new PublicFeedSnapshot
            {
                SessionId = current.SessionId,
                PhaseId = current.CurrentPhaseId ?? string.Empty,
                PhaseTitle = package.Phases.FirstOrDefault(p => string.Equals(p.PhaseId, current.CurrentPhaseId, StringComparison.Ordinal))?.Title ?? string.Empty,
                Messages = [],
                NextSequence = 0,
            };
            var result = TabletUiProjector.Project(Host?.WithTabletGroupNames(package) ?? package, current, effectiveSnapshot, hostBusy, hostSpeaking);
            return result with
            {
                HostModelLabel = PublicModelLabel(),
                PaletteOverrides = Palette?.Invoke() ?? PublicPalette?.Invoke(package),
                HostActions = Host is null ? null : TabletAdministrationBridge.ReadHostActions(Host),
                HostAutonomyMode = Host?.HostAutonomyMode ?? HostAutonomyMode.Assisted,
                CuePlaybackCursor = Host?.CuePlaybackCursor,
                Countdown = Host?.ReadCountdownSnapshot(),
                PhaseElapsedSeconds = Host?.ReadPhaseElapsedSeconds(),
            };
        }, DispatcherPriority.Normal, cancellationToken).Task;
    }
}
