using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

/// <summary>
/// 平板发言返回码。
/// </summary>
public enum TabletSayCode
{
    NoSessionKey,
    NoRole,
    Empty,
    TooLong,
    Busy,
    TooFast,
    NotReady,
    Accepted,
    Proposed,
    NotAdmin,
    StaleSession,
    InvalidCard,
    CardForbidden,
}

/// <summary>
/// 平板发言判定结果。
/// </summary>
public sealed record TabletSayResult(TabletSayCode Code, int HttpStatus, string CodeText, string Message, Task Completion);

/// <summary>
/// 平板发言规则与转发服务。
/// 将会话 Cookie 键与发言文本做合法性、频次及忙碌检查，转给 ITabletSpeech。
/// </summary>
public sealed class TabletSpeechService(TabletSpikeState state, ITabletSpeech speech, TimeProvider time, IPublicFeedSource? source = null)
{
    // shortcut: 按 UTF-16 单元计数，表情符号算 2，真要精确再改 StringInfo
    public const int MaxLength = 300;
    public static readonly TimeSpan MinInterval = TimeSpan.FromSeconds(2);

    private readonly Dictionary<string, DateTimeOffset> _last = new(StringComparer.Ordinal);
    private readonly object _gate = new();

    public bool HostBusy => speech.IsBusy;
    public bool HostSpeaking => speech.IsSpeaking;

    /// <summary>
    /// 校验发言规则并提交给主持宿主。
    /// </summary>
    public Task<TabletSayResult> SayAsync(string? sessionKey, string? text, string? speakerMode = null,
        TabletTaskIdentity? capturedIdentity = null) =>
        SayAsync(sessionKey, text, speakerMode, capturedIdentity, attachedCardIds: null);

    public async Task<TabletSayResult> SayAsync(
        string? sessionKey,
        string? text,
        string? speakerMode,
        TabletTaskIdentity? capturedIdentity,
        IReadOnlyList<string>? attachedCardIds)
    {
        if (string.IsNullOrEmpty(sessionKey))
        {
            return new TabletSayResult(TabletSayCode.NoSessionKey, 401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。", Task.CompletedTask);
        }

        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(sessionKey);
        var roleId = identity.RoleId;
        if (string.IsNullOrEmpty(roleId))
        {
            return new TabletSayResult(TabletSayCode.NoRole, 403, "NO_ROLE", "请先认领角色", Task.CompletedTask);
        }

        if (!state.IsTaskIdentityCurrent(identity, sessionKey))
        {
            return Stale();
        }

        var role = state.Roles.FirstOrDefault(r => string.Equals(r.RoleId, roleId, StringComparison.Ordinal));
        if (role is null)
        {
            return new TabletSayResult(TabletSayCode.NoRole, 403, "NO_ROLE", "请先认领角色", Task.CompletedTask);
        }

        var useAllSpeaker = string.Equals(speakerMode, "all", StringComparison.OrdinalIgnoreCase);
        if (useAllSpeaker && !state.IsAdmin(sessionKey))
        {
            return new TabletSayResult(TabletSayCode.NotAdmin, 403, "NOT_ADMIN", "只有桌面端授权的平板管理员才能使用全体发言。", Task.CompletedTask);
        }

        var trimmed = text?.Trim();
        if (string.IsNullOrEmpty(trimmed))
        {
            return new TabletSayResult(TabletSayCode.Empty, 400, "EMPTY", "说点什么再发送。", Task.CompletedTask);
        }

        if (trimmed.Length > MaxLength)
        {
            return new TabletSayResult(TabletSayCode.TooLong, 400, "TOO_LONG", "单条最多 300 字。", Task.CompletedTask);
        }

        var (package, session) = (source as ISessionSnapshotReader)?.ReadCurrentSessionSnapshot() ?? (null, null);
        var attachment = ChatBlockSanitizer.ValidatePlayerAttachments(
            attachedCardIds,
            new ChatBlockSanitizationContext
            {
                Content = state.Content,
                Package = package,
                Session = session,
                IsPrivate = false,
                RoleId = roleId,
                HasCardGrant = state.HasCardGrant,
            });
        if (!attachment.Ok)
        {
            var code = attachment.HttpStatus == 403 ? TabletSayCode.CardForbidden : TabletSayCode.InvalidCard;
            return new TabletSayResult(code, attachment.HttpStatus, attachment.Code, attachment.Message, Task.CompletedTask);
        }

        if (speech.IsBusy)
        {
            return new TabletSayResult(TabletSayCode.Busy, 409, "BUSY", "主持正在回应", Task.CompletedTask);
        }

        DateTimeOffset? previous = null;
        var now = time.GetUtcNow();
        lock (_gate)
        {
            if (_last.TryGetValue(sessionKey, out var prev))
            {
                if (now - prev < MinInterval)
                {
                    return new TabletSayResult(TabletSayCode.TooFast, 429, "TOO_FAST", "发得太快了，请稍等一下。", Task.CompletedTask);
                }

                previous = prev;
            }

            _last[sessionKey] = now;
        }

        var speakerName = useAllSpeaker ? TabletSpeechIdentity.All : role.DisplayName;
        TabletSpeechAck ack;
        try
        {
            bool IsCurrentSession(string? liveSessionId) => state.IsTaskIdentityCurrent(
                identity,
                sessionKey,
                liveSessionId,
                requireLiveSession: source is IAuthoritativeSessionSource,
                requiresAdmin: useAllSpeaker);

            ack = attachment.Cards.Count > 0
                ? await speech.SubmitAsync(speakerName, trimmed, attachment.Cards, IsCurrentSession)
                : await speech.SubmitAsync(speakerName, trimmed, IsCurrentSession);
        }
        catch
        {
            lock (_gate)
            {
                if (previous.HasValue)
                {
                    _last[sessionKey] = previous.Value;
                }
                else
                {
                    _last.Remove(sessionKey);
                }
            }

            throw;
        }

        if (ack.Outcome is not (TabletSpeechOutcome.Accepted or TabletSpeechOutcome.Proposed))
        {
            lock (_gate)
            {
                if (previous.HasValue)
                {
                    _last[sessionKey] = previous.Value;
                }
                else
                {
                    _last.Remove(sessionKey);
                }
            }
        }

        return ack.Outcome switch
        {
            TabletSpeechOutcome.Accepted => new TabletSayResult(TabletSayCode.Accepted, 202, "ACCEPTED", "已发送", ack.Completion),
            TabletSpeechOutcome.Proposed => new TabletSayResult(TabletSayCode.Proposed, 202, "PROPOSED", "已提议，等电脑确认", ack.Completion),
            TabletSpeechOutcome.Busy => new TabletSayResult(TabletSayCode.Busy, 409, "BUSY", "主持正在回应", Task.CompletedTask),
            TabletSpeechOutcome.Empty => new TabletSayResult(TabletSayCode.Empty, 400, "EMPTY", "说点什么再发送。", Task.CompletedTask),
            TabletSpeechOutcome.NoSession => new TabletSayResult(TabletSayCode.NotReady, 409, "NOT_READY", "电脑还没有开始本局。", Task.CompletedTask),
            TabletSpeechOutcome.NoModel => new TabletSayResult(TabletSayCode.NotReady, 409, "NOT_READY", "电脑还没有选好主持模型。", Task.CompletedTask),
            TabletSpeechOutcome.StaleSession => Stale(),
            _ => new TabletSayResult(TabletSayCode.NotReady, 409, "NOT_READY", "电脑还没有开始本局。", Task.CompletedTask),
        };
    }

    /// <summary>
    /// 校验角色、会话与忙碌/防连点门禁后，向主持人请求一条渐进提示。
    /// </summary>
    public async Task<TabletSayResult> RequestHintAsync(
        string? sessionKey,
        TabletTaskIdentity? capturedIdentity = null)
    {
        if (string.IsNullOrEmpty(sessionKey))
        {
            return new TabletSayResult(TabletSayCode.NoSessionKey, 401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。", Task.CompletedTask);
        }

        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(sessionKey);
        var roleId = identity.RoleId;
        if (string.IsNullOrEmpty(roleId))
        {
            return new TabletSayResult(TabletSayCode.NoRole, 403, "NO_ROLE", "请先认领角色", Task.CompletedTask);
        }

        if (!state.IsTaskIdentityCurrent(identity, sessionKey))
        {
            return Stale();
        }

        var role = state.Roles.FirstOrDefault(r => string.Equals(r.RoleId, roleId, StringComparison.Ordinal));
        if (role is null)
        {
            return new TabletSayResult(TabletSayCode.NoRole, 403, "NO_ROLE", "请先认领角色", Task.CompletedTask);
        }

        if (speech.IsBusy)
        {
            return new TabletSayResult(TabletSayCode.Busy, 409, "BUSY", "主持正在回应", Task.CompletedTask);
        }

        DateTimeOffset? previous = null;
        var now = time.GetUtcNow();
        lock (_gate)
        {
            if (_last.TryGetValue(sessionKey, out var prev))
            {
                if (now - prev < MinInterval)
                {
                    return new TabletSayResult(TabletSayCode.TooFast, 429, "TOO_FAST", "操作太快了，请稍等一下。", Task.CompletedTask);
                }

                previous = prev;
            }

            _last[sessionKey] = now;
        }

        TabletSpeechAck ack;
        try
        {
            bool IsCurrentSession(string? liveSessionId) => state.IsTaskIdentityCurrent(
                identity,
                sessionKey,
                liveSessionId,
                requireLiveSession: source is IAuthoritativeSessionSource);

            ack = await speech.RequestHintAsync(role.DisplayName, IsCurrentSession);
        }
        catch
        {
            lock (_gate)
            {
                if (previous.HasValue)
                {
                    _last[sessionKey] = previous.Value;
                }
                else
                {
                    _last.Remove(sessionKey);
                }
            }

            throw;
        }

        if (ack.Outcome is not (TabletSpeechOutcome.Accepted or TabletSpeechOutcome.Proposed))
        {
            lock (_gate)
            {
                if (previous.HasValue)
                {
                    _last[sessionKey] = previous.Value;
                }
                else
                {
                    _last.Remove(sessionKey);
                }
            }
        }

        return ack.Outcome switch
        {
            TabletSpeechOutcome.Accepted => new TabletSayResult(TabletSayCode.Accepted, 202, "ACCEPTED", "已请求提示", ack.Completion),
            TabletSpeechOutcome.Busy => new TabletSayResult(TabletSayCode.Busy, 409, "BUSY", "主持正在回应", Task.CompletedTask),
            TabletSpeechOutcome.NoSession => new TabletSayResult(TabletSayCode.NotReady, 409, "NOT_READY", "电脑还没有开始本局。", Task.CompletedTask),
            TabletSpeechOutcome.NoModel => new TabletSayResult(TabletSayCode.NotReady, 409, "NOT_READY", "电脑还没有选好主持模型。", Task.CompletedTask),
            TabletSpeechOutcome.StaleSession => Stale(),
            _ => new TabletSayResult(TabletSayCode.NotReady, 409, "NOT_READY", "电脑还没有开始本局。", Task.CompletedTask),
        };
    }

    private static TabletSayResult Stale() => new(TabletSayCode.StaleSession, 409, "STALE_SESSION",
        "对局或角色已变化，请重新同步后再发言。", Task.CompletedTask);

    /// <summary>
    /// 打断主持朗读。
    /// </summary>
    public bool Stop(string? sessionKey, out TabletSayCode failure)
    {
        if (string.IsNullOrEmpty(sessionKey))
        {
            failure = TabletSayCode.NoSessionKey;
            return false;
        }

        var roleId = state.Session(sessionKey).RoleId;
        if (string.IsNullOrEmpty(roleId) || !state.Roles.Any(r => string.Equals(r.RoleId, roleId, StringComparison.Ordinal)))
        {
            failure = TabletSayCode.NoRole;
            return false;
        }

        failure = TabletSayCode.Accepted;
        return speech.StopSpeaking();
    }
}

/// <summary>
/// 未配置发言宿主时的默认空实现。
/// </summary>
internal sealed class NoTabletSpeech : ITabletSpeech
{
    public bool IsBusy => false;
    public bool IsSpeaking => false;

    public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
        Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.NoSession));

    public bool StopSpeaking() => false;
}
