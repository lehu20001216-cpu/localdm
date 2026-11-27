using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class ModernLayoutContractTests
{
    [Fact]
    public void ModernShell_Preserves44DipTitleBarAnd38DipStepper_WithoutLayoutOverflow()
    {
        var shell = Read("MainWindow.xaml");
        Assert.Equal("44",Attr(Named(shell,"GlobalTopBar"),"Height"));
        Assert.Equal("38",Attr(Named(shell,"PhaseStepper"),"Height"));
        foreach(var name in new[] { "LibraryWorkspace", "WizardWorkspace" })
        {
            var view = View(name=="LibraryWorkspace"?"Library":"ImportWizard");
            var grid = Named(view,name);
            var rows = grid.Elements().Single(e=>e.Name.LocalName=="Grid.RowDefinitions").Elements().Select(e=>Attr(e,"Height")).ToArray();
            Assert.Equal(new[] {"Auto","*","Auto"},rows);
        }
        Assert.Equal("1",Attr(Named(View("ImportWizard"),"WizardValidationPanel"),"Grid.RowSpan"));
    }
}
