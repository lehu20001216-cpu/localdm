using System.Runtime.InteropServices;
using LocalDm.Core.Diagnostics;
using NAudio.CoreAudioApi;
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

internal static class WasapiDeviceCatalog
{
    internal const string NoMicrophoneMessage = "没有找到麦克风，请检查 Windows 设置 → 隐私 → 麦克风。";

    public static IReadOnlyList<string> ListDevices()
    {
        try
        {
            using var enumerator = new MMDeviceEnumerator();
            using var endpoints = enumerator.EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active);
            var list = new List<string>(endpoints.Count);
            for (int i = 0; i < endpoints.Count; i++)
            {
                using var device = endpoints[i];
                var name = device.FriendlyName?.Trim();
                list.Add(string.IsNullOrEmpty(name) ? $"麦克风 {i + 1}" : name);
            }
            return list;
        }
        catch (COMException)
        {
            return [];
        }
    }

    internal static int ResolveDeviceIndex(
        IReadOnlyList<string> deviceNames,
        string? preferredDeviceName,
        string? defaultDeviceName = null)
    {
        if (deviceNames.Count == 0)
        {
            throw new InvalidOperationException(NoMicrophoneMessage);
        }

        if (!string.IsNullOrWhiteSpace(preferredDeviceName))
        {
            var trimmed = preferredDeviceName.Trim();

            // 1. Exact case-insensitive match on full WASAPI FriendlyName.
            for (int i = 0; i < deviceNames.Count; i++)
            {
                if (string.Equals(deviceNames[i], trimmed, StringComparison.OrdinalIgnoreCase))
                {
                    return i;
                }
            }

            // 2. Legacy 31-character WaveInEvent product-name prefix match.
            if (trimmed.Length <= 31)
            {
                for (int i = 0; i < deviceNames.Count; i++)
                {
                    if (deviceNames[i].Length > trimmed.Length
                        && deviceNames[i].StartsWith(trimmed, StringComparison.OrdinalIgnoreCase))
                    {
                        return i;
                    }
                }
            }
        }

        // 3. Fallback to the system default capture endpoint if present.
        if (!string.IsNullOrWhiteSpace(defaultDeviceName))
        {
            var defaultTrimmed = defaultDeviceName.Trim();
            for (int i = 0; i < deviceNames.Count; i++)
            {
                if (string.Equals(deviceNames[i], defaultTrimmed, StringComparison.OrdinalIgnoreCase))
                {
                    return i;
                }
            }
        }

        return 0;
    }

    public static (MMDevice Device, string DeviceName) OpenDevice(string? preferredDeviceName)
    {
        try
        {
            using var enumerator = new MMDeviceEnumerator();
            using var endpoints = enumerator.EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active);
            var devices = new List<MMDevice>(endpoints.Count);
            var names = new List<string>(endpoints.Count);
            try
            {
                for (int i = 0; i < endpoints.Count; i++)
                {
                    var device = endpoints[i];
                    devices.Add(device);
                    var name = device.FriendlyName?.Trim();
                    names.Add(string.IsNullOrEmpty(name) ? $"麦克风 {i + 1}" : name);
                }

                string? defaultName = TryGetDefaultCaptureName(enumerator);
                var selectedIndex = ResolveDeviceIndex(names, preferredDeviceName, defaultName);
                var selectedDevice = devices[selectedIndex];
                var selectedName = names[selectedIndex];

                for (int i = 0; i < devices.Count; i++)
                {
                    if (i != selectedIndex)
                    {
                        devices[i].Dispose();
                    }
                }

                devices.Clear();
                return (selectedDevice, selectedName);
            }
            finally
            {
                foreach (var device in devices)
                {
                    device.Dispose();
                }
            }
        }
        catch (COMException ex)
        {
            throw new InvalidOperationException(NoMicrophoneMessage, ex);
        }
    }

    private static string? TryGetDefaultCaptureName(MMDeviceEnumerator enumerator)
    {
        try
        {
            using var comm = enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Communications);
            if (!string.IsNullOrWhiteSpace(comm.FriendlyName))
            {
                return comm.FriendlyName.Trim();
            }
        }
        catch
        {
        }

        try
        {
            using var console = enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Console);
            return console.FriendlyName?.Trim();
        }
        catch
        {
            return null;
        }
    }
}

/// <summary>
/// 将 WASAPI 原生格式音频流（如 48 kHz 立体声 float、44.1 kHz 单声道 float 或 16 kHz 单声道 PCM16）
/// 实时转换为 16 kHz 单声道 16-bit 有符号 PCM 帧。
/// </summary>
internal sealed class WasapiPcm16kConverter
{
    private readonly bool _isPassThroughPcm16kMono;
    private readonly BufferedWaveProvider? _buffered;
    private readonly ISampleProvider? _pipeline;
    private readonly float[] _floatBuffer = new float[4096];

    public WasapiPcm16kConverter(WaveFormat inputFormat)
    {
        ArgumentNullException.ThrowIfNull(inputFormat);

        if (inputFormat.Encoding == WaveFormatEncoding.Pcm
            && inputFormat.SampleRate == 16000
            && inputFormat.BitsPerSample == 16
            && inputFormat.Channels == 1)
        {
            _isPassThroughPcm16kMono = true;
            return;
        }

        _buffered = new BufferedWaveProvider(inputFormat, TimeSpan.FromSeconds(2))
        {
            DiscardOnBufferOverflow = true,
            ReadFully = false,
        };

        ISampleProvider provider = _buffered.ToSampleProvider();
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

        _pipeline = provider;
    }

    public byte[] Convert(byte[] buffer, int bytesRecorded)
    {
        if (bytesRecorded <= 0)
        {
            return [];
        }

        return Convert(buffer.AsSpan(0, bytesRecorded));
    }

    public byte[] Convert(ReadOnlySpan<byte> buffer)
    {
        if (buffer.IsEmpty)
        {
            return [];
        }

        if (_isPassThroughPcm16kMono)
        {
            var evenBytes = buffer.Length & ~1;
            if (evenBytes <= 0)
            {
                return [];
            }

            return buffer[..evenBytes].ToArray();
        }

        _buffered!.AddSamples(buffer);
        var samples = new List<float>();
        int read;
        while ((read = _pipeline!.Read(_floatBuffer)) > 0)
        {
            for (int i = 0; i < read; i++)
            {
                samples.Add(_floatBuffer[i]);
            }
        }

        if (samples.Count == 0)
        {
            return [];
        }

        var pcm = new byte[samples.Count * 2];
        for (int i = 0; i < samples.Count; i++)
        {
            short sample = (short)Math.Clamp(MathF.Round(samples[i] * 32767f), short.MinValue, short.MaxValue);
            BitConverter.TryWriteBytes(pcm.AsSpan(i * 2, 2), sample);
        }

        return pcm;
    }
}

internal sealed class WasapiAudioSource : IDictationAudioSource
{
    private const int MaxEmitChunkBytes = 32000;

    private readonly object _gate = new();
    private MMDevice? _device;
    private WasapiRecorder? _capture;
    private WasapiPcm16kConverter? _converter;
    private bool _disposed;

    public event Action<byte[]>? PcmDataAvailable;

    public string? ActiveDeviceName { get; private set; }

    public void Start(string? preferredDeviceName)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);

        MMDevice? device = null;
        WasapiRecorder? capture = null;
        bool published = false;
        try
        {
            string deviceName;
            (device, deviceName) = WasapiDeviceCatalog.OpenDevice(preferredDeviceName);
            capture = new WasapiRecorderBuilder()
                .WithDevice(device)
                .WithEventSync()
                .WithBufferLength(40)
                .Build();
            var converter = new WasapiPcm16kConverter(capture.WaveFormat);

            lock (_gate)
            {
                ObjectDisposedException.ThrowIf(_disposed, this);
                _device = device;
                _capture = capture;
                _converter = converter;
                ActiveDeviceName = deviceName;
                published = true;
            }

            capture.DataAvailable += OnDataAvailable;
            capture.StartRecording();
            RunLog.Write("Dictation", $"开始录音（WASAPI）设备={deviceName} 格式={capture.WaveFormat.SampleRate}Hz/{capture.WaveFormat.Channels}ch");
        }
        catch
        {
            if (published)
            {
                Stop();
            }
            else
            {
                if (capture is not null)
                {
                    capture.DataAvailable -= OnDataAvailable;
                    try { capture.StopRecording(); } catch { }
                    capture.Dispose();
                }

                device?.Dispose();
            }
            throw;
        }
    }

    private void OnDataAvailable(
        ReadOnlySpan<byte> buffer,
        AudioClientBufferFlags flags,
        long devicePosition,
        long qpcPosition)
    {
        if (buffer.IsEmpty)
        {
            return;
        }

        WasapiPcm16kConverter? converter;
        lock (_gate)
        {
            if (_disposed || _capture is null)
            {
                return;
            }

            converter = _converter;
        }

        if (converter is null)
        {
            return;
        }

        try
        {
            byte[] pcm = (flags & AudioClientBufferFlags.Silent) != 0
                ? converter.Convert(new byte[buffer.Length], buffer.Length)
                : converter.Convert(buffer);
            if (pcm.Length == 0)
            {
                return;
            }

            if (pcm.Length <= MaxEmitChunkBytes)
            {
                PcmDataAvailable?.Invoke(pcm);
                return;
            }

            for (int offset = 0; offset < pcm.Length; offset += MaxEmitChunkBytes)
            {
                int len = Math.Min(MaxEmitChunkBytes, pcm.Length - offset);
                var chunk = new byte[len];
                Buffer.BlockCopy(pcm, offset, chunk, 0, len);
                PcmDataAvailable?.Invoke(chunk);
            }
        }
        catch
        {
            // Never let exceptions escape onto the native WASAPI capture thread.
        }
    }

    public void Stop()
    {
        WasapiRecorder? capture;
        MMDevice? device;
        lock (_gate)
        {
            capture = _capture;
            device = _device;
            _capture = null;
            _device = null;
            _converter = null;
        }

        if (capture is not null)
        {
            capture.DataAvailable -= OnDataAvailable;
            try
            {
                capture.StopRecording();
            }
            catch
            {
            }
            capture.Dispose();
        }

        device?.Dispose();
    }

    public void Dispose()
    {
        lock (_gate)
        {
            if (_disposed)
            {
                return;
            }
            _disposed = true;
        }
        Stop();
    }
}

internal sealed class DictationLevelMonitor : IDisposable
{
    private readonly WasapiAudioSource _source = new();
    private readonly Action<double> _onLevel;
    private long _lastEmitTicks;
    private bool _disposed;

    public DictationLevelMonitor(string? deviceName, Action<double> onLevel)
    {
        _onLevel = onLevel;
        _source.PcmDataAvailable += OnData;
        try
        {
            _source.Start(deviceName);
        }
        catch
        {
            _source.PcmDataAvailable -= OnData;
            _source.Dispose();
            throw;
        }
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
