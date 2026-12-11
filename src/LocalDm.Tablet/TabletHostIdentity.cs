using System.IO;

namespace LocalDm.Tablet;

/// <summary>
/// 生成并持久化本机非密钥标识（hostId），仅用于平板区分不同主持电脑，不做认证。
/// </summary>
public static class TabletHostIdentity
{
    public const string FileName = "tablet-host-id";

    public static string LoadOrCreate(string? dataRoot)
    {
        if (string.IsNullOrWhiteSpace(dataRoot))
        {
            return Guid.NewGuid().ToString("N");
        }

        var path = Path.Combine(dataRoot, FileName);
        try
        {
            if (File.Exists(path))
            {
                var existing = File.ReadAllText(path).Trim();
                if (!string.IsNullOrWhiteSpace(existing))
                {
                    return existing;
                }
            }
        }
        catch
        {
            // 读取失败时重新生成，避免阻塞平板服务启动。
        }

        var generated = Guid.NewGuid().ToString("N");
        try
        {
            Directory.CreateDirectory(dataRoot);
            File.WriteAllText(path, generated);
        }
        catch
        {
            // 持久化失败时退回当次进程内存值。
        }

        return generated;
    }
}
