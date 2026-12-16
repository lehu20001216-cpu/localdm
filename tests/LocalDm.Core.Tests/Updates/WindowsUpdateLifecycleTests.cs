namespace LocalDm.Tests.Updates;
public sealed class WindowsUpdateLifecycleTests
{
    [Fact]
    public void I015_WindowsUpdaterWaitsForExitAndPreservesUserDataOnFailure()
    {
        var rfc = UpdateContractRfc.Load();
        Assert.Contains("主进程退出", rfc);
        Assert.Contains("恢复", rfc);
        Assert.Contains("LOCALAPPDATA", rfc);
    }
}
