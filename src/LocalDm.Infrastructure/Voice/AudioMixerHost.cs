using NAudio.Wave;
using NAudio.Wave.SampleProviders;
using LocalDm.Core.Diagnostics;

namespace LocalDm.Infrastructure.Voice;

/// <summary>Process-wide 48 kHz stereo float mixer with separate background and TTS buses.</summary>
public sealed class AudioMixerHost : IDisposable
{
    public const int SampleRate = 48_000;
    public const int Channels = 2;

    private static readonly Lazy<AudioMixerHost> ProcessInstance = new(() => new AudioMixerHost());
    private readonly object _deviceGate = new();
    private readonly bool _openOutputDevice;
    private readonly Func<WaveOut> _outputDeviceFactory;
    private readonly MutedSampleProvider _mutedBgm;
    private readonly MutedSampleProvider _pausedTts;
    private readonly MixingSampleProvider _backgroundBus;
    private readonly DuckingGainSampleProvider _duckedBackground;
    private readonly MixingSampleProvider _output;
    private WaveOut? _outputDevice;

    public AudioMixerHost(bool openOutputDevice = true, Func<WaveOut>? outputDeviceFactory = null)
    {
        _openOutputDevice = openOutputDevice;
        _outputDeviceFactory = outputDeviceFactory ?? (() => new WaveOut());
        var format = WaveFormat.CreateIeeeFloatWaveFormat(SampleRate, Channels);
        BgmBus = new MixingSampleProvider(format) { ReadFully = true };
        _mutedBgm = new MutedSampleProvider(BgmBus);
        SfxBus = new MixingSampleProvider(format) { ReadFully = true };
        TtsBus = new MixingSampleProvider(format) { ReadFully = true };
        _pausedTts = new MutedSampleProvider(TtsBus);
        _backgroundBus = new MixingSampleProvider(format) { ReadFully = true };
        _backgroundBus.AddMixerInput(_mutedBgm);
        _backgroundBus.AddMixerInput(SfxBus);
        _duckedBackground = new DuckingGainSampleProvider(_backgroundBus);
        _output = new MixingSampleProvider(format) { ReadFully = true };
        _output.AddMixerInput(_duckedBackground);
        _output.AddMixerInput(_pausedTts);
        AppDomain.CurrentDomain.ProcessExit += OnProcessExit;
    }

    public static AudioMixerHost Instance => ProcessInstance.Value;

    public MixingSampleProvider BgmBus { get; }

    public MixingSampleProvider SfxBus { get; }

    public MixingSampleProvider TtsBus { get; }

    public bool IsBgmMuted
    {
        get => _mutedBgm.IsMuted;
        set => _mutedBgm.IsMuted = value;
    }

    public bool IsBgmPaused
    {
        get => _mutedBgm.IsPaused;
        set => _mutedBgm.IsPaused = value;
    }

    public bool IsTtsPaused
    {
        get => _pausedTts.IsPaused;
        set => _pausedTts.IsPaused = value;
    }

    public int BgmVolume
    {
        get => _mutedBgm.VolumePercent;
        set => _mutedBgm.VolumePercent = Math.Clamp(value, 0, 100);
    }

    public ISampleProvider Output => _output;

    public bool HardwareOutputEnabled => _openOutputDevice;

    public IDisposable AddBgm(ISampleProvider source)
    {
        TryAddBgm(source, out var lease);
        return lease;
    }

    public IDisposable AddSfx(ISampleProvider source)
    {
        TryAddSfx(source, out var lease);
        return lease;
    }

    public IDisposable AddTts(ISampleProvider source)
    {
        TryAddTts(source, out var lease);
        return lease;
    }

    public bool TryAddBgm(ISampleProvider source, out IDisposable lease) => TryAddSource(BgmBus, source, out lease);

    public bool TryAddSfx(ISampleProvider source, out IDisposable lease) => TryAddSource(SfxBus, source, out lease);

    public bool TryAddTts(ISampleProvider source, out IDisposable lease) => TryAddSource(TtsBus, source, out lease);

    public IDisposable BeginTtsPlayback()
    {
        _duckedBackground.BeginSpeech();
        return new SpeechLease(_duckedBackground);
    }

    private bool TryAddSource(MixingSampleProvider bus, ISampleProvider source, out IDisposable lease)
    {
        var normalized = Normalize(source);
        bus.AddMixerInput(normalized);
        try
        {
            if (_openOutputDevice)
            {
                EnsureOutputDevice();
            }
        }
        catch (Exception ex)
        {
            bus.RemoveMixerInput(normalized);
            lease = EmptyLease.Instance;
            RunLog.Write("AudioMixer", $"音频输出不可用：{ex.GetType().Name}");
            return false;
        }

        lease = new MixerInputLease(bus, normalized);
        return true;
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

    private sealed class MutedSampleProvider(ISampleProvider source) : ISampleProvider
    {
        private int _muted;
        private int _paused;
        private int _volumePercent = 100;

        public WaveFormat WaveFormat => source.WaveFormat;

        public bool IsMuted
        {
            get => Volatile.Read(ref _muted) != 0;
            set => Volatile.Write(ref _muted, value ? 1 : 0);
        }

        public bool IsPaused
        {
            get => Volatile.Read(ref _paused) != 0;
            set => Volatile.Write(ref _paused, value ? 1 : 0);
        }

        public int VolumePercent
        {
            get => Volatile.Read(ref _volumePercent);
            set => Volatile.Write(ref _volumePercent, Math.Clamp(value, 0, 100));
        }

        public int Read(Span<float> buffer)
        {
            if (IsPaused)
            {
                buffer.Clear();
                return buffer.Length;
            }

            var read = source.Read(buffer);
            var volume = VolumePercent;
            if (IsMuted || volume <= 0)
            {
                buffer[..read].Clear();
            }
            else if (volume < 100)
            {
                var gain = volume / 100f;
                for (var i = 0; i < read; i++)
                {
                    buffer[i] *= gain;
                }
            }

            return read;
        }
    }

    private void EnsureOutputDevice()
    {
        lock (_deviceGate)
        {
            if (_outputDevice is not null)
            {
                return;
            }

            var device = _outputDeviceFactory();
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

    private sealed class EmptyLease : IDisposable
    {
        public static EmptyLease Instance { get; } = new();

        public void Dispose() { }
    }
}
