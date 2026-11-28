using NAudio.Wave;

namespace LocalDm.Infrastructure.Voice;

/// <summary>
/// 纯内存 MP3 播放器（NAudio Mp3FileReader + WaveOutEvent）：
/// 零临时文件、&lt;5ms 极速打断。
/// </summary>
public sealed class NaudioMp3Player : IDisposable
{
    private readonly object _gate = new();
    private WaveOut? _activeWaveOut;

    public async Task PlayAsync(byte[] mp3Bytes, CancellationToken cancellationToken, Action? onPlaybackStarted = null)
    {
        if (mp3Bytes.Length == 0)
        {
            return;
        }

        cancellationToken.ThrowIfCancellationRequested();

        using var ms = new MemoryStream(mp3Bytes, writable: false);
        using var reader = new Mp3FileReader(ms);
        using var waveOut = new WaveOut();
        var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        waveOut.PlaybackStopped += (_, args) =>
        {
            if (args.Exception is not null && !cancellationToken.IsCancellationRequested)
            {
                tcs.TrySetException(args.Exception);
            }
            else
            {
                tcs.TrySetResult();
            }
        };

        lock (_gate)
        {
            cancellationToken.ThrowIfCancellationRequested();
            _activeWaveOut = waveOut;
            waveOut.Init(reader);
            waveOut.Play();
        }

        onPlaybackStarted?.Invoke();

        using var reg = cancellationToken.Register(() =>
        {
            try { waveOut.Stop(); } catch { /* 忽略已释放设备 */ }
        });

        try
        {
            await tcs.Task.ConfigureAwait(false);
        }
        finally
        {
            lock (_gate)
            {
                if (ReferenceEquals(_activeWaveOut, waveOut))
                {
                    _activeWaveOut = null;
                }
            }
        }
    }

    public void Stop()
    {
        WaveOut? waveOut;
        lock (_gate)
        {
            waveOut = _activeWaveOut;
        }

        if (waveOut is not null)
        {
            try { waveOut.Stop(); } catch { /* 忽略已释放设备 */ }
        }
    }

    public void Dispose() => Stop();
}
