using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Infrastructure.Probe;

/// <summary>
/// 给现有剧本包补登记：扫原件建入库清单、把封面候选写进平板资源，不重新导入、不改包号、角色本、线索和流程。
/// 修改前自动备份原包与平板旁路清单到 &lt;dataRoot&gt;\backup-inventory-&lt;日期&gt;\。报告只有包号和数量，不含剧情。
/// </summary>
public static class BackfillInventoryCommand
{
    public static async Task<int> RunAsync(string[] args)
    {
        var dataRoot = DmAcceptanceProbe.ArgumentValue(args, "--data") ?? SessionContext.ResolveDataRoot();
        var storyRoot = DmAcceptanceProbe.ArgumentValue(args, "--story");
        var packagePath = DmAcceptanceProbe.ArgumentValue(args, "--package-file");
        if (storyRoot is null || packagePath is null || !Directory.Exists(storyRoot) || !File.Exists(packagePath))
        {
            Console.WriteLine("用法：--backfill-inventory --story <剧本文件夹> --package-file <pkg-xxx-1.json> [--data <数据目录>]");
            return 2;
        }

        var package = JsonSerializer.Deserialize<ScriptPackage>(File.ReadAllText(packagePath));
        if (package?.Tablet is not { } tablet || string.IsNullOrWhiteSpace(tablet.AssetRootFingerprint))
        {
            Console.WriteLine("! 包里没有平板材料，无法补封面候选。");
            return 2;
        }

        // 分组类别沿用流程声明；没写的用扫描时的猜测（清单按内容判断用途，分组只影响正文与线索卡）
        var flowPath = packagePath[..^".json".Length] + ".flow.json";
        var kinds = File.Exists(flowPath) ? BuildPackageProbe.LoadFlow(flowPath)?.Layering?.GroupKinds : null;
        var service = new ScriptImportService(new ScriptImportOptions { DataRoot = dataRoot });
        var groups = service.Scan(storyRoot).Groups
            .Select(g => kinds is not null && kinds.TryGetValue(g.Name, out var saved) && Enum.TryParse<ScriptGroupKind>(saved, out var kind)
                ? g with { Kind = kind }
                : g)
            .ToList();

        var inventory = await ImportInventoryBuilder.BuildAsync(storyRoot, groups, dataRoot, cancellationToken: CancellationToken.None);
        inventory = ImportInventoryBuilder.PreserveEntries(inventory, storyRoot, dataRoot);
        var withInventory = package with { ImportInventory = inventory };

        var assetRoot = Path.Combine(dataRoot, "assets", tablet.AssetRootFingerprint);
        var covers = ImportInventoryBuilder.MaterializeCoverCandidates(withInventory, dataRoot, assetRoot);
        var assets = new Dictionary<string, TabletAsset>(tablet.Assets, StringComparer.Ordinal);
        foreach (var cover in covers) assets[cover.AssetId] = cover;
        var updated = withInventory with
        {
            Tablet = tablet with { Assets = assets, CoverCandidateAssetIds = covers.Select(c => c.AssetId).ToArray() },
        };

        var backupDir = Path.Combine(dataRoot, $"backup-inventory-{DateTime.Now:yyyyMMdd-HHmmss}");
        PublicIntroService.SavePackageAndSyncSidecar(updated, packagePath, backupDir);

        var mainPosters = inventory.Entries.Count(e => e.IsMainPoster);
        Console.WriteLine($"{package.Title}（{package.PackageId}）：清单 {inventory.Entries.Count} 行，封面候选 {covers.Count}，主海报 {mainPosters}");
        Console.WriteLine($"备份目录：{backupDir}");
        return 0;
    }
}
