using System.Collections.Concurrent;
using System.Diagnostics.CodeAnalysis;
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
    public const int MaxLength = 1000;
    public static readonly TimeSpan MinInterval = TimeSpan.FromSeconds(2);
    public static readonly TimeSpan ChatMinInterval = TimeSpan.FromMilliseconds(500);
    private static readonly TimeSpan QueueWaitLimit = TimeSpan.FromMinutes(10);

    private readonly Dictionary<string, DateTimeOffset> _last = new(StringComparer.Ordinal);
    private readonly object _gate = new();
    private readonly ConcurrentQueue<QueuedSpeechWork> _speechQueue = new();
    private readonly SemaphoreSlim _speechQueueGate = new(1, 1);
    private readonly List<string> _asking = [];
    private readonly Dictionary<string, (string Message, DateTimeOffset At)> _lastAsked = new(StringComparer.Ordinal);
    private int _speechInFlight;

    private sealed record QueuedSpeechWork(
        Func<Task<TabletSpeechAck>> Submit,
        TaskCompletionSource Completion,
        CancellationToken CancellationToken);

    public bool HostBusy => speech.IsBusy;
    public bool HostSpeaking => speech.IsSpeaking;
    public bool HostPaused => speech.IsPaused;
    public bool MentionOnly => speech.MentionOnly;

    /// <summary>正在等主持人回应的人，按先后排，含正在被回应的那位。都是公屏上的发言，可以给全桌看。</summary>
    public IReadOnlyList<string> Asking
    {
        get { lock (_gate) return [.. _asking]; }
    }
    public float SpeechSpeed => speech.SpeechSpeed;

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
        if (!TryValidateSpeakerTask(
                sessionKey,
                capturedIdentity,
                checkRoleExistsBeforeStaleness: false,
                out var identity,
                out var role,
                out var validationFailure))
        {
            return validationFailure;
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
            return new TabletSayResult(TabletSayCode.TooLong, 400, "TOO_LONG", $"单条最多 {MaxLength} 字。", Task.CompletedTask);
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
                RoleId = role.RoleId,
                HasCardGrant = state.HasCardGrant,
            });
        if (!attachment.Ok)
        {
            var code = attachment.HttpStatus == 403 ? TabletSayCode.CardForbidden : TabletSayCode.InvalidCard;
            return new TabletSayResult(code, attachment.HttpStatus, attachment.Code, attachment.Message, Task.CompletedTask);
        }

        var needsReply = speech.NeedsHostReply(trimmed);
        var minInterval = needsReply ? MinInterval : ChatMinInterval;
        var speakerName = useAllSpeaker ? TabletSpeechIdentity.All : role.DisplayName;
        bool IsCurrentSession(string? liveSessionId) => state.IsTaskIdentityCurrent(
            identity,
            sessionKey,
            liveSessionId,
            requireLiveSession: source is IAuthoritativeSessionSource,
            requiresAdmin: useAllSpeaker);

        if (needsReply)
        {
            Func<Task<TabletSpeechAck>> submit = () =>
                speech.SubmitAsync(speakerName, trimmed, attachment.Cards, IsCurrentSession, audio);
            bool shouldQueue;
            Task? queuedCompletion = null;
            var now = time.GetUtcNow();
            var message = string.Join('|', [trimmed, .. attachedCardIds ?? []]);
            lock (_gate)
            {
                // 连点发送键：同一台平板 2 秒内一模一样的话只算一次，不同的话照常排队。
                if (_lastAsked.TryGetValue(sessionKey, out var prev) && prev.Message == message && now - prev.At < minInterval)
                {
                    return new TabletSayResult(TabletSayCode.TooFast, 429, "TOO_FAST", "发得太快了，请稍等一下。", Task.CompletedTask);
                }

                _lastAsked[sessionKey] = (message, now);
                shouldQueue = speech.IsBusy || _speechInFlight > 0 || !_speechQueue.IsEmpty;
                if (shouldQueue)
                {
                    queuedCompletion = EnqueueWorkLocked(submit, CancellationToken.None);
                }
                else
                {
                    _speechInFlight++;
                }
            }

            if (shouldQueue)
            {
                return TrackAsking(speakerName, new TabletSayResult(
                    TabletSayCode.Accepted, 202, "ACCEPTED", "已排队等待主持人回应", queuedCompletion!));
            }

            TabletSpeechAck? ack = null;
            try
            {
                ack = await submit();
            }
            finally
            {
                var startDrain = false;
                lock (_gate)
                {
                    // 没送到主持人那里，马上重发同一句不能被当成连点。
                    if (ack?.Outcome is not (TabletSpeechOutcome.Accepted or TabletSpeechOutcome.Posted
                        or TabletSpeechOutcome.Proposed or TabletSpeechOutcome.Busy))
                    {
                        _lastAsked.Remove(sessionKey);
                    }

                    _speechInFlight--;
                    if (_speechInFlight == 0 && !_speechQueue.IsEmpty)
                    {
                        startDrain = true;
                    }
                }

                if (startDrain)
                {
                    _ = DrainSpeechQueueAsync();
                }
            }

            if (ack.Outcome == TabletSpeechOutcome.Busy)
            {
                var completion = EnqueueWork(submit, CancellationToken.None);
                return TrackAsking(speakerName, new TabletSayResult(
                    TabletSayCode.Accepted, 202, "ACCEPTED", "已排队等待主持人回应", completion));
            }

            return TrackAsking(speakerName, MapSayAck(ack));
        }

        return await ExecuteWithRateLimitAsync(
            sessionKey,
            minInterval,
            "发得太快了，请稍等一下。",
            () => speech.SubmitAsync(speakerName, trimmed, attachment.Cards, IsCurrentSession, audio),
            MapSayAck);
    }

    private static TabletSayResult MapSayAck(TabletSpeechAck ack) => ack.Outcome switch
    {
        TabletSpeechOutcome.Accepted => new TabletSayResult(TabletSayCode.Accepted, 202, "ACCEPTED", "已发送", ack.Completion),
        TabletSpeechOutcome.Posted => new TabletSayResult(TabletSayCode.Posted, 202, "POSTED", "已发送", ack.Completion),
        TabletSpeechOutcome.Proposed => new TabletSayResult(TabletSayCode.Proposed, 202, "PROPOSED", "已提议，等电脑确认", ack.Completion),
        TabletSpeechOutcome.Empty => new TabletSayResult(TabletSayCode.Empty, 400, "EMPTY", "说点什么再发送。", Task.CompletedTask),
        _ => MapCommonFailureOutcome(ack.Outcome),
    };

    private TabletSayResult TrackAsking(string speakerName, TabletSayResult result)
    {
        if (result.Code != TabletSayCode.Accepted || result.Completion.IsCompleted) return result;
        lock (_gate) _asking.Add(speakerName);
        _ = result.Completion.ContinueWith(
            _ => { lock (_gate) _asking.Remove(speakerName); },
            CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
        return result;
    }

    /// <summary>
    /// 校验角色、会话与忙碌/防连点门禁后，向主持人请求一条渐进提示。
    /// </summary>
    public async Task<TabletSayResult> RequestHintAsync(
        string? sessionKey,
        TabletTaskIdentity? capturedIdentity = null,
        string? topicLabel = null)
    {
        if (!TryValidateSpeakerTask(
                sessionKey,
                capturedIdentity,
                checkRoleExistsBeforeStaleness: false,
                out var identity,
                out var role,
                out var validationFailure))
        {
            return validationFailure;
        }

        bool IsCurrentSession(string? liveSessionId) => state.IsTaskIdentityCurrent(
            identity,
            sessionKey,
            liveSessionId,
            requireLiveSession: source is IAuthoritativeSessionSource);

        if (speech.IsBusy || !_speechQueue.IsEmpty)
        {
            return EnqueueWithRateLimit(
                sessionKey,
                MinInterval,
                "操作太快了，请稍等一下。",
                () => speech.RequestHintAsync(role.DisplayName, IsCurrentSession, topicLabel),
                "已排队请求提示");
        }

        return await ExecuteWithRateLimitAsync(
            sessionKey,
            MinInterval,
            "操作太快了，请稍等一下。",
            () => speech.RequestHintAsync(role.DisplayName, IsCurrentSession, topicLabel),
            static ack => ack.Outcome switch
            {
                TabletSpeechOutcome.Accepted => new TabletSayResult(TabletSayCode.Accepted, 202, "ACCEPTED", "已请求提示", ack.Completion),
                _ => MapCommonFailureOutcome(ack.Outcome),
            });
    }

    private static TabletSayResult Stale() => new(TabletSayCode.StaleSession, 409, "STALE_SESSION",
        "对局或角色已变化，请重新同步后再发言。", Task.CompletedTask);

    private static TabletSayResult NoRole() => new(TabletSayCode.NoRole, 403, "NO_ROLE",
        "请先认领角色", Task.CompletedTask);

    private static TabletSayResult Busy() => new(TabletSayCode.Busy, 409, "BUSY",
        "主持正在回应", Task.CompletedTask);

    private static TabletSayResult MapCommonFailureOutcome(TabletSpeechOutcome outcome) => outcome switch
    {
        TabletSpeechOutcome.Busy => Busy(),
        TabletSpeechOutcome.NoSession => new TabletSayResult(TabletSayCode.NotReady, 409, "NOT_READY", "电脑还没有开始本局。", Task.CompletedTask),
        TabletSpeechOutcome.NoModel => new TabletSayResult(TabletSayCode.NotReady, 409, "NOT_READY", "电脑还没有选好主持模型。", Task.CompletedTask),
        TabletSpeechOutcome.StaleSession => Stale(),
        _ => new TabletSayResult(TabletSayCode.NotReady, 409, "NOT_READY", "电脑还没有开始本局。", Task.CompletedTask),
    };

    /// <summary>
    /// 打断主持朗读。
    /// </summary>
    public bool Stop(string? sessionKey, out TabletSayCode failure)
    {
        if (!TryValidateSpeakerSession(sessionKey, out failure))
        {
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
        if (!TryValidateSpeakerTask(
                sessionKey,
                capturedIdentity,
                checkRoleExistsBeforeStaleness: true,
                out var identity,
                out _,
                out var validationFailure))
        {
            return validationFailure;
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

        bool IsCurrentSession(string? liveSessionId) => state.IsTaskIdentityCurrent(
            identity,
            sessionKey,
            liveSessionId,
            requireLiveSession: source is IAuthoritativeSessionSource);

        if (speech.IsBusy || !_speechQueue.IsEmpty)
        {
            var queuedReplay = EnqueueWork(
                () => speech.ReplayAsync(trimmedId, IsCurrentSession),
                cancellationToken);
            return new TabletSayResult(TabletSayCode.Accepted, 200, "OK", "已排队等待重播", queuedReplay);
        }

        var ack = await speech.ReplayAsync(trimmedId, IsCurrentSession).WaitAsync(cancellationToken);
        return ack.Outcome switch
        {
            TabletSpeechOutcome.Accepted => new TabletSayResult(TabletSayCode.Accepted, 200, "OK", "已开始重播", ack.Completion),
            TabletSpeechOutcome.StaleSession => Stale(),
            TabletSpeechOutcome.Busy => Busy(),
            _ => new TabletSayResult(TabletSayCode.NotReplayable, 404, "NOT_REPLAYABLE", "找不到可重播的主持消息。", Task.CompletedTask),
        };
    }

    private bool TryValidateSpeakerTask(
        [NotNullWhen(true)] string? sessionKey,
        TabletTaskIdentity? capturedIdentity,
        bool checkRoleExistsBeforeStaleness,
        [NotNullWhen(true)] out TabletTaskIdentity? identity,
        [NotNullWhen(true)] out TabletRole? role,
        [NotNullWhen(false)] out TabletSayResult? failure)
    {
        if (string.IsNullOrEmpty(sessionKey))
        {
            identity = null;
            role = null;
            failure = new TabletSayResult(TabletSayCode.NoSessionKey, 401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。", Task.CompletedTask);
            return false;
        }

        identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(sessionKey);
        var roleId = identity.RoleId;
        if (string.IsNullOrEmpty(roleId))
        {
            role = null;
            failure = NoRole();
            return false;
        }

        if (checkRoleExistsBeforeStaleness)
        {
            role = state.Roles.FirstOrDefault(r => string.Equals(r.RoleId, roleId, StringComparison.Ordinal));
            if (role is null)
            {
                failure = NoRole();
                return false;
            }

            if (!state.IsTaskIdentityCurrent(identity, sessionKey))
            {
                failure = Stale();
                return false;
            }
        }
        else
        {
            if (!state.IsTaskIdentityCurrent(identity, sessionKey))
            {
                role = null;
                failure = Stale();
                return false;
            }

            role = state.Roles.FirstOrDefault(r => string.Equals(r.RoleId, roleId, StringComparison.Ordinal));
            if (role is null)
            {
                failure = NoRole();
                return false;
            }
        }

        failure = null;
        return true;
    }

    private TabletSayResult EnqueueWithRateLimit(
        string sessionKey,
        TimeSpan minInterval,
        string tooFastMessage,
        Func<Task<TabletSpeechAck>> action,
        string acceptedMessage,
        CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow();
        lock (_gate)
        {
            if (_last.TryGetValue(sessionKey, out var prev) && now - prev < minInterval)
            {
                return new TabletSayResult(TabletSayCode.TooFast, 429, "TOO_FAST", tooFastMessage, Task.CompletedTask);
            }

            _last[sessionKey] = now;
        }

        var completion = EnqueueWork(action, cancellationToken);
        return new TabletSayResult(TabletSayCode.Accepted, 202, "ACCEPTED", acceptedMessage, completion);
    }

    private Task EnqueueWorkLocked(Func<Task<TabletSpeechAck>> action, CancellationToken cancellationToken)
    {
        var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _speechQueue.Enqueue(new QueuedSpeechWork(action, tcs, cancellationToken));
        if (_speechInFlight == 0)
        {
            _ = DrainSpeechQueueAsync();
        }

        return tcs.Task;
    }

    private Task EnqueueWork(Func<Task<TabletSpeechAck>> action, CancellationToken cancellationToken)
    {
        lock (_gate)
        {
            return EnqueueWorkLocked(action, cancellationToken);
        }
    }

    private async Task DrainSpeechQueueAsync()
    {
        await _speechQueueGate.WaitAsync().ConfigureAwait(false);
        try
        {
            while (_speechQueue.TryDequeue(out var work))
            {
                if (work.CancellationToken.IsCancellationRequested)
                {
                    work.Completion.TrySetCanceled(work.CancellationToken);
                    continue;
                }

                try
                {
                    // 主持人想加念常常超过一分钟，已经答应排队的话不能因为等久了就丢掉。
                    var giveUpAt = Environment.TickCount64 + (long)QueueWaitLimit.TotalMilliseconds;
                    TabletSpeechAck ack;
                    while (true)
                    {
                        while (speech.IsBusy && Environment.TickCount64 < giveUpAt)
                            await Task.Delay(50, work.CancellationToken).ConfigureAwait(false);
                        ack = await work.Submit().ConfigureAwait(false);
                        if (ack.Outcome != TabletSpeechOutcome.Busy || Environment.TickCount64 >= giveUpAt) break;
                        await Task.Delay(50, work.CancellationToken).ConfigureAwait(false);
                    }

                    if (ack.Completion is not null)
                    {
                        await ack.Completion.WaitAsync(work.CancellationToken).ConfigureAwait(false);
                    }

                    work.Completion.TrySetResult();
                }
                catch (OperationCanceledException ex)
                {
                    work.Completion.TrySetCanceled(ex.CancellationToken);
                }
                catch (Exception)
                {
                    // 单条队列语音异常隔离，避免阻塞后续排队发言。
                    work.Completion.TrySetResult();
                }
            }
        }
        finally
        {
            _speechQueueGate.Release();
            if (!_speechQueue.IsEmpty)
            {
                _ = DrainSpeechQueueAsync();
            }
        }
    }

    private async Task<TabletSayResult> ExecuteWithRateLimitAsync(
        string sessionKey,
        TimeSpan minInterval,
        string tooFastMessage,
        Func<Task<TabletSpeechAck>> action,
        Func<TabletSpeechAck, TabletSayResult> mapOutcome)
    {
        DateTimeOffset? previous = null;
        var now = time.GetUtcNow();
        lock (_gate)
        {
            if (_last.TryGetValue(sessionKey, out var prev))
            {
                if (now - prev < minInterval)
                {
                    return new TabletSayResult(TabletSayCode.TooFast, 429, "TOO_FAST", tooFastMessage, Task.CompletedTask);
                }

                previous = prev;
            }

            _last[sessionKey] = now;
        }

        TabletSpeechAck ack;
        try
        {
            ack = await action();
        }
        catch
        {
            RestoreRateLimit(sessionKey, previous);
            throw;
        }

        if (ack.Outcome is not (TabletSpeechOutcome.Accepted or TabletSpeechOutcome.Proposed or TabletSpeechOutcome.Posted))
        {
            RestoreRateLimit(sessionKey, previous);
        }

        return mapOutcome(ack);
    }

    private void RestoreRateLimit(string sessionKey, DateTimeOffset? previous)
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
