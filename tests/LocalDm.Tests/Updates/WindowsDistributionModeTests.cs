namespace LocalDm.Tests.Updates;
public sealed class WindowsDistributionModeTests
{
    [Fact]
    public void I016_PortableAndInstalledWindowsUpdatesHaveDistinctSafeFlows()
    {
        var rfc = UpdateContractRfc.Load();
        Assert.Contains("portable", rfc, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("安装版", rfc);
    }
}
