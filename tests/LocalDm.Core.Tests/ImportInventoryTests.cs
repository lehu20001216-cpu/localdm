using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

/// <summary>
/// 剧本导入「入库登记」清单与「开本资料」分类测试（合成夹具，禁止读取 stories/）。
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

    private string CreateSyntheticStoryFixture(out byte[] posterBytes, out byte[] uniqueZipMemberBytes)
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "synthetic-story")).FullName;

        // 1. 手册 PDF
        WriteFile(story, "组织者手册/组织者手册.pdf", MinimalPdfBytes());
        // 2. 角色 PDF
        WriteFile(story, "角色本/甲.pdf", MinimalPdfBytes());
        // 3. 线索图
        WriteFile(story, "线索卡牌/01.jpg", CreateMinimalJpeg(0x11));
        // 4. mp3
        WriteFile(story, "音频/开场bgm.mp3", Encoding.UTF8.GetBytes("ID3-SYNTHETIC-MP3-DATA"));
        // 5. 海报 jpg
        posterBytes = CreateMinimalJpeg(0x22);
        WriteFile(story, "3.开本资料/背景.jpg", posterBytes);
        // 6. txt（勘误/说明）
        WriteFile(story, "3.开本资料/勘误说明.txt", Encoding.UTF8.GetBytes("第一幕勘误参考"));
        // 7. docx（勘误）
        WriteFile(story, "3.开本资料/主持勘误.docx", Encoding.UTF8.GetBytes("PK-SYNTHETIC-DOCX-CONTENT"));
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
    public async Task Import_registers_every_file_and_deduplicates_zip_members_by_sha256()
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

        // 核心断言：清单行数 = 文件夹文件数 (9) + zip 中去重后的成员数 (1) = 10
        Assert.Equal(9, inventory!.FolderFileCount);
        Assert.Equal(1, inventory.UniqueZipMemberCount);
        Assert.Equal(inventory.FolderFileCount + inventory.UniqueZipMemberCount, inventory.Entries.Count);

        // 每个文件恰好出现一次
        Assert.Equal(
            inventory.Entries.Count,
            inventory.Entries.Select(e => e.RelativePath).Distinct(StringComparer.Ordinal).Count());

        // 逐项核对去向与原因
        var handbook = Assert.Single(inventory.Entries, e => e.RelativePath == "组织者手册/组织者手册.pdf");
        Assert.Equal(ImportFileDisposition.Handbook, handbook.Disposition);

        var role = Assert.Single(inventory.Entries, e => e.RelativePath == "角色本/甲.pdf");
        Assert.Equal(ImportFileDisposition.Role, role.Disposition);

        var clue = Assert.Single(inventory.Entries, e => e.RelativePath == "线索卡牌/01.jpg");
        Assert.Equal(ImportFileDisposition.ClueCard, clue.Disposition);

        var audio = Assert.Single(inventory.Entries, e => e.RelativePath == "音频/开场bgm.mp3");
        Assert.Equal(ImportFileDisposition.Audio, audio.Disposition);

        var poster = Assert.Single(inventory.Entries, e => e.RelativePath == "3.开本资料/背景.jpg");
        Assert.Equal(ImportFileDisposition.CoverCandidate, poster.Disposition);
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(posterBytes)), poster.Sha256);
        // 与 zip 中重复成员 SHA-256 相同，仅登记一次并标明重复来源
        Assert.NotNull(poster.DuplicateSources);
        Assert.Contains("3.开本资料/补充包.zip!/重复背景.jpg", poster.DuplicateSources!);
        Assert.DoesNotContain(inventory.Entries, e => e.RelativePath == "3.开本资料/补充包.zip!/重复背景.jpg");

        var txt = Assert.Single(inventory.Entries, e => e.RelativePath == "3.开本资料/勘误说明.txt");
        Assert.Equal(ImportFileDisposition.HostReference, txt.Disposition);

        var docx = Assert.Single(inventory.Entries, e => e.RelativePath == "3.开本资料/主持勘误.docx");
        Assert.Equal(ImportFileDisposition.HostReference, docx.Disposition);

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

    private static void WriteFile(string root, string relativePath, byte[] bytes)
    {
        var full = Path.Combine(root, relativePath.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        File.WriteAllBytes(full, bytes);
    }

    private static byte[] CreateMinimalJpeg(byte tag) =>
        [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, tag, 0xFF, 0xD9];

    private static byte[] MinimalPdfBytes() =>
        Encoding.ASCII.GetBytes(
            "%PDF-1.4\n" +
            "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
            "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n" +
            "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\n" +
            "%%EOF\n");
}
