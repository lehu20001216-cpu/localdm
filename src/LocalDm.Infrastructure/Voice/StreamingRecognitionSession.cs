using System.Threading.Channels;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Voice.Dictation;

namespace LocalDm.Infrastructure.Voice;

public sealed record RecognitionPartial(string Text, double Level, bool SpeechDetected);
public interface IOnlineSpeechDecoder : IDisposable
{
    RecognitionPartial Accept(float[] samples);
    string Finish();
}

/// <summary>One capture generation, one decoder owner. Capture never blocks on inference;
/// overflow aborts the entire utterance rather than silently dropping PCM frames.</summary>
public sealed class StreamingRecognitionSession : IDisposable
{
    private readonly Channel<byte[]> _frames = Channel.CreateBounded<byte[]>(new BoundedChannelOptions(64)
    { SingleReader = true, SingleWriter = false, FullMode = BoundedChannelFullMode.Wait });
    private readonly object _gate = new();
    private readonly Task<DictationResult> _worker;
    private bool _accepting = true;
    private bool _cancelled;
    private string? _problem;

    public event Action<RecognitionPartial>? Partial;
    public StreamingRecognitionSession(IOnlineSpeechDecoder decoder) =>
        _worker = Task.Run(() => DecodeAsync(decoder));

    public bool TryAccept(byte[] pcm)
    {
        ArgumentNullException.ThrowIfNull(pcm);
        lock (_gate)
        {
            if (!_accepting || _cancelled) return false;
            if (pcm.Length is 0 or > 32000 || pcm.Length % 2 != 0 || !_frames.Writer.TryWrite((byte[])pcm.Clone()))
            {
                _problem = "语音输入缓冲异常，请重新录音。";
                _accepting = false; _cancelled = true; _frames.Writer.TryComplete();
                return false;
            }
            return true;
        }
    }

    public Task<DictationResult> CompleteAsync()
    {
        lock (_gate) { _accepting = false; _frames.Writer.TryComplete(); }
        return _worker;
    }
    public void Cancel()
    {
        lock (_gate) { _accepting = false; _cancelled = true; _frames.Writer.TryComplete(); }
    }

    private async Task<DictationResult> DecodeAsync(IOnlineSpeechDecoder decoder)
    {
        using (decoder)
        {
            try
            {
                await foreach (var pcm in _frames.Reader.ReadAllAsync())
                {
                    lock (_gate) { if (_cancelled) return new("", _problem); }
                    var samples = DictationRecognizer.Pcm16ToFloat(pcm);
                    var partial = decoder.Accept(samples);
                    lock (_gate)
                    {
                        if (_cancelled) return new("", _problem);
                        Partial?.Invoke(partial);
                    }
                }
                lock (_gate) { if (_cancelled) return new("", _problem); }
                var text = decoder.Finish().Trim();
                lock (_gate)
                    return _cancelled ? new("", _problem) :
                        new(text, text.Length == 0 ? "没听清，请再说一次。" : null);
            }
            catch (Exception)
            {
                lock (_gate)
                {
                    _accepting = false; _frames.Writer.TryComplete();
                    return new("", _cancelled ? _problem : "流式语音识别失败，请重新录音。");
                }
            }
            finally { while (_frames.Reader.TryRead(out _)) { } }
        }
    }

    // Cancellation is immediate; the worker alone disposes the native decoder after inference returns.
    public void Dispose() => Cancel();
}
