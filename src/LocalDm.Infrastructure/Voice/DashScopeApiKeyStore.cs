using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;

namespace LocalDm.Infrastructure.Voice;

/// <summary>
/// 百炼密钥的本地来源：环境变量 <c>DASHSCOPE_API_KEY</c> 优先，
/// 其次是数据根目录下的 DPAPI 密文文件。密钥不进设置文件、不进日志、不进仓库。
/// </summary>
[SupportedOSPlatform("windows")]
public static class DashScopeApiKeyStore
{
    public const string FileName = "dashscope.key";

    public static string? Resolve(string? dataRoot)
    {
        var fromEnvironment = Environment
            .GetEnvironmentVariable(DashScopeCosyVoiceOptions.ApiKeyEnvironmentVariable)?
            .Trim();
        return string.IsNullOrWhiteSpace(fromEnvironment) ? Load(dataRoot) : fromEnvironment;
    }

    public static string KeyPath(string dataRoot) => Path.Combine(dataRoot, "secrets", FileName);

    /// <summary>读不到或解不开都按「没有密钥」处理：调用方据此降级到本机音色。</summary>
    public static string? Load(string? dataRoot)
    {
        if (string.IsNullOrWhiteSpace(dataRoot))
        {
            return null;
        }

        try
        {
            var path = KeyPath(dataRoot);
            if (!File.Exists(path))
            {
                return null;
            }

            var plain = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
            var key = Encoding.UTF8.GetString(plain).Trim();
            return key.Length == 0 ? null : key;
        }
        catch (Exception)
        {
            // 换机器、换了用户账号都会解不开：按未配置处理，不写日志内容。
            return null;
        }
    }

    /// <summary>保存（传空串即清除）。先写临时文件再替换，避免写一半断电留下坏密文。</summary>
    public static void Save(string dataRoot, string? apiKey)
    {
        var path = KeyPath(dataRoot);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }

            return;
        }

        var cipher = ProtectedData.Protect(
            Encoding.UTF8.GetBytes(apiKey.Trim()),
            null,
            DataProtectionScope.CurrentUser);
        var temp = path + ".tmp";
        File.WriteAllBytes(temp, cipher);
        File.Move(temp, path, overwrite: true);
    }
}
