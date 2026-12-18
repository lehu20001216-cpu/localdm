using System.Text.Json;
using System.Text.Json.Nodes;
using System.Security.Cryptography;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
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
    // 按剧本分锁：启动后台补旧包时，刚打开的那本不用排在别的剧本后面等（整理一本可能要一分钟）。
    // shortcut: 资产目录按内容哈希命名，内容完全相同的两个包若同时整理会写同一批文件；目前只有后台单线程会遇到，真撞上再改成按哈希加锁。
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, object> Gates = new(StringComparer.Ordinal);
    private static readonly JsonSerializerOptions Options = new() { WriteIndented = true };

    public static ScriptPackage Ensure(ScriptPackage package, string packagePath) =>
        EnsureCore(package, packagePath, force: false);

    public static async Task<ScriptPackage> EnsureAsync(
        ScriptPackage package,
        string packagePath,
        IMagpieGateway? gateway = null,
        string? modelId = null,
        string? modelProvider = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(package);
        if (gateway is null || string.IsNullOrWhiteSpace(modelId))
        {
            return await Task.Run(() => EnsureCore(package, packagePath, force: false), cancellationToken).ConfigureAwait(false);
        }

        if (package.Tablet is { ManifestVersion: TabletManifest.CurrentManifestVersion })
        {
            return package;
        }

        var assetsDir = AssetsDirectory(packagePath);
        var sidecar = TabletPathValidation.ResolveSidecarPath(assetsDir, package.PackageId);
        var accessControlledSidecar = TabletPathValidation.ResolveSidecarPath(assetsDir, package.PackageId, isPrivate: true);
        var sheets = CardSheet.LoadAll(assetsDir);
        var fingerprint = SourceFingerprint(package, sheets);
        lock (GateFor(package.PackageId))
        {
            if (File.Exists(accessControlledSidecar))
                return package with { Tablet = ReadUserSidecar(accessControlledSidecar, assetsDir, fingerprint, package.PackageId) };
            if (TryRead(sidecar, assetsDir, fingerprint) is { } saved)
                return package with { Tablet = saved };
        }

        var confirmed = package.Materials.Select(m => m.MaterialId).ToHashSet(StringComparer.Ordinal);
        var manifest = await TabletPackagePreparer.PrepareAsync(
            package,
            assetsDir,
            confirmed,
            sheets,
            gateway: gateway,
            modelId: modelId,
            modelProvider: modelProvider,
            cacheBasePath: packagePath,
            cancellationToken: cancellationToken).ConfigureAwait(false);

        lock (GateFor(package.PackageId))
        {
            if (SourceFingerprint(package, CardSheet.LoadAll(assetsDir)) != fingerprint)
                throw new InvalidDataException("准备平板材料期间源内容已变化，请重新准备。");
            Directory.CreateDirectory(assetsDir);
            var hasPrivate = manifest.Cards.Values.Any(card => card.RequiresGrant);
            PublishSidecar(hasPrivate ? accessControlledSidecar : sidecar, manifest with { SidecarSourceFingerprint = fingerprint });
            File.Delete(hasPrivate ? sidecar : accessControlledSidecar);
            LogPrepared(package.PackageId, manifest);
            return package with { Tablet = manifest };
        }
    }

    private static ScriptPackage EnsureCore(ScriptPackage package, string packagePath, bool force)
    {
        ArgumentNullException.ThrowIfNull(package);

        if (!force && package.Tablet is { ManifestVersion: TabletManifest.CurrentManifestVersion })
        {
            return package;
        }

        var assetsDir = AssetsDirectory(packagePath);
        var sidecar = TabletPathValidation.ResolveSidecarPath(assetsDir, package.PackageId);
        // 老版本只认识普通旁路文件，避免它忽略授权字段而公开专属卡。
        var accessControlledSidecar = TabletPathValidation.ResolveSidecarPath(assetsDir, package.PackageId, isPrivate: true);

        lock (GateFor(package.PackageId))
        {
            var sheets = CardSheet.LoadAll(assetsDir);
            var fingerprint = SourceFingerprint(package, sheets);
            if (!force)
            {
                // 受限清单是向导的人工确认结果，不是可丢弃缓存。即使源变化也不能覆盖。
                if (File.Exists(accessControlledSidecar))
                    return package with { Tablet = ReadUserSidecar(accessControlledSidecar, assetsDir, fingerprint, package.PackageId) };
                if (TryRead(sidecar, assetsDir, fingerprint) is { } saved)
                    return package with { Tablet = saved };
            }

            var confirmed = package.Materials.Select(m => m.MaterialId).ToHashSet(StringComparer.Ordinal);
            var manifest = TabletPackagePreparer.Prepare(package, assetsDir, confirmed, sheets);
            if (SourceFingerprint(package, CardSheet.LoadAll(assetsDir)) != fingerprint)
                throw new InvalidDataException("准备平板材料期间源内容已变化，请重新准备。");
            Directory.CreateDirectory(assetsDir);
            // 有专属卡就只写带授权字段的旁路文件：老版本只认普通旁路文件，读不到就不会把专属卡公开。
            var hasPrivate = manifest.Cards.Values.Any(card => card.RequiresGrant);
            PublishSidecar(hasPrivate ? accessControlledSidecar : sidecar, manifest with { SidecarSourceFingerprint = fingerprint });
            File.Delete(hasPrivate ? sidecar : accessControlledSidecar);
            LogPrepared(package.PackageId, manifest);
            return package with { Tablet = manifest };
        }
    }

    /// <summary>向导改了版式或领取者：删掉这本的旁路清单，按新版式重新准备（保留已抽取的人物公开介绍）。</summary>
    public static ScriptPackage Reprepare(ScriptPackage package, string packagePath)
    {
        ArgumentNullException.ThrowIfNull(package);
        var preservedIntros = package.Tablet?.PublicRoleIntroductions;
        var preservedIntroAssets = package.Tablet?.Assets.Values
            .Where(a => a.Kind == TabletAssetKind.PublicRoleIntroduction)
            .ToArray();
        var assetsDir = AssetsDirectory(packagePath);
        // 旧清单保留到新清单完整发布，准备失败不留下半截 JSON。
        var ensured = EnsureCore(package with { Tablet = null }, packagePath, force: true);
        if (preservedIntros is null || ensured.Tablet is null)
        {
            return ensured;
        }

        var mergedAssets = new Dictionary<string, TabletAsset>(ensured.Tablet.Assets, StringComparer.Ordinal);
        if (preservedIntroAssets is not null)
        {
            var newAssetRoot = TabletPathValidation.ResolveAssetRoot(assetsDir, ensured.Tablet.AssetRootFingerprint);
            foreach (var asset in preservedIntroAssets)
            {
                // 如果新指纹目录还没有旧目录里的立绘文件，尝试从旧指纹目录复制过来。
                if (!mergedAssets.ContainsKey(asset.AssetId) && package.Tablet?.AssetRootFingerprint is { Length: > 0 } oldFp)
                {
                    var oldAssetRoot = TabletPathValidation.ResolveAssetRoot(assetsDir, oldFp);
                    var oldFile = TabletPathValidation.ResolveContainedPath(oldAssetRoot, asset.RelativePath);
                    var newFile = TabletPathValidation.ResolveContainedPath(newAssetRoot, asset.RelativePath);
                    if (File.Exists(oldFile))
                    {
                        Directory.CreateDirectory(Path.GetDirectoryName(newFile)!);
                        File.Copy(oldFile, newFile, overwrite: true);
                        mergedAssets[asset.AssetId] = asset;
                    }
                }
            }
        }

        var updatedManifest = ensured.Tablet with
        {
            PublicRoleIntroductions = preservedIntros,
            Assets = mergedAssets,
        };
        SyncSidecarIfPresent(package.PackageId, assetsDir, updatedManifest);
        return ensured with { Tablet = updatedManifest };
    }

    internal static void SyncSidecarIfPresent(string packageId, string assetsDir, TabletManifest manifest)
    {
        var sidecar = TabletPathValidation.ResolveSidecarPath(assetsDir, packageId);
        var privateSidecar = TabletPathValidation.ResolveSidecarPath(assetsDir, packageId, isPrivate: true);
        lock (GateFor(packageId))
        {
            var hasPrivate = manifest.Cards.Values.Any(card => card.RequiresGrant);
            if (File.Exists(sidecar) || File.Exists(privateSidecar))
            {
                var fingerprint = ReadManifest(privateSidecar)?.SidecarSourceFingerprint ??
                    ReadManifest(sidecar)?.SidecarSourceFingerprint;
                PublishSidecar(hasPrivate ? privateSidecar : sidecar, manifest with { SidecarSourceFingerprint = fingerprint });
                File.Delete(hasPrivate ? sidecar : privateSidecar);
            }
        }
    }

    private static object GateFor(string packageId) => Gates.GetOrAdd(packageId, _ => new object());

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

    private static string SourceFingerprint(ScriptPackage package, IReadOnlyDictionary<string, IReadOnlyList<CardSheet>> sheets)
    {
        // 仅保存 SHA-256，不把剧本正文或物理路径写入旁路字段。
        var sources = package.SourceFiles.OrderBy(f => f.FileId, StringComparer.Ordinal)
            .Select(f => new { f.FileId, Actual = File.Exists(f.PrivatePath) ? TabletAssetBuilder.ComputeFileHash(f.PrivatePath) : null })
            .ToArray();
        var relevantSheets = sheets.Where(pair => package.SourceFiles.Any(f =>
            string.Equals(f.ContentHash, pair.Key, StringComparison.OrdinalIgnoreCase)))
            .OrderBy(pair => pair.Key, StringComparer.Ordinal).ToArray();
        var bytes = JsonSerializer.SerializeToUtf8Bytes(new
        {
            Recipe = TabletManifest.CurrentManifestVersion,
            Package = package with { Tablet = null },
            Sources = sources,
            Sheets = relevantSheets,
        });
        return Convert.ToHexStringLower(SHA256.HashData(bytes));
    }

    private static TabletManifest ReadUserSidecar(string path, string assetsDir, string fingerprint, string packageId)
    {
        // 迁移只增加指纹，保留人工字段及本版本未知的 JSON 字段。
        JsonObject json;
        TabletManifest manifest;
        try
        {
            json = JsonNode.Parse(File.ReadAllText(path)) as JsonObject
                ?? throw new JsonException("受限清单不是 JSON 对象。");
            manifest = json.Deserialize<TabletManifest>()
                ?? throw new JsonException("受限清单为空。");
        }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Import", $"平板材料 {packageId} 受限清单无法读取，保留原文件，请在向导里重新确认。");
            throw new InvalidDataException("受限清单无法读取，已保留原文件，请在向导里重新确认。", ex);
        }

        if (manifest.ManifestVersion != TabletManifest.CurrentManifestVersion)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Import", $"平板材料 {packageId} 受限清单版本不同，保留原文件，请在向导里重新确认。");
            throw new InvalidDataException("受限清单版本不同，已保留原文件，请在向导里重新确认。");
        }
        if (string.IsNullOrEmpty(manifest.SidecarSourceFingerprint))
        {
            json[nameof(TabletManifest.SidecarSourceFingerprint)] = fingerprint;
            PublishSidecar(path, json);
        }
        else if (!string.Equals(manifest.SidecarSourceFingerprint, fingerprint, StringComparison.Ordinal))
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Import", $"平板材料 {packageId} 受限清单源已变化，需要在向导里重新确认；保留人工结果和原文件。");
        }
        var assetRoot = TabletPathValidation.ResolveAssetRoot(assetsDir, manifest.AssetRootFingerprint);
        if (!Directory.Exists(assetRoot))
            LocalDm.Core.Diagnostics.RunLog.Write("Import", $"平板材料 {packageId} 受限清单资产目录缺失，需要在向导里重新确认；保留原文件。");
        return manifest with { SidecarSourceFingerprint = null };
    }

    private static void PublishSidecar<T>(string path, T manifest)
    {
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(stream, manifest, Options);
                stream.Flush(flushToDisk: true);
            }
            File.Move(temp, path, overwrite: true);
        }
        finally
        {
            if (File.Exists(temp)) File.Delete(temp);
        }
    }

    private static TabletManifest? ReadManifest(string path)
    {
        if (!File.Exists(path)) return null;
        try
        {
            return JsonSerializer.Deserialize<TabletManifest>(File.ReadAllText(path));
        }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private static TabletManifest? TryRead(string sidecar, string assetsDir, string fingerprint)
    {
        var manifest = ReadManifest(sidecar);
        if (manifest is not { ManifestVersion: TabletManifest.CurrentManifestVersion }
            || !string.Equals(manifest.SidecarSourceFingerprint, fingerprint, StringComparison.Ordinal))
        {
            return null;
        }

        try
        {
            var assetRoot = TabletPathValidation.ResolveAssetRoot(assetsDir, manifest.AssetRootFingerprint);
            return Directory.Exists(assetRoot)
                ? manifest with { SidecarSourceFingerprint = null }
                : null;
        }
        catch (ArgumentException)
        {
            return null;
        }
    }
}
