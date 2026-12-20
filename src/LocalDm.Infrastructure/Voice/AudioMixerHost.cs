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
    private int _disposed;

    public AudioMixerHost(bool openOutputDevice = true, Func<WaveOut>? outputDeviceFactory = null)
    {
        _openOutputDevice = openOutputDevice;
        _outputDeviceFactory = outputDeviceFactory ?? (() => new WaveOut { BufferMilliseconds = 20, NumberOfBuffers = 3 });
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

    public bool ListeningFeedback { get; set; }
    private int _captureCount;
    public bool Capturing => Volatile.Read(ref _captureCount) > 0;
    internal IDisposable BeginCapture()
    {
        Interlocked.Increment(ref _captureCount);
        return new CaptureLease(this);
    }

    private sealed class CaptureLease(AudioMixerHost owner) : IDisposable
    {
        private AudioMixerHost? _host = owner;
        public void Dispose()
        {
            if (Interlocked.Exchange(ref _host, null) is { } host)
                Interlocked.Decrement(ref host._captureCount);
        }
    }

    internal ListeningCue AwaitFirstFrame(CancellationToken token) => new(this, token);

    // Independent SFX bus: no speech samples, no input monitor and no speech timestamps.
    internal sealed class ListeningCue : ISampleProvider, IDisposable
    {
        private readonly AudioMixerHost _host;
        private readonly CancellationTokenRegistration _cancel;
        private readonly object _gate = new();
        private IDisposable? _lease;
        private int _position;
        private int _end = SampleRate / 5;
        private bool _done;
        public WaveFormat WaveFormat { get; } = WaveFormat.CreateIeeeFloatWaveFormat(SampleRate, Channels);

        public ListeningCue(AudioMixerHost host, CancellationToken token)
        {
            _host = host;
            _cancel = token.Register(Cancel);
            if (Allowed) _ = StartAsync(token);
        }
        private bool Allowed => _host.ListeningFeedback && !_host.IsBgmMuted &&
            !_host.IsBgmPaused && !_host.IsTtsPaused && _host.BgmVolume > 0 && !_host.Capturing;

        private async Task StartAsync(CancellationToken token)
        {
            try
            {
                await Task.Delay(600, token).ConfigureAwait(false);
                lock (_gate)
                {
                    if (_done || !Allowed || token.IsCancellationRequested) return;
                    _host.TryAddSfx(this, out _lease);
                }
                await Task.Delay(250, token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) { }
            finally { Cancel(); }
        }

        public int Read(Span<float> samples)
        {
            var n = 0;
            while (n + 1 < samples.Length && _position < Volatile.Read(ref _end) && Allowed)
            {
                var i = _position++;
                var envelope = Math.Clamp(Math.Min(i / 1440f, (_end - i) / 480f), 0, 1);
                var value = 0.021f * envelope * MathF.Sin(i * (2 * MathF.PI * 330 / SampleRate));
                samples[n++] = value;
                samples[n++] = value;
            }
            return n;
        }

        public void Fade()
        {
            lock (_gate)
            {
                if (_done) return;
                _done = true;
                Volatile.Write(ref _end, Math.Min(_end, Volatile.Read(ref _position) + 480));
            }
        }

        private void Cancel()
        {
            lock (_gate)
            {
                _done = true;
                Interlocked.Exchange(ref _lease, null)?.Dispose();
            }
        }
        public void Dispose()
        {
            _cancel.Dispose();
            Cancel();
        }
    }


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
        if (Interlocked.Exchange(ref _disposed, 1) == 0)
        {
            AppDomain.CurrentDomain.ProcessExit -= OnProcessExit;
        }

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

/// <summary>
/// 轻量级线性淡入/淡出包络包装器：避免 BGM 停歌或切歌直接硬切波形产生咔哒声。
/// 触发 <see cref="BeginFadeOut"/> 后按帧线性将增益降至 0，归零后返回 0 采样并触发一次性完成回调。
/// </summary>
internal sealed class LinearFadeSampleProvider : ISampleProvider
{
    public const int DefaultFadeInMilliseconds = 50;
    public const int DefaultFadeOutMilliseconds = 100;

    private readonly ISampleProvider _source;
    private readonly int _channels;
    private readonly int _fadeInFrames;
    private readonly int _fadeOutFrames;
    private Action? _onFadeOutCompleted;
    private int _fadeInFramesElapsed;
    private int _fadeOutRequested;
    private int _fadeOutFramesElapsed;
    private float _currentGain;
    private float _fadeOutStartGain = 1f;
    private bool _fadeOutInitialized;
    private bool _completed;

    public LinearFadeSampleProvider(
        ISampleProvider source,
        int fadeOutMilliseconds = DefaultFadeOutMilliseconds,
        int fadeInMilliseconds = DefaultFadeInMilliseconds,
        Action? onFadeOutCompleted = null)
    {
        ArgumentNullException.ThrowIfNull(source);
        _source = source;
        _channels = Math.Max(1, source.WaveFormat.Channels);
        _fadeInFrames = Math.Max(0, (int)((long)source.WaveFormat.SampleRate * Math.Max(0, fadeInMilliseconds) / 1000));
        _fadeOutFrames = Math.Max(1, (int)((long)source.WaveFormat.SampleRate * Math.Max(1, fadeOutMilliseconds) / 1000));
        _currentGain = _fadeInFrames > 0 ? 0f : 1f;
        _onFadeOutCompleted = onFadeOutCompleted;
    }

    public WaveFormat WaveFormat => _source.WaveFormat;

    public bool IsFadingOut => Volatile.Read(ref _fadeOutRequested) != 0;

    public void BeginFadeOut()
    {
        Volatile.Write(ref _fadeOutRequested, 1);
    }

    public int Read(Span<float> buffer)
    {
        if (_completed)
        {
            return 0;
        }

        var read = _source.Read(buffer);
        if (read <= 0)
        {
            if (IsFadingOut)
            {
                MarkCompleted();
            }
            return 0;
        }

        var fadingOut = IsFadingOut;
        if (!fadingOut && _fadeInFramesElapsed >= _fadeInFrames)
        {
            _currentGain = 1f;
            return read;
        }

        var written = 0;
        var index = 0;
        while (index < read)
        {
            var frameSamples = Math.Min(_channels, read - index);
            float gain;
            if (fadingOut)
            {
                if (!_fadeOutInitialized)
                {
                    _fadeOutInitialized = true;
                    _fadeOutStartGain = _currentGain;
                    _fadeOutFramesElapsed = 0;
                }

                var remaining = _fadeOutFrames - _fadeOutFramesElapsed;
                if (remaining <= 0)
                {
                    MarkCompleted();
                    break;
                }

                _fadeOutFramesElapsed++;
                gain = _fadeOutStartGain * Math.Max(0f, (_fadeOutFrames - _fadeOutFramesElapsed) / (float)_fadeOutFrames);
                _currentGain = gain;
            }
            else if (_fadeInFramesElapsed < _fadeInFrames)
            {
                _fadeInFramesElapsed++;
                gain = Math.Min(1f, _fadeInFramesElapsed / (float)_fadeInFrames);
                _currentGain = gain;
            }
            else
            {
                gain = 1f;
                _currentGain = 1f;
            }

            for (var ch = 0; ch < frameSamples; ch++)
            {
                buffer[index + ch] *= gain;
            }

            index += frameSamples;
            written = index;

            if (fadingOut && _fadeOutFramesElapsed >= _fadeOutFrames)
            {
                MarkCompleted();
                break;
            }
        }

        return written;
    }

    private void MarkCompleted()
    {
        _completed = true;
        _currentGain = 0f;
        Interlocked.Exchange(ref _onFadeOutCompleted, null)?.Invoke();
    }
}
