using System.Text;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 剧本导入与配置文件的原子写盘工具：写入同目录唯一临时文件并刷盘后原子替换目标，
/// 失败时尽最大努力清理临时文件，避免中断留下半截或损坏文件。
/// </summary>
public static class AtomicFile
{
    private static readonly Encoding Utf8NoBom = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);

    /// <summary>替换目标文件；别处正好在读（书架预览、预生成缩略图、杀毒软件）时稍等再试，不让整次保存白做。</summary>
    internal static void MoveOver(string tempPath, string path)
    {
        for (var wait = 50; ; wait *= 2)
        {
            try
            {
                File.Move(tempPath, path, overwrite: true);
                return;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException && wait <= 800 && File.Exists(tempPath))
            {
                Thread.Sleep(wait);
            }
        }
    }

    public static void WriteAllText(string path, string content)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(path);
        ArgumentNullException.ThrowIfNull(content);

        EnsureDirectory(path);
        var tmpPath = CreateTempPath(path);
        try
        {
            using (var stream = new FileStream(tmpPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            using (var writer = new StreamWriter(stream, Utf8NoBom))
            {
                writer.Write(content);
                writer.Flush();
                stream.Flush(flushToDisk: true);
            }

            MoveOver(tmpPath, path);
        }
        finally
        {
            TryDeleteTemp(tmpPath);
        }
    }

    public static async Task WriteAllTextAsync(string path, string content, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(path);
        ArgumentNullException.ThrowIfNull(content);

        EnsureDirectory(path);
        var tmpPath = CreateTempPath(path);
        try
        {
            await using (var stream = new FileStream(
                tmpPath,
                FileMode.CreateNew,
                FileAccess.Write,
                FileShare.None,
                bufferSize: 4096,
                useAsync: true))
            await using (var writer = new StreamWriter(stream, Utf8NoBom))
            {
                await writer.WriteAsync(content.AsMemory(), cancellationToken).ConfigureAwait(false);
                await writer.FlushAsync(cancellationToken).ConfigureAwait(false);
                await stream.FlushAsync(cancellationToken).ConfigureAwait(false);
            }

            File.Move(tmpPath, path, overwrite: true);
        }
        finally
        {
            TryDeleteTemp(tmpPath);
        }
    }

    public static void WriteAllBytes(string path, byte[] bytes)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(path);
        ArgumentNullException.ThrowIfNull(bytes);

        EnsureDirectory(path);
        var tmpPath = CreateTempPath(path);
        try
        {
            using (var stream = new FileStream(tmpPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                stream.Write(bytes);
                stream.Flush(flushToDisk: true);
            }

            MoveOver(tmpPath, path);
        }
        finally
        {
            TryDeleteTemp(tmpPath);
        }
    }

    private static void EnsureDirectory(string path)
    {
        var directory = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(directory))
        {
            Directory.CreateDirectory(directory);
        }
    }

    private static string CreateTempPath(string path) => $"{path}.{Guid.NewGuid():N}.tmp";

    private static void TryDeleteTemp(string tmpPath)
    {
        try
        {
            if (File.Exists(tmpPath))
            {
                File.Delete(tmpPath);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 清理临时文件失败不应掩盖原始写入或替换异常。
        }
    }
}
