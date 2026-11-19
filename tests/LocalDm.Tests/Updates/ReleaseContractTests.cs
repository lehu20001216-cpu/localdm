using System.IO;
namespace LocalDm.Tests.Updates;
public sealed class ReleaseContractTests
{
    private static string LocateRfc()
    {
        var baseDir = new DirectoryInfo(AppContext.BaseDirectory);
        while (baseDir is not null)
        {
            var path = Path.Combine(baseDir.FullName, "docs", "rfcs", "windows-android-auto-update.md");
            if (File.Exists(path)) return path;
            baseDir = baseDir.Parent;
        }
        throw new FileNotFoundException("Windows/Android update RFC missing");
    }

    [Fact]
    public void I020_WindowsAndroidUpdateRfcAndQualityGatesMatchScope()
    {
        var rfc = File.ReadAllText(LocateRfc());
        foreach (var token in new[] { "Windows", "Android", "Inno Setup", "PackageInstaller",
                                      "GitHub", "sha256", "signature", "versionCode",
                                      "portable", "iOS", "不实施" })
            Assert.Contains(token, rfc, StringComparison.OrdinalIgnoreCase);
    }

}
