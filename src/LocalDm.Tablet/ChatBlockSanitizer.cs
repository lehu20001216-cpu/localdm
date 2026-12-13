using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public sealed record ChatBlockSanitizationContext
{
    public required ITabletContent Content { get; init; }
    public ScriptPackage? Package { get; init; }
    public Session? Session { get; init; }
    public bool IsPrivate { get; init; }
    public string? RoleId { get; init; }
    public Func<string, string, bool>? HasCardGrant { get; init; }
}

public sealed record CardAttachmentValidationResult(
    bool Ok,
    int HttpStatus,
    string Code,
    string Message,
    IReadOnlyList<ClueCardRef> Cards);

/// <summary>
/// 服务端富内容消息块权限裁决与元数据补齐器：
/// - 丢弃不存在/未就绪、未发放、公屏专属卡、私聊非当前角色的专属卡；
/// - 对合法卡补齐权威 label / hasBack 元数据；
/// - 阻止 action_card 流入私聊。
/// </summary>
public static class ChatBlockSanitizer
{
    public const int MaxPlayerAttachedCards = 3;

    private enum CardValidationStatus
    {
        Allowed,
        NotFoundOrUnavailable,
        Unreleased,
        ExclusiveForbidden,
    }

    public static CardAttachmentValidationResult ValidatePlayerAttachments(
        IReadOnlyList<string>? requestedCardIds,
        ChatBlockSanitizationContext context)
    {
        ArgumentNullException.ThrowIfNull(context);

        if (requestedCardIds is null || requestedCardIds.Count == 0)
        {
            return new CardAttachmentValidationResult(true, 200, "OK", string.Empty, []);
        }

        var normalized = new List<string>(requestedCardIds.Count);
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var raw in requestedCardIds)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                continue;
            }

            var trimmed = raw.Trim();
            if (seen.Add(trimmed))
            {
                normalized.Add(trimmed);
            }
        }

        if (normalized.Count == 0)
        {
            return new CardAttachmentValidationResult(true, 200, "OK", string.Empty, []);
        }

        if (normalized.Count > MaxPlayerAttachedCards)
        {
            return new CardAttachmentValidationResult(
                false,
                400,
                "TOO_MANY_CARDS",
                $"一次最多只能附带 {MaxPlayerAttachedCards} 张线索卡。",
                []);
        }

        var validatedCards = new List<ClueCardRef>(normalized.Count);
        foreach (var cardId in normalized)
        {
            var (status, card) = ValidateCard(cardId, context);
            if (status != CardValidationStatus.Allowed || card is null)
            {
                return status switch
                {
                    CardValidationStatus.NotFoundOrUnavailable => new CardAttachmentValidationResult(
                        false,
                        400,
                        "INVALID_CARD",
                        "引用的线索卡不存在或暂不可用。",
                        []),
                    CardValidationStatus.Unreleased => new CardAttachmentValidationResult(
                        false,
                        403,
                        "CARD_FORBIDDEN",
                        "这张线索卡尚未发放，不能引用。",
                        []),
                    _ => new CardAttachmentValidationResult(
                        false,
                        403,
                        "CARD_FORBIDDEN",
                        context.IsPrivate ? "你无权查看或引用这张专属线索卡。" : "公屏发言不能附带单人专属线索卡。",
                        []),
                };
            }

            validatedCards.Add(ToClueCardRef(card, side: null));
        }

        return new CardAttachmentValidationResult(
            true,
            200,
            "OK",
            string.Empty,
            validatedCards);
    }

    public static IReadOnlyList<ChatMessageBlock>? Sanitize(
        IReadOnlyList<ChatMessageBlock>? blocks,
        ChatBlockSanitizationContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (blocks is null || blocks.Count == 0)
        {
            return null;
        }

        var textBlocks = new List<TextChatBlock>();
        var cards = new List<ClueCardRef>();
        var seenCardIds = new HashSet<string>(StringComparer.Ordinal);
        var otherBlocks = new List<ChatMessageBlock>();
        var seenLinks = new HashSet<(string TargetType, string TargetId, int? Page)>();
        var seenAudioCues = new HashSet<string>(StringComparer.Ordinal);

        foreach (var block in blocks)
        {
            switch (block)
            {
                case TextChatBlock text when !string.IsNullOrWhiteSpace(text.Text):
                    textBlocks.Add(text);
                    break;

                case ClueCardChatBlock clueBlock:
                    foreach (var item in clueBlock.Cards)
                    {
                        var (status, catalogCard) = ValidateCard(item.CardId, context);
                        if (status != CardValidationStatus.Allowed || catalogCard is null)
                        {
                            continue;
                        }

                        if (!seenCardIds.Add(catalogCard.CardId))
                        {
                            continue;
                        }

                        var side = item.Side is "front" or "back" ? item.Side : null;
                        cards.Add(ToClueCardRef(catalogCard, side));
                    }
                    break;

                case EntityLinkChatBlock link:
                    if (TrySanitizeEntityLink(link, context, out var sanitizedLink)
                        && seenLinks.Add((sanitizedLink.TargetType, sanitizedLink.TargetId, sanitizedLink.Page)))
                    {
                        otherBlocks.Add(sanitizedLink);
                    }
                    break;

                case ActionCardChatBlock action when !context.IsPrivate:
                    otherBlocks.Add(action);
                    break;

                case AudioClipChatBlock audio when TrySanitizeAudioClip(audio, context, out var sanitizedAudio)
                    && seenAudioCues.Add(sanitizedAudio.CueId):
                    otherBlocks.Add(sanitizedAudio);
                    break;
            }
        }

        if (cards.Count == 0 && otherBlocks.Count == 0)
        {
            return null;
        }

        var result = new List<ChatMessageBlock>(textBlocks.Count + 1 + otherBlocks.Count);
        result.AddRange(textBlocks);
        if (cards.Count > 0)
        {
            result.Add(new ClueCardChatBlock { Cards = cards });
        }

        result.AddRange(otherBlocks);
        return result;
    }

    public static IReadOnlyList<ChatMessageBlock>? BuildMessageBlocks(
        string text,
        IReadOnlyList<ChatMessageBlock>? richBlocks,
        ChatBlockSanitizationContext context)
    {
        var sanitized = Sanitize(richBlocks, context);
        if (sanitized is null || sanitized.Count == 0)
        {
            return null;
        }

        var hasRich = sanitized.Any(static b => b is not TextChatBlock);
        if (!hasRich)
        {
            return null;
        }

        if (string.IsNullOrWhiteSpace(text) || sanitized[0] is TextChatBlock)
        {
            return sanitized;
        }

        var combined = new List<ChatMessageBlock>(sanitized.Count + 1)
        {
            new TextChatBlock { Text = text },
        };
        combined.AddRange(sanitized);
        return combined;
    }

    private static bool TrySanitizeAudioClip(
        AudioClipChatBlock audio,
        ChatBlockSanitizationContext context,
        out AudioClipChatBlock sanitized)
    {
        sanitized = null!;
        if (!context.IsPrivate
            || string.IsNullOrWhiteSpace(context.RoleId)
            || string.IsNullOrWhiteSpace(audio.CueId)
            || string.IsNullOrWhiteSpace(audio.Url)
            || !string.Equals(audio.TargetRoleId, context.RoleId, StringComparison.Ordinal))
        {
            return false;
        }

        if (context.Package is { } package && context.Session is { } session)
        {
            var phase = package.Phases.FirstOrDefault(p =>
                string.Equals(p.PhaseId, session.CurrentPhaseId, StringComparison.Ordinal));
            var cue = phase?.AudioCues?.FirstOrDefault(c =>
                string.Equals(c.CueId, audio.CueId, StringComparison.Ordinal));
            if (cue is null
                || !cue.IsPrivateCue
                || !string.Equals(cue.TargetRoleId, context.RoleId, StringComparison.Ordinal))
            {
                return false;
            }
        }

        sanitized = audio;
        return true;
    }

    private static (CardValidationStatus Status, TabletCatalogItem? Card) ValidateCard(
        string cardId,
        ChatBlockSanitizationContext context)
    {
        if (string.IsNullOrWhiteSpace(cardId))
        {
            return (CardValidationStatus.NotFoundOrUnavailable, null);
        }

        var card = context.Content.Cards.FirstOrDefault(item =>
            string.Equals(item.CardId, cardId, StringComparison.Ordinal));
        if (card is null || !card.IsAvailable)
        {
            return (CardValidationStatus.NotFoundOrUnavailable, null);
        }

        if (context.Session is not null)
        {
            var released = context.Session.ReleasedMaterialIds;
            var isReleased = released.Contains(card.GroupName, StringComparer.Ordinal)
                || released.Contains(card.CardId, StringComparer.Ordinal);
            if (!isReleased)
            {
                return (CardValidationStatus.Unreleased, card);
            }
        }

        // The tablet intentionally allows browsing every card. Sharing or narrating it is a
        // different decision: an unrestricted image endpoint is not permission to broadcast.
        var metadata = context.Package?.Tablet?.Cards.GetValueOrDefault(card.CardId);
        var requiresGrant = context.Content.RequiresCardGrant(card.CardId) || metadata?.RequiresGrant == true;
        var recipient = context.Content.GetCardRecipientRoleId(card.CardId) ?? metadata?.RecipientRoleId;

        if (!context.IsPrivate)
        {
            if (requiresGrant || !string.IsNullOrEmpty(recipient))
            {
                return (CardValidationStatus.ExclusiveForbidden, card);
            }

            return (CardValidationStatus.Allowed, card);
        }

        if (string.IsNullOrEmpty(context.RoleId))
        {
            return (CardValidationStatus.ExclusiveForbidden, card);
        }

        if (!string.IsNullOrEmpty(recipient))
        {
            if (!string.Equals(recipient, context.RoleId, StringComparison.Ordinal))
            {
                return (CardValidationStatus.ExclusiveForbidden, card);
            }
        }
        else if (requiresGrant && !(context.HasCardGrant?.Invoke(card.CardId, context.RoleId) ?? false))
        {
            return (CardValidationStatus.ExclusiveForbidden, card);
        }

        return (CardValidationStatus.Allowed, card);
    }

    private static bool TrySanitizeEntityLink(
        EntityLinkChatBlock link,
        ChatBlockSanitizationContext context,
        out EntityLinkChatBlock sanitized)
    {
        sanitized = null!;
        switch (link.TargetType)
        {
            case "card":
            {
                var (status, card) = ValidateCard(link.TargetId, context);
                if (status != CardValidationStatus.Allowed || card is null)
                {
                    return false;
                }

                sanitized = link with
                {
                    Label = AuthoritativeLabel(card),
                };
                return true;
            }

            case "role_page":
            {
                if (link.Page is <= 0)
                {
                    return false;
                }

                if (!context.Content.Roles.Any(r => string.Equals(r.RoleId, link.TargetId, StringComparison.Ordinal)))
                {
                    return false;
                }

                if (context.IsPrivate && !string.Equals(link.TargetId, context.RoleId, StringComparison.Ordinal))
                {
                    return false;
                }

                if (link.Page is int page
                    && context.Content.RoleBooks.TryGetValue(link.TargetId, out var book)
                    && book.SourcePageAssetIds.Count > 0
                    && page > book.SourcePageAssetIds.Count)
                {
                    return false;
                }

                sanitized = link;
                return true;
            }

            case "manual_page":
            {
                if (link.Page is <= 0)
                {
                    return false;
                }

                if (link.Page is int page
                    && context.Content.PublicHandbookPageCount > 0
                    && page > context.Content.PublicHandbookPageCount)
                {
                    return false;
                }

                sanitized = link;
                return true;
            }

            default:
                return false;
        }
    }

    private static ClueCardRef ToClueCardRef(TabletCatalogItem card, string? side) => new()
    {
        CardId = card.CardId,
        Label = AuthoritativeLabel(card),
        Side = side,
        HasBack = card.HasBack,
    };

    private static string AuthoritativeLabel(TabletCatalogItem card) =>
        string.IsNullOrWhiteSpace(card.Label) ? card.DisplayName : card.Label;
}

/// <summary>从冻结包清单直接提供只读目录与权限元数据的轻量回退实现（无需本地资产文件）。</summary>
public sealed class ManifestMetadataTabletContent : ITabletContent
{
    private static readonly IReadOnlyDictionary<string, RoleBookText> EmptyBooks =
        new Dictionary<string, RoleBookText>(StringComparer.Ordinal);

    private readonly TabletManifest _manifest;

    public ManifestMetadataTabletContent(ScriptPackage package)
    {
        ArgumentNullException.ThrowIfNull(package);
        StoryTitle = package.Title;
        Roles = package.Roles.Select(role => new TabletRole(role.RoleId, role.RoleId)).ToArray();
        _manifest = package.Tablet ?? TabletManifest.Empty;
        Cards = TabletQueries.BuildCatalog(_manifest);
    }

    public string StoryTitle { get; }
    public IReadOnlyList<TabletRole> Roles { get; }
    public IReadOnlyList<TabletCatalogItem> Cards { get; }
    public IReadOnlyDictionary<string, RoleBookText> RoleBooks => EmptyBooks;
    public int PublicHandbookPageCount => _manifest.PublicHandbookPageAssetIds.Count;
    public int HandbookPageCount => PublicHandbookPageCount;
    public int TruthPageCount => _manifest.TruthPageAssetIds.Count;

    public string? GetCardRecipientRoleId(string cardId) =>
        _manifest.Cards.TryGetValue(cardId, out var card) ? card.RecipientRoleId : null;

    public bool TryGetCardImage(
        string cardId,
        TabletCardSide side,
        out byte[] bytes,
        out string contentType,
        out TabletQueryFailure failure)
    {
        bytes = [];
        contentType = "application/octet-stream";
        failure = TabletQueryFailure.NotFound;
        return false;
    }

    public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
    {
        bytes = [];
        contentType = "application/octet-stream";
        return false;
    }
}
