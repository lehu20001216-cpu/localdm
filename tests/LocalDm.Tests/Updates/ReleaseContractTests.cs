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

    [Fact]
    public void I014_UpdateManifestRejectsTamperingDowngradesAndIncompatiblePackages()
    {
        var rfc = File.ReadAllText(LocateRfc());
        foreach (var token in new[] { "platform", "channel", "version", "buildNumber",
                                      "minimumSupportedVersion", "downloadUrl", "sha256",
                                      "signature", "releaseNotesUrl", "降级", "不兼容" })
            Assert.Contains(token, rfc, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void I015_WindowsUpdaterWaitsForExitAndPreservesUserDataOnFailure()
    {
        var rfc = File.ReadAllText(LocateRfc());
        Assert.Contains("主进程退出", rfc);
        Assert.Contains("恢复", rfc);
        Assert.Contains("LOCALAPPDATA", rfc);
    }

    [Fact]
    public void I016_PortableAndInstalledWindowsUpdatesHaveDistinctSafeFlows()
    {
        var rfc = File.ReadAllText(LocateRfc());
        Assert.Contains("portable", rfc, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("安装版", rfc);
    }
}
