using NAudio.Wave;

namespace LocalDm.Infrastructure.Voice;

/// <summary>One native output device per audio turn; bounded PCM buffer, no temporary audio files.</summary>
public sealed class WaveOutPcmSink : IPcmPlaybackSink
{
    private readonly object _gate = new();
    private readonly BufferedWaveProvider _buffer;
#pragma warning disable CS0618
    private readonly WaveOutEvent _output;
#pragma warning restore CS0618
    private readonly int _sampleRate;
    private bool _stopped;
    private bool _started;
    private bool _disposed;

    public WaveOutPcmSink(int sampleRate)
    {
        _sampleRate = sampleRate;
        _buffer = new BufferedWaveProvider(WaveFormat.CreateIeeeFloatWaveFormat(sampleRate, 1))
        { BufferDuration = TimeSpan.FromSeconds(2), DiscardOnBufferOverflow = false, ReadFully = true };
#pragma warning disable CS0618
        _output = new WaveOutEvent { DesiredLatency = 80, NumberOfBuffers = 2 };
#pragma warning restore CS0618
        try { _output.Init(_buffer); } catch { _output.Dispose(); throw; }
    }

    public void Write(float[] samples, CancellationToken token)
    {
        var frameSize = Math.Max(1, _sampleRate / 50);
        for (int offset = 0; offset < samples.Length; offset += frameSize)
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
                    if (_stopped || _disposed) throw new OperationCanceledException();
                    if (_buffer.BufferLength - _buffer.BufferedBytes >= bytes.Length)
                    {
                        _buffer.AddSamples(bytes, 0, bytes.Length);
                        if (!_started) { _output.Play(); _started = true; }
                        break;
                    }
                }
                if (token.WaitHandle.WaitOne(10)) token.ThrowIfCancellationRequested();
            }
        }
    }

    public async Task DrainAsync(CancellationToken token)
    {
        while (true)
        {
            token.ThrowIfCancellationRequested();
            lock (_gate)
            {
                if (_stopped || _disposed) throw new OperationCanceledException();
                if (_buffer.BufferedBytes == 0) break;
            }
            await Task.Delay(10, token);
        }
        // Allow the device's queued hardware buffers to drain. Actual acoustic timing needs loopback measurement.
        await Task.Delay(100, token);
    }

    public void Stop()
    {
        lock (_gate)
        {
            if (_stopped) return;
            _stopped = true;
            _output.Stop(); _buffer.ClearBuffer();
        }
    }
    public void Dispose()
    {
        lock (_gate) { if (_disposed) return; Stop(); _disposed = true; _output.Dispose(); }
    }
}
