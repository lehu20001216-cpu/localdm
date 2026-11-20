using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 保证一本剧本有可分发的平板清单，且不生成新版本、不改包标识。
/// 清单已写在包里就直接用；否则读 assets/&lt;包标识&gt;.tablet.json；都没有才现场准备并存成这个旁路文件。
/// 导入时调一次，旧包在软件启动后台补一次，以后每次开局只是读文件。
/// 整版版式与领取者按源文件 hash 存在资产目录（见 <see cref="CardSheet"/>），由导入向导写入；包编号换了也能重新准备。
/// </summary>
public static class TabletMaterials
{
    private static readonly object Gate = new();
    private static readonly JsonSerializerOptions Options = new() { WriteIndented = true };

    public static ScriptPackage Ensure(ScriptPackage package, string packagePath)
    {
        ArgumentNullException.ThrowIfNull(package);
        var hasReviewedPublicLayer = ScriptLayering.VerifyPackageReviewFingerprint(package);

        if (package.Tablet is { ManifestVersion: TabletManifest.CurrentManifestVersion } existing)
        {
            return !hasReviewedPublicLayer && existing.PublicHandbookPageAssetIds.Count > 0
                ? package with { Tablet = existing with { PublicHandbookPageAssetIds = [] } }
                : package;
        }

        var assetsDir = AssetsDirectory(packagePath);
        var sidecar = Path.Combine(assetsDir, package.PackageId + ".tablet.json");
        // 老版本只认识普通旁路文件，避免它忽略授权字段而公开专属卡。
        var accessControlledSidecar = Path.Combine(assetsDir, package.PackageId + ".tablet.private.json");

        lock (Gate)
        {
            if ((TryRead(accessControlledSidecar, assetsDir) ?? TryRead(sidecar, assetsDir)) is { } saved)
            {
                if (!hasReviewedPublicLayer && saved.PublicHandbookPageAssetIds.Count > 0)
                {
                    saved = saved with { PublicHandbookPageAssetIds = [] };
                }

                return package with { Tablet = saved };
            }

            var confirmed = package.Materials.Select(m => m.MaterialId).ToHashSet(StringComparer.Ordinal);
            var manifest = TabletPackagePreparer.Prepare(
                package,
                assetsDir,
                confirmed,
                CardSheet.LoadAll(assetsDir),
                allowPublicHandbook: hasReviewedPublicLayer);
            Directory.CreateDirectory(assetsDir);
            // 有专属卡就只写带授权字段的旁路文件：老版本只认普通旁路文件，读不到就不会把专属卡公开。
            var hasPrivate = manifest.Cards.Values.Any(card => card.RequiresGrant);
            File.WriteAllText(hasPrivate ? accessControlledSidecar : sidecar, JsonSerializer.Serialize(manifest, Options));
            File.Delete(hasPrivate ? sidecar : accessControlledSidecar);
            LogPrepared(package.PackageId, manifest);
            return package with { Tablet = manifest };
        }
    }

    /// <summary>向导改了版式或领取者：删掉这本的旁路清单，按新版式重新准备。</summary>
    public static ScriptPackage Reprepare(ScriptPackage package, string packagePath)
    {
        ArgumentNullException.ThrowIfNull(package);
        var assetsDir = AssetsDirectory(packagePath);
        lock (Gate)
        {
            File.Delete(Path.Combine(assetsDir, package.PackageId + ".tablet.json"));
            File.Delete(Path.Combine(assetsDir, package.PackageId + ".tablet.private.json"));
        }

        return Ensure(package with { Tablet = null }, packagePath);
    }

    public static string AssetsDirectory(string packagePath) => Path.GetFullPath(Path.Combine(
        Path.GetDirectoryName(Path.GetFullPath(packagePath))!, "..", "assets"));

    /// <summary>运行日志只写组名、卡数和原因码，不写卡面任何文字。</summary>
    private static void LogPrepared(string packageId, TabletManifest manifest)
    {
        foreach (var group in manifest.Groups.Values.OrderBy(g => g.GroupName, StringComparer.Ordinal))
        {
            var cards = manifest.Cards.Values.Where(c => c.GroupName == group.GroupName).ToArray();
            var reasons = cards
                .Where(c => c.NotReadyReason is not null)
                .GroupBy(c => c.NotReadyReason)
                .Select(g => $"{g.Key}×{g.Count()}");
            LocalDm.Core.Diagnostics.RunLog.Write(
                "Import",
                $"平板材料 {packageId} 组 {group.GroupName}：{cards.Length} 张，可用 {cards.Length - group.NotReadyCardCount}，专属 {cards.Count(c => c.RequiresGrant)}"
                + (group.IsReady ? string.Empty : $"，未准备好：{string.Join("、", reasons)}"));
        }
    }

    private static TabletManifest? TryRead(string sidecar, string assetsDir)
    {
        if (!File.Exists(sidecar))
        {
            return null;
        }

        try
        {
            var manifest = JsonSerializer.Deserialize<TabletManifest>(File.ReadAllText(sidecar));
            // 旧版本的旁路文件不认：准备规则变过（版本 2 起线索 PDF 按页出卡），要重新准备。
            return manifest is { ManifestVersion: TabletManifest.CurrentManifestVersion }
                && Directory.Exists(Path.Combine(assetsDir, manifest.AssetRootFingerprint))
                ? manifest
                : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
