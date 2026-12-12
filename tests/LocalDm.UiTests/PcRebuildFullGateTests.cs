using Xunit;

namespace LocalDm.UiTests;

public sealed class PcRebuildFullGateTests
{
    [Fact]
    public void FullCheckRequiresFrontendAndFlutterWebAndRejectsMissingSdk()
    {
        var script = ModernSource.Read("scripts/check.ps1");
        Assert.Contains("[switch]$Full", script);
        Assert.Contains("scripts\\check.ps1') -Full", ModernSource.Read("packaging/windows/Publish.ps1"));
        Assert.Contains("npm ci", script);
        Assert.Contains("npm run check", script);
        Assert.Contains("throw \"缺少 Flutter SDK", script);
        Assert.Contains("build web --base-href=/app/", script);
    }

    [Fact]
    public void DirectDotnetBuildCannotReuseAnUnbuiltPcFrontend()
    {
        var project = System.Xml.Linq.XDocument.Parse(ModernSource.Read("src/LocalDm.App/LocalDm.App.csproj"));
        var targets = project.Root!.Elements("Target").ToArray();
        var build = Assert.Single(targets, t => (string?)t.Attribute("Name") == "BuildPcUiForBuild");
        var commands = build.Elements("Exec").Select(e => (string?)e.Attribute("Command")).ToArray();
        Assert.Equal(new[] { "npm ci", "npm run build" }, commands);
        Assert.NotEmpty(build.Elements("Error"));
        var copy = Assert.Single(targets, t => (string?)t.Attribute("Name") == "CopyPcUiForBuild");
        Assert.Equal("Build", (string?)copy.Attribute("AfterTargets"));
        Assert.Equal("BuildPcUiForBuild", (string?)copy.Attribute("DependsOnTargets"));
        Assert.DoesNotContain("Exists(", (string?)copy.Attribute("Condition") ?? "");
    }
}
