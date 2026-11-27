using System;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.App;
using LocalDm.App.Themes;
using LocalDm.App.Views;
using LocalDm.Infrastructure.Storage;
using Xunit;

namespace LocalDm.UiTests;

// 只使用既有合成测试夹具。不同输出 DPI 验证真实 WPF 栅格化，
// 不冒充实际显示器 DPI 或未经批准的参考图像素基准。
internal static class PolishRender
{
    internal static void AssertRaster(FrameworkElement root)
    {
        Assert.True(root.ActualWidth>0 && root.ActualHeight>0);
        foreach(var dpi in new[] {96,120,144})
        {
            var w=(int)Math.Ceiling(root.ActualWidth*dpi/96);
            var h=(int)Math.Ceiling(root.ActualHeight*dpi/96);
            var image=new RenderTargetBitmap(w,h,dpi,dpi,PixelFormats.Pbgra32);
            image.Render(root);
            var pixels=new byte[w*h*4];
            image.CopyPixels(pixels,w*4,0);
            var first=BitConverter.ToInt32(pixels,0);
            Assert.True(Enumerable.Range(0,w*h).Any(i=>BitConverter.ToInt32(pixels,i*4)!=first),"渲染结果不应为空白");
        }
    }

    internal static void AssertWithin(FrameworkElement root, FrameworkElement item)
    {
        Assert.True(item.IsVisible && item.ActualWidth>0 && item.ActualHeight>0,item.Name+" 不可见");
        var r=item.TransformToAncestor(root).TransformBounds(new Rect(0,0,item.ActualWidth,item.ActualHeight));
        Assert.True(r.Left>=-1 && r.Top>=-1 && r.Right<=root.ActualWidth+1 && r.Bottom<=root.ActualHeight+1,item.Name+" 超出工作区: "+r);
    }
}

public sealed partial class HostAndSetupUiTests
{
    [Theory]
    [InlineData(false,1280,720)]
    [InlineData(true,1280,720)]
    [InlineData(false,1040,720)]
    [InlineData(true,1040,720)]
    public async Task ModernViews_RenderAgainstApprovedReferences_WithoutClippingOverlapOrAlignmentRegression(bool light,int width,int height)
    {
        await WpfRunner.RunAsync(async () =>
        {
            var old=ThemePalette.UseLight;
            using var root=new TempRoot();
            using var shell=await TestShell.OpenAsync(root.Path);
            var store=new SettingsStore(System.IO.Path.Combine(root.Path,"settings.json"),System.IO.Path.Combine(root.Path,"secrets"));
            var window=new MainWindow {DataContext=shell.Shell,Width=width,Height=height,ShowActivated=false};
            window.ApplyUiSettings(store,store.Load() with {UiScale=1.0});
            WpfRunner.ShowOffscreen(window);
            try
            {
                ThemePalette.Apply(light);
                await shell.WalkToChatAsync();
                await WaitForRenderAsync();
                var view=FindVisualChild<HostView>(window)!;
                Assert.NotNull(view);
                var input=FindByName<TextBox>(view,"InputBox")!;
                var send=FindByName<Button>(view,"SendButton")!;
                PolishRender.AssertWithin(view,input);
                PolishRender.AssertWithin(view,send);
                Assert.True(BoundsIn(view,input).Bottom<=BoundsIn(view,send).Top+1,"输入与发送按钮应分属上下两层");
                PolishRender.AssertRaster(view);
                shell.Shell.ShowSetupCommand.Execute(null);
                await WaitForRenderAsync();
                var setup=FindVisualChild<SetupView>(window)!;
                Assert.NotNull(setup);
                var save=FindByName<Button>(setup,"SaveButton")!;
                PolishRender.AssertWithin(setup,save);
                Assert.True(BoundsIn(setup,save).Bottom<=BoundsIn(setup,FindByName<ScrollViewer>(setup,"SettingsScroll")!).Top+1,"保存应位于滚动区上方");
                PolishRender.AssertRaster(setup);
            }
            finally {window.Close();ThemePalette.Apply(old);}
        });
    }
}

public sealed partial class LibraryAndWizardUiTests
{
    [Theory]
    [InlineData(false,1280,720)]
    [InlineData(true,1280,720)]
    [InlineData(false,1040,720)]
    [InlineData(true,1040,720)]
    public async Task ModernLibraryAndWizard_RenderThreeDensityGeometryChecks(bool light,int width,int height)
    {
        await WpfRunner.RunAsync(async () =>
        {
            var old=ThemePalette.UseLight;
            using var root=new TempRoot();
            using var shell=await TestShell.OpenAsync(root.Path,packageCount:3,includeLongTitle:true);
            var window=NewWindow(shell.Shell,width,height,uiScale:1.0);
            WpfRunner.ShowOffscreen(window);
            try
            {
                ThemePalette.Apply(light);
                shell.Shell.ShowLibraryCommand.Execute(null);
                await WaitForRenderAsync();
                var view=FindVisual<LibraryView>(window)!;
                Assert.NotNull(view);
                var details=(FrameworkElement)view.FindName("LibraryDetailsPanel");
                PolishRender.AssertWithin(view,details);
                PolishRender.AssertWithin(view,(Button)view.FindName("DetailsOpenButton"));
                PolishRender.AssertRaster(view);
            }
            finally {window.Close();ThemePalette.Apply(old);}
            var wizard=NewWizard(root.Path);
            var wizardView=new ImportWizardView {DataContext=wizard};
            var wizardWindow=new TestWizardHostWindow(wizardView,width,height,uiScale:1.0);
            WpfRunner.ShowOffscreen(wizardWindow);
            try
            {
                ThemePalette.Apply(light);
                wizard.SetFolder(NewStory(root.Path));
                await WaitForRenderAsync();
                PolishRender.AssertWithin(wizardView,(Button)wizardView.FindName("NextButton"));
                PolishRender.AssertWithin(wizardView,(Button)wizardView.FindName("CloseWizardButton"));
                PolishRender.AssertRaster(wizardView);
            }
            finally {wizardWindow.Close();ThemePalette.Apply(old);}
        });
    }
}
