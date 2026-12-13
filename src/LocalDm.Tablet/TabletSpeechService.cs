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
    Posted,
    Proposed,
    NotAdmin,
    StaleSession,
    InvalidCard,
    CardForbidden,
    NotReplayable,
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
    public static readonly TimeSpan ChatMinInterval = TimeSpan.FromMilliseconds(500);

    private readonly Dictionary<string, DateTimeOffset> _last = new(StringComparer.Ordinal);
    private readonly object _gate = new();

    public bool HostBusy => speech.IsBusy;
    public bool HostSpeaking => speech.IsSpeaking;
    public bool HostPaused => speech.IsPaused;
    public bool MentionOnly => speech.MentionOnly;

    /// <summary>
    /// 校验发言规则并提交给主持宿主。
    /// </summary>
    public Task<TabletSayResult> SayAsync(string? sessionKey, string? text, string? speakerMode = null,
        TabletTaskIdentity? capturedIdentity = null) =>
        SayAsync(sessionKey, text, speakerMode, capturedIdentity, attachedCardIds: null, audio: null);

    public async Task<TabletSayResult> SayAsync(
        string? sessionKey,
        string? text,
        string? speakerMode,
        TabletTaskIdentity? capturedIdentity,
        IReadOnlyList<string>? attachedCardIds,
        PlayerAudioClip? audio = null)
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

        var needsReply = speech.NeedsHostReply(trimmed);
        if (needsReply && speech.IsBusy)
        {
            return new TabletSayResult(TabletSayCode.Busy, 409, "BUSY", "主持正在回应", Task.CompletedTask);
        }

        var minInterval = needsReply ? MinInterval : ChatMinInterval;
        DateTimeOffset? previous = null;
        var now = time.GetUtcNow();
        lock (_gate)
        {
            if (_last.TryGetValue(sessionKey, out var prev))
            {
                if (now - prev < minInterval)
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

            ack = await speech.SubmitAsync(speakerName, trimmed, attachment.Cards, IsCurrentSession, audio);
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

        if (ack.Outcome is not (TabletSpeechOutcome.Accepted or TabletSpeechOutcome.Proposed or TabletSpeechOutcome.Posted))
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
            TabletSpeechOutcome.Posted => new TabletSayResult(TabletSayCode.Posted, 202, "POSTED", "已发送", ack.Completion),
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
        TabletTaskIdentity? capturedIdentity = null,
        string? topicLabel = null)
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

            ack = await speech.RequestHintAsync(role.DisplayName, IsCurrentSession, topicLabel);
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

        if (ack.Outcome is not (TabletSpeechOutcome.Accepted or TabletSpeechOutcome.Proposed or TabletSpeechOutcome.Posted))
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

    /// <summary>暂停主持朗读。</summary>
    public bool Pause(string? sessionKey, out TabletSayCode failure, out bool paused)
    {
        if (!TryValidateSpeakerSession(sessionKey, out failure))
        {
            paused = false;
            return false;
        }

        failure = TabletSayCode.Accepted;
        if (!speech.PauseSpeaking())
        {
            paused = false;
            return false;
        }

        paused = true;
        return true;
    }

    /// <summary>继续已暂停的主持朗读。</summary>
    public bool Resume(string? sessionKey, out TabletSayCode failure, out bool paused)
    {
        if (!TryValidateSpeakerSession(sessionKey, out failure))
        {
            paused = false;
            return false;
        }

        failure = TabletSayCode.Accepted;
        if (!speech.ResumeSpeaking())
        {
            paused = false;
            return false;
        }

        paused = false;
        return true;
    }

    /// <summary>按 messageId 重播一条主持公开消息。</summary>
    public async Task<TabletSayResult> ReplayAsync(
        string? sessionKey,
        string? requestSessionId,
        int? requestGeneration,
        string? requestRoleId,
        string? messageId,
        TabletTaskIdentity? capturedIdentity,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(sessionKey))
        {
            return new TabletSayResult(TabletSayCode.NoSessionKey, 401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。", Task.CompletedTask);
        }

        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(sessionKey);
        var roleId = identity.RoleId;
        if (string.IsNullOrEmpty(roleId) || !state.Roles.Any(r => string.Equals(r.RoleId, roleId, StringComparison.Ordinal)))
        {
            return new TabletSayResult(TabletSayCode.NoRole, 403, "NO_ROLE", "请先认领角色", Task.CompletedTask);
        }

        if (!state.IsTaskIdentityCurrent(identity, sessionKey))
        {
            return Stale();
        }

        if ((requestSessionId is not null || requestGeneration is not null || requestRoleId is not null)
            && (!string.Equals(requestSessionId, identity.SessionId, StringComparison.Ordinal)
                || requestGeneration != identity.Generation
                || !string.Equals(requestRoleId, identity.RoleId, StringComparison.Ordinal)))
        {
            return Stale();
        }

        var trimmedId = messageId?.Trim();
        if (string.IsNullOrEmpty(trimmedId))
        {
            return new TabletSayResult(TabletSayCode.NotReplayable, 404, "NOT_REPLAYABLE", "找不到可重播的主持消息。", Task.CompletedTask);
        }

        if (speech.IsBusy)
        {
            return new TabletSayResult(TabletSayCode.Busy, 409, "BUSY", "主持正在回应", Task.CompletedTask);
        }

        bool IsCurrentSession(string? liveSessionId) => state.IsTaskIdentityCurrent(
            identity,
            sessionKey,
            liveSessionId,
            requireLiveSession: source is IAuthoritativeSessionSource);

        var ack = await speech.ReplayAsync(trimmedId, IsCurrentSession).WaitAsync(cancellationToken);
        return ack.Outcome switch
        {
            TabletSpeechOutcome.Accepted => new TabletSayResult(TabletSayCode.Accepted, 200, "OK", "已开始重播", ack.Completion),
            TabletSpeechOutcome.StaleSession => Stale(),
            TabletSpeechOutcome.Busy => new TabletSayResult(TabletSayCode.Busy, 409, "BUSY", "主持正在回应", Task.CompletedTask),
            _ => new TabletSayResult(TabletSayCode.NotReplayable, 404, "NOT_REPLAYABLE", "找不到可重播的主持消息。", Task.CompletedTask),
        };
    }

    private bool TryValidateSpeakerSession(string? sessionKey, out TabletSayCode failure)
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
        return true;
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
