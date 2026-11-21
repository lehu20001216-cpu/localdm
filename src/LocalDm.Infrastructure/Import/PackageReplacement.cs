using System.Text.Json;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 重建一本剧本时替换同名旧包：旧包文件、平板旁路清单挪进 <c>backup-replaced-&lt;时间&gt;</c>，
/// 存档库先整库留底再删掉绑旧包的局。全程只挪不删文件，挪回来就能恢复。
/// 剧本库按 <c>packages/*.json</c> 列表，所以挪走文件就等于从库里拿掉。
/// </summary>
public sealed class PackageReplacement
{
    private readonly List<(string From, string To)> _moved = [];
    private readonly List<(string From, string To)> _copied = [];
    private readonly string _title;

    private PackageReplacement(string backupDirectory, string title, IReadOnlyList<string> packageIds)
    {
        BackupDirectory = backupDirectory;
        _title = title;
        PackageIds = packageIds;
    }

    public string BackupDirectory { get; }

    /// <summary>被替换掉的旧包号（不含版本）。</summary>
    public IReadOnlyList<string> PackageIds { get; }

    /// <summary>
    /// 把 <paramref name="title"/> 相同的旧包文件挪进备份目录，平板旁路清单一起挪：
    /// 新包号可能和旧的相同，留着旧清单就会被直接复用，不会按当前版式重新准备。
    /// </summary>
    public static PackageReplacement MoveOldPackages(string dataRoot, string title, DateTime now)
    {
        var packagesDir = Path.Combine(dataRoot, "packages");
        var assetsDir = Path.Combine(dataRoot, "assets");
        var backup = Path.GetFullPath(Path.Combine(dataRoot, $"backup-replaced-{now:yyyyMMdd-HHmmss}"));
        var old = Directory.Exists(packagesDir)
            ? Directory.GetFiles(packagesDir, "*.json")
                .Where(path => !path.EndsWith(".flow.json", StringComparison.OrdinalIgnoreCase))
                .Select(path => (Path: path, Info: ReadTitleAndId(path)))
                .Where(item => string.Equals(item.Info.Title, title, StringComparison.Ordinal))
                .ToArray()
            : [];

        var replacement = new PackageReplacement(backup, title, old.Select(item => item.Info.PackageId).Distinct(StringComparer.Ordinal).ToArray());
        foreach (var (path, _) in old)
        {
            replacement.Move(path);
            replacement.Move(Path.ChangeExtension(path, ".flow.json"));
        }

        foreach (var id in replacement.PackageIds)
        {
            replacement.Move(Path.Combine(assetsDir, id + ".tablet.json"));
            replacement.Move(Path.Combine(assetsDir, id + ".tablet.private.json"));
        }

        return replacement;
    }

    /// <summary>改之前先拷一份进备份目录（例如要并入新版式的 card-layouts.json）；失败时 <see cref="Restore"/> 拷回去。</summary>
    public void CopyBeforeChange(string path)
    {
        if (!File.Exists(path))
        {
            return;
        }

        Directory.CreateDirectory(BackupDirectory);
        var target = Path.Combine(BackupDirectory, Path.GetFileName(path));
        File.Copy(path, target, overwrite: true);
        _copied.Add((path, target));
    }

    /// <summary>建包失败：挪走的文件放回原处，覆盖同名的新文件（新包号可能和旧的相同）。</summary>
    public void Restore()
    {
        foreach (var (from, to) in Enumerable.Reverse(_moved))
        {
            File.Move(to, from, overwrite: true);
        }

        foreach (var (from, to) in _copied)
        {
            File.Copy(to, from, overwrite: true);
        }

        _moved.Clear();
        _copied.Clear();
    }

    /// <summary>
    /// 新包建好以后：存档库整库留底，再删掉绑旧包的局。旧包号除了挪走的包文件，
    /// 还算上存档库里登记过同一标题、包文件早已不在的包。返回删掉的局数。
    /// </summary>
    public async Task<int> RemoveOldSessionsAsync(string dataRoot, CancellationToken cancellationToken)
    {
        var dbPath = Path.Combine(dataRoot, "sessions.db");
        if (!File.Exists(dbPath))
        {
            return 0;
        }

        using var store = new SessionStore(dbPath);
        var oldIds = PackageIds.Union(await store.ListPackageIdsByTitleAsync(_title, cancellationToken), StringComparer.Ordinal).ToHashSet(StringComparer.Ordinal);
        var stale = (await store.ListSessionsAsync(cancellationToken))
            .Where(session => oldIds.Contains(session.PackageId))
            .ToArray();
        if (stale.Length == 0)
        {
            return 0;
        }

        Directory.CreateDirectory(BackupDirectory);
        await store.BackupToAsync(Path.Combine(BackupDirectory, "sessions.db"), cancellationToken);
        foreach (var session in stale)
        {
            await store.DeleteSessionAsync(session.SessionId, cancellationToken);
        }

        return stale.Length;
    }

    private void Move(string path)
    {
        if (!File.Exists(path))
        {
            return;
        }

        Directory.CreateDirectory(BackupDirectory);
        var target = Path.Combine(BackupDirectory, Path.GetFileName(path));
        File.Move(path, target);
        _moved.Add((path, target));
    }

    private static (string Title, string PackageId) ReadTitleAndId(string path)
    {
        using var document = JsonDocument.Parse(File.ReadAllText(path));
        var root = document.RootElement;
        return (
            root.TryGetProperty("Title", out var title) ? title.GetString() ?? string.Empty : string.Empty,
            root.TryGetProperty("PackageId", out var id) ? id.GetString() ?? string.Empty : string.Empty);
    }
}
