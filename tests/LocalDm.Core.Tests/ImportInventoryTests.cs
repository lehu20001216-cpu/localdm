using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Documents;
using LocalDm.Infrastructure.Import;
using LocalDm.Tablet;

namespace LocalDm.Tests;

/// <summary>
/// 剧本导入「入库登记」清单、「开本资料」、角色海报、官方勘误与 BGM 歌单/用法测试（全部使用合成夹具，禁止读取 stories/）。
/// </summary>
public sealed class ImportInventoryTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-inventory-" + Guid.NewGuid().ToString("N"));

    public ImportInventoryTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
            // 清理失败不影响断言
        }
    }

    private sealed class StubExtractor : IPageExtractor
    {
        public Task<ToolIdentity> GetIdentityAsync(CancellationToken cancellationToken) =>
            Task.FromResult(new ToolIdentity { Tool = "stub-ocr", Version = "1.0", AppOwnedHome = "local" });

        public Task<ImportFileResult> ExtractAsync(
            string fileId,
            string absolutePath,
            DataConsent consent,
            CancellationToken cancellationToken)
        {
            var kind = ScriptFileTypes.IsPdf(absolutePath) ? DocumentKind.ScanPdf : DocumentKind.Image;
            var source = SourceIndex.BuildSourceFile(fileId, absolutePath, kind, 1, SourceOrder.ManifestOrder, "stub-ocr 1.0");
            var text = $"合成正文 {Path.GetFileName(absolutePath)}";
            var span = new SourceSpan
            {
                SpanId = $"{fileId}-b0",
                FileId = fileId,
                PageNumber = 1,
                BlockNumber = 0,
                ToolLocator = "p1:b0",
                TextHash = SourceIndex.ComputeTextHash(text),
                OriginalText = text,
            };
            return Task.FromResult(new ImportFileResult(
                fileId,
                ImportFileState.Complete,
                true,
                source,
                [span],
                [],
                null,
                null));
        }
    }

    private sealed class FakeBgmOcr : IFallbackOcr
    {
        private readonly Dictionary<string, string> _textByFileName;

        public FakeBgmOcr(Dictionary<string, string> textByFileName)
        {
            _textByFileName = textByFileName;
        }

        public string Name => "fake-ocr";

        public Task<IReadOnlyList<ExtractionBatch>> TryReadAsync(string imagePath, CancellationToken cancellationToken)
        {
            var fileName = Path.GetFileName(imagePath);
            if (_textByFileName.TryGetValue(fileName, out var text))
            {
                IReadOnlyList<ExtractionBatch> batches =
                [
                    new ExtractionBatch
                    {
                        Locator = "doc:fake/tier:ocr/page:1/block:0",
                        Text = text,
                        StartOffset = 0,
                        EndOffset = text.Length,
                        PageRange = "1",
                        StartLocator = "doc:fake/tier:ocr/page:1",
                    },
                ];
                return Task.FromResult(batches);
            }

            return Task.FromResult<IReadOnlyList<ExtractionBatch>>([]);
        }
    }

    private sealed class RecordingCueBus : IShowControlBus
    {
        public List<ShowControlCue> Published { get; } = [];

        public bool TryPublish(ShowControlCue cue)
        {
            Published.Add(cue);
            return true;
        }

        public IDisposable Subscribe(Action<ShowControlCue> subscriber) => new NoopDisposable();

        private sealed class NoopDisposable : IDisposable
        {
            public void Dispose() { }
        }
    }

    private string CreateSyntheticStoryFixture(out byte[] posterBytes, out byte[] uniqueZipMemberBytes)
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "synthetic-story")).FullName;

        // 1. 手册 PDF
        WriteFile(story, "组织者手册/组织者手册.pdf", MinimalPdfBytes());
        // 2. 角色 PDF（甲、乙）
        WriteFile(story, "角色本/甲.pdf", MinimalPdfBytes());
        WriteFile(story, "角色本/乙.pdf", MinimalPdfBytes());
        // 3. 线索图
        WriteFile(story, "线索卡牌/01.jpg", CreateMinimalJpeg(0x11));
        // 4. mp3
        WriteFile(story, "音频/MANYO - Cruel night.mp3", Encoding.UTF8.GetBytes("ID3-SYNTHETIC-MP3-1"));
        // 5. 主海报 jpg
        posterBytes = CreateMinimalJpeg(0x22);
        WriteFile(story, "3.开本资料/背景.jpg", posterBytes);
        // 6. txt（参考链接）
        WriteFile(story, "3.开本资料/歌单链接.txt", Encoding.UTF8.GetBytes("https://music.163.com/playlist?id=123456"));
        // 7. docx（真 docx 勘误）
        WriteFile(story, "3.开本资料/主持勘误.docx", CreateMinimalDocx("第一幕勘误：钥匙实际在书房抽屉，与手册冲突时以本条为准。"));
        // 8. zip：含 1 个与文件夹中已有文件（背景.jpg）哈希相同的重复成员 + 1 个不重复成员
        uniqueZipMemberBytes = Encoding.UTF8.GetBytes("SYNTHETIC-UNIQUE-ZIP-MEMBER-PAYLOAD");
        var zipPath = Path.Combine(story, "3.开本资料", "补充包.zip");
        Directory.CreateDirectory(Path.GetDirectoryName(zipPath)!);
        using (var archive = ZipFile.Open(zipPath, ZipArchiveMode.Create))
        {
            var dup = archive.CreateEntry("重复背景.jpg");
            using (var s = dup.Open()) s.Write(posterBytes);

            var unique = archive.CreateEntry("未知附件.dat");
            using (var s = unique.Open()) s.Write(uniqueZipMemberBytes);
        }
        // 9. thumbs.db 系统杂项
        WriteFile(story, "thumbs.db", Encoding.UTF8.GetBytes("THUMBS-DB-JUNK"));

        return story;
    }

    [Fact]
    public void Scan_classifies_opening_material_folder_without_breaking_organizer_flow()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "scan-opening")).FullName;
        WriteFile(story, "组织者手册/开本流程.pdf", MinimalPdfBytes());
        WriteFile(story, "3.开本资料/背景.jpg", CreateMinimalJpeg(0x33));
        WriteFile(story, "海报/角色海报_甲.jpg", CreateMinimalJpeg(0x44));
        WriteFile(story, "角色本/甲.pdf", MinimalPdfBytes());

        var service = new ScriptImportService(new ScriptImportOptions { DataRoot = _root });
        var scan = service.Scan(story);

        Assert.Equal(ScriptGroupKind.Organizer, Assert.Single(scan.Groups, g => g.Name == "开本流程").Kind);
        Assert.Equal(ScriptGroupKind.OpeningMaterial, Assert.Single(scan.Groups, g => g.Name == "3.开本资料").Kind);
        Assert.Equal(ScriptGroupKind.OpeningMaterial, Assert.Single(scan.Groups, g => g.Name == "海报").Kind);
        Assert.Equal(ScriptGroupKind.Role, Assert.Single(scan.Groups, g => g.Name == "甲").Kind);
    }

    [Fact]
    public async Task Import_registers_every_file_deduplicates_zip_and_parses_errata_and_reference_links()
    {
        var ct = TestContext.Current.CancellationToken;
        var story = CreateSyntheticStoryFixture(out var posterBytes, out var uniqueZipBytes);
        var dataRoot = Directory.CreateDirectory(Path.Combine(_root, "data")).FullName;
        var service = new ScriptImportService(new ScriptImportOptions
        {
            DataRoot = dataRoot,
            Extractor = new StubExtractor(),
        });

        var scan = service.Scan(story);
        Assert.Contains(scan.Groups, g => g.Kind == ScriptGroupKind.OpeningMaterial && g.Name == "3.开本资料");

        var extraction = await service.ExtractAsync(story, scan.Groups, progress: null, ct);
        Assert.False(extraction.IsBlocked);
        Assert.Empty(extraction.FailedPages);
        // 开本资料分组不跑 OCR，不混入识别页
        Assert.DoesNotContain(extraction.Pages, p => p.Group == "3.开本资料");

        var flow = new ScriptFlow
        {
            Steps =
            [
                new ScriptFlowStep
                {
                    StepId = "s1",
                    Title = "开场",
                    Kind = ScriptStepKind.Intro,
                    Hint = "开场提示",
                    SourceRef = "组织者手册 p1",
                },
            ],
            Layering = new ScriptLayering
            {
                OrganizerGroup = "组织者手册",
                GroupKinds = scan.Groups.ToDictionary(g => g.Name, g => g.Kind.ToString(), StringComparer.Ordinal),
                PublicPages = [1],
                PublicLayerReviewConfirmed = true,
            },
        };
        flow = flow with
        {
            Layering = flow.Layering! with
            {
                PublicLayerReviewFingerprint = ScriptLayering.ComputeReviewFingerprint(extraction.Sources, flow.Layering!),
            },
        };

        var built = await service.BuildAsync(extraction, "合成清单剧本", 4, flow, ct);
        var inventory = built.Build.Package.ImportInventory;
        Assert.NotNull(inventory);

        // 核心断言：清单行数 = 文件夹文件数 (10) + zip 中去重后的成员数 (1) = 11
        Assert.Equal(10, inventory!.FolderFileCount);
        Assert.Equal(1, inventory.UniqueZipMemberCount);
        Assert.Equal(inventory.FolderFileCount + inventory.UniqueZipMemberCount, inventory.Entries.Count);

        // 每个文件恰好出现一次
        Assert.Equal(
            inventory.Entries.Count,
            inventory.Entries.Select(e => e.RelativePath).Distinct(StringComparer.Ordinal).Count());

        // 逐项核对去向与原因
        Assert.Equal(ImportFileDisposition.Handbook, Assert.Single(inventory.Entries, e => e.RelativePath == "组织者手册/组织者手册.pdf").Disposition);
        Assert.Equal(ImportFileDisposition.Role, Assert.Single(inventory.Entries, e => e.RelativePath == "角色本/甲.pdf").Disposition);
        Assert.Equal(ImportFileDisposition.Role, Assert.Single(inventory.Entries, e => e.RelativePath == "角色本/乙.pdf").Disposition);
        Assert.Equal(ImportFileDisposition.ClueCard, Assert.Single(inventory.Entries, e => e.RelativePath == "线索卡牌/01.jpg").Disposition);
        Assert.Equal(ImportFileDisposition.Audio, Assert.Single(inventory.Entries, e => e.RelativePath == "音频/MANYO - Cruel night.mp3").Disposition);

        var poster = Assert.Single(inventory.Entries, e => e.RelativePath == "3.开本资料/背景.jpg");
        Assert.Equal(ImportFileDisposition.CoverCandidate, poster.Disposition);
        Assert.True(poster.IsMainPoster);
        Assert.DoesNotContain(inventory.Entries, e => e.IsMainPoster && e.RelativePath != poster.RelativePath);
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(posterBytes)), poster.Sha256);
        // 与 zip 中重复成员 SHA-256 相同，仅登记一次并标明重复来源
        Assert.NotNull(poster.DuplicateSources);
        Assert.Contains("3.开本资料/补充包.zip!/重复背景.jpg", poster.DuplicateSources!);
        Assert.DoesNotContain(inventory.Entries, e => e.RelativePath == "3.开本资料/补充包.zip!/重复背景.jpg");

        // 歌单链接 txt 登记为「参考链接」，不联网抓取
        var link = Assert.Single(inventory.Entries, e => e.RelativePath == "3.开本资料/歌单链接.txt");
        Assert.Equal(ImportFileDisposition.ReferenceLink, link.Disposition);

        // 真 docx 勘误登记为「勘误」并解析出中文正文
        var docx = Assert.Single(inventory.Entries, e => e.RelativePath == "3.开本资料/主持勘误.docx");
        Assert.Equal(ImportFileDisposition.Errata, docx.Disposition);
        Assert.NotNull(inventory.ErrataDocuments);
        var errataDoc = Assert.Single(inventory.ErrataDocuments!);
        Assert.Contains("钥匙实际在书房抽屉", errataDoc.PlainText);

        var uniqueMember = Assert.Single(inventory.Entries, e => e.RelativePath == "3.开本资料/补充包.zip!/未知附件.dat");
        Assert.Equal(ImportFileDisposition.Pending, uniqueMember.Disposition);
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(uniqueZipBytes)), uniqueMember.Sha256);
        Assert.Equal("3.开本资料/补充包.zip", uniqueMember.ArchiveRelativePath);
        Assert.False(string.IsNullOrWhiteSpace(uniqueMember.PreservedRelativePath));
        Assert.True(File.Exists(Path.Combine(dataRoot, uniqueMember.PreservedRelativePath!.Replace('/', Path.DirectorySeparatorChar))));

        var junk = Assert.Single(inventory.Entries, e => e.RelativePath == "thumbs.db");
        Assert.Equal(ImportFileDisposition.Excluded, junk.Disposition);
        Assert.False(string.IsNullOrWhiteSpace(junk.Reason));

        // 封面候选资产落盘验证（跨平台）
        var assetRoot = Directory.CreateDirectory(Path.Combine(dataRoot, "assets", new string('a', 64))).FullName;
        var materialized = ImportInventoryBuilder.MaterializeCoverCandidates(built.Build.Package, dataRoot, assetRoot);
        var posterAsset = Assert.Single(materialized);
        Assert.Equal(TabletAssetKind.CoverCandidate, posterAsset.Kind);
        Assert.Equal(poster.Sha256, posterAsset.ContentHash);
        Assert.Equal(poster.Sha256, posterAsset.SourceContentHash);
        Assert.True(File.Exists(Path.Combine(assetRoot, posterAsset.RelativePath.Replace('/', Path.DirectorySeparatorChar))));
    }

    [Fact]
    public void Role_posters_manual_assignment_materializes_public_portraits_and_never_leaks_role_book_pages()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "role-posters")).FullName;
        var dataRoot = Directory.CreateDirectory(Path.Combine(_root, "role-posters-data")).FullName;
        var assetRoot = Directory.CreateDirectory(Path.Combine(dataRoot, "assets", new string('b', 64))).FullName;

        var posterA = CreateMinimalPng(0x01, 400, 600);
        var posterB = CreateMinimalPng(0x02, 400, 600);
        var posterUnassigned = CreateMinimalPng(0x03, 400, 600);
        WriteFile(story, "3.开本资料/1.png", posterA);
        WriteFile(story, "3.开本资料/2.png", posterB);
        WriteFile(story, "3.开本资料/3.png", posterUnassigned);

        var groups = new[]
        {
            new ScriptGroup
            {
                Name = "3.开本资料",
                RelativePath = "3.开本资料",
                Kind = ScriptGroupKind.OpeningMaterial,
                Files =
                [
                    Path.Combine(story, "3.开本资料", "1.png"),
                    Path.Combine(story, "3.开本资料", "2.png"),
                    Path.Combine(story, "3.开本资料", "3.png"),
                ],
            },
        };

        // 初始自动扫描：纯数字 1.png / 2.png / 3.png 无法靠文件名匹配角色，留在封面候选且未绑定角色
        var initial = ImportInventoryBuilder.Build(story, groups, dataRoot, roleNames: ["甲", "乙"]);
        Assert.All(initial.Entries, e =>
        {
            Assert.Equal(ImportFileDisposition.CoverCandidate, e.Disposition);
            Assert.Null(e.AssignedRoleId);
        });

        // 人工指定 1.png -> 甲，2.png -> 乙；3.png 留空
        var assigned = ImportInventoryBuilder.ApplyRolePosterAssignments(
            initial,
            new HashSet<string>(["甲", "乙"], StringComparer.Ordinal),
            new Dictionary<string, string?>(StringComparer.Ordinal)
            {
                ["3.开本资料/1.png"] = "甲",
                ["3.开本资料/2.png"] = "乙",
            });

        var entry1 = Assert.Single(assigned.Entries, e => e.RelativePath == "3.开本资料/1.png");
        var entry2 = Assert.Single(assigned.Entries, e => e.RelativePath == "3.开本资料/2.png");
        var entry3 = Assert.Single(assigned.Entries, e => e.RelativePath == "3.开本资料/3.png");
        Assert.Equal(ImportFileDisposition.RolePoster, entry1.Disposition);
        Assert.Equal("甲", entry1.AssignedRoleId);
        Assert.Equal(ImportFileDisposition.RolePoster, entry2.Disposition);
        Assert.Equal("乙", entry2.AssignedRoleId);
        Assert.Equal(ImportFileDisposition.CoverCandidate, entry3.Disposition);
        Assert.Null(entry3.AssignedRoleId);

        // 落盘为角色海报资产并挂进 TabletManifest，通过 PackageTabletContent 读取入座页立绘
        var basePkg = SyntheticPackage.Create();
        var pkgWithRoles = basePkg with
        {
            Roles =
            [
                new RoleIndex { RoleId = "甲", PrivateMaterialRef = "甲本", SourceSpanIds = ["s6"] },
                new RoleIndex { RoleId = "乙", PrivateMaterialRef = "乙本", SourceSpanIds = ["s6"] },
            ],
            ImportInventory = assigned,
        };

        var roleAssets = ImportInventoryBuilder.MaterializeRolePosters(pkgWithRoles, dataRoot, assetRoot);
        Assert.Equal(2, roleAssets.Count);
        Assert.All(roleAssets, a => Assert.Equal(TabletAssetKind.PublicRoleIntroduction, a.Asset.Kind));

        var assetA = roleAssets.Single(a => a.RoleId == "甲");
        var assetB = roleAssets.Single(a => a.RoleId == "乙");
        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = new string('b', 64),
            Cards = new Dictionary<string, TabletCard>(),
            Groups = new Dictionary<string, TabletGroupPreparationState>(),
            Assets = roleAssets.ToDictionary(a => a.Asset.AssetId, a => a.Asset, StringComparer.Ordinal),
            PublicRoleIntroductions = new Dictionary<string, TabletPublicRoleIntroduction>(StringComparer.Ordinal)
            {
                ["甲"] = new TabletPublicRoleIntroduction
                {
                    ApprovedForSelection = true,
                    ImageAssetId = assetA.Asset.AssetId,
                    SeatFrame = assetA.DefaultSeatFrame,
                },
                ["乙"] = new TabletPublicRoleIntroduction
                {
                    ApprovedForSelection = true,
                    ImageAssetId = assetB.Asset.AssetId,
                    SeatFrame = assetB.DefaultSeatFrame,
                },
            },
        };

        var tabletContent = new PackageTabletContent(pkgWithRoles with { Tablet = manifest }, assetRoot);
        var roleA = Assert.Single(tabletContent.Roles, r => r.RoleId == "甲");
        var roleB = Assert.Single(tabletContent.Roles, r => r.RoleId == "乙");
        Assert.False(string.IsNullOrWhiteSpace(roleA.SeatImage));
        Assert.Equal(64, roleA.SeatImage!.Length);
        Assert.False(string.IsNullOrWhiteSpace(roleB.SeatImage));
        Assert.Equal(64, roleB.SeatImage!.Length);

        // 读出的字节严格等于角色海报原图，绝不会泄露角色本页
        var bytesA = tabletContent.GetSeatImage(roleA.SeatImage!);
        Assert.NotNull(bytesA);
        Assert.Equal(posterA, bytesA);
        var bytesB = tabletContent.GetSeatImage(roleB.SeatImage!);
        Assert.NotNull(bytesB);
        Assert.Equal(posterB, bytesB);
    }

    [Fact]
    public void Errata_docx_is_appended_after_handbook_in_host_context_and_exposed_to_tablet()
    {
        var docxPath = Path.Combine(_root, "勘误说明.docx");
        var errataText = "第二幕更正：凶器应为银质拆信刀，而非手册中的黄铜烛台。";
        File.WriteAllBytes(docxPath, CreateMinimalDocx(errataText));

        var parsed = ErrataDocumentParser.TryParseFromFile(docxPath, "3.开本资料/勘误说明.docx");
        Assert.NotNull(parsed);
        Assert.Contains(errataText, parsed!.PlainText);

        var basePkg = SyntheticPackage.Create();
        var pkgWithErrata = basePkg with
        {
            ImportInventory = new ImportInventory
            {
                FolderFileCount = 1,
                UniqueZipMemberCount = 0,
                Entries =
                [
                    new ImportInventoryEntry
                    {
                        RelativePath = "3.开本资料/勘误说明.docx",
                        Sha256 = new string('c', 64),
                        Disposition = ImportFileDisposition.Errata,
                        Reason = "官方勘误",
                    },
                ],
                ErrataDocuments = [parsed],
            },
            Tablet = new TabletManifest
            {
                ManifestVersion = TabletManifest.CurrentManifestVersion,
                AssetRootFingerprint = new string('c', 64),
                Cards = new Dictionary<string, TabletCard>(),
                Groups = new Dictionary<string, TabletGroupPreparationState>(),
                Assets = new Dictionary<string, TabletAsset>(),
            },
        };

        // 1. 主持模型系统提示：勘误紧跟手册之后，并明确注明冲突以勘误为准
        var prompt = ScriptPackageIndex.For(pkgWithErrata).CompactSystemPrompt;
        Assert.Contains("与手册冲突时以勘误为准", prompt);
        Assert.Contains(errataText, prompt);

        // 2. 私聊路径同样带上勘误提示
        var session = SyntheticPackage.NewSession("test-errata-session");
        var whisperMessages = HostNarration.BuildPrivateWhisperMessages(
            pkgWithErrata,
            session,
            pkgWithErrata.Roles[0].RoleId,
            [],
            "请问凶器是什么？");
        Assert.Contains("与手册冲突时以勘误为准", whisperMessages[0].Content);
        Assert.Contains(errataText, whisperMessages[0].Content);

        // 3. 平板端所有平板随时可读官方勘误（追加在组织者手册 Tab 底部）
        var assetRoot = Directory.CreateDirectory(Path.Combine(_root, "errata-assets")).FullName;
        var tabletContent = new PackageTabletContent(pkgWithErrata, assetRoot);
        Assert.Single(tabletContent.HandbookErrata);
        Assert.Contains(errataText, tabletContent.HandbookErrata[0].PlainText);
    }

    [Fact]
    public async Task Bgm_ocr_tracklist_matching_usage_scheduling_multi_track_playback_and_lint()
    {
        var ct = TestContext.Current.CancellationToken;
        var story = Directory.CreateDirectory(Path.Combine(_root, "bgm-story")).FullName;
        var dataRoot = Directory.CreateDirectory(Path.Combine(_root, "bgm-data")).FullName;

        // 故意用乱序文件名（按字母排与官方歌单顺序完全相反），验证绝不按文件名排序冒充歌单顺序
        WriteFile(story, "3.开本资料/BGM/ZZZ_MANYO - Cruel night.mp3", Encoding.UTF8.GetBytes("MP3-1"));
        WriteFile(story, "3.开本资料/BGM/AAA_Evan Call - Violet Snow.mp3", Encoding.UTF8.GetBytes("MP3-2"));
        WriteFile(story, "3.开本资料/BGM/MMM_Sakuzyo - Destr0yer.mp3", Encoding.UTF8.GetBytes("MP3-3"));
        WriteFile(story, "3.开本资料/BGM/BBB_梶浦由记 - Sis puella magica.mp3", Encoding.UTF8.GetBytes("MP3-4"));
        WriteFile(story, "3.开本资料/BGM/CCC_泽野弘之 - aLIEz.mp3", Encoding.UTF8.GetBytes("MP3-5"));
        WriteFile(story, "3.开本资料/BGM歌单.png", CreateMinimalPng(0x10, 600, 800));
        WriteFile(story, "3.开本资料/BGM用法.png", CreateMinimalPng(0x20, 600, 800));

        var fakeOcr = new FakeBgmOcr(new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["BGM歌单.png"] = """
                官方BGM歌单
                1. Cruel night - MANYO
                2. Violet Snow - Evan Call
                3. Destr0yer - Sakuzyo
                4. Sis puella magica - 梶浦由记
                5. aLIEz - 泽野弘之
                6. 缺失的曲目 - 未知歌手
                """,
            ["BGM用法.png"] = """
                第一幕：循环播放 1
                第二幕：循环播放 4-5，直至终章
                省事版本：全程循环播放 1 即可
                """,
        });

        var groups = new[]
        {
            new ScriptGroup
            {
                Name = "3.开本资料",
                RelativePath = "3.开本资料",
                Kind = ScriptGroupKind.OpeningMaterial,
                Files = Directory.GetFiles(Path.Combine(story, "3.开本资料"), "*", SearchOption.AllDirectories),
            },
        };

        var inventory = await ImportInventoryBuilder.BuildAsync(
            story,
            groups,
            dataRoot,
            fallbackOcr: fakeOcr,
            cancellationToken: ct);

        Assert.NotNull(inventory.Bgm);
        var tracks = inventory.Bgm!.Tracks;
        Assert.Equal(6, tracks.Count);
        // 严格按歌单编号 1..6，而不是按字母序 AAA/BBB/CCC/MMM/ZZZ
        Assert.Equal("Cruel night", tracks[0].Title);
        Assert.EndsWith("ZZZ_MANYO - Cruel night.mp3", tracks[0].MatchedAudioRelativePath);
        Assert.Equal("Violet Snow", tracks[1].Title);
        Assert.EndsWith("AAA_Evan Call - Violet Snow.mp3", tracks[1].MatchedAudioRelativePath);
        Assert.Equal("Destr0yer", tracks[2].Title);
        Assert.EndsWith("MMM_Sakuzyo - Destr0yer.mp3", tracks[2].MatchedAudioRelativePath);
        Assert.Equal("Sis puella magica", tracks[3].Title);
        Assert.EndsWith("BBB_梶浦由记 - Sis puella magica.mp3", tracks[3].MatchedAudioRelativePath);
        Assert.Equal("aLIEz", tracks[4].Title);
        Assert.EndsWith("CCC_泽野弘之 - aLIEz.mp3", tracks[4].MatchedAudioRelativePath);
        // 第 6 首无对应 mp3，标记为未匹配
        Assert.Null(tracks[5].MatchedAudioRelativePath);

        // 「省事版本」只保存原文
        Assert.NotNull(inventory.Bgm.SimpleVersionRawText);
        Assert.Contains("省事版本", inventory.Bgm.SimpleVersionRawText);

        // 应用用法备忘录到流程：验证单首、4-5 多首、直至终章跨环节覆盖
        var draftFlow = new ScriptFlow
        {
            Steps =
            [
                new ScriptFlowStep { StepId = "p1", Title = "第一幕", Kind = ScriptStepKind.Intro, Hint = "h1", SourceRef = "p1" },
                new ScriptFlowStep { StepId = "p2", Title = "第二幕", Kind = ScriptStepKind.Search, Hint = "h2", SourceRef = "p2" },
                new ScriptFlowStep { StepId = "p3", Title = "第三幕", Kind = ScriptStepKind.Talk, Hint = "h3", SourceRef = "p3" },
                new ScriptFlowStep { StepId = "p4", Title = "终章", Kind = ScriptStepKind.Reveal, Hint = "h4", SourceRef = "p4" },
            ],
        };

        var scheduledFlow = BgmUsageParser.ApplyToFlow(draftFlow, inventory.Bgm);
        var p1Bgm = scheduledFlow.Steps[0].AudioCues!.Where(c => c.Kind == "bgm").ToArray();
        var p2Bgm = scheduledFlow.Steps[1].AudioCues!.Where(c => c.Kind == "bgm").ToArray();
        var p3Bgm = scheduledFlow.Steps[2].AudioCues!.Where(c => c.Kind == "bgm").ToArray();
        var p4Bgm = scheduledFlow.Steps[3].AudioCues!.Where(c => c.Kind == "bgm").ToArray();

        Assert.Single(p1Bgm);
        Assert.Equal(tracks[0].MatchedAudioRelativePath, p1Bgm[0].RelativePath);
        // 第二幕起循环播放 4-5，覆盖第三幕直至终章
        Assert.Equal(2, p2Bgm.Length);
        Assert.Equal(tracks[3].MatchedAudioRelativePath, p2Bgm[0].RelativePath);
        Assert.Equal(tracks[4].MatchedAudioRelativePath, p2Bgm[1].RelativePath);
        Assert.Equal(2, p3Bgm.Length);
        Assert.Equal(2, p4Bgm.Length);

        // 标注各曲目使用情况：第 2、3 首未被任何环节使用，应标为「未用到」
        var scheduledPhases = scheduledFlow.Steps.Select(s => new ScriptPhase
        {
            PhaseId = s.StepId,
            Title = s.Title,
            PublicSegmentIds = [],
            AllowedActions = [PublicAction.Advance],
            Conditions = [],
            MaterialIds = [],
            IsVotePhase = false,
            IsRevealPhase = s.Kind == ScriptStepKind.Reveal,
            SourceSpanIds = [],
            AudioCues = s.AudioCues,
        }).ToArray();
        var annotatedInventory = BgmUsageParser.AnnotateBgmUsage(inventory, scheduledPhases);
        var unusedEntry2 = Assert.Single(annotatedInventory.Entries, e => e.RelativePath == tracks[1].MatchedAudioRelativePath);
        var unusedEntry3 = Assert.Single(annotatedInventory.Entries, e => e.RelativePath == tracks[2].MatchedAudioRelativePath);
        var usedEntry1 = Assert.Single(annotatedInventory.Entries, e => e.RelativePath == tracks[0].MatchedAudioRelativePath);
        Assert.True(unusedEntry2.IsUnused);
        Assert.True(unusedEntry3.IsUnused);
        Assert.False(usedEntry1.IsUnused);

        // PhaseBgmController 多首顺序循环 + 跨环节不重播
        var bus = new RecordingCueBus();
        var controller = new PhaseBgmController(bus);
        Assert.True(controller.SwitchToPlaylist(p1Bgm));
        Assert.Single(bus.Published);
        Assert.Null(bus.Published[0].PlaylistTargets);

        // 切换到第二幕（4-5 双曲循环）
        Assert.True(controller.SwitchToPlaylist(p2Bgm));
        Assert.Equal(2, bus.Published.Count);
        Assert.NotNull(bus.Published[1].PlaylistTargets);
        Assert.Equal(2, bus.Published[1].PlaylistTargets!.Count);
        Assert.Equal(tracks[3].MatchedAudioRelativePath, bus.Published[1].PlaylistTargets![0]);
        Assert.Equal(tracks[4].MatchedAudioRelativePath, bus.Published[1].PlaylistTargets![1]);

        // 进入第三幕：相同歌单，不中断不重播
        Assert.False(controller.SwitchToPlaylist(p3Bgm));
        Assert.Equal(2, bus.Published.Count);

        // 顺延切歌：4 -> 5 -> 4 循环
        var next1 = controller.AdvanceTrack();
        Assert.Equal(tracks[4].MatchedAudioRelativePath, next1?.RelativePath);
        var next2 = controller.AdvanceTrack();
        Assert.Equal(tracks[3].MatchedAudioRelativePath, next2?.RelativePath);

        // PackageStaticLinter 校验：歌单外曲目 + 乱序排曲都会被标出
        var lintPkg = SyntheticPackage.Create() with
        {
            ImportInventory = annotatedInventory,
            Phases =
            [
                new ScriptPhase
                {
                    PhaseId = "p1",
                    Title = "第一幕",
                    PublicSegmentIds = [],
                    AllowedActions = [PublicAction.Advance],
                    Conditions = [],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                    AudioCues =
                    [
                        new PhaseAudioCue("c1", "bgm", tracks[4].MatchedAudioRelativePath!, "倒序先放5号"),
                        new PhaseAudioCue("c2", "bgm", tracks[0].MatchedAudioRelativePath!, "同环再放1号"),
                    ],
                },
                new ScriptPhase
                {
                    PhaseId = "p2",
                    Title = "第二幕",
                    PublicSegmentIds = [],
                    AllowedActions = [PublicAction.Advance],
                    Conditions = [],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                    AudioCues =
                    [
                        new PhaseAudioCue("c3", "bgm", "音频/不在歌单里.mp3", "歌单外"),
                    ],
                },
            ],
        };

        var lint = PackageStaticLinter.Lint(lintPkg);
        Assert.Contains(lint.Issues, i => i.Code.StartsWith("BGM_CUE_OUT_OF_ORDER", StringComparison.Ordinal));
        Assert.Contains(lint.Issues, i => i.Code.StartsWith("BGM_CUE_NOT_IN_TRACKLIST", StringComparison.Ordinal));
    }

    [Fact]
    public async Task RapidOcrFallback_probe_does_not_crash_when_model_is_absent_or_present()
    {
        var ct = TestContext.Current.CancellationToken;
        var ocr = BgmOcrService.CreateDefaultLocalOcr();
        var sampleImg = Path.Combine(_root, "probe.png");
        File.WriteAllBytes(sampleImg, CreateMinimalPng(0x55, 64, 64));

        var result = await ocr.TryReadAsync(sampleImg, ct);
        // 无论沙盒是否安装 rapidocr_onnxruntime，调用都必须安全返回结果而非抛未处理异常
        Assert.NotNull(result);
    }

    [Fact]
    public void Legacy_package_without_inventory_preserves_identity_and_review_fingerprint()
    {
        var package = SyntheticPackage.Create();
        Assert.Null(package.ImportInventory);
        var fingerprint = ScriptLayering.ComputePackageReviewFingerprint(package.SourceFiles, package.Spans, package.Segments);
        var reviewed = package with { PublicLayerReviewFingerprint = fingerprint };
        Assert.True(ScriptLayering.VerifyPackageReviewFingerprint(reviewed));

        // 挂上 ImportInventory 不改变已有包的审核指纹与 Identity
        var withInventory = reviewed with
        {
            ImportInventory = new ImportInventory
            {
                FolderFileCount = 1,
                UniqueZipMemberCount = 0,
                Entries =
                [
                    new ImportInventoryEntry
                    {
                        RelativePath = "3.开本资料/背景.jpg",
                        Sha256 = new string('a', 64),
                        Disposition = ImportFileDisposition.CoverCandidate,
                        Reason = "海报",
                    },
                ],
            },
        };
        Assert.Equal(reviewed.Identity, withInventory.Identity);
        Assert.True(ScriptLayering.VerifyPackageReviewFingerprint(withInventory));
    }

    [Fact]
    public void Non_errata_docx_and_truth_directory_docx_are_not_classified_as_errata()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "errata-guard")).FullName;
        // 真相目录下的 docx（哪怕带「勘误」字样）绝不归为 Errata
        WriteFile(story, "真相/真相说明.docx", CreateMinimalDocx("凶手是管家，绝不能公开。"));
        WriteFile(story, "真相/真相勘误.docx", CreateMinimalDocx("真相勘误：凶器藏在壁炉里。"));
        // 角色目录下的 docx 也不归为 Errata
        WriteFile(story, "角色本/角色勘误.docx", CreateMinimalDocx("角色甲秘密补充。"));
        // 组织者手册下未命中勘误关键词的 docx 归为 Pending
        WriteFile(story, "组织者手册/补充说明.docx", CreateMinimalDocx("普通说明文档。"));
        // 开本资料下未命中勘误关键词的 txt 归为 Pending
        WriteFile(story, "3.开本资料/开本注意事项.txt", Encoding.UTF8.GetBytes("普通开本注意事项。"));
        // 真正位于非真相/角色目录且文件名命中勘误关键词的 docx 才归为 Errata
        WriteFile(story, "3.开本资料/官方勘误.docx", CreateMinimalDocx("公开勘误：第 2 页日期改为 1924 年。"));

        var inventory = ImportInventoryBuilder.Build(story);

        var truthDoc = Assert.Single(inventory.Entries, e => e.RelativePath == "真相/真相说明.docx");
        Assert.Equal(ImportFileDisposition.Pending, truthDoc.Disposition);

        var truthErrataDoc = Assert.Single(inventory.Entries, e => e.RelativePath == "真相/真相勘误.docx");
        Assert.Equal(ImportFileDisposition.Pending, truthErrataDoc.Disposition);

        var roleErrataDoc = Assert.Single(inventory.Entries, e => e.RelativePath == "角色本/角色勘误.docx");
        Assert.Equal(ImportFileDisposition.Pending, roleErrataDoc.Disposition);

        var handbookNote = Assert.Single(inventory.Entries, e => e.RelativePath == "组织者手册/补充说明.docx");
        Assert.Equal(ImportFileDisposition.Pending, handbookNote.Disposition);

        var openingNote = Assert.Single(inventory.Entries, e => e.RelativePath == "3.开本资料/开本注意事项.txt");
        Assert.Equal(ImportFileDisposition.Pending, openingNote.Disposition);

        var realErrata = Assert.Single(inventory.Entries, e => e.RelativePath == "3.开本资料/官方勘误.docx");
        Assert.Equal(ImportFileDisposition.Errata, realErrata.Disposition);

        Assert.NotNull(inventory.ErrataDocuments);
        var onlyDoc = Assert.Single(inventory.ErrataDocuments!);
        Assert.Equal("3.开本资料/官方勘误.docx", onlyDoc.SourceRelativePath);
        Assert.DoesNotContain("凶手是管家", onlyDoc.PlainText);
    }

    [Fact]
    public async Task Ignored_group_poster_is_still_main_poster_but_clue_group_image_is_not()
    {
        var ct = TestContext.Current.CancellationToken;
        var story = Directory.CreateDirectory(Path.Combine(_root, "grp-story")).FullName;
        WriteFile(story, "3.开本资料/海报/背景.jpg", CreateMinimalJpeg(0x41));
        WriteFile(story, "道具/海报.jpg", CreateMinimalJpeg(0x42));
        WriteFile(story, "道具/人物卡正.jpg", CreateMinimalJpeg(0x43));

        ScriptGroup Group(string dir, ScriptGroupKind kind) => new()
        {
            Name = dir,
            RelativePath = dir,
            Kind = kind,
            Files = Directory.GetFiles(Path.Combine(story, dir), "*", SearchOption.AllDirectories),
        };

        // 不同剧本各取一组：分组标成「不进包」或「线索」都不能挡住按内容判断用途
        var ignored = await ImportInventoryBuilder.BuildAsync(story, [Group("3.开本资料/海报", ScriptGroupKind.Ignore), Group("道具", ScriptGroupKind.Material)], cancellationToken: ct);
        var bg = Assert.Single(ignored.Entries, e => e.RelativePath == "3.开本资料/海报/背景.jpg");
        Assert.Equal(ImportFileDisposition.CoverCandidate, bg.Disposition);
        Assert.True(bg.IsMainPoster);

        var prop = Assert.Single(ignored.Entries, e => e.RelativePath == "道具/海报.jpg");
        Assert.Equal(ImportFileDisposition.ClueCard, prop.Disposition);
        Assert.False(prop.IsMainPoster);
        Assert.Equal(ImportFileDisposition.ClueCard, Assert.Single(ignored.Entries, e => e.RelativePath == "道具/人物卡正.jpg").Disposition);
    }

    [Fact]
    public void Poster_fingerprint_lines_change_when_role_poster_content_or_assignment_changes()
    {
        var dataRoot = Directory.CreateDirectory(Path.Combine(_root, "fp-data")).FullName;
        var story = Directory.CreateDirectory(Path.Combine(_root, "fp-story")).FullName;

        var posterA = CreateMinimalPng(0xA1, 120, 160);
        var posterB = CreateMinimalPng(0xB2, 120, 160);
        WriteFile(story, "3.开本资料/mmexport1001.png", posterA);
        WriteFile(story, "3.开本资料/背景.png", CreateMinimalPng(0xC3, 200, 120));

        var basePkg = SyntheticPackage.Create();
        var secondRole = basePkg.Roles[0] with { RoleId = "role-second" };
        basePkg = basePkg with { Roles = [basePkg.Roles[0], secondRole] };
        var role0 = basePkg.Roles[0].RoleId;
        var role1 = basePkg.Roles[1].RoleId;
        var validRoles = basePkg.Roles.Select(r => r.RoleId).ToHashSet(StringComparer.Ordinal);

        var inv1 = ImportInventoryBuilder.Build(story, dataRoot: dataRoot, roleNames: [role0, role1]);
        inv1 = ImportInventoryBuilder.ApplyRolePosterAssignments(
            inv1,
            validRoles,
            new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase)
            {
                ["3.开本资料/mmexport1001.png"] = role0,
            });

        var lines1 = ImportInventoryBuilder.CollectPosterFingerprintLines(basePkg with { ImportInventory = inv1 }, dataRoot);
        Assert.Equal(2, lines1.Count);

        // 1. 仅改变角色海报的角色指派（role0 -> role1），指纹条目必须变化
        var inv2 = ImportInventoryBuilder.ApplyRolePosterAssignments(
            inv1,
            validRoles,
            new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase)
            {
                ["3.开本资料/mmexport1001.png"] = role1,
            });
        var lines2 = ImportInventoryBuilder.CollectPosterFingerprintLines(basePkg with { ImportInventory = inv2 }, dataRoot);
        Assert.NotEqual(lines1, lines2);

        // 2. 改变角色海报的图片内容（posterA -> posterB），指纹条目必须变化
        WriteFile(story, "3.开本资料/mmexport1001.png", posterB);
        var inv3 = ImportInventoryBuilder.Build(story, dataRoot: dataRoot, roleNames: [role0, role1]);
        inv3 = ImportInventoryBuilder.ApplyRolePosterAssignments(
            inv3,
            validRoles,
            new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase)
            {
                ["3.开本资料/mmexport1001.png"] = role0,
            });
        var lines3 = ImportInventoryBuilder.CollectPosterFingerprintLines(basePkg with { ImportInventory = inv3 }, dataRoot);
        Assert.NotEqual(lines1, lines3);
    }

    [Fact]
    public async Task BuildAsync_parses_bgm_tracklist_and_usage_text_files_nested_inside_zip()
    {
        var ct = TestContext.Current.CancellationToken;
        var story = Directory.CreateDirectory(Path.Combine(_root, "zip-bgm-story")).FullName;
        WriteFile(story, "音频/01 夜曲.mp3", Encoding.UTF8.GetBytes("MP3-NIGHT"));
        WriteFile(story, "音频/02 晨光.mp3", Encoding.UTF8.GetBytes("MP3-DAWN"));

        var zipPath = Path.Combine(story, "3.开本资料", "BGM资料包.zip");
        Directory.CreateDirectory(Path.GetDirectoryName(zipPath)!);
        using (var archive = ZipFile.Open(zipPath, ZipArchiveMode.Create))
        {
            var tl = archive.CreateEntry("BGM歌单.txt");
            using (var w = new StreamWriter(tl.Open(), Encoding.UTF8))
            {
                w.Write("1. 夜曲 - 作曲A\n2. 晨光 - 作曲B\n");
            }

            var usage = archive.CreateEntry("BGM用法.txt");
            using (var w = new StreamWriter(usage.Open(), Encoding.UTF8))
            {
                w.Write("开场：循环播放 1\n讨论：循环播放 2\n");
            }
        }

        var inventory = await ImportInventoryBuilder.BuildAsync(story, cancellationToken: ct);
        Assert.NotNull(inventory.Bgm);
        Assert.NotNull(inventory.Bgm!.TracklistOcr);
        Assert.Contains("夜曲", inventory.Bgm.TracklistOcr!.EffectiveText);
        Assert.NotNull(inventory.Bgm.UsageOcr);
        Assert.Contains("循环播放 1", inventory.Bgm.UsageOcr!.EffectiveText);
        Assert.Equal(2, inventory.Bgm.Tracks.Count);
        Assert.Equal("音频/01 夜曲.mp3", inventory.Bgm.Tracks[0].MatchedAudioRelativePath);
        Assert.Equal("音频/02 晨光.mp3", inventory.Bgm.Tracks[1].MatchedAudioRelativePath);
    }

    [Fact]
    public void Zip_dedup_does_not_swallow_valid_member_into_zero_byte_excluded_hidden_file()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "zip-dedup-excluded")).FullName;
        // 文件夹中存在 0 字节的隐藏/杂项文件 .DS_Store
        WriteFile(story, ".DS_Store", []);

        var zipPath = Path.Combine(story, "补充包.zip");
        using (var archive = ZipFile.Open(zipPath, ZipArchiveMode.Create))
        {
            // zip 中存在一个 0 字节的有效成员
            var emptyValid = archive.CreateEntry("空白笔记.txt");
            using var _ = emptyValid.Open();
        }

        var inventory = ImportInventoryBuilder.Build(story);

        var dsStore = Assert.Single(inventory.Entries, e => e.RelativePath == ".DS_Store");
        Assert.Equal(ImportFileDisposition.Excluded, dsStore.Disposition);
        Assert.Null(dsStore.DuplicateSources);

        var validMember = Assert.Single(inventory.Entries, e => e.RelativePath == "补充包.zip!/空白笔记.txt");
        Assert.NotEqual(ImportFileDisposition.Excluded, validMember.Disposition);
        Assert.Equal(1, inventory.UniqueZipMemberCount);
    }

    [Fact]
    public void BgmUsageParser_preserves_explicit_non_ascending_order_and_bounds_unmatched_end_phase()
    {
        var bgm = new BgmManifest
        {
            UsageOcr = new BgmOcrArtifact
            {
                SourceRelativePath = "BGM用法.txt",
                Sha256 = new string('1', 64),
                RawOcrText = "开场：循环播放 5、4\n第一轮讨论：循环播放 1 直至不存在的错字环节\n",
            },
            Tracks =
            [
                new BgmTrackEntry { Index = 1, Title = "曲一", MatchedAudioRelativePath = "音频/1.mp3" },
                new BgmTrackEntry { Index = 4, Title = "曲四", MatchedAudioRelativePath = "音频/4.mp3" },
                new BgmTrackEntry { Index = 5, Title = "曲五", MatchedAudioRelativePath = "音频/5.mp3" },
            ],
        };

        var flow = new ScriptFlow
        {
            Steps =
            [
                new ScriptFlowStep { StepId = "s1", Title = "开场", Kind = ScriptStepKind.Intro },
                new ScriptFlowStep { StepId = "s2", Title = "第一轮讨论", Kind = ScriptStepKind.Talk },
                new ScriptFlowStep { StepId = "s3", Title = "投票", Kind = ScriptStepKind.Vote },
                new ScriptFlowStep { StepId = "s4", Title = "终章揭秘", Kind = ScriptStepKind.Reveal },
            ],
        };

        var applied = BgmUsageParser.ApplyToFlow(flow, bgm);

        // 1. 非升序播单「5、4」保持原始顺序 [5, 4] 而不是被强排成 [4, 5]
        var introCues = applied.Steps[0].AudioCues;
        Assert.NotNull(introCues);
        Assert.Equal(["音频/5.mp3", "音频/4.mp3"], introCues!.Select(c => c.RelativePath).ToArray());

        // 2. EndPhaseHint 无法匹配时只应用到 startIdx（第一轮讨论），不越界覆盖后续投票与终章揭秘
        Assert.NotNull(applied.Steps[1].AudioCues);
        Assert.Equal(["音频/1.mp3"], applied.Steps[1].AudioCues!.Select(c => c.RelativePath).ToArray());
        Assert.Null(applied.Steps[2].AudioCues);
        Assert.Null(applied.Steps[3].AudioCues);
    }

    [Fact]
    public void BgmUsageParser_ApplyToFlow_preserves_private_and_spoiler_bgm_cues()
    {
        var bgm = new BgmManifest
        {
            UsageOcr = new BgmOcrArtifact
            {
                SourceRelativePath = "BGM用法.txt",
                Sha256 = new string('2', 64),
                RawOcrText = "开场：循环播放 1\n",
            },
            Tracks =
            [
                new BgmTrackEntry { Index = 1, Title = "曲一", MatchedAudioRelativePath = "音频/1.mp3" },
            ],
        };

        var flow = new ScriptFlow
        {
            Steps =
            [
                new ScriptFlowStep
                {
                    StepId = "s1",
                    Title = "开场",
                    Kind = ScriptStepKind.Intro,
                    AudioCues =
                    [
                        new PhaseAudioCue("old-public", "bgm", "音频/old.mp3", "旧公共BGM"),
                        new PhaseAudioCue("priv-bgm", "bgm", "音频/private.mp3", "私密BGM", TargetRoleId: "role-1"),
                        new PhaseAudioCue("spoil-bgm", "spoiler", "音频/spoiler.mp3", "剧透BGM"),
                        new PhaseAudioCue("sfx-1", "sfx", "音频/knock.mp3", "敲门声"),
                    ],
                },
            ],
        };

        var applied = BgmUsageParser.ApplyToFlow(flow, bgm);
        var cues = applied.Steps[0].AudioCues;
        Assert.NotNull(cues);
        Assert.Contains(cues!, c => c.RelativePath == "音频/1.mp3");
        Assert.DoesNotContain(cues!, c => c.RelativePath == "音频/old.mp3");
        Assert.Contains(cues!, c => c.RelativePath == "音频/private.mp3" && c.IsPrivateCue);
        Assert.Contains(cues!, c => c.RelativePath == "音频/spoiler.mp3" && c.IsSpoilerCue);
        Assert.Contains(cues!, c => c.RelativePath == "音频/knock.mp3" && c.Kind == "sfx");
    }

    private static void WriteFile(string root, string relativePath, byte[] bytes)
    {
        var full = Path.Combine(root, relativePath.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        File.WriteAllBytes(full, bytes);
    }

    [Fact]
    public async Task Invariant_P4_full_import_preserves_every_usable_file_including_unclassified_assets()
    {
        var ct = TestContext.Current.CancellationToken;
        var story = Directory.CreateDirectory(Path.Combine(_root, "p4-story")).FullName;
        Directory.CreateDirectory(Path.Combine(story, "组织者手册"));
        Directory.CreateDirectory(Path.Combine(story, "角色本"));
        Directory.CreateDirectory(Path.Combine(story, "9.未分类补充"));

        await File.WriteAllBytesAsync(Path.Combine(story, "组织者手册", "手册.pdf"), MinimalPdfBytes(), ct);
        await File.WriteAllBytesAsync(Path.Combine(story, "角色本", "甲.pdf"), MinimalPdfBytes(), ct);
        await File.WriteAllTextAsync(Path.Combine(story, "9.未分类补充", "场外说明.txt"), "开场前宣读注意事项", Encoding.UTF8, ct);
        await File.WriteAllBytesAsync(Path.Combine(story, "9.未分类补充", "平面图.png"), CreateMinimalPng(7, 320, 240), ct);

        var dataRoot = Directory.CreateDirectory(Path.Combine(_root, "p4-data")).FullName;
        var service = new ScriptImportService(new ScriptImportOptions
        {
            DataRoot = dataRoot,
            Extractor = new StubExtractor(),
        });

        var scan = service.Scan(story);
        var extraction = await service.ExtractAsync(story, scan.Groups, progress: null, ct);
        var flow = new ScriptFlow
        {
            Steps =
            [
                new ScriptFlowStep
                {
                    StepId = "s1",
                    Title = "开场",
                    Kind = ScriptStepKind.Intro,
                    Hint = "开场提示",
                    SourceRef = "组织者手册 p1",
                },
            ],
            Layering = new ScriptLayering
            {
                OrganizerGroup = "组织者手册",
                GroupKinds = scan.Groups.ToDictionary(g => g.Name, g => g.Kind.ToString(), StringComparer.Ordinal),
                PublicPages = [1],
                PublicLayerReviewConfirmed = true,
            },
        };
        flow = flow with
        {
            Layering = flow.Layering! with
            {
                PublicLayerReviewFingerprint = ScriptLayering.ComputeReviewFingerprint(extraction.Sources, flow.Layering!),
            },
        };

        var built = await service.BuildAsync(extraction, "P4全量导入契约剧本", 4, flow, ct);
        var inventory = built.Build.Package.ImportInventory;
        Assert.NotNull(inventory);

        // P4 不变量：目录内全部 4 个可用原件均须入库登记，不得在导入阶段擅自丢弃未分类文件
        Assert.Equal(4, inventory!.FolderFileCount);
        Assert.Equal(4, inventory.Entries.Count);
        Assert.DoesNotContain(inventory.Entries, e => e.Disposition == ImportFileDisposition.Excluded);
        Assert.Contains(inventory.Entries, e => e.RelativePath == "9.未分类补充/场外说明.txt");
        Assert.Contains(inventory.Entries, e => e.RelativePath == "9.未分类补充/平面图.png");
    }

    private static byte[] CreateMinimalJpeg(byte tag) =>
        [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, tag, 0xFF, 0xD9];

    private static byte[] CreateMinimalPng(byte tag, int width, int height)
    {
        // 合法的 PNG 头部 + IHDR（包含宽高），便于 ReadImageDimensions 识别尺寸
        var bytes = new byte[33];
        // PNG signature
        byte[] sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        sig.CopyTo(bytes, 0);
        // IHDR length = 13
        bytes[11] = 13;
        // "IHDR"
        bytes[12] = (byte)'I';
        bytes[13] = (byte)'H';
        bytes[14] = (byte)'D';
        bytes[15] = (byte)'R';
        // width big-endian
        bytes[16] = (byte)(width >> 24);
        bytes[17] = (byte)(width >> 16);
        bytes[18] = (byte)(width >> 8);
        bytes[19] = (byte)width;
        // height big-endian
        bytes[20] = (byte)(height >> 24);
        bytes[21] = (byte)(height >> 16);
        bytes[22] = (byte)(height >> 8);
        bytes[23] = (byte)height;
        bytes[24] = 8; // bit depth
        bytes[25] = 2; // color type
        bytes[28] = tag; // differentiate hashes
        return bytes;
    }

    private static byte[] CreateMinimalDocx(string paragraphText)
    {
        using var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var entry = archive.CreateEntry("word/document.xml");
            using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
            var escaped = System.Security.SecurityElement.Escape(paragraphText);
            writer.Write(
                $"""
                <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
                <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
                  <w:body>
                    <w:p><w:r><w:t>{escaped}</w:t></w:r></w:p>
                  </w:body>
                </w:document>
                """);
        }

        return ms.ToArray();
    }

    private static byte[] MinimalPdfBytes() =>
        Encoding.ASCII.GetBytes(
            "%PDF-1.4\n" +
            "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
            "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n" +
            "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\n" +
            "%%EOF\n");
}
