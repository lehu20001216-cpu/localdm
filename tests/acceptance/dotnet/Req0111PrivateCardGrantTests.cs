using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using LocalDm.Tests;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0111（S2-14）：ChatBlockSanitizer 在判断私聊发卡权限时，必须以运行时
// context.Content.RequiresCardGrant(card.CardId) 为权威，不得短路或上静态 metadata.RequiresGrant == true。
public sealed class Req0111PrivateCardGrantTests
{
    [Fact]
    public void REQ0111_PrivateChat_AllowsCardWhenRuntimeRequiresCardGrantIsFalse()
    {
        const string cardId = "card-grant-meta";
        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = "fp-s214",
            Groups = new Dictionary<string, TabletGroupPreparationState>
            {
                ["线索组"] = new() { GroupName = "线索组", Readiness = TabletGroupReadiness.Ready },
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
            },
            Cards = new Dictionary<string, TabletCard>
            {
                [cardId] = new()
                {
                    CardId = cardId,
                    DisplayName = "测试线索卡",
                    GroupName = "线索组",
                    SourceOrder = 1,
                    FrontAssetId = "a-1",
                    RequiresGrant = true,
                    RecipientRoleId = null,
                    PreparationState = TabletCardPreparationState.Ready,
                },
            },
        };

        var package = SyntheticPackage.Create() with { Tablet = manifest };
        var content = new StubTabletContent(
            cards: TabletQueries.BuildCatalog(manifest),
            requiresGrant: _ => false);

        var result = ChatBlockSanitizer.ValidatePlayerAttachments(
            [cardId],
            new ChatBlockSanitizationContext
            {
                Content = content,
                Package = package,
                Session = null,
                IsPrivate = true,
                RoleId = "role-a",
                HasCardGrant = (_, _) => false,
            });

        Assert.True(result.Ok, $"运行时 RequiresCardGrant 为 false 时私聊应放行，实际返回：{result.HttpStatus} {result.Code} {result.Message}");
        Assert.Single(result.Cards, c => c.CardId == cardId);
    }

    private sealed class StubTabletContent(
        IReadOnlyList<TabletCatalogItem> cards,
        Func<string, bool> requiresGrant) : ITabletContent
    {
        public string StoryTitle => "测试剧本";
        public string? GameId => "game-s214";
        public IReadOnlyList<TabletRole> Roles => [new TabletRole("role-a", "甲")];
        public IReadOnlyList<TabletCatalogItem> Cards => cards;
        public bool RequiresCardGrant(string cardId) => requiresGrant(cardId);
        public string? GetCardRecipientRoleId(string cardId) => null;
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks => new Dictionary<string, RoleBookText>();

        public bool TryGetCardImage(
            string cardId,
            TabletCardSide side,
            out byte[] bytes,
            out string contentType,
            out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = string.Empty;
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = string.Empty;
            return false;
        }
    }
}
