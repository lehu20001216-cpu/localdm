using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class TabletPublicRoleIntroductionTests
{
    [Fact]
    public void I014_LegacyTabletRoleHasNoPublicIntroduction()
    {
        var role = new TabletRole("synthetic-1", "合成角色");
        Assert.Null(role.PublicDescription);
        Assert.Null(role.PublicImageUrl);
        Assert.Empty(TabletManifest.Empty.PublicRoleIntroductions);
    }

    [Fact]
    public void I013_PublicIntroductionsDefaultToUnapproved()
    {
        var candidate = new TabletPublicRoleIntroduction
        {
            Description = "合成公开候选描述",
            ImageAssetId = "synthetic-image",
        };
        Assert.False(candidate.ApprovedForSelection);
    }

    [Fact]
    public void I020_SharedCardJsonNeverContainsLocalFlipDirection()
    {
        var card = new TabletSpikeState.TabletCardViewState(true, 3);
        var json = JsonSerializer.Serialize(card, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Contains("\"seen\":true", json);
        Assert.Contains("\"version\":3", json);
        Assert.DoesNotContain("showBack", json, StringComparison.OrdinalIgnoreCase);
    }
}
