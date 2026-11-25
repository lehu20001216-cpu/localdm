using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class SecondarySheetVisualTests
{
    [Fact]
    public void TabletJoin_SheetAndDialogShareLayoutPreserveQrQuietZoneAndConnectionActions()
    {
        var panel = Read("Views/TabletJoinPanel.xaml");
        var qr = Named(panel, "TabletJoinQr");
        Assert.Equal("White", Attr(qr.Parent!, "Background"));
        Assert.Equal("{Binding IsRunning, Converter={StaticResource BoolToVisibility}}", Attr(qr.Parent!, "Visibility"));
        Assert.Equal("{Binding QrCode}", Attr(qr, "Source"));
        Assert.True(Has(panel, "Button", "Command", "{Binding CopyCommand}"));
        Assert.True(Has(panel, "Button", "Command", "{Binding ToggleGrantCommand}"));
        Assert.True(Has(panel, "Button", "Command", "{Binding ReleaseCommand}"));
        Assert.True(Has(Named(Read("MainWindow.xaml"), "TabletJoinSheet"), "TabletJoinPanel", "DataContext", "{Binding Library.Tablet}"));
        Assert.Contains("new TabletJoinPanel", ModernSource.Read("src/LocalDm.App/MainWindow.xaml.cs"), System.StringComparison.Ordinal);
    }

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
        var shell = Read("MainWindow.xaml");
        var rise = Key(shell, "RiseIn");
        Assert.True(Has(rise, "DoubleAnimation", "Storyboard.TargetProperty", "RenderTransform.(TranslateTransform.Y)"));
        Assert.False(Has(rise, "DoubleAnimation", "Storyboard.TargetProperty", "Opacity"));
    }
}
