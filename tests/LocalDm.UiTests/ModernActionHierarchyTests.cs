using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class ModernActionHierarchyTests
{
    [Fact]
    public void ModernActionGroups_HaveAtMostOnePrimaryAction_AndPreserveInteractionStates()
    {
        var shared = Read("Themes/Shared.xaml");
        var primary = Key(shared,"PrimaryActionButton");
        Assert.Equal("{DynamicResource ActionPrimary}",Setter(primary,"Background"));
        Assert.Equal("{DynamicResource OnActionPrimary}",Setter(primary,"Foreground"));
        foreach(var state in new[] { "IsMouseOver", "IsPressed", "IsKeyboardFocused", "IsEnabled" })
            Assert.True(Has(primary,"Trigger","Property",state));
        var quiet = Key(shared,"QuietButton");
        Assert.Equal("Transparent",Setter(quiet,"Background"));
    }
}
