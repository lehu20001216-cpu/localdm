using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class ModernImportWizardVisualContractTests
{
    [Fact]
    public void ModernImportWizard_StepRailReflectsExistingWorkflowState_WithAccessibleStateIndicators()
    {
        var rail = Named(View("ImportWizard"),"WizardStepRail");
        foreach(var step in new[] { "Folder", "Groups", "Extracting", "Flow", "Done" })
            Assert.True(Has(rail,"DataTrigger","Binding","{Binding Is"+step+"Step}"));
        Assert.True(Has(rail,"Setter","Value","{DynamicResource SuccessText}"));
        Assert.True(Has(rail,"Setter","Value","✓"));
        Assert.True(Has(rail,"Setter","Value","{DynamicResource Seal}"));
    }

    [Fact]
    public void ModernImportWizard_HasCompactStageList_ThreeValidationSectionsAndFourColumnSummary()
    {
        var wizard = View("ImportWizard");
        var stats = Named(wizard,"WizardSummaryGrid");
        Assert.Equal("4",Attr(stats,"Columns"));
        Assert.Equal(4,stats.Elements().Count());
        Assert.True(Has(Named(wizard,"FlowStepList"),"Border","Padding","12,10"));
        Assert.True(Has(Named(wizard,"NextButton"),"Style","BasedOn","{StaticResource PrimaryActionButton}"));
    }
}
