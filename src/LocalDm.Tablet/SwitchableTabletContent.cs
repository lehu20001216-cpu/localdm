using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public enum TabletStoryState { None, Preparing, Ready }

/// <summary>
/// 可热切换的平板内容：服务先起，剧本后装。没装好时 Roles / Cards 为空，取图一律失败，
/// 不用任何演示材料顶替。切换时通过显式可等待重置入口同步 <see cref="TabletSpikeState"/>。
/// </summary>
public sealed class SwitchableTabletContent : ITabletContent
{
    public sealed record ContentSnapshot(TabletStoryState State, string Title, ITabletContent? Inner)
    {
        public string? EndedSessionId { get; init; }
        public TabletCoverPackageKey? WaitingCoverKey { get; init; }
        public static readonly ContentSnapshot None = new(TabletStoryState.None, string.Empty, null);
    }

    private static readonly IReadOnlyDictionary<string, RoleBookText> NoBooks = new Dictionary<string, RoleBookText>();
    private volatile ContentSnapshot _snapshot = ContentSnapshot.None;

    public ContentSnapshot Snapshot => _snapshot;

    // 归档失败时保留旧局认领，但在途任务不能跨越桌面加载窗口。
    private long _transitionEpoch;
    public long TransitionEpoch => Interlocked.Read(ref _transitionEpoch);
    public bool IsTransitioning => (TransitionEpoch & 1) != 0;
    public void BeginSessionTransition() => Interlocked.Increment(ref _transitionEpoch);
    public void EndSessionTransition() => Interlocked.Increment(ref _transitionEpoch);

    public TabletStoryState StoryState => _snapshot.State;

    public string StoryTitle
    {
        get
        {
            var snap = _snapshot;
            return snap.Inner?.StoryTitle ?? snap.Title;
        }
    }

    public string? StoryId => _snapshot.Inner?.StoryId;
    public string? GameId => _snapshot.Inner?.GameId;
    public string? PublicSynopsis => _snapshot.Inner?.PublicSynopsis;

    public IReadOnlyList<TabletRole> Roles => _snapshot.Inner?.Roles ?? [];

    public IReadOnlyList<TabletCatalogItem> Cards => _snapshot.Inner?.Cards ?? [];

    public IReadOnlyList<OrganizedClueGroup> ClueGroups => _snapshot.Inner?.ClueGroups ?? [];

    public IReadOnlyList<RoleReadingStage> ReadingStagesFor(string roleId) =>
        _snapshot.Inner?.ReadingStagesFor(roleId) ?? [];

    public bool RequiresCardGrant(string cardId) => _snapshot.Inner?.RequiresCardGrant(cardId) ?? false;

    public string? GetCardRecipientRoleId(string cardId) => _snapshot.Inner?.GetCardRecipientRoleId(cardId);

    public IReadOnlyDictionary<string, RoleBookText> RoleBooks => _snapshot.Inner?.RoleBooks ?? NoBooks;

    public void SetNone(string? endedSessionId = null)
    {
        _snapshot = ContentSnapshot.None with { EndedSessionId = endedSessionId };
    }

    public Task SetNoneAsync(TabletSpikeState? state, string? endedSessionId = null)
    {
        SetNone(endedSessionId);
        return state is null ? Task.CompletedTask : state.ResetAllAndRaiseChangedAsync();
    }

    public void SetPreparing(string title, TabletCoverPackageKey? waitingCoverKey = null)
    {
        _snapshot = new ContentSnapshot(TabletStoryState.Preparing, title, null) { WaitingCoverKey = waitingCoverKey };
    }

    public Task SetPreparingAsync(TabletSpikeState? state, string title, TabletCoverPackageKey? waitingCoverKey = null)
    {
        SetPreparing(title, waitingCoverKey);
        return state is null ? Task.CompletedTask : state.ResetAllAndRaiseChangedAsync();
    }

    public void Set(ITabletContent content)
    {
        ArgumentNullException.ThrowIfNull(content);
        _snapshot = new ContentSnapshot(TabletStoryState.Ready, content.StoryTitle, content);
    }

    public Task SetAsync(TabletSpikeState? state, ITabletContent content)
    {
        Set(content);
        return state is null ? Task.CompletedTask : state.ResetAllAndRaiseChangedAsync();
    }

    public void SetKeepingSeats(ITabletContent content)
    {
        ArgumentNullException.ThrowIfNull(content);
        _snapshot = new ContentSnapshot(TabletStoryState.Ready, content.StoryTitle, content);
    }

    public Task SetKeepingSeatsAsync(TabletSpikeState? state, ITabletContent content)
    {
        SetKeepingSeats(content);
        return state is null ? Task.CompletedTask : state.ResetForReplayKeepingSeatsAsync();
    }

    /// <summary>原地替换当前就绪内容（如确认公开简介或角色介绍），保留全部座位、阅读进度与卡片授权并仅同步广播。</summary>
    public void ReplaceContentInPlace(ITabletContent content, TabletSpikeState? state = null)
    {
        Set(content);
        state?.SyncReadyContent();
    }

    public bool TryGetCardImage(
        string cardId,
        TabletCardSide side,
        out byte[] bytes,
        out string contentType,
        out TabletQueryFailure failure)
    {
        if (_snapshot.Inner is { } inner)
        {
            return inner.TryGetCardImage(cardId, side, out bytes, out contentType, out failure);
        }

        bytes = [];
        contentType = "application/octet-stream";
        failure = TabletQueryFailure.NotFound;
        return false;
    }

    public int HandbookPageCount => _snapshot.Inner?.HandbookPageCount ?? 0;

    public int PublicHandbookPageCount => _snapshot.Inner?.PublicHandbookPageCount ?? 0;

    public IReadOnlyList<ErrataDocument> HandbookErrata => _snapshot.Inner?.HandbookErrata ?? [];

    public int TruthPageCount => _snapshot.Inner?.TruthPageCount ?? 0;

    public string? TabletSizedCacheDirectory => _snapshot.Inner?.TabletSizedCacheDirectory;

    public bool TryGetVerifiedCardAssetHash(string cardId, TabletCardSide side, out string contentHash)
    {
        if (_snapshot.Inner is { } inner) return inner.TryGetVerifiedCardAssetHash(cardId, side, out contentHash);
        contentHash = string.Empty;
        return false;
    }

    public bool TryGetVerifiedRoleSourcePageHash(string roleId, int pageNumber, out string contentHash)
    {
        if (_snapshot.Inner is { } inner) return inner.TryGetVerifiedRoleSourcePageHash(roleId, pageNumber, out contentHash);
        contentHash = string.Empty;
        return false;
    }

    public bool TryGetVerifiedHandbookPageHash(int pageNumber, out string contentHash)
    {
        if (_snapshot.Inner is { } inner) return inner.TryGetVerifiedHandbookPageHash(pageNumber, out contentHash);
        contentHash = string.Empty;
        return false;
    }

    public bool TryGetVerifiedTruthPageHash(int pageNumber, out string contentHash)
    {
        if (_snapshot.Inner is { } inner) return inner.TryGetVerifiedTruthPageHash(pageNumber, out contentHash);
        contentHash = string.Empty;
        return false;
    }

    public bool TryGetVerifiedPublicRoleImageHash(string roleId, out string contentHash)
    {
        if (_snapshot.Inner is { } inner) return inner.TryGetVerifiedPublicRoleImageHash(roleId, out contentHash);
        contentHash = string.Empty;
        return false;
    }

    public bool TryGetHandbookPage(int pageNumber, out byte[] bytes, out string contentType)
    {
        if (_snapshot.Inner is { } inner)
        {
            return inner.TryGetHandbookPage(pageNumber, out bytes, out contentType);
        }

        bytes = [];
        contentType = "application/octet-stream";
        return false;
    }

    public bool TryGetTruthPage(int pageNumber, out byte[] bytes, out string contentType)
    {
        if (_snapshot.Inner is { } inner)
        {
            return inner.TryGetTruthPage(pageNumber, out bytes, out contentType);
        }

        bytes = [];
        contentType = "application/octet-stream";
        return false;
    }

    public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
    {
        if (_snapshot.Inner is { } inner)
        {
            return inner.TryGetRoleSourcePage(roleId, pageNumber, out bytes, out contentType);
        }

        bytes = [];
        contentType = "application/octet-stream";
        return false;
    }

    public IReadOnlyList<TabletReaderManifestItem> GetReaderManifestItems(
        string roleId,
        int? maxRoleSourcePage = null,
        bool includeRoleTruthPages = false) =>
        _snapshot.Inner?.GetReaderManifestItems(roleId, maxRoleSourcePage, includeRoleTruthPages) ?? [];

    public bool TryGetCardContentHash(string cardId, TabletCardSide side, out string contentHash)
    {
        if (_snapshot.Inner is { } inner) return inner.TryGetCardContentHash(cardId, side, out contentHash);
        contentHash = string.Empty;
        return false;
    }
}
