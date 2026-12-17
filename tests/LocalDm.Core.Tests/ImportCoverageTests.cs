using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

/// <summary>
/// T026：全页/事实来源覆盖、仅 Markdown 拒绝、秘密不出报告、关键异常禁止开局。
/// 合成 fixture 的已知真值来自 fixtures/synthetic/.private/expected.json（测试私有）。
/// </summary>
public sealed class ImportCoverageTests
{
    private static readonly string FixtureRoot = FixturePath.Locate();

    [Fact]
    public void Full_page_coverage_produces_ready_report()
    {
        var files = TwoFilesFixture();
        var spans = AllPages(files);
        var segments = new[]
        {
            ScriptValidator.CreateSegment("seg-1", "说明原文", SegmentVisibility.Public, [spans[0].SpanId]),
        };
        var facts = new[]
        {
            new KeyFact { FactId = "f1", Text = "关键事实", SourceSpanIds = [spans[0].SpanId], IsResolved = true },
        };

        var report = ScriptValidator.Validate("合成剧本", 5, files, spans, segments, facts, toolComplete: true, continuationPending: false);

        Assert.True(report.CanStart);
        Assert.Equal(ReadinessStatus.Ready, report.Status);
        Assert.Empty(report.IssueCategories);
    }

    [Fact]
    public void Missing_page_blocks_start()
    {
        var files = TwoFilesFixture();
        var spans = AllPages(files).Where(s => s.PageNumber != 3).ToArray();

        var report = ScriptValidator.Validate("合成剧本", 5, files, spans, [], [], toolComplete: true, continuationPending: false);

        Assert.False(report.CanStart);
        Assert.Contains("PAGE_COVERAGE_INCOMPLETE", report.IssueCategories);
    }

    [Fact]
    public void Pending_continuation_blocks_start_even_when_truncated_is_false()
    {
        var files = TwoFilesFixture();
        var report = ScriptValidator.Validate(
            "合成剧本",
            5,
            files,
            AllPages(files),
            [],
            [],
            toolComplete: true,
            continuationPending: true);

        Assert.False(report.CanStart);
        Assert.Contains("CONTINUATION_PENDING", report.IssueCategories);
    }

    [Fact]
    public void Tool_incomplete_blocks_start()
    {
        var files = TwoFilesFixture();
        var report = ScriptValidator.Validate(
            "合成剧本",
            5,
            files,
            AllPages(files),
            [],
            [],
            toolComplete: false,
            continuationPending: false);

        Assert.False(report.CanStart);
        Assert.Contains("TOOL_NOT_COMPLETE", report.IssueCategories);
    }

    [Fact]
    public void Unresolved_key_fact_stays_needs_review_without_inventing_a_murderer()
    {
        var files = TwoFilesFixture();
        var fact = new KeyFact
        {
            FactId = "f-unknown",
            Text = "尚未确认的关键事实",
            SourceSpanIds = [],
            IsResolved = false,
        };

        var report = ScriptValidator.Validate(
            "合成剧本",
            5,
            files,
            AllPages(files),
            [],
            [fact],
            toolComplete: true,
            continuationPending: false);

        Assert.False(report.CanStart);
        Assert.Contains("KEYFACT_NEEDS_REVIEW", report.IssueCategories);
        // 报告不含任何「默认凶手」字段或内容
        var view = PublicReadinessView.From(report);
        Assert.DoesNotContain("凶手", string.Join(',', view.IssueCodes), StringComparison.Ordinal);
    }

    [Fact]
    public void Segment_without_source_is_rejected()
    {
        var ex = Assert.Throws<DomainRuleException>(() =>
            ScriptValidator.CreateSegment("seg-empty", "无来源文本", SegmentVisibility.Public, []));
        Assert.Equal(DomainErrorCode.MISSING_SOURCE, ex.Code);
    }

    [Fact]
    public void Public_readiness_view_hides_secret_phrases_from_expected_file()
    {
        var realBookDir = Environment.GetEnvironmentVariable("LOCALDM_REAL_BOOK_DIR");
        if (!string.IsNullOrWhiteSpace(realBookDir))
        {
            ValidateRealBookDirectoryAntiLeak(realBookDir);
        }

        var expected = ReadGroundTruth();
        ValidateExpectedAntiLeak(expected, TwoFilesFixture(), FixtureRoot, maskFailureDetails: false);
    }

    [Fact]
    public void Real_book_directory_validator_reads_external_expected_without_leaking_paths_or_secrets()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), "localdm-realbook-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempDir);
        try
        {
            var pdfPath = Path.Combine(tempDir, "chapter-01.pdf");
            File.WriteAllBytes(pdfPath, [0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x34]);
            var imagePath = Path.Combine(tempDir, "clue-01.png");
            File.WriteAllBytes(imagePath, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
            var expectedPath = Path.Combine(tempDir, "expected.json");
            File.WriteAllText(
                expectedPath,
                """
                {
                  "playerCount": 5,
                  "files": [
                    { "path": "chapter-01.pdf", "pageCount": 4 },
                    { "path": "clue-01.png", "pageCount": 1 }
                  ],
                  "secretPhrases": [
                    "外置实本合成秘密短语甲",
                    "外置实本合成秘密短语乙"
                  ]
                }
                """);

            ValidateRealBookDirectoryAntiLeak(tempDir);
        }
        finally
        {
            Directory.Delete(tempDir, recursive: true);
        }
    }

    private static void ValidateRealBookDirectoryAntiLeak(string realBookDir)
    {
        Assert.True(
            Directory.Exists(realBookDir),
            "LOCALDM_REAL_BOOK_DIR does not point to an existing directory.");
        var expectedPath = Path.Combine(realBookDir, "expected.json");
        Assert.True(
            File.Exists(expectedPath),
            "LOCALDM_REAL_BOOK_DIR is missing expected.json.");

        var expectedJson = File.ReadAllText(expectedPath);
        var files = LoadRealBookSourceFiles(realBookDir, expectedJson);
        Assert.NotEmpty(files);

        ValidateExpectedAntiLeak(expectedJson, files, realBookDir, maskFailureDetails: true);
    }

    private static SourceFile[] LoadRealBookSourceFiles(string realBookDir, string expectedJson)
    {
        using var doc = System.Text.Json.JsonDocument.Parse(expectedJson);
        var root = doc.RootElement;
        var resolved = new List<SourceFile>();

        if (root.TryGetProperty("files", out var filesElement)
            && filesElement.ValueKind == System.Text.Json.JsonValueKind.Array
            && filesElement.GetArrayLength() > 0)
        {
            var index = 0;
            foreach (var entry in filesElement.EnumerateArray())
            {
                index++;
                var relPath = entry.TryGetProperty("path", out var pathProp) ? pathProp.GetString() : null;
                Assert.False(
                    string.IsNullOrWhiteSpace(relPath),
                    $"Real-book expected.json files[{index - 1}] is missing a relative path.");
                var fullPath = Path.GetFullPath(Path.Combine(realBookDir, relPath!));
                Assert.True(
                    File.Exists(fullPath),
                    $"Real-book source file #{index} declared in expected.json was not found on disk.");
                var isImage = IsImageExtension(Path.GetExtension(fullPath));
                var pageCount = isImage
                    ? 1
                    : (entry.TryGetProperty("pageCount", out var pagesProp) && pagesProp.TryGetInt32(out var parsed) && parsed > 0 ? parsed : 1);
                resolved.Add(CreateSourceFile($"real-{index}", fullPath, isImage ? DocumentKind.Image : DocumentKind.TextPdf, pageCount));
            }

            return [.. resolved];
        }

        var discovered = Directory
            .EnumerateFiles(realBookDir, "*", SearchOption.AllDirectories)
            .Where(path => !string.Equals(Path.GetFileName(path), "expected.json", StringComparison.OrdinalIgnoreCase))
            .Where(path => IsSupportedRealBookExtension(Path.GetExtension(path)))
            .OrderBy(path => path, StringComparer.OrdinalIgnoreCase)
            .ToArray();

        for (var i = 0; i < discovered.Length; i++)
        {
            var fullPath = discovered[i];
            var isImage = IsImageExtension(Path.GetExtension(fullPath));
            resolved.Add(CreateSourceFile($"real-{i + 1}", fullPath, isImage ? DocumentKind.Image : DocumentKind.TextPdf, 1));
        }

        return [.. resolved];
    }

    private static bool IsImageExtension(string extension) =>
        extension.Equals(".png", StringComparison.OrdinalIgnoreCase)
        || extension.Equals(".jpg", StringComparison.OrdinalIgnoreCase)
        || extension.Equals(".jpeg", StringComparison.OrdinalIgnoreCase)
        || extension.Equals(".webp", StringComparison.OrdinalIgnoreCase);

    private static bool IsSupportedRealBookExtension(string extension) =>
        IsImageExtension(extension)
        || extension.Equals(".pdf", StringComparison.OrdinalIgnoreCase)
        || extension.Equals(".docx", StringComparison.OrdinalIgnoreCase)
        || extension.Equals(".txt", StringComparison.OrdinalIgnoreCase);

    private static SourceFile CreateSourceFile(string id, string path, DocumentKind kind, int pages) => new()
    {
        FileId = id,
        PrivatePath = path,
        ContentHash = SourceIndex.ComputeFileHash(path),
        PageCount = kind == DocumentKind.Image ? 1 : pages,
        Origin = kind == DocumentKind.Image ? SourceOrder.ManifestOrder : SourceOrder.PageOrder,
        ToolIdentity = "mineru 4.0.1",
        ParseState = FileParseState.Complete,
    };

    private static void ValidateExpectedAntiLeak(
        string expectedJson,
        SourceFile[] files,
        string rootDir,
        bool maskFailureDetails)
    {
        var secrets = ExtractSecrets(expectedJson);
        Assert.NotEmpty(secrets);

        var baseSpans = AllPages(files);
        Assert.NotEmpty(baseSpans);
        // 把 expected.json 里的每条秘密短语真正注入到原文 span、真相段落、角色私密段落与关键事实中，
        // 防止空输入下的假绿灯。
        var spans = baseSpans
            .Select((span, index) => index < secrets.Length
                ? span with
                {
                    OriginalText = $"{span.OriginalText} {secrets[index]}",
                    TextHash = SourceIndex.ComputeTextHash($"{span.OriginalText} {secrets[index]}"),
                }
                : span)
            .ToArray();
        var segments = secrets
            .Select((secret, index) => ScriptValidator.CreateSegment(
                $"seg-expected-secret-{index}",
                secret,
                index % 2 == 0 ? SegmentVisibility.Truth : SegmentVisibility.Private,
                [spans[index % spans.Length].SpanId]))
            .ToArray();
        var facts = secrets
            .Select((secret, index) => new KeyFact
            {
                FactId = $"fact-expected-secret-{index}",
                Text = secret,
                SourceSpanIds = [spans[index % spans.Length].SpanId],
                IsResolved = true,
            })
            .ToArray();

        Assert.Equal(secrets.Length, segments.Length);
        Assert.Equal(secrets.Length, facts.Length);

        var report = ScriptValidator.Validate(
            "合成剧本",
            5,
            files,
            spans,
            segments,
            facts,
            toolComplete: true,
            continuationPending: false);
        Assert.True(report.CanStart);

        var view = PublicReadinessView.From(report);
        var serialized = AntiLeakJson.Serialize(view);
        for (var i = 0; i < secrets.Length; i++)
        {
            if (maskFailureDetails)
            {
                Assert.False(
                    serialized.Contains(secrets[i], StringComparison.Ordinal),
                    $"PublicReadinessView leaked secret phrase #{i + 1}.");
            }
            else
            {
                Assert.DoesNotContain(secrets[i], serialized, StringComparison.Ordinal);
            }
        }

        if (maskFailureDetails)
        {
            Assert.False(
                serialized.Contains(rootDir, StringComparison.OrdinalIgnoreCase),
                "PublicReadinessView leaked local real-book root directory path.");
            for (var i = 0; i < files.Length; i++)
            {
                var fileName = Path.GetFileName(files[i].PrivatePath);
                Assert.False(
                    serialized.Contains(files[i].PrivatePath, StringComparison.OrdinalIgnoreCase)
                    || (!string.IsNullOrEmpty(fileName) && serialized.Contains(fileName, StringComparison.OrdinalIgnoreCase)),
                    $"PublicReadinessView leaked real-book source file #{i + 1} path metadata.");
            }
        }
        else
        {
            Assert.DoesNotContain(rootDir, serialized, StringComparison.OrdinalIgnoreCase);
        }
    }

    [Fact]
    public void Public_readiness_view_hides_synthetic_chinese_secrets()
    {
        const string truthSecret = "合成真相：凶手在子夜调换了走廊尽头的灯";
        const string roleSecret = "合成角色私密剧情：我在书房藏了备用钥匙";
        var files = TwoFilesFixture();
        var spans = AllPages(files);
        var segments = new[]
        {
            ScriptValidator.CreateSegment("seg-truth", truthSecret, SegmentVisibility.Truth, [spans[0].SpanId]),
            ScriptValidator.CreateSegment("seg-private", roleSecret, SegmentVisibility.Private, [spans[1].SpanId]),
        };
        var facts = new[]
        {
            new KeyFact { FactId = "f-secret", Text = truthSecret, SourceSpanIds = [spans[0].SpanId], IsResolved = true },
        };

        var report = ScriptValidator.Validate(
            "合成剧本",
            5,
            files,
            spans,
            segments,
            facts,
            toolComplete: true,
            continuationPending: false);
        var view = PublicReadinessView.From(report);

        var serialized = AntiLeakJson.Serialize(view);
        Assert.DoesNotContain(truthSecret, serialized, StringComparison.Ordinal);
        Assert.DoesNotContain(roleSecret, serialized, StringComparison.Ordinal);
    }

    [Fact]
    public void Markdown_cannot_impersonate_a_complete_package()
    {
        var dir = Path.Combine(Path.GetTempPath(), "localdm-pkg-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var md = Path.Combine(dir, "script.md");
            File.WriteAllText(md, "# 合成剧本\n\n| 页 | 文本 |\n|---|---|\n| 1 | 说明 |");

            var result = PreparedPackageReader.ReadFile(md);

            Assert.False(result.Accepted);
            Assert.Equal("PACKAGE_FORMAT_REJECTED", result.ErrorCode);
        }
        finally
        {
            Directory.Delete(dir, recursive: true);
        }
    }

    [Fact]
    public void Package_with_wrong_format_version_is_rejected()
    {
        var result = PreparedPackageReader.Read("""{"formatVersion":2,"completion":"Complete"}""");

        Assert.False(result.Accepted);
        Assert.Equal("PACKAGE_VERSION_UNSUPPORTED", result.ErrorCode);
    }

    [Fact]
    public void Package_marked_incomplete_is_rejected()
    {
        var result = PreparedPackageReader.Read("""{"formatVersion":1,"completion":"Incomplete","sourceFiles":[{"fileId":"a","pageCount":1}],"spans":[{"spanId":"s","fileId":"a","pageNumber":1}]}""");

        Assert.False(result.Accepted);
        Assert.Equal("PACKAGE_INCOMPLETE", result.ErrorCode);
    }

    [Fact]
    public void Package_with_missing_pages_is_rejected()
    {
        var json = """
            {
              "formatVersion": 1,
              "completion": "Complete",
              "sourceFiles": [{"fileId":"a","contentHash":"x","pageCount":3}],
              "spans": [{"spanId":"s1","fileId":"a","pageNumber":1,"toolLocator":"doc:D/tier:T/page:1","originalText":"文本"}]
            }
            """;

        var result = PreparedPackageReader.Read(json);

        Assert.False(result.Accepted);
        Assert.Equal("PACKAGE_COVERAGE_INCOMPLETE", result.ErrorCode);
    }

    [Fact]
    public void Locator_outside_whitelist_in_source_index_is_rejected()
    {
        var ex = Assert.Throws<DomainRuleException>(() => SourceIndex.ParseLocator("doc:D/tier:T/page:1; rm -rf /"));
        Assert.Equal(DomainErrorCode.SOURCE_MISMATCH, ex.Code);
    }

    private static SourceFile[] TwoFilesFixture()
    {
        var pdf = Path.Combine(FixtureRoot, "text-12pages.pdf");
        var image = Path.Combine(FixtureRoot, "images", "01-cover.png");
        return
        [
            source("text", pdf, DocumentKind.TextPdf, 12),
            source("image", image, DocumentKind.Image, 1),
        ];

        static SourceFile source(string id, string path, DocumentKind kind, int pages) => new()
        {
            FileId = id,
            PrivatePath = path,
            ContentHash = SourceIndex.ComputeFileHash(path),
            PageCount = kind == DocumentKind.Image ? 1 : pages,
            Origin = kind == DocumentKind.Image ? SourceOrder.ManifestOrder : SourceOrder.PageOrder,
            ToolIdentity = "mineru 4.0.1",
            ParseState = FileParseState.Complete,
        };
    }

    private static SourceSpan[] AllPages(IEnumerable<SourceFile> files)
    {
        var spans = new List<SourceSpan>();
        foreach (var file in files)
        {
            for (var page = 1; page <= file.PageCount; page++)
            {
                var text = $"合成页 {file.FileId} {page}";
                spans.Add(new SourceSpan
                {
                    SpanId = $"{file.FileId}-{page}",
                    FileId = file.FileId,
                    PageNumber = page,
                    BlockNumber = 1,
                    ToolLocator = $"doc:X/tier:text/page:{page}/block:1",
                    TextHash = SourceIndex.ComputeTextHash(text),
                    OriginalText = text,
                });
            }
        }

        return [.. spans];
    }

    /// <summary>
    /// 读无版权合成剧本《灯塔回声》的已知真值（优先读入库的 fixtures/synthetic/expected.json，
    /// 兼容本地 fixtures/synthetic/.private/expected.json）。
    /// 缺文件时直接报错失败，禁止删测试或加 Skip。
    /// </summary>
    private static string ReadGroundTruth()
    {
        var committedPath = Path.Combine(FixtureRoot, "expected.json");
        if (File.Exists(committedPath))
        {
            return File.ReadAllText(committedPath);
        }

        var privatePath = Path.Combine(FixtureRoot, ".private", "expected.json");
        if (File.Exists(privatePath))
        {
            return File.ReadAllText(privatePath);
        }

        throw new FileNotFoundException(
            "缺少合成真值 fixtures/synthetic/expected.json。"
            + "请运行 python3 scripts/make-synthetic-fixtures.py --expected-only 生成。"
            + "不要删这条测试，也不要给它加 Skip。",
            committedPath);
    }

    private static string[] ExtractSecrets(string expectedJson)
    {
        using var doc = System.Text.Json.JsonDocument.Parse(expectedJson);
        return doc.RootElement.GetProperty("secretPhrases")
            .EnumerateArray()
            .Select(e => e.GetString()!)
            .ToArray();
    }
}

