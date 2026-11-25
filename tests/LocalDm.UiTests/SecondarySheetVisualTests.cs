using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class SecondarySheetVisualTests
{
    [Fact]
    public void RestartSheet_PreservesConfirmationSemanticsAndUsesTextFreeShadowAndTranslationOnly()
    {
        var sheet = Named(Read("MainWindow.xaml"), "RestartSheet");
        var confirm = Named(sheet, "ConfirmRestartButton");
        Assert.Equal("{Binding ConfirmRestartCommand}", Attr(confirm, "Command"));
        Assert.Equal("{Binding CanRestart}", Attr(confirm, "IsEnabled"));
        Assert.Equal("{StaticResource PrimaryActionButton}", Attr(confirm, "Style"));
        Assert.Equal("{StaticResource SinglePrimaryActionGroup}", Attr(confirm.Parent!, "Style"));
        Assert.True(Has(sheet, "Button", "Command", "{Binding CancelRestartCommand}"));
        Assert.True(Has(sheet, "Border", "Style", "{StaticResource SheetShadowLayer}"));
        var shared = Read("Themes/Shared.xaml");
        Assert.False(Has(Key(shared, "RiseIn"), "DoubleAnimation", "Storyboard.TargetProperty", "Opacity"));
    }
}
