using System.Reflection;
using LocalDm.Infrastructure.Voice;
using NAudio.Wave;

namespace LocalDm.Tests;

public sealed class TtsSampleProviderTests
{
    [Theory]
    [InlineData(48_000, 2, 2_048)]
    [InlineData(24_000, 1, 1_024)]
    public void Mixer_completion_callback_fires_on_final_short_read(int sampleRate, int channels, int sampleCount)
    {
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        var ended = 0;
        var source = new FiniteSampleProvider(sampleRate, channels, sampleCount);
        var tracked = WrapWithCompletion(source, () => Interlocked.Increment(ref ended));
        Assert.True(mixer.TryAddTts(tracked, out var lease));

        using (lease)
        {
            var output = new float[4_096];
            Assert.Equal(output.Length, mixer.Output.Read(output.AsSpan()));
        }

        Assert.Equal(1, Volatile.Read(ref ended));

        tracked.Read(new float[8]);
        Assert.Equal(1, Volatile.Read(ref ended));
    }

    private static ISampleProvider WrapWithCompletion(ISampleProvider source, Action onEnded)
    {
        var type = typeof(TtsService).GetNestedType("CompletionSampleProvider", BindingFlags.NonPublic)!;
        var constructor = type.GetConstructors(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic).Single();
        return (ISampleProvider)constructor.Invoke([source, onEnded]);
    }

    private sealed class FiniteSampleProvider(int sampleRate, int channels, int remainingSamples) : ISampleProvider
    {
        private int _remainingSamples = remainingSamples;

        public WaveFormat WaveFormat { get; } = WaveFormat.CreateIeeeFloatWaveFormat(sampleRate, channels);

        public int Read(Span<float> buffer)
        {
            var count = Math.Min(buffer.Length, _remainingSamples);
            buffer[..count].Fill(0.25f);
            _remainingSamples -= count;
            return count;
        }
    }
}
