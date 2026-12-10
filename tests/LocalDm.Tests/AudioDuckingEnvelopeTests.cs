using LocalDm.Infrastructure.Voice;
using NAudio.Wave;

namespace LocalDm.Tests;

public sealed class AudioDuckingEnvelopeTests
{
    [Fact]
    public void Mixer_buses_use_48_kHz_stereo_ieee_float_format_without_opening_a_device()
    {
        var mixer = AudioMixerHost.Instance;
        var buses = new[] { mixer.BgmBus, mixer.SfxBus, mixer.TtsBus };

        Assert.All(buses, bus =>
        {
            Assert.Equal(48_000, bus.WaveFormat.SampleRate);
            Assert.Equal(2, bus.WaveFormat.Channels);
            Assert.Equal(WaveFormatEncoding.IeeeFloat, bus.WaveFormat.Encoding);
            Assert.Equal(32, bus.WaveFormat.BitsPerSample);
        });
    }

    [Fact]
    public void Tts_audio_fades_down_holds_then_recovers_at_the_requested_sample_durations()
    {
        var provider = new DuckingGainSampleProvider(new ConstantSampleProvider(1f));

        provider.BeginSpeech();
        var fadeDown = ReadFrames(provider, 8_640); // 180 ms at 48 kHz
        Assert.InRange(fadeDown[0], 0.999f, 1f);
        Assert.InRange(fadeDown[(4_320 - 1) * 2], 0.609f, 0.611f);
        Assert.Equal(0.22f, fadeDown[^1]);

        provider.EndSpeech();
        var hold = ReadFrames(provider, 16_800); // 350 ms at 48 kHz
        Assert.All(hold, sample => Assert.Equal(0.22f, sample));

        var fadeUp = ReadFrames(provider, 19_200); // 400 ms at 48 kHz
        Assert.InRange(fadeUp[(9_600 - 1) * 2], 0.609f, 0.611f);
        Assert.Equal(1f, fadeUp[^1]);
    }

    [Fact]
    public void Mixer_combines_tts_and_background_and_ducks_only_background()
    {
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        Assert.True(mixer.TryAddBgm(new ConstantSampleProvider(1f), out var bgm));
        Assert.True(mixer.TryAddTts(new ConstantSampleProvider(1f), out var tts));
        using (bgm)
        using (tts)
        using (mixer.BeginTtsPlayback())
        {
            var output = new float[8_640 * AudioMixerHost.Channels];
            Assert.Equal(output.Length, mixer.Output.Read(output.AsSpan()));

            Assert.InRange(output[0], 1.999f, 2f);
            Assert.InRange(output[(4_320 - 1) * 2], 1.609f, 1.611f);
            Assert.InRange(output[^1], 1.219f, 1.221f);
        }
    }

    [Fact]
    public void Mixer_add_is_safe_when_output_device_cannot_open()
    {
        using var mixer = new AudioMixerHost(
            outputDeviceFactory: () => throw new InvalidOperationException("No audio device"));

        Assert.False(mixer.TryAddSfx(new ConstantSampleProvider(1f), out var lease));
        lease.Dispose();
    }

    [Fact]
    public void Mixer_bgm_supports_volume_scaling_and_pause()
    {
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        Assert.True(mixer.TryAddBgm(new ConstantSampleProvider(1f), out var bgm));
        using (bgm)
        {
            var output = new float[256];
            mixer.BgmVolume = 50;
            Assert.Equal(output.Length, mixer.Output.Read(output.AsSpan()));
            Assert.All(output, sample => Assert.InRange(sample, 0.499f, 0.501f));

            mixer.IsBgmPaused = true;
            Assert.Equal(output.Length, mixer.Output.Read(output.AsSpan()));
            Assert.All(output, sample => Assert.Equal(0f, sample));

            mixer.IsBgmPaused = false;
            mixer.BgmVolume = 100;
            Assert.Equal(output.Length, mixer.Output.Read(output.AsSpan()));
            Assert.All(output, sample => Assert.InRange(sample, 0.999f, 1.001f));
        }
    }

    private static float[] ReadFrames(DuckingGainSampleProvider provider, int frames)
    {
        var samples = new float[frames * 2];
        Assert.Equal(samples.Length, provider.Read(samples.AsSpan()));
        return samples;
    }

    private sealed class ConstantSampleProvider(float value) : ISampleProvider
    {
        public WaveFormat WaveFormat { get; } = WaveFormat.CreateIeeeFloatWaveFormat(48_000, 2);

        public int Read(Span<float> buffer)
        {
            buffer.Fill(value);
            return buffer.Length;
        }
    }
}
