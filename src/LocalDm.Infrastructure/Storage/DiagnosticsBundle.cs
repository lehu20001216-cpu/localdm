using System.IO.Compression;
using System.Text;

namespace LocalDm.Infrastructure.Storage;

/// <summary>
/// 设置页「导出日志」：默认只打包运行日志；明确指定本局后才附加这一局的原文。
/// </summary>
public static class DiagnosticsBundle
{
    public static async Task CreateAsync(
        SessionStore store,
        string zipPath,
        CancellationToken cancellationToken,
        string? includeSessionId = null)
    {
        var root = store.DataFolder;
        if (includeSessionId is not null &&
            !(await store.ListSessionsAsync(cancellationToken)).Any(s => s.SessionId == includeSessionId))
        {
            throw new InvalidOperationException("所选对局原文已不存在。");
        }

        if (File.Exists(zipPath))
        {
            File.Delete(zipPath);
        }

        using (var zip = ZipFile.Open(zipPath, ZipArchiveMode.Create))
        {
            var logDir = Path.Combine(root, "logs");
            if (Directory.Exists(logDir))
            {
                foreach (var file in Directory.GetFiles(logDir))
                {
                    zip.CreateEntryFromFile(file, $"logs/{Path.GetFileName(file)}");
                }
            }

            if (includeSessionId is not null)
            {
                var (text, _, _, _) = await SessionExport.BuildAsync(store, includeSessionId, cancellationToken);
                await using var entry = zip.CreateEntry($"sessions/{includeSessionId}.md").Open();
                await entry.WriteAsync(new UTF8Encoding(false).GetBytes(text), cancellationToken);
            }
        }
    }
}
