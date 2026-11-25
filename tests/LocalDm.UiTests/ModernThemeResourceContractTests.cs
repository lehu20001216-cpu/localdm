using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Threading.Tasks;
using LocalDm.App.Themes;
using LocalDm.App.Views;
using Xunit;

namespace LocalDm.UiTests;

public sealed class ModernThemeResourceContractTests
{
    [Fact]
    public async Task ModernTheme_AllTargetViewsResolveSharedSemanticResources_AndRespondToThemeChanges()
    {
        await WpfRunner.RunAsync(() =>
        {
            var original = ThemePalette.UseLight;
            try
            {
                ThemePalette.Apply(false);
                UserControl[] views = [new HostView(), new SetupView(), new LibraryView(), new ImportWizardView()];
                foreach(var view in views)
                {
                    Assert.Equal(14d, Assert.IsType<double>(view.FindResource("TypeBody")));
                    Assert.Equal(Color.FromRgb(250,250,250), Assert.IsType<SolidColorBrush>(view.FindResource("ActionPrimary")).Color);
                }
                ThemePalette.Apply(true);
                foreach(var view in views)
                    Assert.Equal(Color.FromRgb(24,24,27), Assert.IsType<SolidColorBrush>(view.FindResource("ActionPrimary")).Color);
                ThemePalette.Apply(false);
                foreach(var view in views)
                    Assert.Equal(Color.FromRgb(250,250,250), Assert.IsType<SolidColorBrush>(view.FindResource("ActionPrimary")).Color);
            }
            finally { ThemePalette.Apply(original); }
            return Task.CompletedTask;
        });
    }
}
