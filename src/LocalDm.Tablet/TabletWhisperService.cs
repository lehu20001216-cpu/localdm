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

/// <summary>校验设备与角色身份，按角色读取/写入私聊，不经过公屏发言忙碌闸。</summary>
public sealed class TabletWhisperService(
    TabletSpikeState state,
    ITabletWhisper whisper,
    TabletEventStream events,
    IPublicFeedSource? source = null)
{
    public const int MaxLength = 300;

    public async Task<TabletWhisperResult> ReadAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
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
            var messages = await whisper.ReadAsync(identity.SessionId, identity.RoleId, cancellationToken);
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

    public async Task<TabletWhisperResult> ReplyAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        string? text,
        IReadOnlyList<string>? attachedCardIds,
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
            return new TabletWhisperResult(400, "TOO_LONG", "单条最多 300 字。", []);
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

        try
        {
            var reply = attachment.Cards.Count > 0
                ? await whisper.ReplyAsync(
                    identity.SessionId,
                    identity.RoleId,
                    trimmed,
                    attachment.Cards,
                    append => state.TryCommitWhisperAsync(identity, deviceKey, append, cancellationToken),
                    cancellationToken)
                : await whisper.ReplyAsync(
                    identity.SessionId,
                    identity.RoleId,
                    trimmed,
                    append => state.TryCommitWhisperAsync(identity, deviceKey, append, cancellationToken),
                    cancellationToken);
            if (reply is null || !state.IsTaskIdentityCurrent(identity, deviceKey)) return Stale();

            events.PublishWhisper(deviceKey, identity, reply);
            return new TabletWhisperResult(200, "OK", "已发送私聊", [], reply);
        }
        catch (DomainRuleException ex)
        {
            return Failure(ex);
        }
    }

    private static TabletWhisperResult Failure(DomainRuleException exception) => new(
        exception.Code == DomainErrorCode.STORAGE_FAILED ? 500 : 409,
        exception.Code.ToString(),
        exception.PublicReason,
        []);

    private static TabletWhisperResult Stale() => new(409, "STALE_SESSION", "对局或角色已变化，请重新同步后再私聊。", []);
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
