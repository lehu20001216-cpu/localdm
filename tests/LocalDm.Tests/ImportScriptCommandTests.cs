using System.IO;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Probe;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

/// <summary>
/// 正式命令行导入（--import-script）：替换同名旧包旧局、专属卡领取者沿用 card-layouts.json、只读识别缓存。
/// 全在临时目录里用合成图片做，不读 stories/，不启动 MinerU。
/// </summary>
public sealed class ImportScriptCommandTests : IDisposable
{
    private const string Title = "合成剧本";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-import-script-" + Guid.NewGuid().ToString("N"));
    private readonly DateTime _now = new(2026, 11, 21, 15, 0, 0);

    public ImportScriptCommandTests() => Directory.CreateDirectory(_root);

    private string Data => Path.Combine(_root, "data");

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public async Task P2_Rebuild_moves_the_old_package_and_its_sessions_aside_and_keeps_the_recipient()
    {
        var ct = TestContext.Current.CancellationToken;
        var (story, flowPath, extractor, old) = await SeedOldPackageAsync();
        using (var store = new SessionStore(Path.Combine(Data, "sessions.db")))
        {
            await store.SaveSessionAsync(SyntheticPackage.NewSession("old-game") with { PackageId = old.PackageId }, ct);
            await store.SaveSessionAsync(SyntheticPackage.NewSession("other-game"), ct);
            // 更早一版的同名包：包文件早已不在，存档库里还登记着、还有局绑着它。
            await store.RegisterPackageAsync(old with { PackageId = "pkg-older" }, ct);
            await store.SaveSessionAsync(SyntheticPackage.NewSession("older-game") with { PackageId = "pkg-older" }, ct);
        }

        var callsBefore = extractor.Calls;
        var exit = await ImportScriptCommand.RunAsync(Args(story, flowPath), extractor, _now);

        Assert.Equal(0, exit);
        Assert.Equal(callsBefore, extractor.Calls); // 全走缓存，没再调识别
        var backup = Path.Combine(Data, "backup-replaced-20261121-150000");
        Assert.True(File.Exists(Path.Combine(backup, old.PackageId + "-1.json")));
        Assert.True(File.Exists(Path.Combine(backup, old.PackageId + "-1.flow.json")));
        Assert.True(File.Exists(Path.Combine(backup, old.PackageId + ".tablet.private.json")));
        Assert.True(File.Exists(Path.Combine(backup, "sessions.db")));
        Assert.Single(Directory.GetFiles(Path.Combine(Data, "packages"), "*.json"), p => !p.EndsWith(".flow.json", StringComparison.Ordinal));

        using (var store = new SessionStore(Path.Combine(Data, "sessions.db")))
        {
            Assert.Equal(["other-game"], (await store.ListSessionsAsync(ct)).Select(s => s.SessionId));
        }

        using (var backupStore = new SessionStore(Path.Combine(backup, "sessions.db")))
        {
            Assert.Contains(await backupStore.ListSessionsAsync(ct), s => s.SessionId == "old-game");
        }

        var manifest = JsonSerializer.Deserialize<TabletManifest>(
            File.ReadAllText(Path.Combine(Data, "assets", old.PackageId + ".tablet.private.json")))!;
        var card = Assert.Single(manifest.Cards.Values);
        Assert.True(card.RequiresGrant);
        Assert.Equal("张三", card.RecipientRoleId);
        Assert.Equal(TabletCardPreparationState.Ready, card.PreparationState);

        // 专属卡全开：清单里记着归谁，平板上不需要授权。
        var content = new LocalDm.Tablet.PackageTabletContent(old with { Tablet = manifest }, Path.Combine(Data, "assets", manifest.AssetRootFingerprint));
        Assert.Contains(content.Cards, c => c.CardId == card.CardId);
        Assert.False(content.RequiresCardGrant(card.CardId));
    }

    [Fact]
    public async Task A_file_missing_from_the_ocr_cache_stops_before_anything_is_moved()
    {
        var (story, flowPath, extractor, old) = await SeedOldPackageAsync();
        Directory.Delete(Path.Combine(Data, "ocr-cache"), recursive: true);

        var exit = await ImportScriptCommand.RunAsync(Args(story, flowPath), extractor, _now);

        Assert.Equal(2, exit);
        Assert.True(File.Exists(Path.Combine(Data, "packages", old.PackageId + "-1.json")));
        Assert.False(Directory.Exists(Path.Combine(Data, "backup-replaced-20261121-150000")));
    }

    [Fact]
    public async Task A_hint_copied_from_the_handbook_stops_the_import()
    {
        var (story, flowPath, extractor, old) = await SeedOldPackageAsync();
        File.WriteAllText(flowPath, File.ReadAllText(flowPath).Replace("把自己的角色本读完。", "的识别文字，长度足够当卡面"));

        var exit = await ImportScriptCommand.RunAsync(Args(story, flowPath), extractor, _now);

        Assert.Equal(2, exit);
        Assert.True(File.Exists(Path.Combine(Data, "packages", old.PackageId + "-1.json")));
    }

    [Fact]
    public async Task Confirm_public_binds_the_review_to_the_current_sources()
    {
        var (story, flowPath, extractor, old) = await SeedOldPackageAsync();

        var exit = await ImportScriptCommand.RunAsync([.. Args(story, flowPath), "--confirm-public"], extractor, _now);

        Assert.Equal(0, exit);
        var saved = BuildPackageProbe.LoadFlow(Path.Combine(Data, "packages", old.PackageId + "-1.flow.json"))!;
        var package = JsonSerializer.Deserialize<ScriptPackage>(File.ReadAllText(Path.Combine(Data, "packages", old.PackageId + "-1.json")))!;
        Assert.True(saved.Layering!.PublicLayerReviewConfirmed);
        Assert.Equal(ScriptLayering.ComputeReviewFingerprint(package.SourceFiles, saved.Layering with { PublicLayerReviewFingerprint = null }), saved.Layering.PublicLayerReviewFingerprint);
    }

    private string[] Args(string story, string flowPath) =>
        ["--story", story, "--flow", flowPath, "--title", Title, "--players", "1", "--data", Data];

    /// <summary>
    /// 造一本合成剧本（手册、一个角色本、一张单卡），卡的版式存成 1×1、按角色领取、归「张三」；
    /// 用假识别建出旧包（顺带写好识别缓存）。
    /// </summary>
    private async Task<(string Story, string FlowPath, CountingExtractor Extractor, ScriptPackage Old)> SeedOldPackageAsync()
    {
        var images = Path.Combine(FixturePath.Locate(), "card-sheets", "single");
        var story = Path.Combine(_root, "story");
        Copy(Path.Combine(images, "2.png"), Path.Combine(story, "组织", "1.png"));
        Copy(Path.Combine(images, "2背.png"), Path.Combine(story, "角色本", "张三", "1.png"));
        var cardPath = Path.Combine(story, "线索卡牌", "书房", "1.png");
        Copy(Path.Combine(images, "1.png"), cardPath);

        var image = RasterImage.Load(cardPath);
        var region = new PixelRegion(0, 0, image.Width, image.Height);
        CardSheet.Save(Path.Combine(Data, "assets"), [], new Dictionary<string, IReadOnlyList<CardSheet>>
        {
            [TabletAssetBuilder.ComputeFileHash(cardPath)] =
            [
                new CardSheet
                {
                    BackPage = 1, FacePage = 1, Rows = 1, Columns = 1, BackRegion = region, FaceRegion = region,
                    RequiresGrant = true,
                    Recipients = new Dictionary<string, string> { ["r0c0"] = "张三" },
                },
            ],
        });

        var flowPath = Path.Combine(_root, "flows", "input.flow.json");
        Directory.CreateDirectory(Path.GetDirectoryName(flowPath)!);
        File.WriteAllText(flowPath, JsonSerializer.Serialize(new
        {
            layering = new
            {
                organizerGroup = "组织",
                truthPages = new[] { 1 },
                groupKinds = new Dictionary<string, string> { ["组织"] = "Organizer", ["张三"] = "Role", ["书房"] = "Material" },
            },
            steps = new[]
            {
                new { stepId = "read", title = "阅本", kind = "Read", hint = "把自己的角色本读完。", conditions = new[] { "全员读完" }, sourceRef = "组织者手册第 1 页" },
                new { stepId = "reveal", title = "真相", kind = "Reveal", hint = "公开真相。", conditions = Array.Empty<string>(), sourceRef = "组织者手册第 1 页" },
            },
        }, new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }));

        var extractor = new CountingExtractor();
        var service = new ScriptImportService(new ScriptImportOptions { DataRoot = Data, Extractor = extractor });
        var flow = BuildPackageProbe.LoadFlow(flowPath)!;
        var groups = service.Scan(story).Groups
            .Select(g => g with { Kind = Enum.Parse<ScriptGroupKind>(flow.Layering!.GroupKinds[g.Name]) })
            .ToArray();
        var extraction = await service.ExtractAsync(story, groups, progress: null, TestContext.Current.CancellationToken);
        var built = await service.BuildAsync(extraction, Title, 1, flow, TestContext.Current.CancellationToken);
        Assert.NotNull(built.Tablet);
        return (story, flowPath, extractor, built.Build.Package);
    }

    private static void Copy(string from, string to)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(to)!);
        File.Copy(from, to);
    }

    /// <summary>假识别：每个文件回一段合成文字，记调用次数。</summary>
    private sealed class CountingExtractor : IPageExtractor
    {
        public int Calls { get; private set; }

        public Task<ToolIdentity> GetIdentityAsync(CancellationToken cancellationToken) =>
            Task.FromResult(new ToolIdentity { Tool = "fake-mineru", Version = "1.0", AppOwnedHome = "fake-home" });

        public Task<ImportFileResult> ExtractAsync(string fileId, string absolutePath, DataConsent consent, CancellationToken cancellationToken)
        {
            Calls++;
            var text = $"合成文件 {fileId} 的识别文字，长度足够当卡面。";
            var source = SourceIndex.BuildSourceFile(fileId, absolutePath, DocumentKind.Image, pdfPageCount: null, SourceOrder.ManifestOrder, "fake-mineru 1.0");
            var span = new SourceSpan
            {
                SpanId = fileId + "-b0",
                FileId = fileId,
                PageNumber = 1,
                BlockNumber = 0,
                ToolLocator = $"doc:{fileId}/page:1/block:0",
                TextHash = SourceIndex.ComputeTextHash(text),
                OriginalText = text,
            };
            return Task.FromResult(new ImportFileResult(fileId, ImportFileState.Complete, true, source, [span], [], null, null));
        }
    }
}
