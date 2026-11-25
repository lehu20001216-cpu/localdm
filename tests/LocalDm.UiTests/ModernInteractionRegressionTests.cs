using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class ModernInteractionRegressionTests
{
    [Fact]
    public void ModernViews_PreserveExistingCommandBindingsParametersAvailabilityAndWorkflowBehavior()
    {
        var host=View("Host");
        foreach(var (name,command) in new[] {
            ("DockReleaseButton","Session.ReleaseMaterialsCommand"),("DockAdvanceButton","Session.AdvanceCommand"),
            ("SendButton","SendCommand"),("StopButton","StopCommand"),("DictationButton","ToggleDictationCommand"),
            ("AskStatusButton","AskStatusCommand"),("AskRulesButton","AskRulesCommand"),("CompactButton","CompactCommand")})
            Assert.Equal("{Binding "+command+"}",Attr(Named(host,name),"Command"));
        Assert.Equal("{Binding CanSend}",Attr(Named(host,"SendButton"),"IsEnabled"));
        Assert.Equal("{Binding Session.CanReleaseMaterials}",Attr(Named(host,"DockReleaseButton"),"IsEnabled"));
        Assert.Equal("{Binding Session.CanAdvance}",Attr(Named(host,"DockAdvanceButton"),"IsEnabled"));
        Assert.Equal("{Binding SaveCommand}",Attr(Named(View("Setup"),"SaveButton"),"Command"));
        var library=View("Library");
        Assert.Equal("{Binding OpenCommand}",Attr(Named(library,"DetailsOpenButton"),"Command"));
        Assert.Equal("OnRefineSelectedFlow",Attr(Named(library,"DetailsRefineButton"),"Click"));
        var wizard=View("ImportWizard");
        Assert.Equal("{Binding NextCommand}",Attr(Named(wizard,"NextButton"),"Command"));
        Assert.Equal("{Binding BackCommand}",Attr(Named(wizard,"BackButton"),"Command"));
        Assert.Equal("OnClose",Attr(Named(wizard,"CloseWizardButton"),"Click"));
        Assert.Equal("{Binding SaveCardsCommand}",Attr(Named(wizard,"SaveCardsButton"),"Command"));
    }
}
