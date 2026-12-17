using System.IO;
namespace LocalDm.Tests.Updates;
public sealed class ReleaseContractTests
{
    private static string LocateRfc()
    {
        var path = Path.Combine(FixturePath.RepositoryRoot(), "docs", "rfcs", "windows-android-auto-update.md");
        if (File.Exists(path)) return path;
        throw new FileNotFoundException("Windows/Android update RFC missing", path);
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
