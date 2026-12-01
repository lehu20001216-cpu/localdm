using NAudio.Wave;

namespace LocalDm.Infrastructure.Voice;

/// <summary>Applies a frame-based linear gain envelope to 48 kHz stereo float PCM.</summary>
public sealed class DuckingGainSampleProvider : ISampleProvider
{
    public const float DuckGain = 0.22f;
    private const int FadeDownFrames = 8_640;
    private const int HoldFrames = 16_800;
    private const int FadeUpFrames = 19_200;

    private enum EnvelopePhase
    {
        Normal,
        FadeDown,
        Held,
        FadeUp,
    }

    private readonly ISampleProvider _source;
    private readonly object _gate = new();
    private EnvelopePhase _phase;
    private int _activeSpeechCount;
    private int _transitionPosition;
    private int _holdFramesRemaining;
    private float _transitionStart;
    private float _transitionTarget;
    private float _gain = 1f;
    private float _frameGain;
    private int _channelPosition;

    public DuckingGainSampleProvider(ISampleProvider source)
    {
        ArgumentNullException.ThrowIfNull(source);
        var format = source.WaveFormat;
        if (format.SampleRate != AudioMixerHost.SampleRate
            || format.Channels != AudioMixerHost.Channels
            || format.Encoding != WaveFormatEncoding.IeeeFloat
            || format.BitsPerSample != sizeof(float) * 8)
        {
            throw new ArgumentException("Ducking input must be 48 kHz, stereo IEEE float.", nameof(source));
        }

        _source = source;
    }

    public WaveFormat WaveFormat => _source.WaveFormat;

    public float CurrentGain
    {
        get
        {
            lock (_gate)
            {
                return _gain;
            }
        }
    }

    public void BeginSpeech()
    {
        lock (_gate)
        {
            if (_activeSpeechCount++ == 0)
            {
                _holdFramesRemaining = 0;
                StartTransition(EnvelopePhase.FadeDown, _gain, DuckGain);
            }
        }
    }

    public void EndSpeech()
    {
        lock (_gate)
        {
            if (_activeSpeechCount == 0)
            {
                return;
            }

            if (--_activeSpeechCount == 0)
            {
                _holdFramesRemaining = HoldFrames;
            }
        }
    }

    public int Read(Span<float> buffer)
    {
        var samplesRead = _source.Read(buffer);
        lock (_gate)
        {
            for (var i = 0; i < samplesRead; i++)
            {
                if (_channelPosition == 0)
                {
                    _frameGain = NextFrameGain();
                }

                buffer[i] *= _frameGain;
                _channelPosition = (_channelPosition + 1) % WaveFormat.Channels;
            }
        }

        return samplesRead;
    }

    private float NextFrameGain()
    {
        switch (_phase)
        {
            case EnvelopePhase.Normal:
                _gain = 1f;
                break;
            case EnvelopePhase.FadeDown:
                if (_activeSpeechCount == 0 && _holdFramesRemaining > 0)
                {
                    _holdFramesRemaining--;
                }

                _transitionPosition++;
                _gain = Lerp(_transitionStart, _transitionTarget, _transitionPosition, FadeDownFrames);
                if (_transitionPosition >= FadeDownFrames)
                {
                    _gain = DuckGain;
                    _phase = _activeSpeechCount > 0 || _holdFramesRemaining > 0
                        ? EnvelopePhase.Held
                        : EnvelopePhase.FadeUp;
                    _transitionPosition = 0;
                }

                break;
            case EnvelopePhase.Held:
                _gain = DuckGain;
                if (_activeSpeechCount == 0 && _holdFramesRemaining > 0)
                {
                    _holdFramesRemaining--;
                    if (_holdFramesRemaining == 0)
                    {
                        StartTransition(EnvelopePhase.FadeUp, _gain, 1f);
                    }
                }
                else if (_activeSpeechCount == 0)
                {
                    StartTransition(EnvelopePhase.FadeUp, _gain, 1f);
                }

                break;
            case EnvelopePhase.FadeUp:
                _transitionPosition++;
                _gain = Lerp(_transitionStart, _transitionTarget, _transitionPosition, FadeUpFrames);
                if (_transitionPosition >= FadeUpFrames)
                {
                    _gain = 1f;
                    _phase = EnvelopePhase.Normal;
                    _transitionPosition = 0;
                }

                break;
            default:
                throw new InvalidOperationException("Unknown ducking envelope phase.");
        }

        return _gain;
    }

    private void StartTransition(EnvelopePhase phase, float start, float target)
    {
        _phase = phase;
        _transitionStart = start;
        _transitionTarget = target;
        _transitionPosition = 0;
    }

    private static float Lerp(float start, float target, int position, int frames)
    {
        return start + (target - start) * Math.Min(position, frames) / frames;
    }
}
