using System.IO;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;

namespace LocalDm.UiTests;

/// <summary>
/// WPF 控件必须在 STA 线程创建，且一个 AppDomain 只能有一个 Application。
/// 所有界面测试共享同一条 STA 线程与同一个 Application，串行执行。
/// </summary>
internal static class WpfRunner
{
    private const uint WmGetMinMaxInfo = 0x0024;
    private const uint SwpNoMove = 0x0002;
    private const uint SwpNoZOrder = 0x0004;
    private const uint SwpNoActivate = 0x0010;
    private const nuint OffscreenSubclassId = 0x4C444D01;
    private const int OffscreenMaxTrackExtent = 4096;
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static Application? _app;
    private static System.Windows.Threading.Dispatcher? _dispatcher;

    /// <summary>
    /// 定位仓库根目录（含 LocalDm.slnx）。树外 artifacts 模式下 AppContext.BaseDirectory 不在仓库内，
    /// 优先从编译期源文件路径向上查找，再回退到运行目录与当前工作目录。
    /// </summary>
    public static string FindRepositoryRoot([CallerFilePath] string sourceFile = "")
    {
        foreach (var start in new[]
        {
            string.IsNullOrEmpty(sourceFile) ? null : Path.GetDirectoryName(sourceFile),
            AppContext.BaseDirectory,
            Directory.GetCurrentDirectory(),
        })
        {
            if (string.IsNullOrEmpty(start)) continue;
            for (var dir = new DirectoryInfo(start); dir is not null; dir = dir.Parent)
            {
                if (File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx"))) return dir.FullName;
            }
        }

        throw new DirectoryNotFoundException("找不到仓库根目录 LocalDm.slnx。");
    }

    public static async Task RunAsync(Func<Task> body)
    {
        await Gate.WaitAsync(TestContext.Current.CancellationToken);
        try
        {
            EnsureApp();

            var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            _ = _dispatcher!.InvokeAsync(async () =>
            {
                try
                {
                    await body();
                    tcs.TrySetResult();
                }
                catch (Exception ex)
                {
                    tcs.TrySetException(ex);
                }
            });

            await tcs.Task.WaitAsync(TimeSpan.FromMinutes(2), TestContext.Current.CancellationToken);
        }
        finally
        {
            Gate.Release();
        }
    }

    /// <summary>
    /// 把窗口显示到所有屏幕之外，然后调用 Show()。
    ///
    /// 测试需要真实窗口（布局、模板、可视树都要真的生成），但人正在用电脑时
    /// 不该被打断：这里把窗口挪到虚拟桌面左上角再往外退一个窗口宽高加 100，
    /// 接了几台显示器都落在可见范围之外。截图走 RenderTargetBitmap，
    /// 只要求窗口已经渲染，不要求它在屏幕上可见。
    ///
    /// 窗口的 Width / Height 由调用方决定，这里不碰。
    /// 以后新增的界面测试一律通过这个方法显示窗口，不要直接调用 window.Show()。
    /// </summary>
    public static void ShowOffscreen(Window window)
    {
        // 尺寸可能还没成型（没设 Width 时取 XAML 或默认值），两个都兜住。
        var requestedWidth = window.Width;
        var requestedHeight = window.Height;
        var width = requestedWidth is double w && !double.IsNaN(w) && w > 0 ? w : 800;
        var height = requestedHeight is double h && !double.IsNaN(h) && h > 0 ? h : 600;

        // 云端无头 Windows 运行机默认虚拟分辨率为 1024x768，Win32 WM_GETMINMAXINFO 会把
        // 宽屏测试窗口（1280x720 / 2000x900）夹窄到屏幕尺寸；使用 Win32 子类化在 DefWindowProc
        // 与窗口自有 HwndSourceHook（如 PcWebViewWindow 的最大化裁剪）之后放宽最大跟踪尺寸。
        IntPtr subclassHwnd = IntPtr.Zero;
        SubclassProc? subclassProc = null;
        window.SourceInitialized += (_, _) =>
        {
            var hwnd = new WindowInteropHelper(window).Handle;
            if (hwnd == IntPtr.Zero || subclassProc is not null)
            {
                return;
            }

            SubclassProc proc = (hWnd, uMsg, wParam, lParam, _, _) =>
            {
                if (uMsg == WmGetMinMaxInfo && lParam != IntPtr.Zero)
                {
                    ExpandMinMaxInfo(lParam);
                    _ = DefSubclassProc(hWnd, uMsg, wParam, lParam);
                    ExpandMinMaxInfo(lParam);
                    return IntPtr.Zero;
                }

                return DefSubclassProc(hWnd, uMsg, wParam, lParam);
            };

            if (SetWindowSubclass(hwnd, proc, OffscreenSubclassId, 0))
            {
                subclassHwnd = hwnd;
                subclassProc = proc;
            }
        };
        window.Closed += (_, _) =>
        {
            if (subclassHwnd != IntPtr.Zero && subclassProc is not null)
            {
                RemoveWindowSubclass(subclassHwnd, subclassProc, OffscreenSubclassId);
                subclassHwnd = IntPtr.Zero;
                subclassProc = null;
            }
        };

        window.WindowStartupLocation = WindowStartupLocation.Manual;
        window.Left = SystemParameters.VirtualScreenLeft - width - 100;
        window.Top = SystemParameters.VirtualScreenTop - height - 100;
        window.ShowInTaskbar = false;
        window.ShowActivated = false;
        window.Show();

        var hasRequestedWidth = !double.IsNaN(requestedWidth) && requestedWidth > 0;
        var hasRequestedHeight = !double.IsNaN(requestedHeight) && requestedHeight > 0;
        if (hasRequestedWidth || hasRequestedHeight)
        {
            var hwnd = new WindowInteropHelper(window).Handle;
            if (hwnd != IntPtr.Zero)
            {
                var dpi = VisualTreeHelper.GetDpi(window);
                var targetWidth = hasRequestedWidth ? requestedWidth : window.ActualWidth;
                var targetHeight = hasRequestedHeight ? requestedHeight : window.ActualHeight;
                var pixelWidth = Math.Max(1, (int)Math.Round(targetWidth * dpi.DpiScaleX));
                var pixelHeight = Math.Max(1, (int)Math.Round(targetHeight * dpi.DpiScaleY));
                SetWindowPos(hwnd, IntPtr.Zero, 0, 0, pixelWidth, pixelHeight, SwpNoMove | SwpNoZOrder | SwpNoActivate);
                window.InvalidateMeasure();
                window.UpdateLayout();
            }
        }
    }

    private static void ExpandMinMaxInfo(IntPtr lParam)
    {
        var info = Marshal.PtrToStructure<Win32MinMaxInfo>(lParam);
        info.MaxSize.X = Math.Max(info.MaxSize.X, OffscreenMaxTrackExtent);
        info.MaxSize.Y = Math.Max(info.MaxSize.Y, OffscreenMaxTrackExtent);
        info.MaxTrackSize.X = Math.Max(info.MaxTrackSize.X, OffscreenMaxTrackExtent);
        info.MaxTrackSize.Y = Math.Max(info.MaxTrackSize.Y, OffscreenMaxTrackExtent);
        Marshal.StructureToPtr(info, lParam, fDeleteOld: false);
    }

    private delegate IntPtr SubclassProc(
        IntPtr hWnd,
        uint uMsg,
        IntPtr wParam,
        IntPtr lParam,
        nuint uIdSubclass,
        nuint dwRefData);

    [DllImport("comctl32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowSubclass(
        IntPtr hWnd,
        SubclassProc pfnSubclass,
        nuint uIdSubclass,
        nuint dwRefData);

    [DllImport("comctl32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool RemoveWindowSubclass(
        IntPtr hWnd,
        SubclassProc pfnSubclass,
        nuint uIdSubclass);

    [DllImport("comctl32.dll")]
    private static extern IntPtr DefSubclassProc(
        IntPtr hWnd,
        uint uMsg,
        IntPtr wParam,
        IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(
        IntPtr hWnd,
        IntPtr hWndInsertAfter,
        int x,
        int y,
        int cx,
        int cy,
        uint uFlags);

    [StructLayout(LayoutKind.Sequential)]
    private struct Win32Point
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Win32MinMaxInfo
    {
        public Win32Point Reserved;
        public Win32Point MaxSize;
        public Win32Point MaxPosition;
        public Win32Point MinTrackSize;
        public Win32Point MaxTrackSize;
    }

    private static void EnsureApp()
    {
        if (_dispatcher is not null)
        {
            return;
        }

        using var ready = new ManualResetEventSlim(false);
        var thread = new Thread(() =>
        {
            _app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            _dispatcher = System.Windows.Threading.Dispatcher.CurrentDispatcher;
            SynchronizationContext.SetSynchronizationContext(
                new System.Windows.Threading.DispatcherSynchronizationContext(_dispatcher));
            ready.Set();
            System.Windows.Threading.Dispatcher.Run();
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.IsBackground = true;
        thread.Start();
        ready.Wait();
    }
}
