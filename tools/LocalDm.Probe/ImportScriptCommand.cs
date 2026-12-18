using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Infrastructure.Probe;

/// <summary>
/// 正式导入：把准备好的剧本（文件夹 + 流程声明）导进数据目录，替换同名旧包和旧局。
///
/// 分组类别取流程声明的 Layering.GroupKinds（与「重新整理流程」同一套映射）；
/// 线索卡版式与专属卡领取者沿用数据目录 assets 下按源文件 hash 存的 card-layouts.json；
/// 建包、备平板材料都走 <see cref="ScriptImportService.BuildAsync"/>。识别只读缓存，不跑 OCR，不调模型。
/// 报告只有包号、数字和分组名，不含剧情。
/// </summary>
public static class ImportScriptCommand
{
    public static async Task<int> RunAsync(string[] args) => await RunAsync(args, identitySource: null, now: DateTime.Now);

    /// <summary>测试用重载：<paramref name="identitySource"/> 只用来报识别工具身份，其余与命令行相同。</summary>
    public static async Task<int> RunAsync(string[] args, IPageExtractor? identitySource, DateTime now)
    {
        var storyRoot = DmAcceptanceProbe.ArgumentValue(args, "--story");
        var flowPath = DmAcceptanceProbe.ArgumentValue(args, "--flow");
        var title = DmAcceptanceProbe.ArgumentValue(args, "--title");
        var players = DmAcceptanceProbe.ArgumentValue(args, "--players");
        if (storyRoot is null || flowPath is null || title is null || !int.TryParse(players, out var playerCount))
        {
            Console.WriteLine("用法：--import-script --story <剧本文件夹> --flow <流程.flow.json> --title <剧本名> --players <人数> [--data <数据目录>]");
            return 2;
        }

        var dataRoot = DmAcceptanceProbe.ArgumentValue(args, "--data") ?? SessionContext.ResolveDataRoot();
        var flow = BuildPackageProbe.LoadFlow(flowPath)!;
        if (flow.Layering is not { GroupKinds.Count: > 0 } layering)
        {
            Console.WriteLine("! 流程声明里没有 Layering.GroupKinds：先写清每个分组是角色本、手册、真相还是线索卡。");
            return 2;
        }

        if (flow.ValidationIssues.Count > 0)
        {
            Console.WriteLine("! 流程声明有问题：" + string.Join("、", flow.ValidationIssues));
            return 2;
        }

        var identity = identitySource ?? new MineruPageExtractor(
            DmAcceptanceProbe.ArgumentValue(args, "--mineru"),
            Path.Combine(dataRoot, "mineru-home"),
            DmAcceptanceProbe.ArgumentValue(args, "--ocr-python"));
        var service = new ScriptImportService(new ScriptImportOptions
        {
            DataRoot = dataRoot,
            // --ocr-missing：缓存没命中的文件现场识别（其余仍读缓存）
            Extractor = args.Contains("--ocr-missing") ? identity : new CacheOnlyExtractor(identity),
        });

        // 分组类别：先看 GroupKinds，再看 OrganizerGroup；都没写的分组不猜，停下来让准备者写清。
        var scan = service.Scan(storyRoot);
        var groups = new List<ScriptGroup>();
        var undeclared = new List<string>();
        foreach (var group in scan.Groups)
        {
            if (layering.GroupKinds.TryGetValue(group.Name, out var saved) && Enum.TryParse<ScriptGroupKind>(saved, out var kind))
            {
                groups.Add(group with { Kind = kind });
            }
            else if (string.Equals(group.Name, layering.OrganizerGroup, StringComparison.Ordinal))
            {
                groups.Add(group with { Kind = ScriptGroupKind.Organizer });
            }
            else
            {
                undeclared.Add(group.Name);
            }
        }

        if (undeclared.Count > 0)
        {
            Console.WriteLine("! 这些分组在流程声明的 GroupKinds 里没有分类：" + string.Join("、", undeclared));
            return 2;
        }

        var extraction = await service.ExtractAsync(storyRoot, groups, progress: null, CancellationToken.None);
        if (extraction.IsBlocked)
        {
            Console.WriteLine($"! 识别预检没过：{extraction.BlockedCode}");
            return 2;
        }

        if (extraction.FailedPages.Count > 0)
        {
            Console.WriteLine($"! 识别缓存里没有这 {extraction.FailedPages.Count} 个文件（本命令不跑 OCR，先在软件里导入一次让它识别）：{string.Join("、", extraction.FailedPages)}");
            return 2;
        }

        // 和向导第 ④ 步同一个检查：提示或条件与手册、真相原文连续重合 7 字以上，软件会把它当照抄藏掉。只报位置不报原文。
        // 公共页要人确认过才生效（向导第 ④ 步那个勾）。准备流程里检查者对着原文核过分页，就用 --confirm-public 代替那个勾，
        // 指纹绑定当前源文件和分层，源文件或分层一变就失效。
        if (args.Contains("--confirm-public"))
        {
            var confirmed = layering with { PublicLayerReviewConfirmed = true };
            flow = flow with { Layering = confirmed with { PublicLayerReviewFingerprint = ScriptLayering.ComputeReviewFingerprint(extraction.Sources, confirmed) } };
        }

        var truthTexts = extraction.Pages
            .Where(page => groups.Any(g => g.Name == page.Group && g.Kind is ScriptGroupKind.Organizer or ScriptGroupKind.Truth))
            .Select(page => page.Text)
            .ToArray();
        var spoilers = FlowSpoilerCheck.Check(flow, truthTexts);
        if (spoilers.Count > 0)
        {
            Console.WriteLine("! 这些条目和手册/真相原文连续重合 7 字以上，改写后再导入：" + string.Join("、", spoilers.Select(hit => $"第 {hit.StepIndex + 1} 步 {hit.Field}")));
            return 2;
        }

        var replaced = PackageReplacement.MoveOldPackages(dataRoot, title, now);
        ScriptImportResult? result = null;
        try
        {
            // 新剧本的版式与领取者：并进数据目录的 card-layouts.json（按源文件 hash，同 hash 以新的为准），并前先留底。
            if (DmAcceptanceProbe.ArgumentValue(args, "--layouts") is { } layoutsPath)
            {
                var assetsDir = Path.Combine(dataRoot, "assets");
                replaced.CopyBeforeChange(Path.Combine(assetsDir, CardSheet.LayoutsFileName));
                CardSheet.Save(assetsDir, [], CardSheet.Read(layoutsPath));
            }

            // 识别没出字的文件要人看过确认是插图或空白页：命令行用 --blank-ok 表示确认过。
            result = await service.BuildAsync(extraction with { BlankFilesConfirmed = args.Contains("--blank-ok") }, title, playerCount, flow, CancellationToken.None);
            if (result.Tablet is null)
            {
                throw new IOException("平板材料没准备出来，见运行日志 Tablet 行。");
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // 新包号和旧的不同时，新写的包文件要删掉，否则库里会多出一份。
            if (result is not null)
            {
                File.Delete(result.PackagePath);
                File.Delete(result.FlowPath);
            }

            replaced.Restore();
            Console.WriteLine("! 建包失败，旧包已放回原处：" + ex.Message);
            return 1;
        }

        var removedSessions = await replaced.RemoveOldSessionsAsync(dataRoot, CancellationToken.None);
        var package = result.Build.Package;
        var tablet = result.Tablet;
        var (audioSynced, audioTotal, audioMissing) = SyncAudioCues(storyRoot, dataRoot, package);

        Console.WriteLine($"新包：{package.PackageId}（版本 {package.Version}）  {Path.GetFileName(result.PackagePath)}");
        Console.WriteLine($"能开局：{(result.Build.Readiness.CanStart ? "是" : "否：" + string.Join("、", result.Build.Readiness.IssueCategories))}");
        Console.WriteLine($"环节：{package.Phases.Count} 个；角色本 {result.Build.RoleGroupCount} 份");
        if (audioTotal > 0)
        {
            Console.WriteLine($"音频：{audioSynced} / {audioTotal} 个已同步到 audio 目录（缺失 {audioMissing} 个）");
        }
        Console.WriteLine($"线索卡：共 {tablet.Cards.Count} 张，可用 {tablet.Cards.Values.Count(Ready)} 张，专属 {tablet.Cards.Values.Count(c => c.RequiresGrant)} 张（其中已定领取者 {tablet.Cards.Values.Count(c => c.RecipientRoleId is not null)} 张）");
        foreach (var group in tablet.Cards.Values.GroupBy(c => c.GroupName, StringComparer.Ordinal).OrderBy(g => g.Key, StringComparer.Ordinal))
        {
            Console.WriteLine($"  {group.Key}：{group.Count()} 张，可用 {group.Count(Ready)}，专属 {group.Count(c => c.RequiresGrant)}");
        }
        if (string.IsNullOrWhiteSpace(package.PublicSynopsis?.Text) || (tablet.PublicRoleIntroductions?.Count ?? 0) == 0)
        {
            Console.WriteLine("! 注意：本包尚无公开简介或角色介绍，请运行 --backfill-intros --package " + package.PackageId + " 补抽。");
        }

        Console.WriteLine(replaced.PackageIds.Count == 0
            ? "替换：剧本库里没有同名旧包"
            : $"替换：{string.Join("、", replaced.PackageIds)}，删掉旧局 {removedSessions} 局，原件已挪进 {replaced.BackupDirectory}");
        return 0;
    }

    private static bool Ready(TabletCard card) => card.PreparationState == TabletCardPreparationState.Ready;

    /// <summary>将流程引用的音频（.mp3/.wav）从源剧本目录同步到 dataRoot\audio，保证 TtsService 与彩排可直接解析。</summary>
    private static (int Synced, int Total, int Missing) SyncAudioCues(string storyRoot, string dataRoot, ScriptPackage package)
    {
        var cuePaths = package.Phases
            .Where(p => p.AudioCues is { Count: > 0 })
            .SelectMany(p => p.AudioCues!)
            .Select(c => c.RelativePath?.Trim())
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (cuePaths.Length == 0)
        {
            return (0, 0, 0);
        }

        var audioDir = Path.Combine(dataRoot, "audio");
        Directory.CreateDirectory(audioDir);

        var sourceIndex = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (Directory.Exists(storyRoot))
        {
            foreach (var file in Directory.EnumerateFiles(storyRoot, "*.*", SearchOption.AllDirectories))
            {
                var ext = Path.GetExtension(file);
                if (!ext.Equals(".mp3", StringComparison.OrdinalIgnoreCase) && !ext.Equals(".wav", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                sourceIndex.TryAdd(Path.GetFileName(file), file);
            }
        }

        var synced = 0;
        var missing = 0;
        foreach (var rawPath in cuePaths)
        {
            var rel = rawPath!.Replace('/', Path.DirectorySeparatorChar).TrimStart(Path.DirectorySeparatorChar);
            if (Path.IsPathRooted(rel) || rel.Split(Path.DirectorySeparatorChar).Contains(".."))
            {
                missing++;
                continue;
            }

            var targetPath = Path.Combine(audioDir, rel);
            if (File.Exists(targetPath))
            {
                synced++;
                continue;
            }

            var directSource = Path.Combine(storyRoot, rel);
            var sourcePath = File.Exists(directSource)
                ? directSource
                : sourceIndex.GetValueOrDefault(Path.GetFileName(rel));
            if (sourcePath is null || !File.Exists(sourcePath))
            {
                missing++;
                continue;
            }

            Directory.CreateDirectory(Path.GetDirectoryName(targetPath)!);
            File.Copy(sourcePath, targetPath, overwrite: true);
            synced++;
        }

        return (synced, cuePaths.Length, missing);
    }

    /// <summary>只读缓存的识别：身份照报真实工具（包号依赖它），缓存没命中时一律算识别失败，不跑 OCR。</summary>
    private sealed class CacheOnlyExtractor(IPageExtractor identity) : IPageExtractor
    {
        public Task<ToolIdentity> GetIdentityAsync(CancellationToken cancellationToken) =>
            identity.GetIdentityAsync(cancellationToken);

        public Task<ImportFileResult> ExtractAsync(string fileId, string absolutePath, DataConsent consent, CancellationToken cancellationToken) =>
            Task.FromResult(ImportFileResult.Failed(fileId, "NOT_CACHED", "识别缓存里没有这个文件。"));
    }
}
