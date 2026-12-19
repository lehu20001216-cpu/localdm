using System.IO;
using System.IO.Compression;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Infrastructure.Documents;
using LocalDm.Infrastructure.Import;
using Xunit;

namespace LocalDm.Tests;

public sealed class ImportInventoryRegressionTests : IDisposable
{
    private readonly string _root = Directory.CreateDirectory(
        Path.Combine(Path.GetTempPath(), $"localdm-inv-reg-{Guid.NewGuid():N}")).FullName;

    public void Dispose()
    {
        if (Directory.Exists(_root))
        {
            Directory.Delete(_root, recursive: true);
        }
    }

    [Fact]
    public void Split_role_pdfs_in_archive_are_grouped_as_role_instead_of_pending()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "role-dup")).FullName;
        var roleA = "角色甲";
        var roleB = "角色乙";
        var roleADisk = WriteFile(story, $"人物剧本/{roleA}.pdf", MinimalPdfBytes("organized-a"));
        var roleBDisk = WriteFile(story, $"人物剧本/{roleB}.pdf", MinimalPdfBytes("organized-b"));

        var zipPath = Path.Combine(story, "原始素材.zip");
        using (var archive = ZipFile.Open(zipPath, ZipArchiveMode.Create))
        {
            AddZipEntry(archive, $"1.剧本/剧本/{roleA}.pdf", MinimalPdfBytes("split-a-main"));
            AddZipEntry(archive, $"1.剧本/终章/{roleA}.pdf", MinimalPdfBytes("split-a-ending"));
            AddZipEntry(archive, $"{roleA}.pdf", MinimalPdfBytes("split-a-root"));
            AddZipEntry(archive, $"{roleA}.1.pdf", MinimalPdfBytes("split-a-1"));
            AddZipEntry(archive, $"{roleA}.2.pdf", MinimalPdfBytes("split-a-2"));
            AddZipEntry(archive, $"{roleB}.1.pdf", MinimalPdfBytes("split-b-1"));
            AddZipEntry(archive, "陌生角色.1.pdf", MinimalPdfBytes("unknown-role-1"));
            AddZipEntry(archive, "其他资料.pdf", MinimalPdfBytes("unrelated"));
        }

        var groups = new[]
        {
            new ScriptGroup
            {
                Name = "人物剧本",
                RelativePath = "人物剧本",
                Kind = ScriptGroupKind.Role,
                Files = [roleADisk, roleBDisk],
            },
        };

        var inventory = ImportInventoryBuilder.Build(story, groups);

        // 所有已识别角色的原始拆分版均归入 Role，并标明收录来源，不再标为 Pending
        string[] expectedRoleASplits =
        [
            $"原始素材.zip!/1.剧本/剧本/{roleA}.pdf",
            $"原始素材.zip!/1.剧本/终章/{roleA}.pdf",
            $"原始素材.zip!/{roleA}.pdf",
            $"原始素材.zip!/{roleA}.1.pdf",
            $"原始素材.zip!/{roleA}.2.pdf",
        ];

        foreach (var rel in expectedRoleASplits)
        {
            var entry = Assert.Single(inventory.Entries, e => e.RelativePath == rel);
            Assert.Equal(ImportFileDisposition.Role, entry.Disposition);
            Assert.Equal($"原始拆分版，已由 人物剧本/{roleA}.pdf 收录", entry.Reason);
        }

        var roleBSplit = Assert.Single(inventory.Entries, e => e.RelativePath == $"原始素材.zip!/{roleB}.1.pdf");
        Assert.Equal(ImportFileDisposition.Role, roleBSplit.Disposition);
        Assert.Equal($"原始拆分版，已由 人物剧本/{roleB}.pdf 收录", roleBSplit.Reason);

        // 没有对应 Role 文件的 PDF 保持 Pending
        var unknownEntry = Assert.Single(inventory.Entries, e => e.RelativePath == "原始素材.zip!/陌生角色.1.pdf");
        Assert.Equal(ImportFileDisposition.Pending, unknownEntry.Disposition);

        var otherEntry = Assert.Single(inventory.Entries, e => e.RelativePath == "原始素材.zip!/其他资料.pdf");
        Assert.Equal(ImportFileDisposition.Pending, otherEntry.Disposition);

        // 不变量保持不变：Entries.Count == FolderFileCount + UniqueZipMemberCount
        Assert.Equal(inventory.FolderFileCount + inventory.UniqueZipMemberCount, inventory.Entries.Count);
    }

    [Fact]
    public async Task BgmOcrService_records_error_instead_of_failing_silently()
    {
        var ct = TestContext.Current.CancellationToken;
        var story = Directory.CreateDirectory(Path.Combine(_root, "bgm-err")).FullName;
        WriteFile(story, "3.开本资料/BGM/歌单顺序.png", MinimalPngBytes(0x31));

        var failingOcr = new LocalBgmOcrChain(
            new RapidOcrFallback("python", Path.Combine(_root, "missing-fallback.py")));

        var inventory = await ImportInventoryBuilder.BuildAsync(
            story,
            fallbackOcr: failingOcr,
            cancellationToken: ct);

        Assert.NotNull(inventory.Bgm?.TracklistOcr);
        var artifact = inventory.Bgm!.TracklistOcr!;
        Assert.Equal(string.Empty, artifact.RawOcrText);
        Assert.False(string.IsNullOrWhiteSpace(artifact.OcrError));
        Assert.Contains("找不到回退 OCR 脚本", artifact.OcrError);

        var entry = Assert.Single(inventory.Entries, e => e.Disposition == ImportFileDisposition.BgmTracklist);
        Assert.Contains("OCR 识别失败", entry.Reason);
    }

    [Fact]
    public async Task LocalBgmOcrChain_falls_back_when_primary_engine_returns_empty()
    {
        var ct = TestContext.Current.CancellationToken;
        var img = WriteFile(_root, "sample.png", MinimalPngBytes(0x11));

        var chain = new LocalBgmOcrChain(
            new StubOcr("primary", []),
            new StubOcr("secondary", [new ExtractionBatch
            {
                Locator = "doc:test/1",
                Text = "1. Track Alpha - Artist A",
                StartOffset = 0,
                EndOffset = 25,
                PageRange = "1",
                StartLocator = "doc:test/1",
            }]));

        var batches = await chain.TryReadAsync(img, ct);
        Assert.Single(batches);
        Assert.Equal("secondary", chain.LastEngine);
        Assert.Null(chain.LastError);
    }

    [Fact]
    public void BgmTracklistParser_handles_noisy_phone_screenshot_and_uses_audio_filenames_in_ocr_order()
    {
        var ocrText = """
            76 ％《 12 ： 08
            播 放 全 部 （ 4 ）
            1 CrueI night
            SQ ArtistOne - Album One
            2 笑 顔
            川 # 憲 次 - Album Two
            3 淑 匚
            川 # 憲 次 - Album Two
            Sleep Song
            4
            〔@〕SIeep Artist - Aurora
            无关歌曲 - 无关歌手
            # [en-US]
            Cruel night
            Sleep Song
            """;

        ImportInventoryEntry[] audioEntries =
        [
            AudioEntry("3.开本资料/BGM/ArtistOne - Cruel night.mp3", '1'),
            AudioEntry("3.开本资料/BGM/川井憲次 - 淑やかに.mp3", '2'),
            AudioEntry("3.开本资料/BGM/川井憲次 - 笑顔.mp3", '3'),
            AudioEntry("3.开本资料/BGM/Sleep Artist - Sleep Song.mp3", '4'),
        ];

        var tracks = BgmTracklistParser.ParseAndMatch(ocrText, audioEntries);

        Assert.Equal(4, tracks.Count);
        Assert.Equal(1, tracks[0].Index);
        Assert.Equal("Cruel night", tracks[0].Title);
        Assert.Equal("ArtistOne", tracks[0].Artist);
        Assert.EndsWith("ArtistOne - Cruel night.mp3", tracks[0].MatchedAudioRelativePath);

        Assert.Equal(2, tracks[1].Index);
        Assert.Equal("笑顔", tracks[1].Title);
        Assert.Equal("川井憲次", tracks[1].Artist);
        Assert.EndsWith("川井憲次 - 笑顔.mp3", tracks[1].MatchedAudioRelativePath);

        Assert.Equal(3, tracks[2].Index);
        Assert.Equal("淑やかに", tracks[2].Title);
        Assert.Equal("川井憲次", tracks[2].Artist);
        Assert.EndsWith("川井憲次 - 淑やかに.mp3", tracks[2].MatchedAudioRelativePath);

        Assert.Equal(4, tracks[3].Index);
        Assert.Equal("Sleep Song", tracks[3].Title);
        Assert.Equal("Sleep Artist", tracks[3].Artist);
        Assert.EndsWith("Sleep Artist - Sleep Song.mp3", tracks[3].MatchedAudioRelativePath);
    }

#if LOCALDM_WINDOWS
    [Fact]
    public void WindowsMediaOcr_collapses_cjk_spaces_but_preserves_latin_word_spaces()
    {
        var input = "黑 色 幽 默 八 音 盒 Spring Thaw";
        var cleaned = WindowsMediaOcr.CollapseCjkSpaces(input);
        Assert.Equal("黑色幽默八音盒 Spring Thaw", cleaned);
    }
#endif

    private static ImportInventoryEntry AudioEntry(string relPath, char hashChar) =>
        new()
        {
            RelativePath = relPath,
            Sha256 = new string(hashChar, 64),
            Disposition = ImportFileDisposition.Audio,
            Reason = "音频",
        };

    private static string WriteFile(string root, string relPath, byte[] bytes)
    {
        var full = Path.Combine(root, relPath.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        File.WriteAllBytes(full, bytes);
        return full;
    }

    private static void AddZipEntry(ZipArchive archive, string entryName, byte[] bytes)
    {
        var entry = archive.CreateEntry(entryName);
        using var stream = entry.Open();
        stream.Write(bytes);
    }

    private static byte[] MinimalPdfBytes(string tag) =>
        Encoding.ASCII.GetBytes(
            $"%PDF-1.4\n% {tag}\n" +
            "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
            "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n" +
            "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\n" +
            "%%EOF\n");

    private static byte[] MinimalPngBytes(byte tag)
    {
        var bytes = new byte[33];
        byte[] sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        sig.CopyTo(bytes, 0);
        bytes[11] = 13;
        bytes[12] = (byte)'I';
        bytes[13] = (byte)'H';
        bytes[14] = (byte)'D';
        bytes[15] = (byte)'R';
        bytes[19] = 64;
        bytes[23] = 64;
        bytes[24] = 8;
        bytes[25] = 2;
        bytes[28] = tag;
        return bytes;
    }

    private sealed class StubOcr(string name, IReadOnlyList<ExtractionBatch> result) : IFallbackOcr
    {
        public string Name => name;

        public Task<IReadOnlyList<ExtractionBatch>> TryReadAsync(string imagePath, CancellationToken cancellationToken) =>
            Task.FromResult(result);
    }
}
