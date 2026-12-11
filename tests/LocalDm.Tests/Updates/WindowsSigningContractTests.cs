using System.IO;

namespace LocalDm.Tests.Updates;

public sealed class WindowsSigningContractTests
{
    [Fact]
    public void Formal_publish_requires_trusted_signing_and_signs_the_installer_uninstaller()
    {
        var root = LocateRepository();
        var publish = File.ReadAllText(Path.Combine(root, "packaging", "windows", "Publish.ps1"));
        var signing = File.ReadAllText(Path.Combine(root, "scripts", "sign-windows-artifacts.ps1"));
        var installer = File.ReadAllText(Path.Combine(root, "packaging", "windows", "LocalDm.iss"));

        Assert.Contains("-Action Validate", publish, StringComparison.Ordinal);
        Assert.Contains("-Action Sign", publish, StringComparison.Ordinal);
        Assert.Contains("-Action Verify", publish, StringComparison.Ordinal);
        Assert.Contains("LOCALDM_SIGNING_CERT_THUMBPRINT", signing, StringComparison.Ordinal);
        Assert.Contains("LOCALDM_TIMESTAMP_URL", signing, StringComparison.Ordinal);
        Assert.Contains("SignedUninstaller=yes", installer, StringComparison.Ordinal);
        Assert.Contains("SignTool=LocalDmSign", installer, StringComparison.Ordinal);
    }

    private static string LocateRepository()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            if (File.Exists(Path.Combine(directory.FullName, "LocalDm.slnx"))) return directory.FullName;
        }
        throw new DirectoryNotFoundException("LocalDm repository root not found.");
    }
}
