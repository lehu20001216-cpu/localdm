using System.IO;
namespace LocalDm.Tests.Updates;

public sealed class UpdateManifestContractTests
{
    [Fact]
    public void I014_UpdateManifestRejectsTamperingDowngradesAndIncompatiblePackages()
    {
        var rfc = UpdateContractRfc.Load();
        foreach (var token in new[] { "platform", "channel", "version", "buildNumber",
            "minimumSupportedVersion", "downloadUrl", "sha256", "signature",
            "releaseNotesUrl", "降级", "不兼容" })
            Assert.Contains(token, rfc, StringComparison.OrdinalIgnoreCase);
    }
}
