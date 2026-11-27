using System.Linq;
using Xunit;
using System.Threading.Tasks;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class SecondaryImportWizardTests
{
    [Fact]
    public void ImportWizard_SixVisualAreasReflectExistingFiveWorkflowStatesWithoutFabricatedProgress()
    {
        var wizard = View("ImportWizard");
        var rail = Named(wizard, "WizardStepRail");
        foreach (var state in new[] { "Folder", "Groups", "Extracting", "Flow", "Done" })
            Assert.True(Has(rail, "DataTrigger", "Binding", "{Binding Is" + state + "Step}"));
        Assert.Equal(5, rail.Elements().Count(e => e.Name.LocalName == "Border"));
        var cards = Named(wizard, "CardGroupList");
        Assert.Contains(cards.Ancestors(), e => Attr(e, "Visibility") == "{Binding IsDoneStep, Converter={StaticResource BoolToVisibility}}");
        Assert.Contains(cards.Ancestors(), e => Attr(e, "Visibility") == "{Binding HasCardGroups, Converter={StaticResource BoolToVisibility}}");
        Assert.Equal("{Binding SaveCardsCommand}", Attr(Named(wizard, "SaveCardsButton"), "Command"));
        Assert.Equal("{Binding OpenBuiltCommand}", Attr(Named(wizard, "OpenBuiltButton"), "Command"));
    }

    [Fact]
    public void ImportWizard_FlatGroupsPreserveEditingSelectionValidationAndAssemblyCommands()
    {
        var wizard = View("ImportWizard");
        var cards = Named(wizard, "CardGroupList");
        Assert.DoesNotContain(cards.Descendants(), e => e.Name.LocalName == "Border" &&
            Attr(e, "BorderThickness") == "1" && Attr(e, "CornerRadius") == "14");
        Assert.True(Has(cards, "CheckBox", "IsChecked", "{Binding RequiresGrant, Mode=TwoWay}"));
        Assert.True(Has(cards, "CheckBox", "IsChecked", "{Binding Flipped, Mode=TwoWay}"));
        Assert.True(Has(cards, "ComboBox", "SelectedItem", "{Binding SelectedRole, Mode=TwoWay}"));
        Assert.True(Has(Named(wizard, "FlowStepList"), "DataTrigger", "Binding", "{Binding IsSelected, RelativeSource={RelativeSource AncestorType=ListBoxItem}}"));
        Assert.Equal("{StaticResource PrimaryActionButton}", Attr(Named(wizard, "OpenBuiltButton"), "Style"));
        Assert.Equal("4", Attr(Named(wizard, "WizardSummaryGrid"), "Columns"));
    }
    [Fact]
    public Task I08_ImportWizard_AllSixStepsAndSheetsShareRuntimeDesignResourcesAndPreserveValidation() =>
        ImportWizardTests.VerifyContinuationWizardLayoutAsync();
}
