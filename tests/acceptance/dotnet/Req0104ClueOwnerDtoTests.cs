using LocalDm.Core.Tablet;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0104（D2）：专属线索归属字段必须在 TabletCatalogItem 与 BuildCatalog 投影中透传。
// 带 RecipientRoleId 的卡保留该字段，无归属的卡保持 null。
public sealed class Req0104ClueOwnerDtoTests
{
    [Fact]
    public void REQ0104_TabletCatalogItem_ExposesAndPreservesRecipientRoleId()
    {
        var prop = typeof(TabletCatalogItem).GetProperty("RecipientRoleId");
        Assert.NotNull(prop);

        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = "fp-d2",
            Groups = new Dictionary<string, TabletGroupPreparationState>
            {
                ["线索A"] = new() { GroupName = "线索A", Readiness = TabletGroupReadiness.Ready },
            },
            Assets = new Dictionary<string, TabletAsset>
            {
                ["a-1"] = new()
                {
                    AssetId = "a-1",
                    RelativePath = "a1.png",
                    ContentHash = new string('1', 64),
                    Kind = TabletAssetKind.CardFront,
                    SourceFileId = "f1",
                    SourcePageNumber = 1,
                    PixelWidth = 100,
                    PixelHeight = 100,
                },
                ["a-2"] = new()
                {
                    AssetId = "a-2",
                    RelativePath = "a2.png",
                    ContentHash = new string('2', 64),
                    Kind = TabletAssetKind.CardFront,
                    SourceFileId = "f1",
                    SourcePageNumber = 2,
                    PixelWidth = 100,
                    PixelHeight = 100,
                },
            },
            Cards = new Dictionary<string, TabletCard>
            {
                ["card-owned"] = new()
                {
                    CardId = "card-owned",
                    DisplayName = "专属信件",
                    GroupName = "线索A",
                    SourceOrder = 1,
                    FrontAssetId = "a-1",
                    RecipientRoleId = "role-alpha",
                    PreparationState = TabletCardPreparationState.Ready,
                },
                ["card-public"] = new()
                {
                    CardId = "card-public",
                    DisplayName = "公共纸条",
                    GroupName = "线索A",
                    SourceOrder = 2,
                    FrontAssetId = "a-2",
                    RecipientRoleId = null,
                    PreparationState = TabletCardPreparationState.Ready,
                },
            },
        };

        var catalog = TabletQueries.BuildCatalog(manifest);
        var owned = Assert.Single(catalog, c => c.CardId == "card-owned");
        var pub = Assert.Single(catalog, c => c.CardId == "card-public");

        Assert.Equal("role-alpha", prop!.GetValue(owned) as string);
        Assert.Null(prop.GetValue(pub));
    }
}
