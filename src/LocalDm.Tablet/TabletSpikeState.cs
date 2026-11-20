using System.Collections.Concurrent;
using System.Text.Json;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;
/// <summary>
/// 合成材料探针用的会话状态。
///
/// 每个浏览器会话一份（按 Cookie 取键），6 台设备同时加入时各认各的角色；
/// 同时实现「已认领的角色不能再被别人认领」，与产品契约一致。
/// 业务状态存在服务端字典里，不依赖浏览器连接：刷新后重新建立 circuit 仍读回同一份。
/// </summary>
public sealed class TabletSpikeState
{
    public sealed record TabletCardViewState(bool Seen, bool ShowBack, long Version = 1);

    public enum CardViewUpdateStatus
    {
        Updated = 0,
        UnauthorizedRole = 1,
        NotFound = 2,
        Conflict = 3,
        InvalidRequest = 4,
    }

    private readonly ConcurrentDictionary<string, SessionEntry> _sessions = new(StringComparer.Ordinal);
    private readonly Dictionary<string, TabletCardViewState> _cardViews = new(StringComparer.Ordinal);
    private readonly Dictionary<(string CardId, string RoleId), TabletCardViewState> _privateCardViews = [];
    private readonly HashSet<(string CardId, string RoleId)> _cardGrants = [];
    private readonly object _claimGate = new();
    private string? _activeSessionId;
    private string? _startedSessionId;

    private readonly string? _grantStorePath;

    /// <param name="grantStorePath">专属卡授权的保存位置；为空时只存在内存里，软件重启后要重新授权。</param>
    public TabletSpikeState(ITabletContent content, string? grantStorePath = null)
    {
        Content = content;
        _grantStorePath = grantStorePath;
        if (content is SwitchableTabletContent switchable)
        {
            // 换剧本：所有设备的认领与阅读状态一并清掉，页面自动回到选角色页或等待页。
            switchable.Changed += () =>
            {
                Interlocked.Increment(ref _contentGeneration);
                ResetAll();
                TabletSessions.RaiseChanged();
            };
        }
    }

    private int _contentGeneration;

    /// <summary>
    /// 换剧本或重新开始一局时加一。重新开始沿用同一个存档 id，公开消息序号又从头数，
    /// 网页只比 id 会留着上一局的对话、漏掉新消息，所以还要比这个数。
    /// </summary>
    public int ContentGeneration => Volatile.Read(ref _contentGeneration);

    /// <summary>当前剧本状态；合成探针与真实包始终是 Ready。</summary>
    public TabletStoryState StoryState => Content.StoryState;

    private void ResetAll()
    {
        lock (_claimGate)
        {
            foreach (var session in _sessions.Values)
            {
                session.RoleId = null;
                session.IsAdmin = false;
                session.SelectedCardId = null;
                session.ReadingOffset = 0;
                session.OpenedPages = 0;
                session.Settings = session.Settings with { SourcePageNumber = 1 };
            }

            _cardViews.Clear();
            _privateCardViews.Clear();
            _cardGrants.Clear();
            _activeSessionId = null;
            _startedSessionId = null;
        }
    }

    /// <summary>内容来源：合成探针或真实剧本包。</summary>
    public ITabletContent Content { get; }

    public IReadOnlyList<TabletRole> Roles => Content.Roles;

    public IReadOnlyList<TabletCatalogItem> Cards => Content.Cards;

    public bool SetCardGrant(string cardId, string roleId, bool granted)
    {
        if (string.IsNullOrWhiteSpace(cardId) || string.IsNullOrWhiteSpace(roleId))
        {
            return false;
        }

        lock (_claimGate)
        {
            var (storyState, activeContent) = ResolveActiveContent();
            var card = activeContent?.Cards.FirstOrDefault(item =>
                string.Equals(item.CardId, cardId, StringComparison.Ordinal));
            var recipientRoleId = activeContent?.GetCardRecipientRoleId(cardId);
            if (_activeSessionId is null
                || !string.Equals(_startedSessionId, _activeSessionId, StringComparison.Ordinal)
                || storyState != TabletStoryState.Ready
                || activeContent is null
                || card is not { IsAvailable: true }
                || !activeContent.RequiresCardGrant(cardId)
                || (recipientRoleId is not null && !string.Equals(recipientRoleId, roleId, StringComparison.Ordinal))
                || activeContent.Roles.All(role => !string.Equals(role.RoleId, roleId, StringComparison.Ordinal))
                || !_sessions.Values.Any(session => string.Equals(session.RoleId, roleId, StringComparison.Ordinal)))
            {
                return false;
            }

            var key = (cardId, roleId);
            var changed = granted ? _cardGrants.Add(key) : _cardGrants.Remove(key);
            if (!granted)
            {
                _privateCardViews.Remove(key);
            }

            if (changed)
            {
                SaveGrantsLocked();
                TabletSessions.RaiseChanged();
            }

            return changed;
        }
    }

    public bool HasCardGrant(string cardId, string roleId)
    {
        if (string.IsNullOrWhiteSpace(cardId) || string.IsNullOrWhiteSpace(roleId))
        {
            return false;
        }

        lock (_claimGate)
        {
            var (storyState, activeContent) = ResolveActiveContent();
            return storyState == TabletStoryState.Ready
                && activeContent is not null
                && activeContent.Cards.Any(card =>
                    string.Equals(card.CardId, cardId, StringComparison.Ordinal) && card.IsAvailable)
                && activeContent.RequiresCardGrant(cardId)
                && activeContent.Roles.Any(role => string.Equals(role.RoleId, roleId, StringComparison.Ordinal))
                && _cardGrants.Contains((cardId, roleId));
        }
    }

    public string? RoleIdForSession(string? sessionKey)
    {
        lock (_claimGate)
        {
            return TryGetClaimedRoleLocked(sessionKey, out var roleId) ? roleId : null;
        }
    }

    public bool SetSessionStarted(string sessionId, bool started, string? authoritativeSessionId)
    {
        lock (_claimGate)
        {
            SyncSessionLocked(authoritativeSessionId);
            if (string.IsNullOrEmpty(sessionId)
                || !string.Equals(sessionId, _activeSessionId, StringComparison.Ordinal))
            {
                return false;
            }

            var wasStarted = string.Equals(_startedSessionId, sessionId, StringComparison.Ordinal);
            _startedSessionId = started ? sessionId : null;
            if (started && !wasStarted)
            {
                LoadGrantsLocked(sessionId);
            }
            else if (!started)
            {
                // 同一存档回到未开始就是重新开局：上一局的授权作废。
                // shortcut: 重开后没有平板轮询、软件就被关掉，下次开局仍会读回旧授权；真遇到再把开局次数写进授权文件。
                if (wasStarted)
                {
                    _cardGrants.Clear();
                    _privateCardViews.Clear();
                }

                ForgetGrantsLocked(sessionId);
            }

            return true;
        }
    }

    private sealed record SavedGrant(string CardId, string RoleId);

    private sealed record SavedGrants(string SessionId, IReadOnlyList<SavedGrant> Grants);

    private void LoadGrantsLocked(string sessionId)
    {
        if (_grantStorePath is null || !File.Exists(_grantStorePath))
        {
            return;
        }

        try
        {
            var saved = JsonSerializer.Deserialize<SavedGrants>(File.ReadAllText(_grantStorePath));
            if (saved is null || !string.Equals(saved.SessionId, sessionId, StringComparison.Ordinal))
            {
                return;
            }

            foreach (var grant in saved.Grants ?? [])
            {
                _cardGrants.Add((grant.CardId, grant.RoleId));
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            RunLog.Write("Tablet", "读取专属卡授权失败，本局需重新授权：" + ex.GetType().Name);
        }
    }

    // shortcut: 文件只存当前这一局；同时开着两局来回切换授权时，只保留最后授权的那局，真有需要再按存档分文件。
    private void SaveGrantsLocked()
    {
        if (_grantStorePath is null || _activeSessionId is null)
        {
            return;
        }

        try
        {
            var saved = new SavedGrants(
                _activeSessionId,
                _cardGrants.Select(g => new SavedGrant(g.CardId, g.RoleId)).ToArray());
            var temp = _grantStorePath + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(saved));
            File.Move(temp, _grantStorePath, overwrite: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            RunLog.Write("Tablet", "保存专属卡授权失败，重启后需重新授权：" + ex.GetType().Name);
        }
    }

    private void ForgetGrantsLocked(string sessionId)
    {
        if (_grantStorePath is null || !File.Exists(_grantStorePath))
        {
            return;
        }

        try
        {
            var saved = JsonSerializer.Deserialize<SavedGrants>(File.ReadAllText(_grantStorePath));
            if (saved is null || string.Equals(saved.SessionId, sessionId, StringComparison.Ordinal))
            {
                File.Delete(_grantStorePath);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            RunLog.Write("Tablet", "清除旧局专属卡授权失败：" + ex.GetType().Name);
        }
    }

    public IReadOnlyList<TabletCatalogItem> CardsForSession(string? sessionKey)
    {
        lock (_claimGate)
        {
            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null)
            {
                return [];
            }

            var roleId = TryGetClaimedRoleLocked(sessionKey, out var claimedRoleId) ? claimedRoleId : null;
            return activeContent.Cards
                .Where(card => !activeContent.RequiresCardGrant(card.CardId)
                    || (roleId is not null && _cardGrants.Contains((card.CardId, roleId))))
                .ToArray();
        }
    }

    public bool CanReadCard(string? sessionKey, string cardId)
    {
        lock (_claimGate)
        {
            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null)
            {
                return false;
            }

            var card = activeContent.Cards.FirstOrDefault(item =>
                string.Equals(item.CardId, cardId, StringComparison.Ordinal));
            if (card is null || !card.IsAvailable)
            {
                return false;
            }

            if (!activeContent.RequiresCardGrant(cardId))
            {
                return true;
            }

            return TryGetClaimedRoleLocked(sessionKey, out var roleId)
                && _cardGrants.Contains((cardId, roleId));
        }
    }

    /// <summary>取一个会话；不存在时建一份空的。</summary>
    public SessionEntry Session(string key) =>
        _sessions.GetOrAdd(key, _ => new SessionEntry());

    /// <summary>已被别人认领的角色 ID 集合。</summary>
    public IReadOnlyList<string> ClaimedRoles
    {
        get
        {
            lock (_claimGate)
            {
                return _sessions.Values
                    .Select(s => s.RoleId)
                    .Where(id => id is not null)
                    .Select(id => id!)
                    .Distinct(StringComparer.Ordinal)
                    .ToArray();
            }
        }
    }

    public enum ClaimResult { Claimed, NotFound, Taken }

    /// <summary>认领角色：锁内校验剧本 Ready 与角色存在；被别人抢先认领时返回 Taken。</summary>
    private (TabletStoryState StoryState, ITabletContent? Content) ResolveActiveContent()
    {
        if (Content is SwitchableTabletContent switchable)
        {
            var snap = switchable.Snapshot;
            return (snap.State, snap.Inner);
        }

        return (Content.StoryState, Content);
    }

    public ClaimResult TryClaimDetailed(string key, string? roleId)
    {
        lock (_claimGate)
        {
            var (storyState, activeContent) = ResolveActiveContent();
            if (activeContent is null
                || storyState != TabletStoryState.Ready
                || string.IsNullOrEmpty(roleId)
                || activeContent.Roles.All(r => r.RoleId != roleId))
            {
                return ClaimResult.NotFound;
            }

            var current = Session(key).RoleId;
            if (string.Equals(current, roleId, StringComparison.Ordinal))
            {
                return ClaimResult.Claimed;
            }

            var taken = _sessions.Values.Any(s => string.Equals(s.RoleId, roleId, StringComparison.Ordinal));
            if (taken)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"设备 {Short(key)} 想认领 {roleId}，已被占用");
                return ClaimResult.Taken;
            }

            var session = Session(key);
            session.RoleId = roleId;
            // 管理员是按角色授权的，换角色不能把旧角色的权限带过去。
            session.IsAdmin = false;
            session.SelectedCardId = null;
            session.ReadingOffset = 0;
            session.OpenedPages = 0;
            session.Settings = session.Settings with { SourcePageNumber = 1 };
            LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"设备 {Short(key)} 认领 {roleId}");
            return ClaimResult.Claimed;
        }
    }

    /// <summary>认领角色：被别人抢先认领时返回 false，界面提示重选。</summary>
    public bool TryClaim(string key, string roleId) =>
        TryClaimDetailed(key, roleId) == ClaimResult.Claimed;

    public void Release(string key)
    {
        lock (_claimGate)
        {
            var session = Session(key);
            if (session.RoleId is { } held)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"设备 {Short(key)} 放开 {held}");
            }

            session.RoleId = null;
            session.IsAdmin = false;
            session.SelectedCardId = null;
            session.ReadingOffset = 0;
            session.OpenedPages = 0;
            session.Settings = session.Settings with { SourcePageNumber = 1 };
        }
    }

    /// <summary>
    /// 电脑上释放某个角色：平板关了浏览器或换了 App 扫码后 Cookie 就丢了，
    /// 旧会话还占着角色；释放后新设备能重新认领。
    /// </summary>
    public IReadOnlyList<string> AdminRoles
    {
        get
        {
            lock (_claimGate)
            {
                return _sessions.Values
                    .Where(s => s.IsAdmin && s.RoleId is not null)
                    .Select(s => s.RoleId!)
                    .Distinct(StringComparer.Ordinal)
                    .ToArray();
            }
        }
    }

    public bool IsAdmin(string? key)
    {
        if (string.IsNullOrEmpty(key))
        {
            return false;
        }

        lock (_claimGate)
        {
            return _sessions.TryGetValue(key, out var entry) && entry.IsAdmin && entry.RoleId is not null;
        }
    }

    public bool SetRoleAdmin(string roleId, bool isAdmin)
    {
        if (string.IsNullOrWhiteSpace(roleId))
        {
            return false;
        }

        lock (_claimGate)
        {
            var matched = false;
            foreach (var session in _sessions.Values)
            {
                if (string.Equals(session.RoleId, roleId, StringComparison.Ordinal))
                {
                    session.IsAdmin = isAdmin;
                    matched = true;
                }
            }

            if (matched)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("Tablet", isAdmin ? $"授权平板管理员：{roleId}" : $"撤销平板管理员：{roleId}");
                TabletSessions.RaiseChanged();
            }

            return matched;
        }
    }

    public void ReleaseRole(string roleId)
    {
        LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"电脑上释放 {roleId}");
        lock (_claimGate)
        {
            foreach (var (key, session) in _sessions)
            {
                if (string.Equals(session.RoleId, roleId, StringComparison.Ordinal))
                {
                    Release(key);
                }
            }
        }
    }

    /// <summary>翻开第 page 页：角色本全部页随时可翻开，不再限制顺序。</summary>
    public bool OpenPage(string key, int page)
    {
        lock (_claimGate)
        {
            var session = Session(key);
            if (session.RoleId is null || page < 1)
            {
                return false;
            }

            if (page > session.OpenedPages)
            {
                session.OpenedPages = page;
            }

            return true;
        }
    }

    /// <summary>检测到新对局 sessionId 切换（或对局清空）时清掉上一局线索卡的共享状态。</summary>
    public void SyncSession(string? sessionId)
    {
        lock (_claimGate)
        {
            SyncSessionLocked(sessionId);
        }
    }

    private void SyncSessionLocked(string? sessionId)
    {
        var normalized = string.IsNullOrEmpty(sessionId) ? null : sessionId;
        if (normalized is null)
        {
            if (_activeSessionId is not null)
            {
                _cardViews.Clear();
                _privateCardViews.Clear();
                _cardGrants.Clear();
                _activeSessionId = null;
                _startedSessionId = null;
            }

            return;
        }

        if (_activeSessionId is not null
            && !string.Equals(_activeSessionId, normalized, StringComparison.Ordinal))
        {
            _cardViews.Clear();
            _privateCardViews.Clear();
            _cardGrants.Clear();
            _startedSessionId = null;
        }

        _activeSessionId = normalized;
    }

    /// <summary>
    /// 记录线索卡在全桌范围内的已看与正反面朝向：
    /// 同一把锁内先同步权威对局身份，再强校验请求角色、对局/代次与状态版本号，无背面的卡强行置为正面。
    /// </summary>
    public CardViewUpdateStatus TryUpdateCardView(
        string sessionKey,
        string cardId,
        bool seen,
        bool? showBack,
        long expectedVersion,
        string sessionId,
        int generation,
        string? authoritativeSessionId,
        out TabletCardViewState? updated,
        out TabletCardViewState? current,
        out string? reason)
    {
        updated = null;
        current = null;
        reason = null;

        if (string.IsNullOrWhiteSpace(sessionId) || expectedVersion < 0 || generation < 0)
        {
            reason = "InvalidCardViewRequest";
            return CardViewUpdateStatus.InvalidRequest;
        }

        if (string.IsNullOrEmpty(cardId)
            || cardId.Contains('/')
            || cardId.Contains('\\')
            || cardId.Contains(".."))
        {
            return CardViewUpdateStatus.NotFound;
        }

        lock (_claimGate)
        {
            SyncSessionLocked(authoritativeSessionId);

            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null)
            {
                reason = nameof(TabletQueryFailure.GroupNotReady);
                return CardViewUpdateStatus.Conflict;
            }

            if (!_sessions.TryGetValue(sessionKey, out var session)
                || session.RoleId is not { } roleId
                || !activeContent.RoleBooks.ContainsKey(roleId)
                || activeContent.Roles.All(r => !string.Equals(r.RoleId, roleId, StringComparison.Ordinal)))
            {
                reason = "RoleRequired";
                return CardViewUpdateStatus.UnauthorizedRole;
            }

            if (generation != ContentGeneration)
            {
                reason = "StaleGeneration";
                return CardViewUpdateStatus.Conflict;
            }

            if (string.IsNullOrEmpty(_activeSessionId)
                || !string.Equals(sessionId, _activeSessionId, StringComparison.Ordinal))
            {
                reason = "StaleSession";
                return CardViewUpdateStatus.Conflict;
            }

            var card = activeContent.Cards.FirstOrDefault(c => string.Equals(c.CardId, cardId, StringComparison.Ordinal));
            if (card is null)
            {
                return CardViewUpdateStatus.NotFound;
            }

            if (!card.IsAvailable)
            {
                reason = nameof(TabletQueryFailure.GroupNotReady);
                return CardViewUpdateStatus.Conflict;
            }

            var requiresGrant = activeContent.RequiresCardGrant(cardId);
            if (requiresGrant && !_cardGrants.Contains((cardId, roleId)))
            {
                reason = "RoleGrantRequired";
                return CardViewUpdateStatus.UnauthorizedRole;
            }

            TabletCardViewState? prev;
            if (requiresGrant)
            {
                _privateCardViews.TryGetValue((cardId, roleId), out prev);
            }
            else
            {
                _cardViews.TryGetValue(cardId, out prev);
            }
            current = prev;
            var currentVersion = prev?.Version ?? 0L;
            if (expectedVersion != currentVersion)
            {
                reason = "VersionConflict";
                return CardViewUpdateStatus.Conflict;
            }

            var nextSeen = (prev?.Seen == true) || seen;
            var nextBack = card.HasBack && (showBack ?? prev?.ShowBack ?? false);
            updated = new TabletCardViewState(nextSeen, nextBack, currentVersion + 1);
            current = updated;
            if (requiresGrant)
            {
                _privateCardViews[(cardId, roleId)] = updated;
            }
            else
            {
                _cardViews[cardId] = updated;
            }
            return CardViewUpdateStatus.Updated;
        }
    }

    public IReadOnlyDictionary<string, TabletCardViewState> CardViewsSnapshot(string? roleId = null)
    {
        lock (_claimGate)
        {
            var result = new Dictionary<string, TabletCardViewState>(_cardViews, StringComparer.Ordinal);
            if (roleId is not null)
            {
                foreach (var (key, view) in _privateCardViews)
                {
                    if (string.Equals(key.RoleId, roleId, StringComparison.Ordinal)
                        && _cardGrants.Contains(key))
                    {
                        result[key.CardId] = view;
                    }
                }
            }

            return result;
        }
    }

    public bool TryGetCardImage(
        string? sessionKey,
        string cardId,
        TabletCardSide side,
        out byte[] bytes,
        out string contentType,
        out TabletQueryFailure failure)
    {
        lock (_claimGate)
        {
            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null)
            {
                bytes = [];
                contentType = "application/octet-stream";
                failure = TabletQueryFailure.NotFound;
                return false;
            }

            if (activeContent.RequiresCardGrant(cardId)
                && (!TryGetClaimedRoleLocked(sessionKey, out var roleId)
                    || !_cardGrants.Contains((cardId, roleId))))
            {
                bytes = [];
                contentType = "application/octet-stream";
                failure = TabletQueryFailure.NotFound;
                return false;
            }

            return activeContent.TryGetCardImage(cardId, side, out bytes, out contentType, out failure);
        }
    }

    private bool TryGetClaimedRoleLocked(string? sessionKey, out string roleId)
    {
        roleId = string.Empty;
        var (storyState, activeContent) = ResolveActiveContent();
        if (string.IsNullOrEmpty(sessionKey)
            || storyState != TabletStoryState.Ready
            || activeContent is null
            || !_sessions.TryGetValue(sessionKey, out var session)
            || session.RoleId is not { } claimed
            || !activeContent.RoleBooks.ContainsKey(claimed)
            || activeContent.Roles.All(role => !string.Equals(role.RoleId, claimed, StringComparison.Ordinal)))
        {
            return false;
        }

        roleId = claimed;
        return true;
    }

    /// <summary>日志里只记设备编号前 6 位：够区分设备，又不把整个键写进文件。App 键的「app-」前缀不占这 6 位。</summary>
    private static string Short(string key)
    {
        var id = key.StartsWith("app-", StringComparison.Ordinal) ? key[4..] : key;
        return id.Length > 6 ? id[..6] : id;
    }

    public sealed class SessionEntry
    {
        public string? RoleId { get; set; }

        public bool IsAdmin { get; set; }

        public string? SelectedCardId { get; set; }

        /// <summary>阅读位置：按文本字符偏移量保存，字号与窗口变化后仍能回到读到的位置。</summary>
        public long ReadingOffset { get; set; }

        /// <summary>角色本原稿已按顺序翻开的页数；没翻开的页平板上显示卡背。</summary>
        public int OpenedPages { get; set; }

        public ReadingSettings Settings { get; set; } = new();
    }
}
