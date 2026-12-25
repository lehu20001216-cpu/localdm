using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public sealed record TabletWhisperResult(
    int HttpStatus,
    string Code,
    string Message,
    IReadOnlyList<PrivateMessage> Messages,
    PrivateMessage? Reply = null)
{
    public bool Ok => HttpStatus is >= 200 and < 300;
}

public sealed record TabletShareCardWhisperResult(
    int HttpStatus,
    string Code,
    string Message,
    PrivateMessage? TargetMessage = null,
    PrivateMessage? SenderMessage = null)
{
    public bool Ok => HttpStatus is >= 200 and < 300;
}

/// <summary>校验设备与角色身份，按角色读取/写入私聊，不经过公屏发言忙碌闸。</summary>
public sealed class TabletWhisperService(
    TabletSpikeState state,
    ITabletWhisper whisper,
    TabletEventStream events,
    IPublicFeedSource? source = null)
{
    public const int MaxLength = TabletSpeechService.MaxLength;

    public Task<TabletWhisperResult> ReadAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        CancellationToken cancellationToken) =>
        ReadAsync(deviceKey, capturedIdentity, afterSeq: null, cancellationToken);

    public async Task<PrivateMessageTail?> TryGetTailAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(deviceKey)) return null;
        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(deviceKey);
        if (identity.RoleId is null || !state.Roles.Any(role => string.Equals(role.RoleId, identity.RoleId, StringComparison.Ordinal)))
            return null;
        if (!state.IsTaskIdentityCurrent(identity, deviceKey)) return null;

        try
        {
            var tail = await whisper.TryGetTailAsync(identity.SessionId, identity.RoleId, cancellationToken);
            if (!state.IsTaskIdentityCurrent(identity, deviceKey)) return null;
            return tail;
        }
        catch (DomainRuleException)
        {
            return null;
        }
    }

    public async Task<TabletWhisperResult> ReadAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        long? afterSeq,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(deviceKey))
            return new TabletWhisperResult(401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。", []);
        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(deviceKey);
        if (identity.RoleId is null || !state.Roles.Any(role => string.Equals(role.RoleId, identity.RoleId, StringComparison.Ordinal)))
            return new TabletWhisperResult(403, "NO_ROLE", "请先认领角色。", []);
        if (!state.IsTaskIdentityCurrent(identity, deviceKey)) return Stale();

        try
        {
            var messages = afterSeq is > 0
                ? await whisper.ReadAfterAsync(identity.SessionId, identity.RoleId, afterSeq.Value, cancellationToken)
                : await whisper.ReadAsync(identity.SessionId, identity.RoleId, cancellationToken);
            if (!state.IsTaskIdentityCurrent(identity, deviceKey))
            {
                return Stale();
            }

            return new TabletWhisperResult(200, "OK", "已同步私聊", messages);
        }
        catch (DomainRuleException ex)
        {
            return Failure(ex);
        }
    }

    public Task<TabletWhisperResult> ReplyAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        string? text,
        CancellationToken cancellationToken) =>
        ReplyAsync(deviceKey, capturedIdentity, text, attachedCardIds: null, cancellationToken);

    public Task<TabletWhisperResult> ReplyAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        string? text,
        IReadOnlyList<string>? attachedCardIds,
        CancellationToken cancellationToken) =>
        ReplyAsync(deviceKey, capturedIdentity, text, attachedCardIds, requestId: null, cancellationToken);

    public async Task<TabletWhisperResult> ReplyAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        string? text,
        IReadOnlyList<string>? attachedCardIds,
        string? requestId,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(deviceKey))
            return new TabletWhisperResult(401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。", []);
        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(deviceKey);
        if (identity.RoleId is null || !state.Roles.Any(role => string.Equals(role.RoleId, identity.RoleId, StringComparison.Ordinal)))
            return new TabletWhisperResult(403, "NO_ROLE", "请先认领角色。", []);
        if (!state.IsTaskIdentityCurrent(identity, deviceKey)) return Stale();

        var trimmed = text?.Trim();
        if (string.IsNullOrEmpty(trimmed))
        {
            return new TabletWhisperResult(400, "EMPTY", "说点什么再发送。", []);
        }

        if (trimmed.Length > MaxLength)
        {
            return new TabletWhisperResult(400, "TOO_LONG", $"单条最多 {MaxLength} 字。", []);
        }

        var (package, session) = (source as ISessionSnapshotReader)?.ReadCurrentSessionSnapshot() ?? (null, null);
        var attachment = ChatBlockSanitizer.ValidatePlayerAttachments(
            attachedCardIds,
            new ChatBlockSanitizationContext
            {
                Content = state.Content,
                Package = package,
                Session = session,
                IsPrivate = true,
                RoleId = identity.RoleId,
                HasCardGrant = state.HasCardGrant,
            });
        if (!attachment.Ok)
        {
            return new TabletWhisperResult(attachment.HttpStatus, attachment.Code, attachment.Message, []);
        }

        var trimmedRequestId = string.IsNullOrWhiteSpace(requestId) ? null : requestId.Trim();
        if (trimmedRequestId is { Length: > 64 })
        {
            trimmedRequestId = trimmedRequestId[..64];
        }

        Action<string>? onStream = trimmedRequestId is null
            ? null
            : preview => events.PublishWhisperStream(deviceKey, identity, trimmedRequestId, preview, done: false);

        try
        {
            var cards = attachment.Cards.Count > 0 ? attachment.Cards : null;
            var reply = onStream is not null
                ? await whisper.ReplyAsync(
                    identity.SessionId,
                    identity.RoleId,
                    trimmed,
                    cards,
                    append => state.TryCommitWhisperAsync(identity, deviceKey, append, cancellationToken),
                    onStream,
                    cancellationToken)
                : cards is not null
                    ? await whisper.ReplyAsync(
                        identity.SessionId,
                        identity.RoleId,
                        trimmed,
                        cards,
                        append => state.TryCommitWhisperAsync(identity, deviceKey, append, cancellationToken),
                        cancellationToken)
                    : await whisper.ReplyAsync(
                        identity.SessionId,
                        identity.RoleId,
                        trimmed,
                        append => state.TryCommitWhisperAsync(identity, deviceKey, append, cancellationToken),
                        cancellationToken);

            if (reply is null || !state.IsTaskIdentityCurrent(identity, deviceKey))
            {
                if (trimmedRequestId is not null)
                {
                    events.PublishWhisperStream(deviceKey, identity, trimmedRequestId, string.Empty, done: true);
                }

                return Stale();
            }

            if (trimmedRequestId is not null)
            {
                events.PublishWhisperStream(deviceKey, identity, trimmedRequestId, reply.Content, done: true);
            }

            events.PublishWhisper(deviceKey, identity, reply);
            return new TabletWhisperResult(200, "OK", "已发送私聊", [], reply);
        }
        catch (DomainRuleException ex)
        {
            if (trimmedRequestId is not null)
            {
                events.PublishWhisperStream(deviceKey, identity, trimmedRequestId, string.Empty, done: true);
            }

            return Failure(ex);
        }
        catch
        {
            if (trimmedRequestId is not null)
            {
                events.PublishWhisperStream(deviceKey, identity, trimmedRequestId, string.Empty, done: true);
            }

            throw;
        }
    }

    public async Task<TabletShareCardWhisperResult> ShareCardAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        string? targetRoleId,
        string? cardId,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(deviceKey))
            return new TabletShareCardWhisperResult(401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。");
        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(deviceKey);
        var senderRole = identity.RoleId is null
            ? null
            : state.Roles.FirstOrDefault(role => string.Equals(role.RoleId, identity.RoleId, StringComparison.Ordinal));
        if (senderRole is null || identity.RoleId is null)
            return new TabletShareCardWhisperResult(403, "NO_ROLE", "请先认领角色。");
        if (!state.IsTaskIdentityCurrent(identity, deviceKey)) return ShareStale();

        var trimmedTargetRoleId = targetRoleId?.Trim();
        if (string.IsNullOrEmpty(trimmedTargetRoleId))
        {
            return new TabletShareCardWhisperResult(400, "INVALID_TARGET", "请选择要出示线索的目标角色。");
        }

        if (string.Equals(trimmedTargetRoleId, identity.RoleId, StringComparison.Ordinal))
        {
            return new TabletShareCardWhisperResult(400, "SELF_TARGET", "不能把线索卡私聊出示给自己。");
        }

        var targetRole = state.Roles.FirstOrDefault(role => string.Equals(role.RoleId, trimmedTargetRoleId, StringComparison.Ordinal));
        if (targetRole is null)
        {
            return new TabletShareCardWhisperResult(400, "INVALID_TARGET", "目标角色不存在。");
        }

        var trimmedCardId = cardId?.Trim();
        if (string.IsNullOrEmpty(trimmedCardId))
        {
            return new TabletShareCardWhisperResult(400, "EMPTY_CARD", "请选择要出示的线索卡。");
        }

        var (package, session) = (source as ISessionSnapshotReader)?.ReadCurrentSessionSnapshot() ?? (null, null);
        var attachment = ChatBlockSanitizer.ValidatePlayerAttachments(
            [trimmedCardId],
            new ChatBlockSanitizationContext
            {
                Content = state.Content,
                Package = package,
                Session = session,
                IsPrivate = true,
                RoleId = identity.RoleId,
                HasCardGrant = state.HasCardGrant,
            });
        if (!attachment.Ok || attachment.Cards.Count == 0)
        {
            return new TabletShareCardWhisperResult(attachment.HttpStatus, attachment.Code, attachment.Message);
        }

        var verifiedCard = attachment.Cards[0];
        var senderRoleName = string.IsNullOrWhiteSpace(senderRole.DisplayName) ? senderRole.RoleId : senderRole.DisplayName.Trim();
        var targetRoleName = string.IsNullOrWhiteSpace(targetRole.DisplayName) ? targetRole.RoleId : targetRole.DisplayName.Trim();

        try
        {
            var shared = await whisper.ShareCardAsync(
                identity.SessionId,
                identity.RoleId,
                senderRoleName,
                trimmedTargetRoleId,
                targetRoleName,
                verifiedCard,
                append => state.TryCommitShareCardWhisperAsync(identity, deviceKey, append, cancellationToken),
                cancellationToken);

            if (shared is null || !state.IsTaskIdentityCurrent(identity, deviceKey))
            {
                return ShareStale();
            }

            var pusher = new TabletPrivateWhisperPusher(state, events);
            pusher.Publish(identity.SessionId, trimmedTargetRoleId, shared.TargetMessage);
            if (shared.SenderMessage is not null)
            {
                pusher.Publish(identity.SessionId, identity.RoleId, shared.SenderMessage);
            }

            return new TabletShareCardWhisperResult(
                200,
                "OK",
                $"已通过私聊发给 {targetRoleName}",
                shared.TargetMessage,
                shared.SenderMessage);
        }
        catch (DomainRuleException ex)
        {
            return new TabletShareCardWhisperResult(
                ex.Code == DomainErrorCode.STORAGE_FAILED ? 500 : 409,
                ex.Code.ToString(),
                ex.PublicReason);
        }
    }

    private static TabletWhisperResult Failure(DomainRuleException exception) => new(
        exception.Code == DomainErrorCode.STORAGE_FAILED ? 500 : 409,
        exception.Code.ToString(),
        exception.PublicReason,
        []);

    private static TabletWhisperResult Stale() => new(409, "STALE_SESSION", "对局或角色已变化，请重新同步后再私聊。", []);

    private static TabletShareCardWhisperResult ShareStale() => new(409, "STALE_SESSION", "对局或角色已变化，请重新同步后再私聊。");
}

internal sealed class NoTabletWhisper : ITabletWhisper
{
    public Task<IReadOnlyList<PrivateMessage>> ReadAsync(string sessionId, string roleId, CancellationToken cancellationToken) =>
        Task.FromException<IReadOnlyList<PrivateMessage>>(new DomainRuleException(DomainErrorCode.NOT_READY, "电脑还没有准备好私聊。"));

    public Task<PrivateMessage?> ReplyAsync(
        string sessionId,
        string roleId,
        string text,
        ConditionalWhisperCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        Task.FromException<PrivateMessage?>(new DomainRuleException(DomainErrorCode.NOT_READY, "电脑还没有准备好私聊。"));
}
