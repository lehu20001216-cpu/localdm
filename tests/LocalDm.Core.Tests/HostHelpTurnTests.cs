using System.Collections.Immutable;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Tablet;

namespace LocalDm.Tests;

public sealed class HostHelpTurnTests
{
    private static readonly string Body = new string('文', 551) + "末段。";

    private static ScriptPackage WithCard(bool restricted = false, int rows = 1)
    {
        var p = SyntheticPackage.Create();
        var card = new TabletCard
        {
            CardId = "c4", GroupName = "测试组", DisplayName = "04", SourceOrder = 4,
            FrontAssetId = "label", BackAssetId = "body", RequiresGrant = restricted,
            RecipientRoleId = restricted ? "role-1" : null, PreparationState = TabletCardPreparationState.Ready,
        };
        var asset = new TabletAsset
        {
            AssetId = "body", RelativePath = "body.png", ContentHash = new string('a', 64),
            Kind = TabletAssetKind.CardBack, SourceFileId = "synthetic-file", SourcePageNumber = 7,
            GridRows = rows, GridColumns = 1,
        };
        return p with
        {
            Spans = p.Spans.Select(s => s.SpanId == "s7" ? s with { OriginalText = Body } : s).ToArray(),
            Roles = [p.Roles[0], p.Roles[0] with { RoleId = "role-2", SourceSpanIds = [] }],
            Tablet = TabletManifest.Empty with
            {
                Cards = new Dictionary<string, TabletCard> { [card.CardId] = card },
                Assets = new Dictionary<string, TabletAsset> { [asset.AssetId] = asset },
            },
        };
    }

    private static Session Seen(string? role = null) => PhaseFlowTests.Started() with
    {
        ReleasedMaterialIds = ["M1"],
        EpistemicLedger = new EpistemicLedger
        {
            PubliclyOpenedCardIds = ImmutableHashSet.Create("c4"),
            CardInspectedByRole = role is null ? ImmutableDictionary<string, ImmutableHashSet<string>>.Empty
                : ImmutableDictionary<string, ImmutableHashSet<string>>.Empty.Add(role, ImmutableHashSet.Create("c4")),
        }
    };

    [Theory]
    [InlineData("给我多点提示", HostHelpKind.Hint)]
    [InlineData("还有什么别的提示能给吗", HostHelpKind.Hint)]
    [InlineData("给点实在的", HostHelpKind.Hint)]
    [InlineData("所以呢", HostHelpKind.Hint)]
    [InlineData("看不懂", HostHelpKind.Hint)]
    [InlineData("没头绪", HostHelpKind.Hint)]
    [InlineData("整张解释一下", HostHelpKind.Explain)]
    [InlineData("什么意思", HostHelpKind.Explain)]
    [InlineData("直接帮我算", HostHelpKind.Answer)]
    [InlineData("直接说", HostHelpKind.Answer)]
    [InlineData("不要提示，直接帮我算", HostHelpKind.Answer)]
    [InlineData("不要答案，整张解释一下", HostHelpKind.Explain)]
    [InlineData("不用解释，给一点方向性的提示", HostHelpKind.Hint)]
    public void Route_by_requested_help(string request, HostHelpKind expected) =>
        Assert.Equal(expected, HostIntentRouter.HelpKind(request));

    [Theory]
    [InlineData(null, "无人翻开")]
    [InlineData("role-1", "提问者已看过")]
    [InlineData("role-2", "现在讲解吗")]
    public void Card_uses_only_inspection_evidence_and_whole_content_side(string? seenBy, string expected)
    {
        var prompt = HostNarration.BuildAskMessages(WithCard(), Seen(seenBy), "【role-1】测试组 4 整张解释一下")[^1].Content;
        Assert.Contains(expected, prompt);
        Assert.Contains(Body, prompt);
        Assert.Contains("已翻开：", prompt);
        Assert.Contains("未翻开：", prompt);
        Assert.DoesNotContain(SyntheticPackage.PublicTruth, prompt);
    }

    [Fact]
    public void Physical_read_private_grant_and_page_isolation()
    {
        var session = Seen();
        var cards = new[] { new ClueCardRef { CardId = "c4", Label = "04", Side = "front" } };
        var own = HostNarration.BuildAskMessages(WithCard(), session, "【role-1】我看过实体卡，讲解一下",
            attachedCards: cards)[^1].Content;
        Assert.Contains("提问者已看过", own);
        Assert.Contains(Body, own);
        Assert.Null(TabletCardText.For(WithCard(rows: 2), "c4"));
        var paper = HostNarration.BuildAskMessages(WithCard(), session, "【role-1】我在别人的平板上看过测试组四，能讲讲吗？")[^1].Content;
        Assert.Contains("提问者已看过", paper);
        Assert.Contains(Body, paper);
        var secret = WithCard(restricted: true);
        var publicAsk = HostNarration.BuildAskMessages(secret, Seen("role-1"), "【role-1】讲解一下", attachedCards: cards)[^1].Content;
        Assert.DoesNotContain(Body, publicAsk);
        Assert.DoesNotContain("role-1：04", publicAsk);
        string Whisper(string role, bool grant) => HostNarration.BuildPrivateWhisperMessages(
            secret, Seen("role-1"), role, [], "整张解释一下", attachedCards: cards, hasGrant: (_, _) => grant)[^1].Content;
        Assert.Contains(Body, Whisper("role-1", true));
        // A named recipient is the owner, even for packages with globally browsable artwork.
        Assert.Contains(Body, Whisper("role-1", false));
        var unnamed = secret.Tablet!.Cards["c4"] with { RecipientRoleId = null };
        var unassigned = secret with { Tablet = secret.Tablet with
        {
            Cards = new Dictionary<string, TabletCard> { ["c4"] = unnamed },
        }};
        Assert.DoesNotContain(Body, HostNarration.BuildPrivateWhisperMessages(
            unassigned, Seen("role-1"), "role-1", [], "讲解", attachedCards: cards, hasGrant: (_, _) => false)[^1].Content);
        Assert.DoesNotContain(Body, Whisper("role-2", true));
    }

    [Fact]
    public void Only_same_questioner_can_confirm_a_small_answer()
    {
        var history = new DmConversation();
        history.AppendUser("【role-1】直接帮我算");
        history.AppendAssistant("要直接看答案吗？", null);
        string Ask(string question) => HostNarration.BuildAskMessages(WithCard(), Seen(), question, history)[^1].Content;
        Assert.Contains("已确认小问题", Ask("【role-1】要"));
        Assert.DoesNotContain("已确认小问题", Ask("【role-2】要"));
        Assert.DoesNotContain("已确认小问题", Ask("【role-1】不要"));
        Assert.DoesNotContain("已确认小问题", HostNarration.BuildAskMessages(WithCard(), Seen(), "【role-1】要", history,
            attachedCards: [new ClueCardRef { CardId = "c4", Label = "04" }])[^1].Content);
        history.AppendUser("【role-1】我想问另外一件事");
        history.AppendAssistant("请讲。", null);
        Assert.DoesNotContain("已确认小问题", Ask("【role-1】要"));
    }

    [Fact]
    public void No_authored_hints_borrows_a_topic_not_future_tiers_or_goals()
    {
        var p = SyntheticPackage.Create();
        p = p with { Phases = [p.Phases[0], p.Phases[1], p.Phases[2] with
        {
            Checkpoints = [new PhaseCheckpoint("next", "未来目标", "未来内容", TopicLabel: "合成话题")],
        }] };
        var phase = p.Phases[1];
        var selection = PhaseHintSelector.SelectForConversation(p, phase, null, null, "给点提示", new());
        Assert.Equal(phase.PhaseId, selection.PhaseId);
        Assert.Contains("合成话题", selection.Hint);
        Assert.DoesNotContain("未来", selection.Hint);
        Assert.NotEqual("next", selection.CheckpointId);
    }
}
