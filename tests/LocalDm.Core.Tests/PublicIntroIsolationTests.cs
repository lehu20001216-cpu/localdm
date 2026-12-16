using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;

namespace LocalDm.Tests;

/// <summary>
/// 公开简介抽取的零剧透隔离门禁：仅放行显式授权的 Public 组织者页/宣传页与有效角色本第 1 页，
/// 严禁 Private 主持人专用页、Ignored 页与 Truth 页进入抽取提示或通过防剧透校验。
/// </summary>
public sealed class PublicIntroIsolationTests
{
    private const string SharedBoilerplate = "雾夜山庄官方授权发行版版权所有请勿翻印";
    private const string PublicOrganizerText = SharedBoilerplate + "：深秋暴雨夜，数位旅人受邀来到山庄赴约。";
    private const string PublicPromoText = "公开宣传海报：山庄全员定妆与开局前的公开背景提示。";
    private const string PrivateHostCanary = SharedBoilerplate + "：CANARY_PRIVATE_HOST_SECRET_987654 主持人专用暗门与流程底牌。";
    private const string IgnoredPageCanary = SharedBoilerplate + "：CANARY_IGNORED_PAGE_SECRET_456789 已被分层规则忽略的废稿剧透页。";
    private const string TruthPageCanary = "CANARY_TRUTH_PAGE_SECRET_123456 最终复盘真相与完整作案时间线。";
    private const string PrivatePromoCanary = "CANARY_PRIVATE_PROMO_SECRET_246810 未授权公开的人物海报剧透草稿。";
    private const string IgnoredPromoCanary = "CANARY_IGNORED_PROMO_SECRET_135791 已忽略的宣传人物卡剧透页。";
    private const string IgnoredRoleCanary = "CANARY_IGNORED_ROLE_SECRET_864209 被忽略的角色本夹页秘密。";
    private const string RolePage1Text = "角色甲公开首屏：来自南方的年轻建筑师，举止温和。";
    private const string RolePage2Text = "CANARY_ROLE_PAGE2_SECRET_112233 角色本第二页私人往事。";

    private static string Sha256Text(string text) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    private static ScriptPackage BuildCanaryPackage(bool includePublicOrganizer = true)
    {
        var files = new List<SourceFile>
        {
            NewFile("org-public", "组织者手册-公开.png"),
            NewFile("org-private", "组织者手册-主持专用.png"),
            NewFile("org-ignored", "组织者手册-忽略页.png"),
            NewFile("org-truth", "组织者手册-真相.png"),
            NewFile("promo-public", "公开宣传海报.png"),
            NewFile("promo-private", "人物卡海报-私密.png"),
            NewFile("promo-ignored", "角色介绍封面-忽略.png"),
            NewFile("role-ignored", "角色甲-忽略夹页.png"),
            NewFile("role-p1", "角色甲-1.png"),
            NewFile("role-p2", "角色甲-2.png"),
        };

        var spans = new List<SourceSpan>
        {
            NewSpan("sp-org-public", "org-public", PublicOrganizerText),
            NewSpan("sp-org-private", "org-private", PrivateHostCanary),
            NewSpan("sp-org-ignored", "org-ignored", IgnoredPageCanary),
            NewSpan("sp-org-truth", "org-truth", TruthPageCanary),
            NewSpan("sp-promo-public", "promo-public", PublicPromoText),
            NewSpan("sp-promo-private", "promo-private", PrivatePromoCanary),
            NewSpan("sp-promo-ignored", "promo-ignored", IgnoredPromoCanary),
            NewSpan("sp-role-ignored", "role-ignored", IgnoredRoleCanary),
            NewSpan("sp-role-p1", "role-p1", RolePage1Text),
            NewSpan("sp-role-p2", "role-p2", RolePage2Text),
        };

        var segments = new List<CanonicalSegment>
        {
            new()
            {
                SegmentId = "seg-org-public",
                OriginalText = PublicOrganizerText,
                SourceSpanIds = ["sp-org-public"],
                Visibility = includePublicOrganizer ? SegmentVisibility.Public : SegmentVisibility.Private,
            },
            new()
            {
                SegmentId = "seg-org-private",
                OriginalText = PrivateHostCanary,
                SourceSpanIds = ["sp-org-private"],
                Visibility = SegmentVisibility.Private,
            },
            // sp-org-ignored 故意不在 Segments 中，模拟 RealScriptPackageBuilder 对 Ignored 页的处理
            new()
            {
                SegmentId = "seg-org-truth",
                OriginalText = TruthPageCanary,
                SourceSpanIds = ["sp-org-truth"],
                Visibility = SegmentVisibility.Truth,
            },
            new()
            {
                SegmentId = "seg-promo-public",
                OriginalText = PublicPromoText,
                SourceSpanIds = ["sp-promo-public"],
                Visibility = includePublicOrganizer ? SegmentVisibility.Public : SegmentVisibility.Private,
            },
            new()
            {
                SegmentId = "seg-promo-private",
                OriginalText = PrivatePromoCanary,
                SourceSpanIds = ["sp-promo-private"],
                Visibility = SegmentVisibility.Private,
            },
            // sp-promo-ignored 与 sp-role-ignored 故意不在 Segments 中
            new()
            {
                SegmentId = "seg-role-p1",
                OriginalText = RolePage1Text,
                SourceSpanIds = ["sp-role-p1"],
                Visibility = SegmentVisibility.Private,
            },
            new()
            {
                SegmentId = "seg-role-p2",
                OriginalText = RolePage2Text,
                SourceSpanIds = ["sp-role-p2"],
                Visibility = SegmentVisibility.Private,
            },
        };

        return new ScriptPackage
        {
            SchemaVersion = 1,
            PackageId = "pkg-intro-isolation",
            Version = "1",
            Title = "雾夜山庄隔离测试",
            PlayerCount = 1,
            ManifestHash = Sha256Text("manifest"),
            ContentHash = Sha256Text("content"),
            SourceFiles = files,
            Spans = spans,
            Segments = segments,
            Roles =
            [
                new RoleIndex
                {
                    RoleId = "角色甲",
                    PrivateMaterialRef = "role-a",
                    // 故意把 Ignored span 放在角色本首位，验证不会被选成第 1 页
                    SourceSpanIds = ["sp-role-ignored", "sp-role-p1", "sp-role-p2"],
                },
            ],
            Phases =
            [
                new ScriptPhase
                {
                    PhaseId = "p1",
                    Title = "开场",
                    PublicSegmentIds = [],
                    AllowedActions = [PublicAction.Start],
                    Conditions = [],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                },
            ],
            Materials =
            [
                new Material { MaterialId = "宣传海报", Label = "宣传海报", SourceSpanIds = ["sp-promo-public"] },
                new Material { MaterialId = "人物卡私密", Label = "人物卡私密", SourceSpanIds = ["sp-promo-private"] },
                new Material { MaterialId = "角色介绍忽略", Label = "角色介绍忽略", SourceSpanIds = ["sp-promo-ignored"] },
            ],
            Truth = new TruthSection
            {
                RevealedSegmentIds = ["seg-org-truth"],
                PrivateText = TruthPageCanary,
                IsConfirmedByHuman = false,
            },
            Validation = PackageValidationState.Ready,
            Tablet = TabletManifest.Empty,
        };
    }

    private static SourceFile NewFile(string fileId, string fileName) => new()
    {
        FileId = fileId,
        PrivatePath = Path.Combine("/tmp", fileName),
        ContentHash = Sha256Text(fileId),
        PageCount = 1,
        Origin = SourceOrder.ManifestOrder,
        ToolIdentity = "synth 1",
        ParseState = FileParseState.Complete,
    };

    private static SourceSpan NewSpan(string spanId, string fileId, string text) => new()
    {
        SpanId = spanId,
        FileId = fileId,
        PageNumber = 1,
        BlockNumber = 0,
        ToolLocator = $"doc:{fileId}/page:1",
        TextHash = Sha256Text(text),
        OriginalText = text,
    };

    [Fact]
    public void BuildInput_ExcludesPrivateIgnoredAndTruthCanaries_WhileKeepingPublicAndRolePage1()
    {
        var package = BuildCanaryPackage();
        var input = PublicIntroSourceSelector.BuildInput(package);

        Assert.Equal(["org-public", "promo-public", "role-p1"], input.Pages.Select(p => p.FileId).ToArray());

        var promptText = string.Join('\n', PublicIntroExtractor.BuildMessages(input).Select(m => m.Content));
        Assert.Contains("深秋暴雨夜，数位旅人受邀来到山庄赴约。", promptText);
        Assert.Contains("公开宣传海报", promptText);
        Assert.Contains("角色甲公开首屏", promptText);

        Assert.DoesNotContain("CANARY_PRIVATE_HOST_SECRET_987654", promptText);
        Assert.DoesNotContain("CANARY_IGNORED_PAGE_SECRET_456789", promptText);
        Assert.DoesNotContain("CANARY_TRUTH_PAGE_SECRET_123456", promptText);
        Assert.DoesNotContain("CANARY_PRIVATE_PROMO_SECRET_246810", promptText);
        Assert.DoesNotContain("CANARY_IGNORED_PROMO_SECRET_135791", promptText);
        Assert.DoesNotContain("CANARY_IGNORED_ROLE_SECRET_864209", promptText);
        Assert.DoesNotContain("CANARY_ROLE_PAGE2_SECRET_112233", promptText);

        var restrictedJoined = string.Join('\n', input.RestrictedTexts);
        Assert.Contains("CANARY_PRIVATE_HOST_SECRET_987654", restrictedJoined);
        Assert.Contains("CANARY_IGNORED_PAGE_SECRET_456789", restrictedJoined);
        Assert.Contains("CANARY_PRIVATE_PROMO_SECRET_246810", restrictedJoined);
        Assert.Contains("CANARY_IGNORED_PROMO_SECRET_135791", restrictedJoined);
        Assert.Contains("CANARY_IGNORED_ROLE_SECRET_864209", restrictedJoined);
        Assert.DoesNotContain("CANARY_ROLE_PAGE2_SECRET_112233", restrictedJoined);

        var truthJoined = string.Join('\n', input.TruthTexts);
        Assert.Contains("CANARY_TRUTH_PAGE_SECRET_123456", truthJoined);
    }

    [Fact]
    public async Task BuildInput_WithoutPublicOrganizerOrRolePages_FailsClosed()
    {
        var ct = TestContext.Current.CancellationToken;
        var basePkg = BuildCanaryPackage(includePublicOrganizer: false);
        var noRolesPkg = basePkg with { Roles = [] };

        var input = PublicIntroSourceSelector.BuildInput(noRolesPkg);
        Assert.Empty(input.Pages);

        var gateway = new ScriptedGateway("""{"synopsis":{"text":"不应被调用","sourceIds":[1]},"roles":[]}""");
        var result = await new PublicIntroExtractor(gateway).ExtractAsync(input, "test/model", ct);

        Assert.False(result.Succeeded);
        Assert.Equal(0, result.Attempts);
        Assert.Equal(0, gateway.Calls);
    }

    [Theory]
    [InlineData("CANARY_PRIVATE_HOST_SECRET_987654", true)]
    [InlineData("CANARY_PRIVATE_HOST_SECRET_987654", false)]
    [InlineData("CANARY_IGNORED_PAGE_SECRET_456789", true)]
    [InlineData("CANARY_IGNORED_PAGE_SECRET_456789", false)]
    [InlineData("CANARY_TRUTH_PAGE_SECRET_123456", true)]
    [InlineData("CANARY_TRUTH_PAGE_SECRET_123456", false)]
    [InlineData("CANARY_PRIVATE_PROMO_SECRET_246810", true)]
    [InlineData("CANARY_IGNORED_PROMO_SECRET_135791", false)]
    public async Task ExtractAsync_RejectsCanaryLeaksInSynopsisOrRoleDescription(string canaryPhrase, bool leakInSynopsis)
    {
        var ct = TestContext.Current.CancellationToken;
        var input = PublicIntroSourceSelector.BuildInput(BuildCanaryPackage());

        var synopsisText = leakInSynopsis
            ? $"深秋暴雨夜山庄赴约，意外泄露出 {canaryPhrase} 片段。"
            : "深秋暴雨夜，数位旅人受邀来到山庄赴约。";
        var roleDesc = leakInSynopsis
            ? "来自南方的年轻建筑师，举止温和。"
            : $"来自南方的年轻建筑师，暗含 {canaryPhrase} 片段。";

        var gateway = new ScriptedGateway($$"""
            {
              "synopsis": { "text": "{{synopsisText}}", "sourceIds": [1] },
              "roles": [
                { "roleId": "角色甲", "description": "{{roleDesc}}", "sourceIds": [3], "portraitSourceId": null }
              ]
            }
            """);

        var result = await new PublicIntroExtractor(gateway).ExtractAsync(input, "test/model", ct);

        Assert.False(result.Succeeded);
        Assert.Null(result.Synopsis);
        Assert.Equal(2, result.Attempts);
        Assert.NotNull(result.FailureReason);
        Assert.Contains("剧透", result.FailureReason);
    }

    [Fact]
    public async Task ExtractAsync_AllowsSharedPublicBoilerplate_WithoutFalseRejection()
    {
        var ct = TestContext.Current.CancellationToken;
        var input = PublicIntroSourceSelector.BuildInput(BuildCanaryPackage());

        // 确认共享页眉确实同时存在于允许的 Public 页和受限的 Private/Ignored 页
        Assert.Contains(input.Pages, p => p.Text.Contains(SharedBoilerplate, StringComparison.Ordinal));
        Assert.Contains(input.RestrictedTexts, t => t.Contains(SharedBoilerplate, StringComparison.Ordinal));

        var gateway = new ScriptedGateway($$"""
            {
              "synopsis": { "text": "{{SharedBoilerplate}}：深秋暴雨夜，数位旅人受邀来到山庄赴约。", "sourceIds": [1] },
              "roles": [
                { "roleId": "角色甲", "description": "{{SharedBoilerplate}}，来自南方的年轻建筑师，举止温和。", "sourceIds": [3], "portraitSourceId": null }
              ]
            }
            """);

        var result = await new PublicIntroExtractor(gateway).ExtractAsync(input, "test/model", ct);

        Assert.True(result.Succeeded, result.FailureReason);
        Assert.Equal(1, result.Attempts);
        Assert.NotNull(result.Synopsis);
        Assert.Contains("角色甲", result.Roles.Keys);
    }

    [Fact]
    public async Task ExtractAsync_RejectsSharedBoilerplateCombinedWithRestrictedCanary()
    {
        var ct = TestContext.Current.CancellationToken;
        var input = PublicIntroSourceSelector.BuildInput(BuildCanaryPackage());

        var gateway = new ScriptedGateway($$"""
            {
              "synopsis": { "text": "{{SharedBoilerplate}}，但夹带了 CANARY_PRIVATE_HOST_SECRET_987654 主持人暗门。", "sourceIds": [1] },
              "roles": [
                { "roleId": "角色甲", "description": "来自南方的年轻建筑师，举止温和。", "sourceIds": [3], "portraitSourceId": null }
              ]
            }
            """);

        var result = await new PublicIntroExtractor(gateway).ExtractAsync(input, "test/model", ct);

        Assert.False(result.Succeeded);
        Assert.Equal(2, result.Attempts);
        Assert.NotNull(result.FailureReason);
    }

    private sealed class ScriptedGateway(string reply) : IMagpieGateway
    {
        public int Calls { get; private set; }

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test/model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            Calls++;
            return Task.FromResult(reply);
        }
    }
}
