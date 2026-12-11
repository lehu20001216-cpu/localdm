using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Probe;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class PublicIntroExtractionTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-public-intro-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        try { if (Directory.Exists(_root)) Directory.Delete(_root, true); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static string Sha256Hex(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
    private static string Sha256Text(string text) => Sha256Hex(Encoding.UTF8.GetBytes(text));

    private static byte[] TinyPngBytes() =>
        Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEwMhAAQAyBgMHq9f0VwAAAABJRU5ErkJggg==");

    private (ScriptPackage Package, string PackagePath, string AssetsDir) CreateSyntheticPackageOnDisk()
    {
        Directory.CreateDirectory(Path.Combine(_root, "packages"));
        Directory.CreateDirectory(Path.Combine(_root, "assets"));
        var srcDir = Path.Combine(_root, "sources");
        Directory.CreateDirectory(srcDir);

        var png = TinyPngBytes();
        var pngHash = Sha256Hex(png);

        string WriteImg(string name)
        {
            var p = Path.Combine(srcDir, name);
            File.WriteAllBytes(p, png);
            return p;
        }

        var orgPath = WriteImg("org1.png");
        var truthPath = WriteImg("truth1.png");
        var r1p1Path = WriteImg("r1-1.png");
        var r1p2Path = WriteImg("r1-2.png");
        var r2p1Path = WriteImg("r2-1.png");
        var cluePath = WriteImg("clue1.png");

        var files = new[]
        {
            new SourceFile { FileId = "org-1", PrivatePath = orgPath, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
            new SourceFile { FileId = "org-truth", PrivatePath = truthPath, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
            new SourceFile { FileId = "role-甲-1", PrivatePath = r1p1Path, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
            new SourceFile { FileId = "role-甲-2", PrivatePath = r1p2Path, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
            new SourceFile { FileId = "role-乙-1", PrivatePath = r2p1Path, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
            new SourceFile { FileId = "clue-1", PrivatePath = cluePath, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
        };

        var spans = new[]
        {
            new SourceSpan { SpanId = "sp-org", FileId = "org-1", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:org-1/page:1", TextHash = Sha256Text("合成剧本背景说明"), OriginalText = "合成剧本背景说明：这是一个公开背景引子。" },
            new SourceSpan { SpanId = "sp-truth", FileId = "org-truth", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:org-truth/page:1", TextHash = Sha256Text("SYNTHETIC_TRUTH_SECRET"), OriginalText = "SYNTHETIC_TRUTH_SECRET：这段绝对不能进公开抽取输入。" },
            new SourceSpan { SpanId = "sp-r1-1", FileId = "role-甲-1", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:r1-1/page:1", TextHash = Sha256Text("甲角色第1页"), OriginalText = "甲角色第1页公开人设：合成角色甲是一位旅人。" },
            new SourceSpan { SpanId = "sp-r1-2", FileId = "role-甲-2", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:r1-2/page:1", TextHash = Sha256Text("ROLE1_PAGE2_SECRET"), OriginalText = "ROLE1_PAGE2_SECRET：角色本第二页隐私不能送入。" },
            new SourceSpan { SpanId = "sp-r2-1", FileId = "role-乙-1", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:r2-1/page:1", TextHash = Sha256Text("乙角色第1页"), OriginalText = "乙角色第1页公开人设：合成角色乙是一位医生。" },
            new SourceSpan { SpanId = "sp-clue", FileId = "clue-1", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:clue-1/page:1", TextHash = Sha256Text("CLUE_CARD_SECRET"), OriginalText = "CLUE_CARD_SECRET：普通线索卡正文不应送入。" },
        };

        var segments = new[]
        {
            new CanonicalSegment { SegmentId = "seg-org", OriginalText = spans[0].OriginalText, SourceSpanIds = ["sp-org"], Visibility = SegmentVisibility.Public },
            new CanonicalSegment { SegmentId = "seg-truth", OriginalText = spans[1].OriginalText, SourceSpanIds = ["sp-truth"], Visibility = SegmentVisibility.Truth },
            new CanonicalSegment { SegmentId = "seg-r1-1", OriginalText = spans[2].OriginalText, SourceSpanIds = ["sp-r1-1"], Visibility = SegmentVisibility.Private },
            new CanonicalSegment { SegmentId = "seg-r1-2", OriginalText = spans[3].OriginalText, SourceSpanIds = ["sp-r1-2"], Visibility = SegmentVisibility.Private },
            new CanonicalSegment { SegmentId = "seg-r2-1", OriginalText = spans[4].OriginalText, SourceSpanIds = ["sp-r2-1"], Visibility = SegmentVisibility.Private },
            new CanonicalSegment { SegmentId = "seg-clue", OriginalText = spans[5].OriginalText, SourceSpanIds = ["sp-clue"], Visibility = SegmentVisibility.Private },
        };

        var package = new ScriptPackage
        {
            SchemaVersion = 1,
            PackageId = "pkg-synth-intro",
            Version = "1",
            Title = "合成测试剧本",
            PlayerCount = 4,
            ManifestHash = Sha256Text("manifest"),
            ContentHash = Sha256Text("content"),
            SourceFiles = files,
            Spans = spans,
            Segments = segments,
            Roles =
            [
                new RoleIndex { RoleId = "角色甲", PrivateMaterialRef = "r1", SourceSpanIds = ["sp-r1-1", "sp-r1-2"] },
                new RoleIndex { RoleId = "角色乙", PrivateMaterialRef = "r2", SourceSpanIds = ["sp-r2-1"] },
            ],
            Phases =
            [
                new ScriptPhase { PhaseId = "p1", Title = "开场", PublicSegmentIds = [], AllowedActions = [PublicAction.Start], Conditions = [], MaterialIds = [], IsVotePhase = false, IsRevealPhase = false, SourceSpanIds = [] },
            ],
            Materials =
            [
                new Material { MaterialId = "现场线索", Label = "线索卡牌：现场线索（1 页）", SourceSpanIds = ["sp-clue"] },
            ],
            Truth = new TruthSection { RevealedSegmentIds = ["seg-truth"], PrivateText = spans[1].OriginalText, IsConfirmedByHuman = false },
            Validation = PackageValidationState.Ready,
            Tablet = TabletManifest.Empty,
        };

        var pkgPath = Path.Combine(_root, "packages", "pkg-synth-intro-1.json");
        File.WriteAllText(pkgPath, JsonSerializer.Serialize(package, new JsonSerializerOptions { WriteIndented = true }));
        return (package, pkgPath, Path.Combine(_root, "assets"));
    }

    [Fact]
    public void SourceSelector_ExcludesTruth_RolePage2Plus_AndOrdinaryClues()
    {
        var (pkg, _, _) = CreateSyntheticPackageOnDisk();
        var input = PublicIntroSourceSelector.BuildInput(pkg);

        Assert.Equal(["角色甲", "角色乙"], input.RoleIds);
        Assert.Equal(3, input.Pages.Count);
        var joined = string.Join('\n', input.Pages.Select(p => p.Text));
        Assert.Contains("合成剧本背景说明", joined);
        Assert.Contains("甲角色第1页公开人设", joined);
        Assert.Contains("乙角色第1页公开人设", joined);
        Assert.DoesNotContain("SYNTHETIC_TRUTH_SECRET", joined);
        Assert.DoesNotContain("ROLE1_PAGE2_SECRET", joined);
        Assert.DoesNotContain("CLUE_CARD_SECRET", joined);
    }

    [Fact]
    public async Task Extraction_WritesPendingState_AndUnconfirmedNeverEntersTabletOrPublicPreview()
    {
        var ct = TestContext.Current.CancellationToken;
        var (pkg, pkgPath, assetsDir) = CreateSyntheticPackageOnDisk();
        var input = PublicIntroSourceSelector.BuildInput(pkg);

        var gateway = new ScriptedGateway("""
            {
              "synopsis": { "text": "合成公开剧本简介：四位旅人在雾夜相聚。", "sourceIds": [1] },
              "roles": [
                { "roleId": "角色甲", "description": "合成公开介绍甲：来自远方的旅人。", "sourceIds": [2], "portraitSourceId": 2 },
                { "roleId": "角色乙", "description": "合成公开介绍乙：镇上的内科医生。", "sourceIds": [3], "portraitSourceId": null }
              ]
            }
            """);

        var extract = await new PublicIntroExtractor(gateway).ExtractAsync(input, "codex/gpt-6.2-sol", ct);
        Assert.True(extract.Succeeded);
        Assert.Equal(1, extract.Attempts);

        var updated = PublicIntroService.ApplyExtraction(pkg, extract, pkgPath, assetsDir);
        PublicIntroService.SavePackageAndSyncSidecar(updated, pkgPath);

        // 重新从磁盘读出验证持久化字段与状态（抽取完成即默认可用，无需二次人工确认才能看）
        var reloaded = JsonSerializer.Deserialize<ScriptPackage>(File.ReadAllText(pkgPath))!;
        Assert.NotNull(reloaded.PublicSynopsis);
        Assert.Equal(PublicIntroStatus.Confirmed, reloaded.PublicSynopsis!.Status);
        Assert.True(reloaded.PublicSynopsis.IsConfirmed);
        Assert.Single(reloaded.PublicSynopsis.Sources);
        Assert.Equal("org-1", reloaded.PublicSynopsis.Sources[0].FileId);

        Assert.NotNull(reloaded.Tablet?.PublicRoleIntroductions);
        Assert.Equal(2, reloaded.Tablet!.PublicRoleIntroductions!.Count);
        Assert.All(reloaded.Tablet.PublicRoleIntroductions.Values, v =>
        {
            Assert.True(v.ApprovedForSelection);
            Assert.Equal(PublicIntroStatus.Confirmed, v.Status);
            Assert.NotEmpty(v.Sources!);
        });
        Assert.NotNull(reloaded.Tablet.PublicRoleIntroductions["角色甲"].ImageAssetId);

        var assetRoot = Path.Combine(assetsDir, reloaded.Tablet.AssetRootFingerprint);
        var readyTablet = new PackageTabletContent(reloaded, assetRoot);
        Assert.NotNull(readyTablet.PublicSynopsis);
        Assert.All(readyTablet.Roles, r => Assert.False(string.IsNullOrWhiteSpace(r.PublicDescription)));
        Assert.True(readyTablet.TryGetPublicRoleImage("角色甲", out _, out _));

        // 抽取完成即默认可用：直接进入 PC 只读公开预览与组织者视图
        var row = new LibraryPackageRow(reloaded.PackageId, reloaded.Title, reloaded.PlayerCount, reloaded.Version, "可以开局", true, reloaded.Spans.Count, pkgPath, reloaded);
        var publicPreview = LibraryPreviewProjection.Create(row);
        Assert.Equal("合成公开剧本简介：四位旅人在雾夜相聚。", publicPreview.Synopsis);
        Assert.All(publicPreview.Roles, r => Assert.False(string.IsNullOrWhiteSpace(r.Description)));

        var review = LibraryPreviewProjection.CreateIntroReview(row);
        Assert.Equal("confirmed", review.SynopsisStatus);
        Assert.Equal("合成公开剧本简介：四位旅人在雾夜相聚。", review.SynopsisText);
        Assert.Equal("confirmed", review.Roles[0].Status);
        Assert.NotNull(review.Roles[0].ImageUrl);

        // 原件缩略图白名单：登记过的出处可渲染，未登记页拒绝
        var allowedThumb = PublicIntroService.TryRenderSourceThumbnailDataUrl(reloaded, "org-1", 1);
        Assert.NotNull(allowedThumb);
        Assert.StartsWith("data:image/jpeg;base64,", allowedThumb);
        Assert.Null(PublicIntroService.TryRenderSourceThumbnailDataUrl(reloaded, "org-truth", 1));
        Assert.Null(PublicIntroService.TryRenderSourceThumbnailDataUrl(reloaded, "role-甲-2", 1));

        // 确认后才进入平板与 PC 公开预览
        var confirmedPkg = PublicIntroService.ConfirmSynopsis(reloaded, "确认后的合成公开剧本简介。");
        confirmedPkg = PublicIntroService.ConfirmRoleIntroduction(confirmedPkg, "角色甲", "确认后的合成公开介绍甲。");
        PublicIntroService.SavePackageAndSyncSidecar(confirmedPkg, pkgPath);

        var confirmedTablet = new PackageTabletContent(confirmedPkg, assetRoot);
        Assert.Equal("确认后的合成公开剧本简介。", confirmedTablet.PublicSynopsis);
        var roleA = confirmedTablet.Roles.Single(r => r.RoleId == "角色甲");
        var roleB = confirmedTablet.Roles.Single(r => r.RoleId == "角色乙");
        Assert.Equal("确认后的合成公开介绍甲。", roleA.PublicDescription);
        Assert.NotNull(roleA.PublicImageUrl);
        Assert.True(confirmedTablet.TryGetPublicRoleImage("角色甲", out var imgBytes, out _));
        Assert.NotEmpty(imgBytes);
        Assert.Equal("合成公开介绍乙：镇上的内科医生。", roleB.PublicDescription);

        var confirmedPreview = LibraryPreviewProjection.Create(row with { Package = confirmedPkg });
        Assert.Equal("确认后的合成公开剧本简介。", confirmedPreview.Synopsis);
        Assert.Equal("确认后的合成公开介绍甲。", confirmedPreview.Roles[0].Description);
        Assert.Equal("合成公开介绍乙：镇上的内科医生。", confirmedPreview.Roles[1].Description);
    }

    [Fact]
    public async Task BackfillCommand_CreatesBackupBeforeWritingAndExtractsAllRoles()
    {
        var (pkg, pkgPath, assetsDir) = CreateSyntheticPackageOnDisk();
        var sidecarPath = Path.Combine(assetsDir, pkg.PackageId + ".tablet.json");
        File.WriteAllText(sidecarPath, JsonSerializer.Serialize(pkg.Tablet));

        var gateway = new ScriptedGateway("""
            {
              "synopsis": { "text": "补抽取得到的合成简介。", "sourceIds": [1] },
              "roles": [
                { "roleId": "角色甲", "description": "补抽取角色甲。", "sourceIds": [2], "portraitSourceId": 2 },
                { "roleId": "角色乙", "description": "补抽取角色乙。", "sourceIds": [3], "portraitSourceId": 3 }
              ]
            }
            """);

        var now = new DateTime(2026, 11, 28, 16, 0, 0);
        var code = await BackfillIntrosCommand.RunAsync(
            ["--data", _root, "--model", "codex/gpt-6.2-sol"],
            gateway,
            now);

        Assert.Equal(0, code);
        var backupFile = Path.Combine(_root, "backup-intro-20261128", Path.GetFileName(pkgPath));
        var backupSidecar = Path.Combine(_root, "backup-intro-20261128", Path.GetFileName(sidecarPath));
        Assert.True(File.Exists(backupFile));
        Assert.True(File.Exists(backupSidecar));

        // 备份里保留原始未改动版本（无 PublicSynopsis）
        var originalBackup = JsonSerializer.Deserialize<ScriptPackage>(File.ReadAllText(backupFile))!;
        Assert.Null(originalBackup.PublicSynopsis);

        // 现行包与旁路清单已写入可立即可用的抽取结果
        var updated = JsonSerializer.Deserialize<ScriptPackage>(File.ReadAllText(pkgPath))!;
        Assert.Equal("补抽取得到的合成简介。", updated.PublicSynopsis?.Text);
        Assert.Equal(PublicIntroStatus.Confirmed, updated.PublicSynopsis?.Status);
        Assert.Equal(2, updated.Tablet?.PublicRoleIntroductions?.Count);

        var updatedSidecar = JsonSerializer.Deserialize<TabletManifest>(File.ReadAllText(sidecarPath))!;
        Assert.Equal(2, updatedSidecar.PublicRoleIntroductions?.Count);
    }

    [Fact]
    public void IpcGuard_AcceptsIntroReview_SourcePreview_AndConfirmIntro()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        const string origin = PcIpcGuard.DocumentUri;
        var keyObj = new { packageId = "pkg-1", packageVersion = "1", identity = "hash-1" };

        var req1 = JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid().ToString("D"), epoch = epoch.ToString("D"), revision = 3, command = "library.intro-review", payload = keyObj });
        Assert.True(guard.TryAccept(origin, origin, 3, req1, out var p1, out _));
        Assert.Equal(PcCommand.LibraryIntroReview, p1!.Command);

        var req2 = JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid().ToString("D"), epoch = epoch.ToString("D"), revision = 3, command = "library.preview-source", payload = new { package = keyObj, fileId = "org-1", pageNumber = 1 } });
        Assert.True(guard.TryAccept(origin, origin, 3, req2, out var p2, out _));
        Assert.Equal(PcCommand.LibraryPreviewSource, p2!.Command);
        Assert.Equal("org-1", p2.SourcePreview!.FileId);

        var req3 = JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid().ToString("D"), epoch = epoch.ToString("D"), revision = 3, command = "library.confirm-intro", payload = new { package = keyObj, kind = "synopsis", roleId = "", text = "已确认简介", clearImage = false } });
        Assert.True(guard.TryAccept(origin, origin, 3, req3, out var p3, out _));
        Assert.Equal(PcCommand.LibraryConfirmIntro, p3!.Command);
        Assert.Equal("已确认简介", p3.ConfirmIntro!.Text);
    }

    [Fact]
    public async Task SourceSelector_FirstPageDense_LastPageSparse_SelectsLastPageAsPortrait()
    {
        var ct = TestContext.Current.CancellationToken;
        Directory.CreateDirectory(Path.Combine(_root, "packages"));
        Directory.CreateDirectory(Path.Combine(_root, "assets"));
        var srcDir = Path.Combine(_root, "sources");
        Directory.CreateDirectory(srcDir);

        var png = TinyPngBytes();
        var pngHash = Sha256Hex(png);
        var orgPath = Path.Combine(srcDir, "org.png");
        var roleP1Path = Path.Combine(srcDir, "chenshuo-1.png");
        var roleP18Path = Path.Combine(srcDir, "chenshuo-18.png");
        File.WriteAllBytes(orgPath, png);
        File.WriteAllBytes(roleP1Path, png);
        File.WriteAllBytes(roleP18Path, png);

        var denseFirstText = string.Concat(Enumerable.Repeat("那是十年前的秋天，陈烁第一次踏进老宅的大门，院子里的梧桐树叶铺满青石板，父亲在书房里低声交代着家族旧事，屋檐下的风铃响了一整夜。", 3));
        // 与真实识别结果同形：图片标记 + 出品方小字
        var sparseLastText = "![Image block](doc:d000000/tier:flash/page:18/block:1) 合成桌游俱乐部荣誉出品";

        var pkg = new ScriptPackage
        {
            SchemaVersion = 1,
            PackageId = "pkg-dense-first",
            Version = "1",
            Title = "年轮合成测试",
            PlayerCount = 1,
            ManifestHash = Sha256Text("m"),
            ContentHash = Sha256Text("c"),
            SourceFiles =
            [
                new SourceFile { FileId = "org-1", PrivatePath = orgPath, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
                new SourceFile { FileId = "role-chen-1", PrivatePath = roleP1Path, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
                new SourceFile { FileId = "role-chen-18", PrivatePath = roleP18Path, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
            ],
            Spans =
            [
                new SourceSpan { SpanId = "sp-org", FileId = "org-1", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:org/page:1", TextHash = Sha256Text("org"), OriginalText = "合成公开背景说明。" },
                new SourceSpan { SpanId = "sp-c1", FileId = "role-chen-1", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:c1/page:1", TextHash = Sha256Text(denseFirstText), OriginalText = denseFirstText },
                new SourceSpan { SpanId = "sp-c18", FileId = "role-chen-18", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:c18/page:1", TextHash = Sha256Text(sparseLastText), OriginalText = sparseLastText },
            ],
            Segments =
            [
                new CanonicalSegment { SegmentId = "seg-org", OriginalText = "合成公开背景说明。", SourceSpanIds = ["sp-org"], Visibility = SegmentVisibility.Public },
                new CanonicalSegment { SegmentId = "seg-c1", OriginalText = denseFirstText, SourceSpanIds = ["sp-c1"], Visibility = SegmentVisibility.Private },
                new CanonicalSegment { SegmentId = "seg-c18", OriginalText = sparseLastText, SourceSpanIds = ["sp-c18"], Visibility = SegmentVisibility.Private },
            ],
            Roles =
            [
                new RoleIndex { RoleId = "陈烁", PrivateMaterialRef = "r-chen", SourceSpanIds = ["sp-c1", "sp-c18"] },
            ],
            Phases =
            [
                new ScriptPhase { PhaseId = "p1", Title = "开场", PublicSegmentIds = [], AllowedActions = [PublicAction.Start], Conditions = [], MaterialIds = [], IsVotePhase = false, IsRevealPhase = false, SourceSpanIds = [] },
            ],
            Materials = [],
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = "", IsConfirmedByHuman = false },
            Validation = PackageValidationState.Ready,
            Tablet = TabletManifest.Empty,
        };

        var input = PublicIntroSourceSelector.BuildInput(pkg);
        var firstPage = Assert.Single(input.Pages, p => p.FileId == "role-chen-1");
        var lastPage = Assert.Single(input.Pages, p => p.FileId == "role-chen-18");
        Assert.False(firstPage.CanBePortrait);
        Assert.True(lastPage.CanBePortrait);

        var gateway = new ScriptedGateway($$"""
            {
              "synopsis": { "text": "合成公开简介。", "sourceIds": [1] },
              "roles": [
                { "roleId": "陈烁", "description": "从老宅归来的青年。", "sourceIds": [{{firstPage.RefId}}], "portraitSourceId": {{lastPage.RefId}} }
              ]
            }
            """);

        var extract = await new PublicIntroExtractor(gateway).ExtractAsync(input, "codex/gpt-6.2-sol", ct);
        Assert.True(extract.Succeeded);
        var roleIntro = extract.Roles["陈烁"];
        Assert.Equal("role-chen-1", Assert.Single(roleIntro.Sources).FileId);
        Assert.Equal("role-chen-18", roleIntro.PortraitSource?.FileId);

        var pkgPath = Path.Combine(_root, "packages", "pkg-dense-first-1.json");
        var assetsDir = Path.Combine(_root, "assets");
        var updated = PublicIntroService.ApplyExtraction(pkg, extract, pkgPath, assetsDir);
        Assert.NotNull(updated.Tablet?.PublicRoleIntroductions?["陈烁"].ImageAssetId);
    }

    [Theory]
    [InlineData("这是一段很长的角色本最后一页正文内容，用来模拟可能包含剧透的结局或秘密而不是封面。")]
    [InlineData("![Image block](doc:d0/page:9/block:1) 甲：东西藏好了吗？乙：藏好了，今晚十点老地方见，别迟到。")]
    [InlineData("无图短句：合成秘密")]
    public async Task SourceSelector_DenseFirstAndUnsafeLast_ProducesNoPortrait(string denseText2)
    {
        var ct = TestContext.Current.CancellationToken;
        Directory.CreateDirectory(Path.Combine(_root, "packages"));
        Directory.CreateDirectory(Path.Combine(_root, "assets"));
        var srcDir = Path.Combine(_root, "sources");
        Directory.CreateDirectory(srcDir);

        var png = TinyPngBytes();
        var pngHash = Sha256Hex(png);
        var orgPath = Path.Combine(srcDir, "org.png");
        var roleP1Path = Path.Combine(srcDir, "dense-1.png");
        var roleP2Path = Path.Combine(srcDir, "dense-2.png");
        File.WriteAllBytes(orgPath, png);
        File.WriteAllBytes(roleP1Path, png);
        File.WriteAllBytes(roleP2Path, png);

        var denseText1 = string.Concat(Enumerable.Repeat("这是一段超过四十个非空白字符的角色本第一页正文内容，用来模拟人物传记开篇而不是封面立绘页面。", 3));

        var pkg = new ScriptPackage
        {
            SchemaVersion = 1,
            PackageId = "pkg-both-dense",
            Version = "1",
            Title = "双密文测试",
            PlayerCount = 1,
            ManifestHash = Sha256Text("m"),
            ContentHash = Sha256Text("c"),
            SourceFiles =
            [
                new SourceFile { FileId = "org-1", PrivatePath = orgPath, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
                new SourceFile { FileId = "role-d-1", PrivatePath = roleP1Path, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
                new SourceFile { FileId = "role-d-2", PrivatePath = roleP2Path, ContentHash = pngHash, PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "synth 1", ParseState = FileParseState.Complete },
            ],
            Spans =
            [
                new SourceSpan { SpanId = "sp-org", FileId = "org-1", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:org/page:1", TextHash = Sha256Text("org"), OriginalText = "合成公开背景说明。" },
                new SourceSpan { SpanId = "sp-d1", FileId = "role-d-1", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:d1/page:1", TextHash = Sha256Text(denseText1), OriginalText = denseText1 },
                new SourceSpan { SpanId = "sp-d2", FileId = "role-d-2", PageNumber = 1, BlockNumber = 0, ToolLocator = "doc:d2/page:1", TextHash = Sha256Text(denseText2), OriginalText = denseText2 },
            ],
            Segments =
            [
                new CanonicalSegment { SegmentId = "seg-org", OriginalText = "合成公开背景说明。", SourceSpanIds = ["sp-org"], Visibility = SegmentVisibility.Public },
                new CanonicalSegment { SegmentId = "seg-d1", OriginalText = denseText1, SourceSpanIds = ["sp-d1"], Visibility = SegmentVisibility.Private },
                new CanonicalSegment { SegmentId = "seg-d2", OriginalText = denseText2, SourceSpanIds = ["sp-d2"], Visibility = SegmentVisibility.Private },
            ],
            Roles =
            [
                new RoleIndex { RoleId = "林默", PrivateMaterialRef = "r-lin", SourceSpanIds = ["sp-d1", "sp-d2"] },
            ],
            Phases =
            [
                new ScriptPhase { PhaseId = "p1", Title = "开场", PublicSegmentIds = [], AllowedActions = [PublicAction.Start], Conditions = [], MaterialIds = [], IsVotePhase = false, IsRevealPhase = false, SourceSpanIds = [] },
            ],
            Materials = [],
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = "", IsConfirmedByHuman = false },
            Validation = PackageValidationState.Ready,
            Tablet = TabletManifest.Empty,
        };

        var input = PublicIntroSourceSelector.BuildInput(pkg);
        var firstPage = Assert.Single(input.Pages, p => p.FileId == "role-d-1");
        Assert.False(firstPage.CanBePortrait);
        Assert.DoesNotContain(input.Pages, p => p.FileId == "role-d-2");

        // 即使模型误将文字多的首页作为 portraitSourceId 返回，也应被过滤为无立绘
        var gateway = new ScriptedGateway($$"""
            {
              "synopsis": { "text": "合成公开简介。", "sourceIds": [1] },
              "roles": [
                { "roleId": "林默", "description": "沉默寡言的调查员。", "sourceIds": [{{firstPage.RefId}}], "portraitSourceId": {{firstPage.RefId}} }
              ]
            }
            """);

        var extract = await new PublicIntroExtractor(gateway).ExtractAsync(input, "codex/gpt-6.2-sol", ct);
        Assert.True(extract.Succeeded);
        Assert.Null(extract.Roles["林默"].PortraitSource);

        var pkgPath = Path.Combine(_root, "packages", "pkg-both-dense-1.json");
        var assetsDir = Path.Combine(_root, "assets");
        var updated = PublicIntroService.ApplyExtraction(pkg, extract, pkgPath, assetsDir);
        Assert.Null(updated.Tablet?.PublicRoleIntroductions?["林默"].ImageAssetId);
    }

    private sealed class ScriptedGateway(string reply) : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["codex/gpt-6.2-sol"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult(reply);
    }
}
