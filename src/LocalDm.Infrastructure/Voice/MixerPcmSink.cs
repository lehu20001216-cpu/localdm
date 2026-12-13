using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace LocalDm.Infrastructure.Voice;

/// <summary>把流式 PCM 写入进程混音器；没有音频设备时丢弃音频但保留生成流程。</summary>
public sealed class MixerPcmSink : IPcmPlaybackSink
{
    private readonly object _gate = new();
    private readonly PcmQueueSampleProvider _provider;
    private readonly IDisposable? _mixerLease;
    private bool _stopped;
    private bool _disposed;

    public MixerPcmSink(AudioMixerHost mixer, int sampleRate)
    {
        _provider = new PcmQueueSampleProvider(sampleRate, _gate);

        if (mixer.HardwareOutputEnabled && mixer.TryAddTts(_provider, out var lease))
        {
            _mixerLease = lease;
        }
    }

    public void Write(float[] samples, CancellationToken token)
    {
        if (_mixerLease is null || samples.Length == 0)
        {
            return;
        }

        token.ThrowIfCancellationRequested();
        lock (_gate)
        {
            token.ThrowIfCancellationRequested();
            if (_stopped || _disposed)
            {
                throw new OperationCanceledException(token);
            }

            _provider.Enqueue(samples);
        }
    }

    public async Task DrainAsync(CancellationToken token)
    {
        if (_mixerLease is null)
        {
            return;
        }

        while (true)
        {
            token.ThrowIfCancellationRequested();
            lock (_gate)
            {
                if (_stopped || _disposed)
                {
                    throw new OperationCanceledException(token);
                }

                if (!_provider.HasBufferedSamples)
                {
                    break;
                }
            }

            await Task.Delay(10, token);
        }

        await Task.Delay(100, token);
    }

    public void Stop()
    {
        lock (_gate)
        {
            if (_stopped)
            {
                return;
            }

            _stopped = true;
            _provider.Clear();
        }
    }

    public void Dispose()
    {
        lock (_gate)
        {
            if (_disposed)
            {
                return;
            }

            Stop();
            _disposed = true;
        }

        _mixerLease?.Dispose();
    }

    private sealed class PcmQueueSampleProvider(int sampleRate, object gate) : ISampleProvider
    {
        private readonly Queue<float[]> _chunks = new();
        private int _offset;
        private long _bufferedSamples;

        public WaveFormat WaveFormat { get; } = WaveFormat.CreateIeeeFloatWaveFormat(sampleRate, 1);

        public bool HasBufferedSamples => _bufferedSamples > 0;

        public void Enqueue(float[] samples)
        {
            var copy = new float[samples.Length];
            Array.Copy(samples, copy, samples.Length);
            _chunks.Enqueue(copy);
            _bufferedSamples += copy.Length;
        }

        public void Clear()
        {
            _chunks.Clear();
            _offset = 0;
            _bufferedSamples = 0;
        }

        public int Read(Span<float> buffer)
        {
            var written = 0;
            lock (gate)
            {
                while (written < buffer.Length && _chunks.Count > 0)
                {
                    var head = _chunks.Peek();
                    var available = head.Length - _offset;
                    var toCopy = Math.Min(available, buffer.Length - written);
                    head.AsSpan(_offset, toCopy).CopyTo(buffer[written..]);
                    written += toCopy;
                    _offset += toCopy;
                    _bufferedSamples -= toCopy;
                    if (_offset >= head.Length)
                    {
                        _chunks.Dequeue();
                        _offset = 0;
                    }
                }
            }

            if (written < buffer.Length)
            {
                buffer[written..].Clear();
            }

            return buffer.Length;
        }
    }
}
