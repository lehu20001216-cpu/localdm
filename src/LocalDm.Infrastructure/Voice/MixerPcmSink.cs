using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace LocalDm.Infrastructure.Voice;

/// <summary>把流式 PCM 写入进程混音器；没有音频设备时丢弃音频但保留生成流程。</summary>
public sealed class MixerPcmSink : IPcmPlaybackSink
{
    private readonly object _gate = new();
    private readonly BufferedWaveProvider _buffer;
    private readonly IDisposable? _mixerLease;
    private readonly int _sampleRate;
    private bool _stopped;
    private bool _disposed;

    public MixerPcmSink(AudioMixerHost mixer, int sampleRate)
    {
        _sampleRate = sampleRate;
        _buffer = new BufferedWaveProvider(WaveFormat.CreateIeeeFloatWaveFormat(sampleRate, 1), TimeSpan.FromSeconds(2))
        {
            DiscardOnBufferOverflow = false,
            ReadFully = true,
        };

        if (mixer.HardwareOutputEnabled && mixer.TryAddTts(_buffer.ToSampleProvider(), out var lease))
        {
            _mixerLease = lease;
        }
    }

    public void Write(float[] samples, CancellationToken token)
    {
        if (_mixerLease is null)
        {
            return;
        }

        var frameSize = Math.Max(1, _sampleRate / 50);
        for (var offset = 0; offset < samples.Length; offset += frameSize)
        {
            var length = Math.Min(frameSize, samples.Length - offset);
            var bytes = new byte[length * sizeof(float)];
            Buffer.BlockCopy(samples, offset * sizeof(float), bytes, 0, bytes.Length);
            while (true)
            {
                token.ThrowIfCancellationRequested();
                lock (_gate)
                {
                    token.ThrowIfCancellationRequested();
                    if (_stopped || _disposed)
                    {
                        throw new OperationCanceledException(token);
                    }

                    if (_buffer.BufferLength - _buffer.BufferedBytes >= bytes.Length)
                    {
                        _buffer.AddSamples(bytes, 0, bytes.Length);
                        break;
                    }
                }

                if (token.WaitHandle.WaitOne(10))
                {
                    token.ThrowIfCancellationRequested();
                }
            }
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

                if (_buffer.BufferedBytes == 0)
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
            _buffer.ClearBuffer();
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
}
