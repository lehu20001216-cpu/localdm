using LocalDm.Infrastructure.Voice;

namespace LocalDm.Tests;

public sealed class PcRebuildStreamingVoiceTests
{
    [Fact]
    public async Task StreamingFramesYieldIncrementalTextBeforeInputEndsAndCancelRejectsLateResults()
    {
        var frames = new FakeFrames();
        using var session = new StreamingRecognitionSession(frames);
        var partial = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        session.Partial += p => partial.TrySetResult(p.Text);
        Assert.True(session.TryAccept(new byte[1024]));
        Assert.Equal("合成增量", await partial.Task.WaitAsync(TimeSpan.FromSeconds(3), TestContext.Current.CancellationToken));
        Assert.False(frames.Finished);
        session.Cancel();
        var result = await session.CompleteAsync();
        Assert.Equal("", result.Text);
        Assert.False(session.TryAccept(new byte[1024]));
    }

    [Fact]
    public async Task CompletionDrainsAcceptedFramesAndDoesNotFabricateSpeech()
    {
        var frames = new FakeFrames();
        using var session = new StreamingRecognitionSession(frames);
        Assert.True(session.TryAccept(new byte[1024]));
        var result = await session.CompleteAsync();
        Assert.Equal("合成最终", result.Text);
        Assert.True(frames.Finished);
        Assert.False(session.TryAccept(new byte[1024]));
    }

    [Fact]
    public async Task PcmQueuePlaysBeforeSynthesisCompletesAndStopRejectsLateChunks()
    {
        using var synth = new FakePcm();
        var sink = new FakeSink();
        using var playback = new StreamingPcmTurn(synth, sink);
        var task = playback.PlaySentenceAsync("合成文本", 1.15f, TestContext.Current.CancellationToken);
        await sink.First.Task.WaitAsync(TimeSpan.FromSeconds(3), TestContext.Current.CancellationToken);
        Assert.False(task.IsCompleted);
        playback.Stop();
        synth.Release.TrySetResult();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => task);
        Assert.Equal(1, sink.Chunks);
        Assert.True(sink.Stopped);
    }

    private sealed class FakeFrames : IOnlineSpeechDecoder
    {
        public bool Finished { get; private set; }
        public RecognitionPartial Accept(float[] samples) => new("合成增量", 0.25, true);
        public string Finish() { Finished = true; return "合成最终"; }
        public void Dispose() { }
    }

    private sealed class FakePcm : IPcmSpeechSynthesizer
    {
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int SampleRate => 24000;
        public async Task SynthesizeAsync(string text, float speed, Action<float[]> output, CancellationToken token)
        {
            output([0.1f]);
            await Release.Task;
            output([0.2f]); // deliberately late callback, ignoring cancellation
        }
        public void Dispose() { }
    }

    private sealed class FakeSink : IPcmPlaybackSink
    {
        public TaskCompletionSource First { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int Chunks { get; private set; }
        public bool Stopped { get; private set; }
        public void Write(float[] samples, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            Chunks++;
            First.TrySetResult();
        }
        public Task DrainAsync(CancellationToken token) => Task.CompletedTask;
        public void Stop() => Stopped = true;
        public void Dispose() { }
    }
}
