using System.Text;
using LocalDm.Core.Ports;

namespace LocalDm.Core.Hosting;

public sealed record StreamingSentence(string Text, string? VoiceId, int StartOffset = 0, bool IsExplicitVoiceCue = false);

/// <summary>
/// 流式增量按句切分器：先跨增量剥离任意位置的〔...〕控制标签，再将正文按标点切句。
/// 未闭合标签最多扣留 96 个内部字符，超限后按普通正文处理，避免阻塞朗读。
/// </summary>
public sealed class StreamingSentenceSplitter
{
    public const int FirstSentenceCommaMinChars = 12;
    public const int SpokenFirstPhraseMinChars = 8;
    private readonly int _firstPhraseMinChars;
    private const int MaxTagContentChars = 96;

    private readonly StringBuilder _buffer = new();
    private readonly IShowControlBus? _showControlBus;
    private readonly TextFilter _filter;
    private List<StreamingSentence>? _activeSentences;
    private bool _firstSentenceEmitted;
    private bool _explicitVoiceCuePending;
    private string? _voiceId;
    private int _visibleOffset;
    private int _bufferStartOffset;

    public StreamingSentenceSplitter(IShowControlBus? showControlBus = null, string? initialVoiceId = null, bool liveSpeech = false)
    {
        _firstPhraseMinChars = liveSpeech ? SpokenFirstPhraseMinChars : FirstSentenceCommaMinChars;
        _showControlBus = showControlBus;
        _voiceId = initialVoiceId;
        _filter = new TextFilter(AppendVisible, HandleClosedTag);
    }

    public IReadOnlyList<string> Push(string delta) => PushSentences(delta).Select(sentence => sentence.Text).ToArray();

    public IReadOnlyList<StreamingSentence> PushSentences(string delta)
    {
        if (string.IsNullOrEmpty(delta))
        {
            return [];
        }

        var sentences = new List<StreamingSentence>();
        _activeSentences = sentences;
        try
        {
            foreach (var ch in delta)
            {
                _filter.Feed(ch);
            }
        }
        finally
        {
            _activeSentences = null;
        }

        sentences.AddRange(Drain(flushAll: false));
        return sentences;
    }

    public IReadOnlyList<string> Flush() => FlushSentences().Select(sentence => sentence.Text).ToArray();

    public IReadOnlyList<StreamingSentence> FlushSentences()
    {
        // 流已结束，未达熔断上限的未闭合标签不参与朗读。
        _filter.Flush(flushUnclosedXml: true);
        return Drain(flushAll: true);
    }

    /// <summary>从展示文本中剥离控制标签、内部 XML 标签与英文思考前言，保留与流式分句相同的边界语义。</summary>
    public static string StripControlTags(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return string.Empty;
        }

        var visible = new StringBuilder(text.Length);
        var filter = new TextFilter(ch => visible.Append(ch), onClosedControlTag: null);
        foreach (var ch in text)
        {
            filter.Feed(ch);
        }

        filter.Flush(flushUnclosedXml: false);
        return visible.ToString();
    }

    private void AppendVisible(char ch)
    {
        if (_buffer.Length == 0)
        {
            _bufferStartOffset = _visibleOffset;
        }

        _buffer.Append(ch);
        _visibleOffset++;
    }

    private void HandleClosedTag(string tag)
    {
        if (tag.Length <= 1)
        {
            return;
        }

        var content = tag[1..].Trim();
        if (!content.StartsWith("cue:", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        var body = content[4..];
        var separator = body.IndexOf(':');
        if (separator <= 0)
        {
            return;
        }

        var name = body[..separator].Trim();
        var target = body[(separator + 1)..].Trim();
        if (target.Length == 0)
        {
            return;
        }

        if (name.Equals("voice", StringComparison.OrdinalIgnoreCase))
        {
            _activeSentences?.AddRange(Drain(flushAll: true));
            _voiceId = target;
            _explicitVoiceCuePending = true;
            return;
        }

        var kind = name.ToLowerInvariant() switch
        {
            "bgm" => ShowControlCueKind.Bgm,
            "sfx" => ShowControlCueKind.Sfx,
            "fx" => ShowControlCueKind.Fx,
            _ => (ShowControlCueKind?)null,
        };
        if (kind is not null)
        {
            _showControlBus?.TryPublish(new ShowControlCue(kind.Value, target));
        }
    }

    private sealed class TextFilter(Action<char> emitVisible, Action<string>? onClosedControlTag)
    {
        private const int MaxXmlTagChars = 64;

        private static readonly string[] InternalXmlTags =
        [
            "thinking_mode",
            "thinking",
            "think",
            "thought",
            "analysis",
            "reasoning",
            "internal",
            "system",
        ];

        private static readonly HashSet<string> PreambleStarterWords = new(StringComparer.OrdinalIgnoreCase)
        {
            "speaker", "respond", "reply", "thinking", "thought", "analysis", "reasoning",
            "user", "player", "assistant", "system", "prompt", "instruction", "context",
            "note", "plan", "draft", "task", "goal", "step", "remind", "address", "wait",
        };

        private enum PreambleState
        {
            Start,
            BufferingAscii,
            InEnglishPreamble,
            Done,
        }

        private readonly StringBuilder _controlTagBuffer = new(MaxTagContentChars + 2);
        private readonly StringBuilder _xmlTagBuffer = new(MaxXmlTagChars + 2);
        private readonly StringBuilder _preambleBuffer = new();
        private bool _inControlTag;
        private string? _xmlBlockTagName;
        private PreambleState _preambleState = PreambleState.Start;
        private int _multiLetterWordCount;
        private int _currentWordLen;
        private bool _firstWordDone;
        private bool _firstWordIsPreambleStarter;
        private bool _inQuote;
        private bool _afterBoundary;

        public void Feed(char ch)
        {
            if (_inControlTag)
            {
                if (ch == '〕')
                {
                    var tag = _controlTagBuffer.ToString();
                    _controlTagBuffer.Clear();
                    _inControlTag = false;
                    onClosedControlTag?.Invoke(tag);
                    return;
                }

                _controlTagBuffer.Append(ch);
                if (_controlTagBuffer.Length > MaxTagContentChars + 1)
                {
                    var overflow = _controlTagBuffer.ToString();
                    _controlTagBuffer.Clear();
                    _inControlTag = false;
                    foreach (var buffered in overflow)
                    {
                        FeedAfterTags(buffered);
                    }
                }

                return;
            }

            if (_xmlBlockTagName is not null)
            {
                FeedInXmlBlock(ch);
                return;
            }

            if (_xmlTagBuffer.Length > 0)
            {
                FeedInXmlTag(ch);
                return;
            }

            if (ch == '〔')
            {
                _controlTagBuffer.Append(ch);
                _inControlTag = true;
                return;
            }

            if (ch == '<')
            {
                _xmlTagBuffer.Append(ch);
                return;
            }

            FeedAfterTags(ch);
        }

        public void Flush(bool flushUnclosedXml)
        {
            _controlTagBuffer.Clear();
            _inControlTag = false;

            if (flushUnclosedXml && _xmlBlockTagName is null && _xmlTagBuffer.Length > 0)
            {
                FlushXmlTagBufferAsText();
            }
            else
            {
                _xmlTagBuffer.Clear();
            }

            _xmlBlockTagName = null;

            if (_preambleState == PreambleState.BufferingAscii && _preambleBuffer.Length > 0 && !_firstWordIsPreambleStarter)
            {
                for (var i = 0; i < _preambleBuffer.Length; i++)
                {
                    emitVisible(_preambleBuffer[i]);
                }

                _preambleBuffer.Clear();
                _preambleState = PreambleState.Done;
            }
        }

        private void FeedInXmlBlock(char ch)
        {
            if (ch == '<')
            {
                _xmlTagBuffer.Clear();
                _xmlTagBuffer.Append(ch);
                return;
            }

            if (_xmlTagBuffer.Length == 0)
            {
                return;
            }

            if (ch == '>')
            {
                if (_xmlTagBuffer.Length >= 2 && _xmlTagBuffer[1] == '/')
                {
                    var closeName = _xmlTagBuffer.ToString(2, _xmlTagBuffer.Length - 2).Trim();
                    if (closeName.Equals(_xmlBlockTagName, StringComparison.OrdinalIgnoreCase))
                    {
                        _xmlBlockTagName = null;
                    }
                }

                _xmlTagBuffer.Clear();
                return;
            }

            if (ch == '\n' || _xmlTagBuffer.Length > _xmlBlockTagName!.Length + 8)
            {
                _xmlTagBuffer.Clear();
                return;
            }

            _xmlTagBuffer.Append(ch);
        }

        private void FeedInXmlTag(char ch)
        {
            if (_xmlTagBuffer.Length == 1 && !char.IsAsciiLetter(ch) && ch != '/')
            {
                AbortXmlTag(ch);
                return;
            }

            if (ch == '>')
            {
                HandleClosedXmlTag();
                return;
            }

            if (!IsValidXmlTagChar(ch) || _xmlTagBuffer.Length >= MaxXmlTagChars)
            {
                AbortXmlTag(ch);
                return;
            }

            _xmlTagBuffer.Append(ch);
            if (!CouldBeKnownXmlTag(_xmlTagBuffer))
            {
                FlushXmlTagBufferAsText();
            }
        }

        private void AbortXmlTag(char ch)
        {
            FlushXmlTagBufferAsText();
            if (ch == '<')
            {
                _xmlTagBuffer.Append(ch);
            }
            else
            {
                FeedAfterTags(ch);
            }
        }

        private void FlushXmlTagBufferAsText()
        {
            var literal = _xmlTagBuffer.ToString();
            _xmlTagBuffer.Clear();
            foreach (var buffered in literal)
            {
                FeedAfterTags(buffered);
            }
        }

        private void HandleClosedXmlTag()
        {
            var raw = _xmlTagBuffer.ToString();
            var inner = raw[1..].Trim();
            _xmlTagBuffer.Clear();

            var isClosing = inner.StartsWith('/');
            if (isClosing)
            {
                inner = inner[1..].TrimStart();
            }

            var isSelfClosing = !isClosing && inner.EndsWith('/');
            if (isSelfClosing)
            {
                inner = inner[..^1].TrimEnd();
            }

            var nameEnd = 0;
            while (nameEnd < inner.Length && IsXmlNameChar(inner[nameEnd]))
            {
                nameEnd++;
            }

            var tagName = inner[..nameEnd];
            var rest = inner[nameEnd..].Trim();
            if (tagName.Equals("br", StringComparison.OrdinalIgnoreCase) && !isClosing && rest.Length == 0)
            {
                FeedAfterTags('\n');
                return;
            }

            if (IsInternalXmlTag(tagName) && (!isClosing || rest.Length == 0))
            {
                if (!isClosing && !isSelfClosing)
                {
                    _xmlBlockTagName = tagName;
                }

                return;
            }

            foreach (var buffered in raw)
            {
                FeedAfterTags(buffered);
            }

            FeedAfterTags('>');
        }

        private static bool IsXmlNameChar(char ch) => char.IsAsciiLetterOrDigit(ch) || ch is '_' or '-' or ':';

        private static bool IsValidXmlTagChar(char ch) => IsXmlNameChar(ch) || ch is '/' or ' ' or '\t' or '=' or '"' or '\'';

        private static bool IsInternalXmlTag(string tagName)
        {
            foreach (var known in InternalXmlTags)
            {
                if (tagName.Equals(known, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }

            return false;
        }

        private static bool CouldBeKnownXmlTag(StringBuilder buffer)
        {
            var i = 1;
            if (i < buffer.Length && buffer[i] == '/')
            {
                i++;
            }

            if (i == buffer.Length)
            {
                return true;
            }

            var nameStart = i;
            while (i < buffer.Length && IsXmlNameChar(buffer[i]))
            {
                i++;
            }

            var nameLen = i - nameStart;
            if (nameLen == 0)
            {
                return false;
            }

            var name = buffer.ToString(nameStart, nameLen);
            var nameComplete = i < buffer.Length;
            if (nameComplete)
            {
                return name.Equals("br", StringComparison.OrdinalIgnoreCase) || IsInternalXmlTag(name);
            }

            if ("br".StartsWith(name, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            foreach (var known in InternalXmlTags)
            {
                if (known.StartsWith(name, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }

            return false;
        }

        private void FeedAfterTags(char ch)
        {
            if (_preambleState == PreambleState.Done)
            {
                emitVisible(ch);
                return;
            }

            if (_preambleState == PreambleState.Start)
            {
                if (char.IsWhiteSpace(ch))
                {
                    return;
                }

                if (char.IsAsciiLetter(ch))
                {
                    _preambleState = PreambleState.BufferingAscii;
                    _preambleBuffer.Append(ch);
                    _currentWordLen = 1;
                    _multiLetterWordCount = 0;
                    _firstWordDone = false;
                    _firstWordIsPreambleStarter = false;
                    return;
                }

                _preambleState = PreambleState.Done;
                emitVisible(ch);
                return;
            }

            if (_preambleState == PreambleState.BufferingAscii)
            {
                if (ch > 127)
                {
                    for (var i = 0; i < _preambleBuffer.Length; i++)
                    {
                        emitVisible(_preambleBuffer[i]);
                    }

                    _preambleBuffer.Clear();
                    _preambleState = PreambleState.Done;
                    emitVisible(ch);
                    return;
                }

                _preambleBuffer.Append(ch);
                if (char.IsAsciiLetter(ch))
                {
                    _currentWordLen++;
                    if (_currentWordLen == 2)
                    {
                        _multiLetterWordCount++;
                    }

                    if (!_firstWordDone)
                    {
                        _firstWordIsPreambleStarter = PreambleStarterWords.Contains(_preambleBuffer.ToString());
                    }
                }
                else
                {
                    _currentWordLen = 0;
                    _firstWordDone = true;
                }

                var isSentenceBoundary = ch is '.' or '?' or '!' or ':' or ';' or '\n';
                if ((_firstWordIsPreambleStarter && isSentenceBoundary) ||
                    (_multiLetterWordCount >= 4 && isSentenceBoundary) ||
                    _multiLetterWordCount >= 6)
                {
                    _preambleState = PreambleState.InEnglishPreamble;
                    _preambleBuffer.Clear();
                    _afterBoundary = isSentenceBoundary;
                    _inQuote = false;
                }

                return;
            }

            if (ch == '"')
            {
                _inQuote = !_inQuote;
                _afterBoundary = false;
                return;
            }

            if (!_inQuote && _afterBoundary && IsBodyStart(ch))
            {
                _preambleState = PreambleState.Done;
                emitVisible(ch);
                return;
            }

            if (ch is '.' or '?' or '!' or ':' or ';' or '\n')
            {
                _afterBoundary = true;
            }
            else if (!char.IsWhiteSpace(ch))
            {
                _afterBoundary = false;
            }
        }

        private static bool IsBodyStart(char ch) =>
            (ch is >= '\u4E00' and <= '\u9FFF') ||
            char.IsAsciiDigit(ch) ||
            ch is '「' or '『' or '“' or '‘' or '《' or '〈' or '（' or '【';
    }

    private List<StreamingSentence> Drain(bool flushAll)
    {
        var sentences = new List<StreamingSentence>();
        while (_buffer.Length > 0)
        {
            var text = _buffer.ToString();
            var cut = FindSentenceBoundary(text, allowComma: !_firstSentenceEmitted, flushAll);
            if (cut < 0)
            {
                if (!flushAll)
                {
                    break;
                }

                var leadingWhitespace = text.Length - text.TrimStart().Length;
                var tail = text.Trim();
                _bufferStartOffset += text.Length;
                _buffer.Clear();
                if (tail.Length > 0)
                {
                    sentences.Add(new StreamingSentence(
                        tail,
                        _voiceId,
                        _bufferStartOffset - text.Length + leadingWhitespace,
                        ConsumeExplicitVoiceCue()));
                    _firstSentenceEmitted = true;
                }

                break;
            }

            var boundaryLength = cut + 1;
            var pieceText = text[..boundaryLength];
            var leading = pieceText.Length - pieceText.TrimStart().Length;
            var piece = pieceText.Trim();
            var startOffset = _bufferStartOffset + leading;
            _buffer.Remove(0, boundaryLength);
            _bufferStartOffset += boundaryLength;
            if (piece.Length > 0)
            {
                sentences.Add(new StreamingSentence(piece, _voiceId, startOffset, ConsumeExplicitVoiceCue()));
                _firstSentenceEmitted = true;
            }
        }

        return sentences;
    }

    private bool ConsumeExplicitVoiceCue()
    {
        var wasExplicit = _explicitVoiceCuePending;
        _explicitVoiceCuePending = false;
        return wasExplicit;
    }

    private int FindSentenceBoundary(string text, bool allowComma, bool flushAll)
    {
        var nonWhitespaceChars = 0;
        for (var i = 0; i < text.Length; i++)
        {
            var ch = text[i];
            if (!char.IsWhiteSpace(ch))
            {
                nonWhitespaceChars++;
            }

            if (ch is '。' or '！' or '？' or '；' or '!' or '?' or '\n')
            {
                return i;
            }

            if (ch == '.')
            {
                var prevDigit = i > 0 && char.IsDigit(text[i - 1]);
                var nextDigit = i + 1 < text.Length && char.IsDigit(text[i + 1]);
                // 数字后的末尾点可能是被 chunk 或标签隔开的十进制小数点。
                if (prevDigit && !flushAll && i + 1 == text.Length)
                {
                    return -1;
                }

                if (!prevDigit || !nextDigit)
                {
                    return i;
                }
            }

            if (allowComma && ch is '，' or ',')
            {
                if (ch == ',')
                {
                    var prevDigit = i > 0 && char.IsDigit(text[i - 1]);
                    var nextDigit = i + 1 < text.Length && char.IsDigit(text[i + 1]);
                    if (prevDigit && (nextDigit || (!flushAll && i + 1 == text.Length)))
                    {
                        continue;
                    }
                }

                // Auto-read releases the first spoken phrase sooner; preserve the text-only boundary.
                if (nonWhitespaceChars - 1 >= _firstPhraseMinChars)
                {
                    return i;
                }
            }
        }

        return -1;
    }
}
