using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernScopeTests
{
    [Fact]
    public void I19_Changed_files_respect_allowed_scope_protected_paths_and_existing_tests()
    {
        var source0 = ModernSource.Read("scripts/test-pc-ui-scope.ps1");
        Assert.Contains("stories/", source0, StringComparison.Ordinal);
        Assert.Contains(".appdata/", source0, StringComparison.Ordinal);
        Assert.Contains(".local/", source0, StringComparison.Ordinal);
        Assert.Contains("LocalDm.App", source0, StringComparison.Ordinal);
    }
}
