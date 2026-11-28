using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Infrastructure.Probe;

/// <summary>
/// 对现有数据包执行公开简介与公开角色介绍的补抽取（不重新导入、不改动包号与存档绑定）。
/// 修改前自动将原包及平板旁路清单备份到 &lt;dataRoot&gt;\backup-intro-&lt;日期&gt;\。
/// 报告仅输出剧本名、包号、页码/数量与状态，绝不打印任何剧情、介绍原文或真相。
/// </summary>
public static class BackfillIntrosCommand
{
    public static Task<int> RunAsync(string[] args) =>
        RunAsync(args, gatewayOverride: null, now: DateTime.Now);

    public static async Task<int> RunAsync(
        string[] args,
        IMagpieGateway? gatewayOverride,
        DateTime now)
    {
        var dataRoot = DmAcceptanceProbe.ArgumentValue(args, "--data") ?? SessionContext.ResolveDataRoot();
        var packageFilter = DmAcceptanceProbe.ArgumentValue(args, "--package");
        var modelArg = DmAcceptanceProbe.ArgumentValue(args, "--model");
        var providerArg = DmAcceptanceProbe.ArgumentValue(args, "--provider");
        var force = args.Contains("--force", StringComparer.Ordinal);

        var packagesDir = Path.Combine(dataRoot, "packages");
        if (!Directory.Exists(packagesDir))
        {
            Console.WriteLine($"! 找不到包目录：{packagesDir}");
            return 2;
        }

        var settingsPath = Path.Combine(dataRoot, "settings.json");
        var settings = new SettingsStore(settingsPath, Path.Combine(dataRoot, "secrets")).Load();
        var modelId = !string.IsNullOrWhiteSpace(modelArg) ? modelArg : settings.ModelId;
        var modelProvider = !string.IsNullOrWhiteSpace(providerArg) ? providerArg : settings.ModelProvider;
        if (string.IsNullOrWhiteSpace(modelId))
        {
            Console.WriteLine("! 未配置模型：请传 --model <modelId> 或先在设置页保存默认模型。");
            return 2;
        }

        var gateway = gatewayOverride ?? CompositeModelGateway.CreateDefault();
        var extractor = new PublicIntroExtractor(gateway);

        var allPackages = Directory.GetFiles(packagesDir, "*.json")
            .Where(path => !path.EndsWith(".flow.json", StringComparison.OrdinalIgnoreCase))
            .OrderBy(path => path, StringComparer.Ordinal)
            .Select(path => (Path: path, Package: TryLoadPackage(path)))
            .Where(item => item.Package is not null)
            .Select(item => (item.Path, Package: item.Package!))
            .ToArray();

        var latestPackages = allPackages
            .GroupBy(item => (item.Package.Title, item.Package.PlayerCount))
            .Select(g => g
                .OrderByDescending(item => int.TryParse(item.Package.Version, out var v) ? v : 0)
                .ThenByDescending(item => File.GetLastWriteTimeUtc(item.Path))
                .First())
            .OrderBy(item => item.Package.Title, StringComparer.Ordinal)
            .ToArray();

        var targets = string.IsNullOrWhiteSpace(packageFilter)
            ? latestPackages
            : latestPackages.Where(item =>
                    string.Equals(item.Package.PackageId, packageFilter, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(Path.GetFileName(item.Path), packageFilter, StringComparison.OrdinalIgnoreCase)
                    || item.Package.Title.Contains(packageFilter, StringComparison.OrdinalIgnoreCase))
                .ToArray();

        if (targets.Length == 0)
        {
            Console.WriteLine("! 没有匹配到可补抽取的剧本包。");
            return 2;
        }

        var backupDir = Path.Combine(dataRoot, $"backup-intro-{now:yyyyMMdd}");
        var assetsDir = Path.Combine(dataRoot, "assets");
        var failures = 0;

        foreach (var (packagePath, package) in targets)
        {
            var hasSynopsis = !string.IsNullOrWhiteSpace(package.PublicSynopsis?.Text);
            var existingIntros = package.Tablet?.PublicRoleIntroductions;
            var hasAllRoles = package.Roles.Count > 0 && package.Roles.All(r =>
                existingIntros is not null
                && existingIntros.TryGetValue(r.RoleId, out var intro)
                && !string.IsNullOrWhiteSpace(intro.Description));

            if (!force && hasSynopsis && hasAllRoles)
            {
                var readyRoles = package.Roles.Count;
                Console.WriteLine($"{package.Title}（{package.PackageId}）：已存在，跳过；简介 1/1，角色 {readyRoles}/{readyRoles}");
                continue;
            }

            var input = PublicIntroSourceSelector.BuildInput(package);
            if (input.Pages.Count == 0)
            {
                Console.WriteLine($"! {package.Title}（{package.PackageId}）：没有可用的公开候选页");
                failures++;
                continue;
            }

            var extracted = await extractor.ExtractAsync(input, modelId, CancellationToken.None, modelProvider);
            if (!extracted.Succeeded)
            {
                Console.WriteLine($"! {package.Title}（{package.PackageId}）：抽取失败（{extracted.FailureReason}）");
                failures++;
                continue;
            }

            var updated = PublicIntroService.ApplyExtraction(package, extracted, packagePath, assetsDir, force);
            PublicIntroService.SavePackageAndSyncSidecar(updated, packagePath, backupDir);

            var synCount = string.IsNullOrWhiteSpace(updated.PublicSynopsis?.Text) ? 0 : 1;
            var roleCount = updated.Roles.Count(r =>
                updated.Tablet?.PublicRoleIntroductions is not null
                && updated.Tablet.PublicRoleIntroductions.TryGetValue(r.RoleId, out var intro)
                && !string.IsNullOrWhiteSpace(intro.Description));
            var portraitCount = updated.Roles.Count(r =>
                updated.Tablet?.PublicRoleIntroductions is not null
                && updated.Tablet.PublicRoleIntroductions.TryGetValue(r.RoleId, out var intro)
                && !string.IsNullOrWhiteSpace(intro.ImageAssetId));

            Console.WriteLine($"{updated.Title}（{updated.PackageId}）：简介 {synCount}/1，角色 {roleCount}/{updated.Roles.Count}，立绘 {portraitCount}/{updated.Roles.Count}（尝试 {extracted.Attempts} 次）");
        }

        Console.WriteLine($"备份目录：{backupDir}");
        return failures == 0 ? 0 : 1;
    }

    private static ScriptPackage? TryLoadPackage(string path)
    {
        try
        {
            return JsonSerializer.Deserialize<ScriptPackage>(File.ReadAllText(path));
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
