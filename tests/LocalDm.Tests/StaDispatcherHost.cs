using System.Windows.Threading;

namespace LocalDm.Tests;

/// <summary>
/// 测试用独立 STA + WPF Dispatcher 宿主：避免在 xUnit 线程池线程上隐式创建永不关停的 Dispatcher，
/// 并在释放时显式排空、关停 Dispatcher 并等待 STA 线程干净退出。
/// </summary>
internal sealed class StaDispatcherHost : IDisposable
{
    private readonly Thread _thread;
    private readonly Dispatcher _dispatcher;
    private int _disposed;

    private StaDispatcherHost(Thread thread, Dispatcher dispatcher)
    {
        _thread = thread;
        _dispatcher = dispatcher;
    }

    public Dispatcher Dispatcher => _dispatcher;

    public int ThreadId => _thread.ManagedThreadId;

    public static StaDispatcherHost Start(CancellationToken cancellationToken = default)
    {
        Dispatcher? dispatcher = null;
        using var ready = new ManualResetEventSlim();
        var thread = new Thread(() =>
        {
            dispatcher = Dispatcher.CurrentDispatcher;
            ready.Set();
            Dispatcher.Run();
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.IsBackground = true;
        thread.Start();
        ready.Wait(cancellationToken);
        return new StaDispatcherHost(thread, dispatcher!);
    }

    public T Invoke<T>(Func<T> func) => _dispatcher.Invoke(func);

    public void Flush()
    {
        if (_dispatcher.HasShutdownStarted || _dispatcher.HasShutdownFinished)
        {
            return;
        }

        try
        {
            _dispatcher.Invoke(() => { }, DispatcherPriority.Background);
        }
        catch (TaskCanceledException)
        {
        }
        catch (OperationCanceledException)
        {
        }
    }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
        {
            return;
        }

        Flush();
        if (!_dispatcher.HasShutdownStarted && !_dispatcher.HasShutdownFinished)
        {
            _dispatcher.InvokeShutdown();
        }
        _thread.Join(TimeSpan.FromSeconds(5));
    }
}
