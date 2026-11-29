using System.Threading;
using System.Windows.Threading;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.UiTests;

public sealed class TtsDisposalTests
{
    [Fact]
    public async Task Synchronous_dispose_returns_on_dispatcher_while_playback_needs_dispatcher()
    {
        // 独立 STA：若回归再次死锁，不污染其他测试共享的 WpfRunner。
        var returned = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var finished = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var edge = new DispatcherPlayback();
        var thread = new Thread(() =>
        {
            var dispatcher = Dispatcher.CurrentDispatcher;
            SynchronizationContext.SetSynchronizationContext(new DispatcherSynchronizationContext(dispatcher));
            _ = dispatcher.InvokeAsync(async () =>
            {
                try
                {
                    var tts = new TtsService(edge);
                    var playing = tts.SpeakAsync(new SpeechItem
                    {
                        SpeechId = "synthetic-speech", RequestId = "synthetic-request",
                        GenerationId = "synthetic-generation", SafeText = "合成测试"
                    }, "zh-CN-YunxiNeural", CancellationToken.None);
                    try
                    {
                        await edge.Entered.Task;
                        Assert.True(tts.IsSpeaking);
                        tts.Dispose();
                        Assert.False(tts.IsSpeaking);
                        Assert.False(playing.IsCompleted);
                        returned.TrySetResult();
                    }
                    finally
                    {
                        edge.Release.TrySetResult();
                        await playing;
                        await tts.DisposeAsync();
                    }
                    finished.TrySetResult();
                }
                catch (Exception ex)
                {
                    returned.TrySetException(ex);
                    finished.TrySetException(ex);
                }
                finally { dispatcher.BeginInvokeShutdown(DispatcherPriority.Normal); }
            });
            Dispatcher.Run();
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.IsBackground = true;
        thread.Start();
        var ct = TestContext.Current.CancellationToken;
        await returned.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        await finished.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
    }

    private sealed class DispatcherPlayback : IEdgeTtsEngine
    {
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool IsAvailable() => true;
        public async Task<bool> TrySpeakAsync(string text, string voice, CancellationToken cancellationToken)
        {
            Entered.TrySetResult();
            await Release.Task; // 回调必须回到 Dispatcher；不产生任何声音。
            return true;
        }
        public void Stop() { }
    }
}
