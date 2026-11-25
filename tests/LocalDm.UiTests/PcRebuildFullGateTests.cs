using Xunit;

namespace LocalDm.UiTests;

public sealed class PcRebuildFullGateTests
{
    [Fact]
    public void FullCheckRequiresFrontendAndFlutterWebAndRejectsMissingSdk()
    {
        var script = ModernSource.Read("scripts/check.ps1");
        Assert.Contains("$runFlutterWeb = -not $StagedOnly", script);
        Assert.Contains("npm ci", script);
        Assert.Contains("npm run check", script);
        Assert.Contains("throw \"缺少 Flutter SDK", script);
        Assert.Contains("build web --base-href=/app/", script);
    }
}
