using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 保证一本剧本有可分发的平板清单，且不生成新版本、不改包标识。
/// 清单已写在包里就直接用；否则读 assets/&lt;包标识&gt;.tablet.json；都没有才现场准备并存成这个旁路文件。
/// 导入时调一次，旧包在软件启动后台补一次，以后每次开局只是读文件。
/// ponytail: 按「一张卡一个文件」整组确认；整版多卡的 PDF 靠资产目录里手写的 card-sheets.json 给版式（见 <see cref="PdfCardSheet"/>），向导里还没有确认界面。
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

        var assetsDir = Path.GetFullPath(Path.Combine(
            Path.GetDirectoryName(Path.GetFullPath(packagePath))!, "..", "assets"));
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
                PdfCardSheet.LoadAll(assetsDir),
                allowPublicHandbook: hasReviewedPublicLayer);
            Directory.CreateDirectory(assetsDir);
            File.WriteAllText(sidecar, JsonSerializer.Serialize(manifest, Options));
            return package with { Tablet = manifest };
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
