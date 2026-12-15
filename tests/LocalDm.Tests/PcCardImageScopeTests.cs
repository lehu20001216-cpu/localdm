using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;

namespace LocalDm.Tests;

/// <summary>
/// PC 卡面授权边界：可私发与公屏已公开是两套作用域，token 只由 cardId 决定。
/// 取不到就是 404（前端退回无图形态），不允许拿别的卡顶替，也不允许把私发卡当公开图发出去。
/// </summary>
public sealed class PcCardImageScopeTests
{
    private static PrivateClueOption Option(string cardId, string groupName = "现场照片") =>
        new(cardId, cardId, groupName, null);

    private static byte[] Image(string text) => System.Text.Encoding.UTF8.GetBytes(text);

    [Fact]
    public void Card_token_depends_only_on_the_card_id()
    {
        var first = PcShellCommandRouter.CardToken("clue-1");
        var second = PcShellCommandRouter.CardToken("clue-1");
        Assert.Equal(first, second);
        Assert.Equal(64, first.Length);
        Assert.Equal(first.ToLowerInvariant(), first);
        Assert.NotEqual(first, PcShellCommandRouter.CardToken("clue-2"));
        // 标签/分组换了也还是同一张卡，token 不跟着变。
        Assert.Equal(first, PcShellCommandRouter.CardToken("clue-1".Trim()));
    }

    [Fact]
    public void Private_scope_resolves_only_its_own_cards()
    {
        var scope = new[] { Option("clue-1"), Option("clue-2") };
        var loaded = new List<string>();
        byte[] Load(string cardId)
        {
            loaded.Add(cardId);
            return Image("face-" + cardId);
        }

        var hit = PcShellCommandRouter.ResolveCardImage(scope, Load, PcShellCommandRouter.CardToken("clue-2"));
        Assert.Equal("face-clue-2", System.Text.Encoding.UTF8.GetString(hit!));
        Assert.Equal(["clue-2"], loaded);

        // 不在本作用域里的卡（例如别的会话/别的包）一律取不到，也不会去加载。
        loaded.Clear();
        Assert.Null(PcShellCommandRouter.ResolveCardImage(scope, Load, PcShellCommandRouter.CardToken("clue-9")));
        Assert.Empty(loaded);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("not-a-token")]
    [InlineData("../clue-1")]
    public void Garbage_tokens_never_load_anything(string token)
    {
        var scope = new[] { Option("clue-1") };
        var loaded = false;
        Assert.Null(PcShellCommandRouter.ResolveCardImage(scope, _ => { loaded = true; return Image("x"); }, token));
        Assert.False(loaded);
    }

    [Fact]
    public void Public_scope_does_not_leak_private_only_cards()
    {
        var privateScope = new[] { Option("clue-1"), Option("clue-2") };
        var publicScope = new[] { Option("clue-1") };
        var token2 = PcShellCommandRouter.CardToken("clue-2");

        Assert.NotNull(PcShellCommandRouter.ResolveCardImage(privateScope, _ => Image("face"), token2));
        Assert.Null(PcShellCommandRouter.ResolveCardImage(publicScope, _ => Image("face"), token2));
    }

    [Fact]
    public void Missing_bytes_fall_back_to_no_image()
    {
        var scope = new[] { Option("clue-1") };
        Assert.Null(PcShellCommandRouter.ResolveCardImage(scope, _ => null, PcShellCommandRouter.CardToken("clue-1")));
    }

    [Fact]
    public void Published_material_images_only_cover_really_released_items()
    {
        var published = new[] { Option("clue-1", "现场照片"), Option("clue-2", "现场照片") };

        var rows = PcShellCommandRouter.PublishedMaterialImages(["现场照片"], published);
        Assert.NotNull(rows);
        var row = Assert.Single(rows!);
        Assert.Equal("现场照片", row.MaterialId);
        Assert.Equal("/public-card-image/" + PcShellCommandRouter.CardToken("clue-1"), row.ImageUrl);

        // 没放出去的材料不给图；卡片 id 直接公开的也能对上。
        Assert.Null(PcShellCommandRouter.PublishedMaterialImages(["人物关系"], published));
        var byCard = PcShellCommandRouter.PublishedMaterialImages(["clue-2"], published);
        Assert.Equal("/public-card-image/" + PcShellCommandRouter.CardToken("clue-2"), Assert.Single(byCard!).ImageUrl);

        // 没有已公开材料或没有可用卡时整段省略，前端走文字回退。
        Assert.Null(PcShellCommandRouter.PublishedMaterialImages([], published));
        Assert.Null(PcShellCommandRouter.PublishedMaterialImages(["现场照片"], []));
    }
}
