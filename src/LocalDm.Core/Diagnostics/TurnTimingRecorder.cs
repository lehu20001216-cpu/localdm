using System.Diagnostics;

namespace LocalDm.Core.Diagnostics;

/// <summary>
/// 单轮流式生成与朗读的分段耗时记录器（只记录毫秒、事件类型与数量，不记录任何剧情或对话文字）。
/// </summary>
public sealed class TurnTimingRecorder
{
    private readonly long _startTimestamp = Stopwatch.GetTimestamp();
    private readonly object _gate = new();

    private long _processStartedMs = -1;
    private long _firstEventMs = -1;
    private string? _firstEventKind;
    private long _firstDeltaMs = -1;
    private long _lastDeltaMs = -1;
    private string? _firstDeltaSource;
    private int _deltaCount;
    private long _firstSentenceMs = -1;
    private int _firstSentenceChars;
    private bool _firstSentenceDuringStream;
    private long _firstTtsEnqueueMs = -1;
    private long _firstMp3ReadyMs = -1;
    private int _firstMp3Bytes;
    private long _firstPlayStartMs = -1;
    private long _genDoneMs = -1;
    private long _allDoneMs = -1;
    private int _ttsChunkCount;
    private bool _usedFallbackText;

    public long ElapsedMs => (long)Math.Round(Stopwatch.GetElapsedTime(_startTimestamp).TotalMilliseconds);

    public long ProcessStartedMs { get { lock (_gate) return _processStartedMs; } }
    public long FirstEventMs { get { lock (_gate) return _firstEventMs; } }
    public string? FirstEventKind { get { lock (_gate) return _firstEventKind; } }
    public long FirstDeltaMs { get { lock (_gate) return _firstDeltaMs; } }
    public string? FirstDeltaSource { get { lock (_gate) return _firstDeltaSource; } }
    public int DeltaCount { get { lock (_gate) return _deltaCount; } }
    public long FirstSentenceMs { get { lock (_gate) return _firstSentenceMs; } }
    public bool FirstSentenceDuringStream { get { lock (_gate) return _firstSentenceDuringStream; } }
    public long FirstMp3ReadyMs { get { lock (_gate) return _firstMp3ReadyMs; } }
    public long FirstPlayStartMs { get { lock (_gate) return _firstPlayStartMs; } }
    public long GenDoneMs { get { lock (_gate) return _genDoneMs; } }
    public long AllDoneMs { get { lock (_gate) return _allDoneMs; } }
    public bool UsedFallbackText { get { lock (_gate) return _usedFallbackText; } }

    public void MarkProcessStarted()
    {
        var ms = ElapsedMs;
        lock (_gate)
        {
            if (_processStartedMs < 0)
            {
                _processStartedMs = ms;
            }
        }
    }

    public void MarkFirstEvent(string? eventKind)
    {
        var ms = ElapsedMs;
        lock (_gate)
        {
            if (_firstEventMs < 0)
            {
                _firstEventMs = ms;
                _firstEventKind = SanitizeToken(eventKind);
            }
        }
    }

    public void MarkDelta(string? source = null, bool isFallback = false)
    {
        var ms = ElapsedMs;
        lock (_gate)
        {
            if (_firstDeltaMs < 0)
            {
                _firstDeltaMs = ms;
                _firstDeltaSource = SanitizeToken(source);
            }

            _lastDeltaMs = ms;
            _deltaCount++;
            if (isFallback)
            {
                _usedFallbackText = true;
            }
        }
    }

    public void MarkFirstSentence(int charCount, bool duringStream)
    {
        var ms = ElapsedMs;
        lock (_gate)
        {
            if (_firstSentenceMs < 0)
            {
                _firstSentenceMs = ms;
                _firstSentenceChars = charCount;
                _firstSentenceDuringStream = duringStream;
            }
        }
    }

    public void MarkFirstTtsEnqueue()
    {
        var ms = ElapsedMs;
        lock (_gate)
        {
            if (_firstTtsEnqueueMs < 0)
            {
                _firstTtsEnqueueMs = ms;
            }

            _ttsChunkCount++;
        }
    }

    public void IncrementTtsChunk()
    {
        lock (_gate)
        {
            _ttsChunkCount++;
        }
    }

    public void MarkFirstMp3Ready(int byteCount)
    {
        var ms = ElapsedMs;
        lock (_gate)
        {
            if (_firstMp3ReadyMs < 0)
            {
                _firstMp3ReadyMs = ms;
                _firstMp3Bytes = byteCount;
            }
        }
    }

    public void MarkFirstPlayStart()
    {
        var ms = ElapsedMs;
        lock (_gate)
        {
            if (_firstPlayStartMs < 0)
            {
                _firstPlayStartMs = ms;
            }
        }
    }

    public void MarkGenDone()
    {
        var ms = ElapsedMs;
        lock (_gate)
        {
            if (_genDoneMs < 0)
            {
                _genDoneMs = ms;
            }
        }
    }

    public void MarkAllDone()
    {
        var ms = ElapsedMs;
        lock (_gate)
        {
            if (_allDoneMs < 0)
            {
                _allDoneMs = ms;
            }
        }
    }

    public string FormatSummary(string status, bool autoRead)
    {
        lock (_gate)
        {
            var endMs = _allDoneMs >= 0 ? _allDoneMs : ElapsedMs;
            var eventSuffix = _firstEventKind is not null ? $"({_firstEventKind})" : string.Empty;
            var deltaSuffix = _firstDeltaSource is not null ? $"({_firstDeltaSource})" : string.Empty;
            var sentSuffix = _firstSentenceMs >= 0
                ? $"({(_firstSentenceDuringStream ? "stream" : "flush")},{_firstSentenceChars}ch)"
                : string.Empty;
            return $"status={status} autoRead={autoRead} proc={Fmt(_processStartedMs)} firstEvent={Fmt(_firstEventMs)}{eventSuffix} firstDelta={Fmt(_firstDeltaMs)}{deltaSuffix} firstSent={Fmt(_firstSentenceMs)}{sentSuffix} firstMp3={Fmt(_firstMp3ReadyMs)} firstPlay={Fmt(_firstPlayStartMs)} genDone={Fmt(_genDoneMs)} total={endMs}ms deltas={_deltaCount} ttsChunks={_ttsChunkCount} fallback={_usedFallbackText}";
        }
    }

    public string FormatTtsSummary()
    {
        lock (_gate)
        {
            var endMs = _allDoneMs >= 0 ? _allDoneMs : ElapsedMs;
            return $"firstEnqueue={Fmt(_firstTtsEnqueueMs)} firstMp3={Fmt(_firstMp3ReadyMs)}({_firstMp3Bytes}B) firstPlay={Fmt(_firstPlayStartMs)} total={endMs}ms chunks={_ttsChunkCount}";
        }
    }

    private static string Fmt(long ms) => ms >= 0 ? $"{ms}ms" : "na";

    private static string? SanitizeToken(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        // 只保留安全标识字符，绝不让异常或正文片段混入日志。
        var chars = raw.Where(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or '-' or ':').Take(48).ToArray();
        return chars.Length > 0 ? new string(chars) : null;
    }
}
