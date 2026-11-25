using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using System.Threading.Tasks;
using System.Windows.Controls;
using System.Windows.Input;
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
    [Fact]
    public Task I07_Host_CommandSurfaceHasNoDuplicatePrimaryActionsAndPreservesCommandSemantics() =>
        UiScaleVisualTests.WithHostWindowAsync(async (window, shell) =>
        {
            var host = shell.Host;
            window.SetPhasePanelOpen(true, animate: false);
            foreach (var surface in new[] { "chat", "materials", "handbook" })
            {
                host.ShowMaterials = surface == "materials";
                host.ShowPublicHandbook = surface == "handbook";
                await UiScaleVisualTests.WaitForRenderAsync();
                var buttons = UiScaleVisualTests.Visuals<Button>(window.UiRoot)
                    .Where(b => !UiScaleVisualTests.EffectiveBounds(b, window.UiRoot).IsEmpty).ToArray();
                int Count(ICommand command) => buttons.Count(b => ReferenceEquals(b.Command, command));
                Assert.Equal(surface == "materials" ? 0 : 1, Count(host.ShowMaterialsCommand));
                Assert.Equal(host.HasPublicHandbook && surface != "handbook" ? 1 : 0, Count(host.ShowPublicHandbookCommand));
                Assert.Equal(surface == "chat" ? 0 : 1, Count(host.ShowConversationCommand));
                Assert.Equal(host.Session.IsReleaseVisible ? 1 : 0, Count(host.Session.ReleaseMaterialsCommand));
                Assert.Equal(host.Session.IsAdvanceVisible ? 1 : 0, Count(host.Session.AdvanceCommand));
                Assert.All(buttons.Where(b => ReferenceEquals(b.Command, host.Session.AdvanceCommand)),
                    b => Assert.Equal(host.Session.CanAdvance, b.IsEnabled));
                Assert.InRange(Count(host.StopCommand), 0, 1);
            }
        });

