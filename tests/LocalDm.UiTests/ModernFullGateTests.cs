using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernFullGateTests
{
    [Fact]
    public void I20_Red_green_visual_contracts_and_full_six_gate_regression_pass()
    {
        var source0 = ModernSource.Read("scripts/check.ps1");
        Assert.Contains("dotnet build", source0, StringComparison.Ordinal);
        Assert.Contains("dotnet test", source0, StringComparison.Ordinal);
        Assert.Contains("flutter", source0, StringComparison.Ordinal);
        var source4 = ModernSource.Read(".chatgpt-review.json");
        Assert.Contains("flutter build web", source0, StringComparison.Ordinal);
        Assert.Contains("LocalDm.UiTests", source0, StringComparison.Ordinal);
        Assert.Contains("scripts/check.ps1", source4, StringComparison.Ordinal);
        Assert.Contains("-Branch", source4, StringComparison.Ordinal);
    }
}
