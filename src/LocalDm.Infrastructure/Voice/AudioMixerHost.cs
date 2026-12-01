using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace LocalDm.Infrastructure.Voice;

/// <summary>Process-wide 48 kHz stereo float mixer with separate background and TTS buses.</summary>
public sealed class AudioMixerHost : IDisposable
{
    public const int SampleRate = 48_000;
    public const int Channels = 2;

    private static readonly Lazy<AudioMixerHost> ProcessInstance = new(() => new AudioMixerHost());
    private readonly object _deviceGate = new();
    private readonly MixingSampleProvider _backgroundBus;
    private readonly DuckingGainSampleProvider _duckedBackground;
    private readonly MixingSampleProvider _output;
    private WaveOut? _outputDevice;

    private AudioMixerHost()
    {
        var format = WaveFormat.CreateIeeeFloatWaveFormat(SampleRate, Channels);
        BgmBus = new MixingSampleProvider(format) { ReadFully = true };
        SfxBus = new MixingSampleProvider(format) { ReadFully = true };
        TtsBus = new MixingSampleProvider(format) { ReadFully = true };
        _backgroundBus = new MixingSampleProvider(format) { ReadFully = true };
        _backgroundBus.AddMixerInput(BgmBus);
        _backgroundBus.AddMixerInput(SfxBus);
        _duckedBackground = new DuckingGainSampleProvider(_backgroundBus);
        _output = new MixingSampleProvider(format) { ReadFully = true };
        _output.AddMixerInput(_duckedBackground);
        _output.AddMixerInput(TtsBus);
        AppDomain.CurrentDomain.ProcessExit += OnProcessExit;
    }

    public static AudioMixerHost Instance => ProcessInstance.Value;

    public MixingSampleProvider BgmBus { get; }

    public MixingSampleProvider SfxBus { get; }

    public MixingSampleProvider TtsBus { get; }

    public IDisposable AddBgm(ISampleProvider source) => AddSource(BgmBus, source);

    public IDisposable AddSfx(ISampleProvider source) => AddSource(SfxBus, source);

    public IDisposable AddTts(ISampleProvider source) => AddSource(TtsBus, source);

    public IDisposable BeginTtsPlayback()
    {
        _duckedBackground.BeginSpeech();
        return new SpeechLease(_duckedBackground);
    }

    private IDisposable AddSource(MixingSampleProvider bus, ISampleProvider source)
    {
        var normalized = Normalize(source);
        bus.AddMixerInput(normalized);
        try
        {
            EnsureOutputDevice();
        }
        catch
        {
            bus.RemoveMixerInput(normalized);
            throw;
        }

        return new MixerInputLease(bus, normalized);
    }

    private static ISampleProvider Normalize(ISampleProvider source)
    {
        ArgumentNullException.ThrowIfNull(source);
        if (source.WaveFormat.Encoding != WaveFormatEncoding.IeeeFloat
            || source.WaveFormat.BitsPerSample != sizeof(float) * 8)
        {
            throw new ArgumentException("Mixer inputs must provide IEEE float samples.", nameof(source));
        }

        ISampleProvider normalized = source;
        if (source.WaveFormat.Channels == 1)
        {
            normalized = new MonoToStereoSampleProvider(normalized);
        }
        else if (source.WaveFormat.Channels != Channels)
        {
            throw new ArgumentException("Mixer inputs must be mono or stereo.", nameof(source));
        }

        if (normalized.WaveFormat.SampleRate != SampleRate)
        {
            normalized = new WdlResamplingSampleProvider(normalized, SampleRate);
        }

        return normalized;
    }

    private void EnsureOutputDevice()
    {
        lock (_deviceGate)
        {
            if (_outputDevice is not null)
            {
                return;
            }

            var device = new WaveOut();
            try
            {
                device.Init(new SampleToWaveProvider16(_output));
                device.Play();
                _outputDevice = device;
            }
            catch
            {
                device.Dispose();
                throw;
            }
        }
    }

    private void OnProcessExit(object? sender, EventArgs args) => Dispose();

    public void Dispose()
    {
        lock (_deviceGate)
        {
            if (_outputDevice is null)
            {
                return;
            }

            _outputDevice.Stop();
            _outputDevice.Dispose();
            _outputDevice = null;
        }
    }

    private sealed class SpeechLease(DuckingGainSampleProvider envelope) : IDisposable
    {
        private DuckingGainSampleProvider? _envelope = envelope;

        public void Dispose() => Interlocked.Exchange(ref _envelope, null)?.EndSpeech();
    }

    private sealed class MixerInputLease(MixingSampleProvider bus, ISampleProvider source) : IDisposable
    {
        private MixingSampleProvider? _bus = bus;

        public void Dispose()
        {
            Interlocked.Exchange(ref _bus, null)?.RemoveMixerInput(source);
        }
    }
}
