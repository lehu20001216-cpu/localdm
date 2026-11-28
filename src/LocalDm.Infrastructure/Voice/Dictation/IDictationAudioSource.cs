using LocalDm.Core.Diagnostics;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace LocalDm.Infrastructure.Voice.Dictation;

/// <summary>听写音频输入源（生产为麦克风，单测可用 WAV 文件替换）。</summary>
public interface IDictationAudioSource : IDisposable
{
    event Action<byte[]>? PcmDataAvailable;

    string? ActiveDeviceName { get; }

    void Start(string? preferredDeviceName);

    void Stop();
}

internal static class WaveInDeviceCatalog
{
    public static IReadOnlyList<string> ListDevices()
    {
#pragma warning disable CS0618
        int count = WaveInEvent.DeviceCount;
        var list = new List<string>(count);
        for (int i = 0; i < count; i++)
        {
            var name = WaveInEvent.GetCapabilities(i).ProductName?.Trim();
            list.Add(string.IsNullOrEmpty(name) ? $"麦克风 {i + 1}" : name);
        }
        return list;
#pragma warning restore CS0618
    }

    public static (int deviceIndex, string deviceName) ResolveDevice(string? preferredDeviceName)
    {
#pragma warning disable CS0618
        int count = WaveInEvent.DeviceCount;
        if (count <= 0)
        {
            throw new InvalidOperationException("没有找到麦克风，请检查 Windows 设置 → 隐私 → 麦克风。");
        }

        if (!string.IsNullOrWhiteSpace(preferredDeviceName))
        {
            for (int i = 0; i < count; i++)
            {
                var capName = WaveInEvent.GetCapabilities(i).ProductName?.Trim();
                if (string.Equals(capName, preferredDeviceName.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    return (i, capName ?? $"麦克风 {i + 1}");
                }
            }
        }

        var fallbackName = WaveInEvent.GetCapabilities(0).ProductName?.Trim();
        return (0, string.IsNullOrEmpty(fallbackName) ? "系统默认麦克风" : fallbackName);
#pragma warning restore CS0618
    }
}

internal sealed class WaveInAudioSource : IDictationAudioSource
{
#pragma warning disable CS0618
    private WaveInEvent? _mic;
#pragma warning restore CS0618
    private bool _disposed;

    public event Action<byte[]>? PcmDataAvailable;

    public string? ActiveDeviceName { get; private set; }

    public void Start(string? preferredDeviceName)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);

        var (deviceIndex, deviceName) = WaveInDeviceCatalog.ResolveDevice(preferredDeviceName);
        ActiveDeviceName = deviceName;

#pragma warning disable CS0618
        _mic = new WaveInEvent
#pragma warning restore CS0618
        {
            DeviceNumber = deviceIndex,
            WaveFormat = new WaveFormat(16000, 16, 1),
            BufferMilliseconds = 64,
        };

        _mic.DataAvailable += (_, e) =>
        {
            if (e.BytesRecorded <= 0)
            {
                return;
            }
            var copy = new byte[e.BytesRecorded];
            Buffer.BlockCopy(e.Buffer, 0, copy, 0, e.BytesRecorded);
            PcmDataAvailable?.Invoke(copy);
        };

        _mic.StartRecording();
        RunLog.Write("Dictation", $"开始录音 设备=[{deviceIndex}] {deviceName}");
    }

    public void Stop()
    {
        if (_mic is not null)
        {
            try
            {
                _mic.StopRecording();
            }
            catch
            {
            }
            _mic.Dispose();
            _mic = null;
        }
    }

    public void Dispose()
    {
        if (_disposed)
        {
            return;
        }
        Stop();
        _disposed = true;
    }
}

internal sealed class WaveInLevelMonitor : IDisposable
{
    private readonly WaveInAudioSource _source = new();
    private readonly Action<double> _onLevel;
    private long _lastEmitTicks;
    private bool _disposed;

    public WaveInLevelMonitor(string? deviceName, Action<double> onLevel)
    {
        _onLevel = onLevel;
        _source.PcmDataAvailable += OnData;
        _source.Start(deviceName);
    }

    private void OnData(byte[] pcm)
    {
        var now = Environment.TickCount64;
        if (now - _lastEmitTicks < 60)
        {
            return;
        }
        _lastEmitTicks = now;

        var samples = DictationRecognizer.Pcm16ToFloat(pcm);
        var stats = DictationDiagnostics.Measure(samples);
        // -60 dBFS -> 0.0, 0 dBFS -> 1.0
        var level = Math.Clamp((stats.RmsDbfs + 60.0) / 60.0, 0.0, 1.0);
        _onLevel(level);
    }

    public void Dispose()
    {
        if (_disposed)
        {
            return;
        }
        _source.PcmDataAvailable -= OnData;
        _source.Dispose();
        _disposed = true;
    }
}

/// <summary>
/// 用 WAV 文件驱动听写服务的音频源：用于单测与离线回放，不依赖真麦克风。
/// </summary>
public sealed class WavFileAudioSource : IDictationAudioSource
{
    private readonly byte[] _pcm16;
    private readonly int _chunkBytes;
    private bool _started;
    private bool _disposed;

    public WavFileAudioSource(string wavPath, int chunkMilliseconds = 32)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(wavPath);
        _pcm16 = LoadAsPcm16kMono(wavPath);
        _chunkBytes = Math.Max(640, (16000 * 2 * Math.Clamp(chunkMilliseconds, 10, 500)) / 1000);
        if (_chunkBytes % 2 != 0)
        {
            _chunkBytes++;
        }
        ActiveDeviceName = Path.GetFileName(wavPath);
    }

    public event Action<byte[]>? PcmDataAvailable;

    public string? ActiveDeviceName { get; }

    public void Start(string? preferredDeviceName)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        _started = true;
    }

    /// <summary>将整段 WAV 按固定帧长推入 <see cref="PcmDataAvailable"/>。</summary>
    public void FeedAll()
    {
        if (_disposed || !_started)
        {
            return;
        }

        for (int offset = 0; offset < _pcm16.Length; offset += _chunkBytes)
        {
            int len = Math.Min(_chunkBytes, _pcm16.Length - offset);
            var chunk = new byte[len];
            Buffer.BlockCopy(_pcm16, offset, chunk, 0, len);
            PcmDataAvailable?.Invoke(chunk);
        }
    }

    public void Stop()
    {
        _started = false;
    }

    public void Dispose()
    {
        Stop();
        _disposed = true;
    }

    public static byte[] LoadAsPcm16kMono(string wavPath)
    {
        using var reader = new WaveFileReader(wavPath);
        ISampleProvider provider = reader.ToSampleProvider();

        if (provider.WaveFormat.Channels == 2)
        {
            provider = new StereoToMonoSampleProvider(provider);
        }
        else if (provider.WaveFormat.Channels > 2)
        {
            provider = new MultiplexingSampleProvider([provider], 1);
        }

        if (provider.WaveFormat.SampleRate != 16000)
        {
            provider = new WdlResamplingSampleProvider(provider, 16000);
        }

        var floats = new List<float>(16000 * 10);
        var buf = new float[4096];
        int read;
        while ((read = provider.Read(buf)) > 0)
        {
            for (int i = 0; i < read; i++)
            {
                floats.Add(buf[i]);
            }
        }

        var pcm = new byte[floats.Count * 2];
        for (int i = 0; i < floats.Count; i++)
        {
            short sample = (short)Math.Clamp(MathF.Round(floats[i] * 32767f), short.MinValue, short.MaxValue);
            BitConverter.TryWriteBytes(pcm.AsSpan(i * 2, 2), sample);
        }
        return pcm;
    }
}
