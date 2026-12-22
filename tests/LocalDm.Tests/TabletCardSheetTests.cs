using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

/// <summary>
/// 整版线索卡：正反配对、网格检测、向导确认后切卡、专属卡领取者。
/// 输入是 scripts/make-synthetic-fixtures.py --cards-only 生成的合成整版（fixtures/synthetic/card-sheets）。
/// </summary>
public sealed class TabletCardSheetTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-card-sheets-" + Guid.NewGuid().ToString("N"));

    public TabletCardSheetTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    private string Assets => Path.Combine(_root, "assets");

    [Fact]
    public void Front_and_reverse_files_pair_by_name_and_prefixed_numbers_do_not_collide()
    {
        string[] names = ["调查1正.png", "调查1反.png", "随身物品1正.png", "随身物品1反.png", "人物卡正.jpg", "人物卡反.jpg", "海报.jpg"];

        var candidates = TabletAssetBuilder.PairSingleCards(names, path => path.Contains('反') ? 100 : 5);

        Assert.All(candidates, c => Assert.True(c.IsConsistent));
        Assert.Equal(["人物卡", "海报", "调查1", "随身物品1"], candidates.Select(c => c.Stem).Order(StringComparer.Ordinal));
        Assert.Equal(candidates.Count, candidates.Select(c => c.SourceOrder).Distinct().Count());
        // 字多的「反」是卡面：单卡路径里卡面在前，「正」当卡背。
        var survey = Assert.Single(candidates, c => c.Stem == "调查1");
        Assert.Equal("调查1反.png", survey.FrontPath);
        Assert.Equal("调查1正.png", survey.BackPath);
        Assert.Null(Assert.Single(candidates, c => c.Stem == "海报").BackPath);
    }

    [Fact]
    public void Which_side_is_the_face_follows_the_text_not_the_marker()
    {
        var candidates = TabletAssetBuilder.PairSingleCards(["记忆1正.png", "记忆1反.png"], path => path.Contains('正') ? 100 : 5);

        Assert.Equal("记忆1正.png", Assert.Single(candidates).FrontPath);
    }

    [Theory]
    [InlineData("星火再临41-50.jpg", "星火再临41-50背面.jpg")]
    [InlineData("3.png", "3背.png")]
    [InlineData("c01.png", "c01_back.png")]
    public void Existing_back_markers_still_pair(string front, string back)
    {
        var candidate = Assert.Single(TabletAssetBuilder.PairSingleCards([front, back]));

        Assert.Equal(front, candidate.FrontPath);
        Assert.Equal(back, candidate.BackPath);
    }

    [Fact]
    public void Numbered_files_keep_their_number_as_card_order()
    {
        // 纯数字文件名的卡号与以前一致：卡片 ID 与授权文件都按它取卡。
        var candidates = TabletAssetBuilder.PairSingleCards(["2.png", "2背.png", "10.png", "1.png"]);

        Assert.Equal([1, 2, 10], candidates.Select(c => c.SourceOrder));
    }

    [Fact]
    public void The_detector_finds_the_grid_and_the_empty_slot_on_both_sides()
    {
        var dir = Path.Combine(FixturePath.Locate(), "card-sheets", "grid");

        var sheet = CardSheetDetector.Detect(
            RasterImage.Load(Path.Combine(dir, "调查1正.png")),
            RasterImage.Load(Path.Combine(dir, "调查1反.png")));
        var full = CardSheetDetector.Detect(
            RasterImage.Load(Path.Combine(dir, "随身物品1正.png")),
            RasterImage.Load(Path.Combine(dir, "随身物品1反.png")));

        Assert.Equal((3, 3, 8), (sheet.Rows, sheet.Columns, sheet.CardCount));
        Assert.DoesNotContain(new GridSlot(2, 2), sheet.Slots);
        Assert.False(sheet.FaceMirrored);
        Assert.Equal((2, 2, 4), (full.Rows, full.Columns, full.CardCount));
    }

    [Fact]
    public void A_scanner_watermark_below_the_cards_does_not_stretch_the_grid()
    {
        // 手机扫描件右下角常有 App 水印：算进有效区域，等分线就对不上卡缝，整版退成 1×1。
        var sheet = RasterImage.Load(Path.Combine(FixturePath.Locate(), "card-sheets", "grid", "调查1正.png"));
        var page = new RasterImage(sheet.Width, sheet.Height + 120);
        for (var y = 0; y < page.Height; y++)
        {
            for (var x = 0; x < page.Width; x++)
            {
                var watermark = y >= sheet.Height + 70 && y < sheet.Height + 90 && x >= page.Width - 160 && x < page.Width - 60;
                page.Set(x, y, y < sheet.Height ? sheet.Get(x, y) : watermark ? ((byte)60, (byte)60, (byte)60) : ((byte)250, (byte)250, (byte)247));
            }
        }

        var detected = CardSheetDetector.Detect(page, null);

        Assert.Equal((3, 3, 8), (detected.Rows, detected.Columns, detected.CardCount));
    }

    [Fact]
    public void Two_columns_of_five_cards_with_a_wide_gutter_are_found()
    {
        var page = new RasterImage(500, 700);
        for (var y = 0; y < page.Height; y++)
        {
            for (var x = 0; x < page.Width; x++)
            {
                var card = y % 140 is > 4 and < 136 && x is (> 5 and < 205) or (> 295 and < 495);
                page.Set(x, y, card ? ((byte)40, (byte)90, (byte)120) : ((byte)245, (byte)245, (byte)245));
            }
        }

        var detected = CardSheetDetector.Detect(page, page);

        Assert.Equal((5, 2, 10), (detected.Rows, detected.Columns, detected.CardCount));
    }

    [Fact]
    public void A_face_side_printed_mirrored_is_flagged()
    {
        var dir = Path.Combine(FixturePath.Locate(), "card-sheets", "grid");
        var face = RasterImage.Load(Path.Combine(dir, "调查1反.png"));
        var mirrored = new RasterImage(face.Width, face.Height);
        for (var y = 0; y < face.Height; y++)
        {
            for (var x = 0; x < face.Width; x++)
            {
                mirrored.Set(x, y, face.Get(face.Width - 1 - x, y));
            }
        }

        var sheet = CardSheetDetector.Detect(RasterImage.Load(Path.Combine(dir, "调查1正.png")), mirrored);

        Assert.True(sheet.FaceMirrored);
    }

    [Fact]
    public void An_unconfirmed_image_sheet_pauses_as_crop_unconfirmed_not_as_a_pairing_conflict()
    {
        // 修之前：「正 / 反」不算正反面，同号两张都当卡面 → PairingConflict，整组打不开。
        var package = FixturePackage();

        var manifest = TabletPackagePreparer.Prepare(package, Assets, AllMaterials(package));

        var group = manifest.Groups["调查"];
        Assert.False(group.IsReady);
        Assert.Equal(TabletNotReadyReason.CropUnconfirmed, group.Reason);
        Assert.True(manifest.Groups["单卡"].IsReady);
        // PDF 没确认过整版时照旧一页一张卡。
        Assert.Equal(2, manifest.Cards.Values.Count(c => c.GroupName == "册"));
    }

    [Fact]
    public void Confirmed_sheets_cut_every_card_and_carry_recipients_into_the_private_cards()
    {
        var package = FixturePackage();
        var proposals = CardSheetProposals.Propose(package, CardSheet.LoadAll(Assets));

        Assert.Equal(
            [("册", 5), ("单卡", 1), ("单卡", 1), ("调查", 4), ("调查", 8)],
            proposals.Select(p => (p.GroupName, p.Detected.CardCount)).Order());
        var entries = new Dictionary<string, IReadOnlyList<CardSheet>>(StringComparer.OrdinalIgnoreCase);
        foreach (var proposal in proposals.Where(p => p.Detected.CardCount > 1))
        {
            var d = proposal.Detected;
            // 「调查1」那版按角色领取：第一格给甲，其余留给主持人开局时选。
            var grant = proposal.Name == "调查1";
            var recipients = grant ? new Dictionary<string, string> { ["r0c0"] = "甲", ["r0c1"] = "不存在的角色" } : [];
            var (key, sheet) = proposal.ToSheet(false, d.Rows, d.Columns, d.Slots, d.FaceMirrored, grant, recipients);
            entries[key] = [sheet];
        }

        CardSheet.Save(Assets, proposals.SelectMany(p => p.Keys), entries);
        var manifest = TabletPackagePreparer.Prepare(package, Assets, AllMaterials(package), CardSheet.LoadAll(Assets));

        Assert.All(manifest.Groups.Values, g => Assert.True(g.IsReady, g.GroupName));
        Assert.Equal(12, manifest.Cards.Values.Count(c => c.GroupName == "调查"));
        Assert.Equal(5, manifest.Cards.Values.Count(c => c.GroupName == "册"));
        Assert.Equal(2, manifest.Cards.Values.Count(c => c.GroupName == "单卡"));
        var granted = manifest.Cards.Values.Where(c => c.RequiresGrant).ToArray();
        Assert.Equal(8, granted.Length);
        Assert.Equal(["甲"], granted.Where(c => c.RecipientRoleId is not null).Select(c => c.RecipientRoleId));
        // 列表面是字少的「正」，翻面是卡面「反」；同一格配成一张。
        var first = granted.OrderBy(c => c.SourceOrder).First();
        Assert.Contains("正", Path.GetFileName(package.SourceFiles.Single(f => f.FileId == manifest.Assets[first.FrontAssetId].SourceFileId).PrivatePath));
        Assert.Equal(manifest.Assets[first.FrontAssetId].Slot, manifest.Assets[first.BackAssetId!].Slot);
        Assert.Equal(manifest.Cards.Count, manifest.Cards.Values.Select(c => c.DisplayName + c.GroupName).Distinct().Count());
    }

    [Fact]
    public void Saved_layouts_follow_the_source_hash_so_a_new_package_id_still_finds_them()
    {
        var package = FixturePackage();
        var proposal = CardSheetProposals.Propose(package, CardSheet.LoadAll(Assets)).First(p => p.Name == "随身物品1");
        var d = proposal.Detected;
        var (key, sheet) = proposal.ToSheet(true, d.Rows, d.Columns, d.Slots, false, true, new Dictionary<string, string>());
        CardSheet.Save(Assets, proposal.Keys, new Dictionary<string, IReadOnlyList<CardSheet>> { [key] = [sheet] });

        var renamed = package with { PackageId = "pkg-another-id" };
        var again = CardSheetProposals.Propose(renamed, CardSheet.LoadAll(Assets)).First(p => p.Name == "随身物品1");

        Assert.NotNull(again.Saved);
        Assert.True(again.Saved!.RequiresGrant);
        // 翻转过：列表面换成了原来的卡面那张。
        Assert.Equal(proposal.Face!.File.FileId, again.Listed.File.FileId);
    }

    [Fact]
    public void Private_cards_are_written_only_to_the_access_controlled_sidecar()
    {
        var package = FixturePackage();
        var packagesDir = Path.Combine(_root, "packages");
        Directory.CreateDirectory(packagesDir);
        var packagePath = Path.Combine(packagesDir, package.PackageId + "-1.json");
        var proposal = CardSheetProposals.Propose(package, CardSheet.LoadAll(Assets)).First(p => p.Name == "调查1");
        var d = proposal.Detected;
        var (key, sheet) = proposal.ToSheet(false, d.Rows, d.Columns, d.Slots, false, true, new Dictionary<string, string>());
        CardSheet.Save(Assets, proposal.Keys, new Dictionary<string, IReadOnlyList<CardSheet>> { [key] = [sheet] });

        var prepared = TabletMaterials.Reprepare(package, packagePath);

        Assert.Equal(8, prepared.Tablet!.Cards.Values.Count(c => c.RequiresGrant));
        Assert.True(File.Exists(Path.Combine(Assets, package.PackageId + ".tablet.private.json")));
        Assert.False(File.Exists(Path.Combine(Assets, package.PackageId + ".tablet.json")));
    }

    private static IReadOnlySet<string> AllMaterials(ScriptPackage package) =>
        package.Materials.Select(m => m.MaterialId).ToHashSet(StringComparer.Ordinal);

    /// <summary>三组合成材料：「调查」整版图片（3×3 空一格 + 2×2）、「册」整版 PDF、「单卡」一卡一文件；两个角色。</summary>
    private ScriptPackage FixturePackage()
    {
        var source = Path.Combine(FixturePath.Locate(), "card-sheets");
        var copy = Path.Combine(_root, "source");
        foreach (var file in Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories))
        {
            var target = Path.Combine(copy, Path.GetRelativePath(source, file));
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Copy(file, target);
        }

        var groups = new (string Group, string Path)[]
        {
            ("调查", "grid/调查1正.png"), ("调查", "grid/调查1反.png"),
            ("调查", "grid/随身物品1正.png"), ("调查", "grid/随身物品1反.png"),
            ("册", "sheet.pdf"),
            ("单卡", "single/1.png"), ("单卡", "single/1背.png"), ("单卡", "single/2.png"), ("单卡", "single/2背.png"),
        };
        var files = new List<SourceFile>();
        var spans = new List<SourceSpan>();
        foreach (var (group, relative) in groups)
        {
            var path = Path.Combine(copy, relative.Replace('/', Path.DirectorySeparatorChar));
            var pdf = path.EndsWith(".pdf", StringComparison.Ordinal);
            var file = new SourceFile
            {
                FileId = $"{group}-{Path.GetFileNameWithoutExtension(path)}",
                PrivatePath = path,
                ContentHash = TabletAssetBuilder.ComputeFileHash(path),
                PageCount = pdf ? 2 : 1,
                Origin = SourceOrder.PageOrder,
                ToolIdentity = "synthetic",
                ParseState = FileParseState.Complete,
            };
            files.Add(file);
            for (var page = 1; page <= file.PageCount; page++)
            {
                // 卡面（「反」、PDF 第 2 页、没标记的单卡）识别出的字多，卡背字少。
                var face = pdf ? page == 2 : relative.Contains('反') || !relative.Contains('正') && !relative.Contains('背');
                spans.Add(new SourceSpan
                {
                    SpanId = $"{file.FileId}-p{page}",
                    FileId = file.FileId,
                    PageNumber = page,
                    BlockNumber = 1,
                    ToolLocator = $"doc:{file.FileId}/page:{page}/block:1",
                    TextHash = new string('a', 64),
                    OriginalText = face ? new string('字', 80) : "签",
                });
            }
        }

        return new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-synthetic-card-sheets",
            Version = "1",
            Title = "合成整版测试",
            PlayerCount = 2,
            ManifestHash = new string('b', 64),
            ContentHash = new string('c', 64),
            SourceFiles = files,
            Spans = spans,
            Segments = [],
            Roles =
            [
                new RoleIndex { RoleId = "甲", PrivateMaterialRef = "角色本：甲", SourceSpanIds = [] },
                new RoleIndex { RoleId = "乙", PrivateMaterialRef = "角色本：乙", SourceSpanIds = [] },
            ],
            Phases = [],
            Materials = groups.Select(g => g.Group).Distinct().Select(group => new Material
            {
                MaterialId = group,
                Label = group,
                SourceSpanIds = [.. spans.Where(s => s.FileId.StartsWith(group + "-", StringComparison.Ordinal)).Select(s => s.SpanId)],
            }).ToArray(),
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = string.Empty, IsConfirmedByHuman = false },
            Validation = PackageValidationState.Ready,
        };
    }
}
