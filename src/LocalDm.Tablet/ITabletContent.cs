using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

/// <summary>
/// 平板页面的内容来源。
///
/// 合成探针与真实剧本包都走这一个口子：网页只认角色、卡目录、角色本与图片，
/// 不关心背后是合成数据还是冻结包。
/// </summary>
public interface ITabletContent
{
    /// <summary>剧本名，显示在阅读器顶部。</summary>
    string StoryTitle { get; }
    string? StoryId => null;
    string? GameId => null;

    /// <summary>仅当组织者确认可公开时才返回的剧本简介；未确认时始终为 null。</summary>
    string? PublicSynopsis => null;

    TabletStoryState StoryState => TabletStoryState.Ready;

    /// <summary>本局可以认领的角色。</summary>
    IReadOnlyList<TabletRole> Roles { get; }

    /// <summary>卡目录：按名称列出全部卡，带分组与编号。</summary>
    IReadOnlyList<TabletCatalogItem> Cards { get; }

    /// <summary>清洗并按游戏流程重排后的线索分组元数据；默认为空。</summary>
    IReadOnlyList<OrganizedClueGroup> ClueGroups => [];

    /// <summary>指定角色的停读点与连续阅读阶段划分；默认为空。</summary>
    IReadOnlyList<RoleReadingStage> ReadingStagesFor(string roleId) => [];

    bool RequiresCardGrant(string cardId) => false;

    string? GetCardRecipientRoleId(string cardId) => null;

    /// <summary>每个角色的阅读材料（只给本人）。</summary>
    IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; }

    /// <summary>
    /// 取一张卡的图片字节。
    ///
    /// 取不到就返回 false，并给出失败原因：「这一组暂停分发」和「没有这张卡」
    /// 是两回事 —— 前者是 409（换组别的卡），后者是 404。
    /// 不拿别的图顶替，也不返回整页图。
    /// </summary>
    bool TryGetCardImage(
        string cardId,
        TabletCardSide side,
        out byte[] bytes,
        out string contentType,
        out TabletQueryFailure failure);

    /// <summary>
    /// 取角色本的原稿页图片（只给本人）。<paramref name="pageNumber"/> 是该角色的逻辑页序，
    /// 从 1 开始；它不代表来源文件内部的 PDF 页号。
    /// </summary>
    bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType);

    /// <summary>异步取角色本的原稿页图片（只给本人），避免阻塞请求线程。</summary>
    ValueTask<(bool Found, byte[] Bytes, string ContentType)> TryGetRoleSourcePageAsync(
        string roleId,
        int pageNumber,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return TryGetRoleSourcePage(roleId, pageNumber, out var bytes, out var contentType)
            ? ValueTask.FromResult((true, bytes, contentType))
            : ValueTask.FromResult<(bool, byte[], string)>((false, [], "application/octet-stream"));
    }

    /// <summary>经审核可公开的组织者流程页数；没有公共流程页时为 0，页签不出现。</summary>
    int HandbookPageCount => 0;

    /// <summary>经审核可公开的组织者流程页数（与 <see cref="HandbookPageCount"/> 同义）。</summary>
    int PublicHandbookPageCount => HandbookPageCount;

    /// <summary>官方勘误文本：追加在平板「组织者手册」页签末尾，所有平板随时可查看。</summary>
    IReadOnlyList<ErrataDocument> HandbookErrata => [];

    /// <summary>真相/复盘原稿页数。</summary>
    int TruthPageCount => 0;

    /// <summary>平板缩图缓存目录；null 表示不落盘缓存。</summary>
    string? TabletSizedCacheDirectory => null;

    /// <summary>已在本进程核验且原文件未变动时，返回线索卡原图内容哈希（供缩图热缓存与 HEAD 直查）。</summary>
    bool TryGetVerifiedCardAssetHash(string cardId, TabletCardSide side, out string contentHash)
    {
        contentHash = string.Empty;
        return false;
    }

    /// <summary>已在本进程核验且原文件未变动时，返回角色本原稿页哈希。</summary>
    bool TryGetVerifiedRoleSourcePageHash(string roleId, int pageNumber, out string contentHash)
    {
        contentHash = string.Empty;
        return false;
    }

    /// <summary>已在本进程核验且原文件未变动时，返回组织者手册页哈希。</summary>
    bool TryGetVerifiedHandbookPageHash(int pageNumber, out string contentHash)
    {
        contentHash = string.Empty;
        return false;
    }

    /// <summary>已在本进程核验且原文件未变动时，返回真相复盘页哈希。</summary>
    bool TryGetVerifiedTruthPageHash(int pageNumber, out string contentHash)
    {
        contentHash = string.Empty;
        return false;
    }

    /// <summary>已在本进程核验且原文件未变动时，返回角色公开人物图哈希。</summary>
    bool TryGetVerifiedPublicRoleImageHash(string roleId, out string contentHash)
    {
        contentHash = string.Empty;
        return false;
    }

    /// <summary>取经审核可公开的组织者流程页（1 起）。调用方负责设备认证及当前会话隔离。</summary>
    bool TryGetHandbookPage(int pageNumber, out byte[] bytes, out string contentType)
    {
        bytes = [];
        contentType = "application/octet-stream";
        return false;
    }

    /// <summary>取真相/复盘原稿页（1 起）。调用方负责设备认证及当前会话隔离，不要求认领或揭秘。</summary>
    bool TryGetTruthPage(int pageNumber, out byte[] bytes, out string contentType)
    {
        bytes = [];
        contentType = "application/octet-stream";
        return false;
    }

    /// <summary>
    /// 该角色可离线下载的阅读资源（角色本、手册、真相原稿页）。只给这个角色自己的已可访问页，
    /// 别的角色的角色本一条都不能出现；角色本内标成真相的页在揭秘前同样不列。
    /// 默认空：合成探针不参与离线清单。
    /// </summary>
    IReadOnlyList<TabletReaderManifestItem> GetReaderManifestItems(
        string roleId,
        int? maxRoleSourcePage = null,
        bool includeRoleTruthPages = false) => [];

    /// <summary>线索卡图片的原件哈希（不读取、不缩放），供离线清单算版本；不知道时返回 false。</summary>
    bool TryGetCardContentHash(string cardId, TabletCardSide side, out string contentHash)
    {
        contentHash = string.Empty;
        return false;
    }
}

/// <summary>合成探针的内容来源：全部是本地生成的假数据，不读任何真实剧本。</summary>
public sealed class SpikeTabletContent : ITabletContent
{
    private readonly TabletSpikeData _data;

    public SpikeTabletContent(TabletSpikeData data) => _data = data;

    public string StoryTitle => _data.StoryTitle;

    public IReadOnlyList<TabletRole> Roles => _data.Roles;

    public IReadOnlyList<TabletCatalogItem> Cards => _data.Cards
        .Select(card => new TabletCatalogItem
        {
            CardId = card.CardId,
            DisplayName = card.DisplayName,
            Label = card.DisplayName,
            GroupName = card.GroupName,
            SourceOrder = card.SourceOrder,
            IsAvailable = true,
        })
        .ToArray();

    public IReadOnlyDictionary<string, RoleBookText> RoleBooks => _data.RoleBooks;

    public int HandbookPageCount => _data.HandbookPageCount;

    public bool TryGetHandbookPage(int pageNumber, out byte[] bytes, out string contentType) =>
        TryReadSyntheticPage(pageNumber >= 1 && pageNumber <= HandbookPageCount ? $"handbook-{pageNumber}.png" : null, out bytes, out contentType);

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

        if (side != TabletCardSide.Front)
        {
            failure = TabletQueryFailure.NoBackSide;
            return false;
        }

        if (!_data.Cards.Any(c => c.CardId == cardId))
        {
            return false;
        }

        var path = Path.Combine(_data.AssetRoot, cardId + ".png");
        if (!File.Exists(path))
        {
            failure = TabletQueryFailure.AssetMissing;
            return false;
        }

        bytes = File.ReadAllBytes(path);
        contentType = "image/png";
        failure = TabletQueryFailure.None;
        return true;
    }

    public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
    {
        return TryReadSyntheticPage($"{roleId}-source-{pageNumber}.png", out bytes, out contentType);
    }

    private bool TryReadSyntheticPage(string? fileName, out byte[] bytes, out string contentType)
    {
        bytes = [];
        contentType = "application/octet-stream";

        var path = fileName is null ? null : Path.Combine(_data.AssetRoot, fileName);
        if (path is null || !File.Exists(path))
        {
            return false;
        }

        bytes = File.ReadAllBytes(path);
        contentType = "image/png";
        return true;
    }
}
