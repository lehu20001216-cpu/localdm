using System.Text;

namespace LocalDm.Core.Storage;

/// <summary>
/// 共享原子写盘工具：自动创建父目录、写入同目录唯一临时文件、原子替换目标文件，
/// 并在失败时通过 finally 清理残留临时文件。
/// </summary>
public static class AtomicFileWriter
{
    private static readonly Encoding Utf8NoBom = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);

    public static void WriteWith(string targetPath, Action<string> writeTempFile)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(targetPath);
        ArgumentNullException.ThrowIfNull(writeTempFile);

        var directory = Path.GetDirectoryName(targetPath);
        if (!string.IsNullOrEmpty(directory))
        {
            Directory.CreateDirectory(directory);
        }

        var tempDirectory = string.IsNullOrEmpty(directory) ? "." : directory;
        var tempPath = Path.Combine(
            tempDirectory,
            $".{Path.GetFileName(targetPath)}.{Path.GetRandomFileName()}.tmp");

        try
        {
            writeTempFile(tempPath);
            File.Move(tempPath, targetPath, overwrite: true);
        }
        finally
        {
            try
            {
                if (File.Exists(tempPath))
                {
                    File.Delete(tempPath);
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // 清理临时文件失败不应掩盖原始写入或替换异常。
            }
        }
    }

    public static void WriteAllText(string targetPath, string content, Encoding? encoding = null)
    {
        ArgumentNullException.ThrowIfNull(content);
        var resolvedEncoding = encoding ?? Utf8NoBom;

        WriteWith(targetPath, tempPath =>
        {
            using var stream = new FileStream(tempPath, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            using var writer = new StreamWriter(stream, resolvedEncoding);
            writer.Write(content);
        });
    }

    public static void WriteAllBytes(string targetPath, byte[] bytes)
    {
        ArgumentNullException.ThrowIfNull(bytes);

        WriteWith(targetPath, tempPath =>
        {
            using var stream = new FileStream(tempPath, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            stream.Write(bytes);
        });
    }
}
