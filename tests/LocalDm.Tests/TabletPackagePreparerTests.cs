using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

/// <summary>
/// 平板资产准备的拒绝与冻结行为。输入只用测试里生成的图片和合成包。
/// </summary>
public sealed class TabletPackagePreparerTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-tablet-preparer-" + Guid.NewGuid().ToString("N"));

    public TabletPackagePreparerTests() => Directory.CreateDirectory(_root);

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

    [Fact]
    public void An_unconfirmed_contact_sheet_stays_paused_and_is_not_materialized_as_a_card()
    {
        // 一张编号文件里有两个不同色块，默认布局未知，不能整张当作一张 Ready 卡。
        var package = CreatePackage(("clues", "1.png", 1));
        var source = package.SourceFiles[0];
        File.WriteAllBytes(source.PrivatePath, PngCodec.Encode(ContactSheetImage()));
        package = package with
        {
            SourceFiles = [source with { ContentHash = TabletAssetBuilder.ComputeFileHash(source.PrivatePath) }],
        };

        var manifest = TabletPackagePreparer.Prepare(package, Path.Combine(_root, "assets"), allowPublicHandbook: true);

        var card = Assert.Single(manifest.Cards.Values);
        Assert.False(manifest.Groups["clues"].IsReady);
        Assert.Equal(TabletNotReadyReason.CropUnconfirmed, manifest.Groups["clues"].Reason);
        Assert.Equal(TabletCardPreparationState.NotReady, card.PreparationState);
        Assert.Equal(TabletNotReadyReason.CropUnconfirmed, card.NotReadyReason);
        Assert.Empty(manifest.Assets);
    }

    [Fact]
    public void A_pdf_group_becomes_one_ready_card_per_page_without_confirmation()
    {
        var pdfPath = Path.Combine(_root, "round.pdf");
        PackageRoleSourceTests.WriteTwoPagePdf(pdfPath);
        var package = CreatePackage(("round", "1.png", 1));
        var pdf = package.SourceFiles[0] with
        {
            FileId = "pdf-file",
            PrivatePath = pdfPath,
            ContentHash = TabletAssetBuilder.ComputeFileHash(pdfPath),
            PageCount = 2,
        };
        // 识别只在第 1 页找到两块文字：材料里同一个 PDF 重复出现，第 2 页没有 span，也必须出卡。
        var first = package.Spans[0] with { FileId = pdf.FileId };
        var second = first with { SpanId = "span-1", BlockNumber = 2 };
        package = package with
        {
            SourceFiles = [pdf],
            Spans = [first, second],
            Materials = [package.Materials[0] with { SourceSpanIds = [first.SpanId, second.SpanId] }],
        };

        var manifest = TabletPackagePreparer.Prepare(package, Path.Combine(_root, "assets"), allowPublicHandbook: true);

        Assert.True(manifest.Groups["round"].IsReady);
        Assert.Equal(["第 1 页", "第 2 页"], manifest.Cards.Values.OrderBy(c => c.SourceOrder).Select(c => c.DisplayName));
        Assert.All(manifest.Cards.Values, card =>
        {
            Assert.Equal(TabletCardPreparationState.Ready, card.PreparationState);
            Assert.Null(card.BackAssetId);
        });
        var assets = manifest.Assets.Values.OrderBy(a => a.SourcePageNumber).ToArray();
        Assert.Equal([1, 2], assets.Select(a => a.SourcePageNumber));
        Assert.All(assets, asset =>
        {
            Assert.Equal(TabletAssetKind.CardFront, asset.Kind);
            Assert.EndsWith(".png", asset.RelativePath);
        });
        var bytes = assets.Select(a => File.ReadAllBytes(Path.Combine(
            _root, "assets", manifest.AssetRootFingerprint, a.RelativePath.Replace('/', Path.DirectorySeparatorChar)))).ToArray();
        Assert.False(bytes[0].SequenceEqual(bytes[1]));
    }

    [Fact]
    public void A_pdf_back_and_face_sheet_is_cut_into_single_cards_with_the_label_side_listed_first()
    {
        // 一页卡背、一页卡面的整版拍照：按量好的版式逐格切开，同一槽位配成一张卡。
        var pdfPath = Path.Combine(_root, "sheet.pdf");
        PackageRoleSourceTests.WriteTwoPagePdf(pdfPath);
        var package = CreatePackage(("round", "1.png", 1));
        var pdf = package.SourceFiles[0] with
        {
            FileId = "pdf-file",
            PrivatePath = pdfPath,
            ContentHash = TabletAssetBuilder.ComputeFileHash(pdfPath),
            PageCount = 2,
        };
        var span = package.Spans[0] with { FileId = pdf.FileId };
        package = package with
        {
            SourceFiles = [pdf],
            Spans = [span],
            Materials = [package.Materials[0] with { SourceSpanIds = [span.SpanId] }],
        };
        var sheet = new CardSheet
        {
            BackPage = 1,
            FacePage = 2,
            Rows = 2,
            Columns = 2,
            BackRegion = new PixelRegion(0, 0, 400, 600),
            FaceRegion = new PixelRegion(20, 20, 400, 600),
            Slots = [new GridSlot(0, 0), new GridSlot(0, 1), new GridSlot(1, 0)],
        };

        var manifest = TabletPackagePreparer.Prepare(
            package,
            Path.Combine(_root, "assets"),
            pdfCardSheets: new Dictionary<string, IReadOnlyList<CardSheet>> { [pdf.ContentHash] = [sheet] });

        Assert.True(manifest.Groups["round"].IsReady);
        var cards = manifest.Cards.Values.OrderBy(c => c.SourceOrder).ToArray();
        Assert.Equal(["第 1 张", "第 2 张", "第 3 张"], cards.Select(c => c.DisplayName));
        Assert.All(cards, card =>
        {
            Assert.Equal(TabletCardPreparationState.Ready, card.PreparationState);
            // 列表先显示印着标签的卡背，翻面才看到线索。
            var listed = manifest.Assets[card.FrontAssetId];
            var flipped = manifest.Assets[card.BackAssetId!];
            Assert.Equal(1, listed.SourcePageNumber);
            Assert.Equal(2, flipped.SourcePageNumber);
            Assert.Equal(listed.Slot, flipped.Slot);
            Assert.Equal(200, listed.CropRegion!.Value.Width);
            Assert.Equal(300, listed.CropRegion!.Value.Height);
        });
        Assert.Equal(new GridSlot(1, 0), manifest.Assets[cards[2].BackAssetId!].Slot);
        Assert.Equal(new PixelRegion(20, 320, 200, 300), manifest.Assets[cards[2].BackAssetId!].CropRegion);
        Assert.Equal(6, manifest.Assets.Values.Count(a => a.Kind is TabletAssetKind.CardFront or TabletAssetKind.CardBack));
    }

    [Fact]
    public void Confirmed_single_card_group_materializes_its_card()
    {
        var package = CreatePackage(("clues", "1.png", 7));

        var manifest = TabletPackagePreparer.Prepare(
            package,
            Path.Combine(_root, "assets"),
            new HashSet<string>(["clues"], StringComparer.Ordinal));

        var card = Assert.Single(manifest.Cards.Values);
        Assert.True(manifest.Groups["clues"].IsReady);
        Assert.Equal(TabletCardPreparationState.Ready, card.PreparationState);
        var asset = manifest.Assets[card.FrontAssetId];
        var path = Path.Combine(
            _root,
            "assets",
            manifest.AssetRootFingerprint,
            asset.RelativePath.Replace('/', Path.DirectorySeparatorChar));
        Assert.Equal(File.ReadAllBytes(package.SourceFiles[0].PrivatePath), File.ReadAllBytes(path));
    }

    [Fact]
    public void A_card_back_asset_keeps_the_back_file_as_its_source()
    {
        var package = CreatePackage(("clues", "1.png", 3), ("clues", "1背.png", 9));

        var manifest = TabletPackagePreparer.Prepare(
            package,
            Path.Combine(_root, "assets"),
            new HashSet<string>(["clues"], StringComparer.Ordinal));

        var card = Assert.Single(manifest.Cards.Values);
        var backAsset = manifest.Assets[card.BackAssetId!];
        Assert.Equal("file-1", backAsset.SourceFileId);
        Assert.Equal(package.SourceFiles[1].ContentHash, backAsset.SourceContentHash);
        Assert.Equal(TabletCardPreparationState.Ready, card.PreparationState);
    }

    [Fact]
    public void Similar_material_names_keep_their_card_files_distinct()
    {
        var package = CreatePackage(
            ("A.B", "1.png", 3),
            ("A B", "1.png", 9));

        var manifest = TabletPackagePreparer.Prepare(
            package,
            Path.Combine(_root, "assets"),
            new HashSet<string>(["A.B", "A B"], StringComparer.Ordinal));

        var first = manifest.Cards["A.B-1"];
        var second = manifest.Cards["A B-1"];
        var firstAsset = manifest.Assets[first.FrontAssetId];
        var secondAsset = manifest.Assets[second.FrontAssetId];
        Assert.NotEqual(firstAsset.RelativePath, secondAsset.RelativePath);

        var assetRoot = Path.Combine(_root, "assets", manifest.AssetRootFingerprint);
        var firstBytes = File.ReadAllBytes(Path.Combine(assetRoot, firstAsset.RelativePath.Replace('/', Path.DirectorySeparatorChar)));
        var secondBytes = File.ReadAllBytes(Path.Combine(assetRoot, secondAsset.RelativePath.Replace('/', Path.DirectorySeparatorChar)));
        Assert.Equal(File.ReadAllBytes(package.SourceFiles[0].PrivatePath), firstBytes);
        Assert.Equal(File.ReadAllBytes(package.SourceFiles[1].PrivatePath), secondBytes);
        Assert.NotEqual(firstAsset.ContentHash, secondAsset.ContentHash);
    }

    [Fact]
    public void Sidecar_is_regenerated_for_changed_sources_legacy_or_corrupt_manifest()
    {
        var package = CreatePackage(("clues", "1.png", 3));
        var path = Path.Combine(_root, "packages", "synthetic.json");
        var assets = TabletMaterials.AssetsDirectory(path);
        var sidecar = Path.Combine(assets, package.PackageId + ".tablet.json");
        var first = TabletMaterials.Ensure(package, path).Tablet!;
        Assert.Null(first.SidecarSourceFingerprint);
        var oldJson = File.ReadAllText(sidecar);
        Assert.NotNull(System.Text.Json.JsonSerializer.Deserialize<TabletManifest>(oldJson)!.SidecarSourceFingerprint);

        // 老格式即使目录存在也不复用。
        File.WriteAllText(sidecar, System.Text.Json.JsonSerializer.Serialize(first));
        TabletMaterials.Ensure(package, path);
        Assert.NotNull(System.Text.Json.JsonSerializer.Deserialize<TabletManifest>(File.ReadAllText(sidecar))!.SidecarSourceFingerprint);
        File.WriteAllText(sidecar, "{");
        Assert.NotNull(TabletMaterials.Ensure(package, path).Tablet);

        var source = package.SourceFiles[0];
        File.WriteAllBytes(source.PrivatePath, PngCodec.Encode(SolidImage(9)));
        var changed = package with { SourceFiles = [source with { ContentHash = TabletAssetBuilder.ComputeFileHash(source.PrivatePath) }] };
        File.WriteAllText(sidecar, oldJson);
        var regenerated = TabletMaterials.Ensure(changed, path).Tablet!;
        Assert.NotEqual(first.AssetRootFingerprint, regenerated.AssetRootFingerprint);

        var other = changed with { PackageId = "other-package" };
        var otherSidecar = Path.Combine(assets, other.PackageId + ".tablet.json");
        File.Copy(sidecar, otherSidecar);
        TabletMaterials.Ensure(other, path);
        Assert.NotEqual(File.ReadAllText(sidecar), File.ReadAllText(otherSidecar));
        Assert.Empty(Directory.GetFiles(assets, "*.tmp"));
    }

    [Fact]
    public void The_asset_root_fingerprint_includes_role_source_content()
    {
        var package = CreatePackage(("clues", "1.png", 3));
        var source = package.SourceFiles[0];
        var rolePackage = package with
        {
            Roles = [new RoleIndex
            {
                RoleId = "role",
                PrivateMaterialRef = "synthetic",
                SourceSpanIds = [package.Spans[0].SpanId],
            }],
        };

        var first = TabletPackagePreparer.Prepare(rolePackage, Path.Combine(_root, "assets"));
        File.WriteAllBytes(source.PrivatePath, PngCodec.Encode(SolidImage(8)));
        var changedPackage = rolePackage with
        {
            SourceFiles = [source with { ContentHash = TabletAssetBuilder.ComputeFileHash(source.PrivatePath) }],
        };
        var second = TabletPackagePreparer.Prepare(changedPackage, Path.Combine(_root, "assets"));

        Assert.NotEqual(first.AssetRootFingerprint, second.AssetRootFingerprint);
    }

    [Fact]
    public void The_handbook_file_is_rendered_page_by_page_and_role_and_clue_files_are_not()
    {
        var package = CreatePackage(("clues", "1.png", 3), ("roles", "r.png", 5), ("hb", "h.png", 6));
        var pdfPath = Path.Combine(_root, "handbook.pdf");
        PackageRoleSourceTests.WriteTwoPagePdf(pdfPath);
        var handbook = package.SourceFiles[2] with
        {
            PrivatePath = pdfPath,
            ContentHash = TabletAssetBuilder.ComputeFileHash(pdfPath),
            PageCount = 2,
        };
        // 手册第 1 页经审核为公共流程（Public），第 2 页未审核/不入包（无 span）：
        // 只有第 1 页进 PublicHandbookPageAssetIds，第 2 页绝不混入。
        var hbSpan = new SourceSpan
        {
            SpanId = "hb-p1",
            FileId = handbook.FileId,
            PageNumber = 1,
            BlockNumber = 0,
            ToolLocator = $"doc:{handbook.FileId}/page:1",
            TextHash = new string('b', 64),
            OriginalText = "公开流程首页",
        };
        var hbSegment = new CanonicalSegment
        {
            SegmentId = "seg-hb-1",
            OriginalText = "公开流程首页",
            SourceSpanIds = [hbSpan.SpanId],
            Visibility = SegmentVisibility.Public,
        };
        package = package with
        {
            SourceFiles = [package.SourceFiles[0], package.SourceFiles[1], handbook],
            Spans = [.. package.Spans.Where(s => s.FileId != handbook.FileId), hbSpan],
            Materials = [package.Materials[0]],
            Segments = [.. package.Segments, hbSegment],
            Roles = [new RoleIndex
            {
                RoleId = "role",
                PrivateMaterialRef = "synthetic",
                SourceSpanIds = [package.Spans[1].SpanId],
            }],
        };

        var manifest = TabletPackagePreparer.Prepare(package, Path.Combine(_root, "assets"), allowPublicHandbook: true);

        Assert.Empty(manifest.HandbookPageAssetIds);
        var pages = manifest.PublicHandbookPageAssetIds.Select(id => manifest.Assets[id]).ToArray();
        Assert.Equal([1], pages.Select(page => page.SourcePageNumber));
        Assert.All(pages, page =>
        {
            Assert.Equal(TabletAssetKind.HandbookPage, page.Kind);
            Assert.Equal(handbook.FileId, page.SourceFileId);
        });
        Assert.DoesNotContain(manifest.Cards.Values, card => card.SourceFileId == handbook.FileId);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void A_declared_card_back_that_is_missing_or_changed_pauses_its_group(bool removeBack)
    {
        const string group = "clues";
        var package = CreatePackage((group, "1.png", 1), (group, "1背.png", 2));
        var back = package.SourceFiles.Single(file => file.PrivatePath.EndsWith("1背.png", StringComparison.Ordinal));
        if (removeBack)
        {
            File.Delete(back.PrivatePath);
        }
        else
        {
            File.WriteAllBytes(back.PrivatePath, PngCodec.Encode(SolidImage(4)));
        }

        var manifest = TabletPackagePreparer.Prepare(
            package,
            Path.Combine(_root, "assets"),
            new HashSet<string>([group], StringComparer.Ordinal));

        Assert.False(manifest.Groups[group].IsReady);
        Assert.Equal(TabletNotReadyReason.AssetMissing, manifest.Groups[group].Reason);
        var card = Assert.Single(manifest.Cards.Values);
        Assert.Equal(TabletCardPreparationState.NotReady, card.PreparationState);
        Assert.Equal(TabletNotReadyReason.AssetMissing, card.NotReadyReason);
        Assert.NotNull(card.BackAssetId);
        Assert.Empty(manifest.Assets);
    }

    [Fact]
    public void Small_high_count_token_sheet_is_excluded_from_tablet_while_normal_cards_and_sizes_stay()
    {
        // 道具组里有 8×8 小像素物理计数卡（64 张、单格 610×429）和一张普通海报（单卡 16×24）：
        // 物理计数卡不进平板，海报保留，并且资产与目录都带真实宽高。
        var package = CreatePackage(("道具", "AP卡正.png", 1), ("道具", "海报.png", 2)) with { PlayerCount = 6 };
        var posterFile = package.SourceFiles[1];
        File.WriteAllBytes(posterFile.PrivatePath, PngCodec.Encode(new RasterImage(16, 24)));
        var tokenFile = package.SourceFiles[0];
        package = package with
        {
            SourceFiles =
            [
                tokenFile,
                posterFile with { ContentHash = TabletAssetBuilder.ComputeFileHash(posterFile.PrivatePath) },
            ],
        };

        var tokenSheet = new CardSheet
        {
            BackPage = 1,
            FacePage = 1,
            Rows = 8,
            Columns = 8,
            BackRegion = new PixelRegion(0, 0, 8 * 610, 8 * 429),
            FaceRegion = new PixelRegion(0, 0, 8 * 610, 8 * 429),
        };

        var manifest = TabletPackagePreparer.Prepare(
            package,
            Path.Combine(_root, "assets"),
            new HashSet<string>(["道具"], StringComparer.Ordinal),
            pdfCardSheets: new Dictionary<string, IReadOnlyList<CardSheet>> { [tokenFile.ContentHash] = [tokenSheet] });

        Assert.True(manifest.Groups["道具"].IsReady);
        var onlyCard = Assert.Single(manifest.Cards.Values);
        Assert.Equal("海报", onlyCard.DisplayName);
        var frontAsset = manifest.Assets[onlyCard.FrontAssetId];
        Assert.Equal(16, frontAsset.PixelWidth);
        Assert.Equal(24, frontAsset.PixelHeight);

        var catalogItem = Assert.Single(TabletQueries.BuildCatalog(manifest));
        Assert.Equal(16, catalogItem.FrontWidth);
        Assert.Equal(24, catalogItem.FrontHeight);
        // 平板按内容哈希把卡面存到本地：目录必须带上正面哈希，无背面时背面哈希为空。
        Assert.Equal(frontAsset.ContentHash, catalogItem.FrontHash);
        Assert.Equal(onlyCard.BackAssetId is null ? null : manifest.Assets[onlyCard.BackAssetId].ContentHash, catalogItem.BackHash);
    }

    [Fact]
    public void Secret_cards_are_sorted_to_the_end_of_their_group_in_catalog()
    {
        var package = CreatePackage(
            ("记忆", "秘密线索00.png", 1),
            ("记忆", "线索01.png", 2),
            ("记忆", "线索02.png", 3));

        var manifest = TabletPackagePreparer.Prepare(
            package,
            Path.Combine(_root, "assets"),
            new HashSet<string>(["记忆"], StringComparer.Ordinal));

        var names = TabletQueries.BuildCatalog(manifest).Select(c => c.DisplayName).ToArray();
        Assert.Equal(["线索01", "线索02", "秘密线索00"], names);
    }

    private ScriptPackage CreatePackage(params (string Group, string FileName, byte Marker)[] sourceSpecs)
    {
        var sourceFiles = new List<SourceFile>();
        var spans = new List<SourceSpan>();
        var materialSpans = new Dictionary<string, List<string>>(StringComparer.Ordinal);

        for (var index = 0; index < sourceSpecs.Length; index++)
        {
            var spec = sourceSpecs[index];
            var sourceDirectory = Path.Combine(_root, $"source-{index}");
            Directory.CreateDirectory(sourceDirectory);
            var path = Path.Combine(sourceDirectory, spec.FileName);
            File.WriteAllBytes(path, PngCodec.Encode(SolidImage(spec.Marker)));
            var fileId = $"file-{index}";
            var spanId = $"span-{index}";
            sourceFiles.Add(new SourceFile
            {
                FileId = fileId,
                PrivatePath = path,
                ContentHash = TabletAssetBuilder.ComputeFileHash(path),
                PageCount = 1,
                Origin = SourceOrder.PageOrder,
                ToolIdentity = "synthetic",
                ParseState = FileParseState.Complete,
            });
            spans.Add(new SourceSpan
            {
                SpanId = spanId,
                FileId = fileId,
                PageNumber = 1,
                BlockNumber = 1,
                ToolLocator = $"doc:{fileId}/page:1/block:1",
                TextHash = new string('a', 64),
                OriginalText = "synthetic",
            });
            if (!materialSpans.TryGetValue(spec.Group, out var ids))
            {
                ids = [];
                materialSpans.Add(spec.Group, ids);
            }

            ids.Add(spanId);
        }

        return new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-synthetic-tablet-preparer",
            Version = "1",
            Title = "合成平板准备测试",
            PlayerCount = 1,
            ManifestHash = new string('b', 64),
            ContentHash = new string('c', 64),
            SourceFiles = sourceFiles,
            Spans = spans,
            Segments = [],
            Roles = [],
            Phases = [],
            Materials = materialSpans.Select(pair => new Material
            {
                MaterialId = pair.Key,
                Label = pair.Key,
                SourceSpanIds = pair.Value,
            }).ToArray(),
            Truth = new TruthSection
            {
                RevealedSegmentIds = [],
                PrivateText = string.Empty,
                IsConfirmedByHuman = false,
            },
            Validation = PackageValidationState.Ready,
        };
    }

    private static RasterImage SolidImage(byte marker)
    {
        var image = new RasterImage(8, 8);
        for (var y = 0; y < image.Height; y++)
        {
            for (var x = 0; x < image.Width; x++)
            {
                image.Set(x, y, (marker, marker, marker));
            }
        }

        return image;
    }

    private static RasterImage ContactSheetImage()
    {
        var image = new RasterImage(8, 4);
        for (var y = 0; y < image.Height; y++)
        {
            for (var x = 0; x < image.Width; x++)
            {
                var marker = (byte)(x < image.Width / 2 ? 1 : 2);
                image.Set(x, y, (marker, marker, marker));
            }
        }

        return image;
    }
}
