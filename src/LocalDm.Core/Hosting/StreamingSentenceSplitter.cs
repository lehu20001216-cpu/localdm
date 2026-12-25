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
        // 流已结束，未达熔断上限的未闭合〔...〕控制标签不参与朗读；其余扣留正文全部放出。
        var sentences = new List<StreamingSentence>();
        _activeSentences = sentences;
        try
        {
            _filter.Flush(final: true);
        }
        finally
        {
            _activeSentences = null;
        }

        sentences.AddRange(Drain(flushAll: true));
        return sentences;
    }

    /// <summary>从展示文本中剥离控制标签、内部思考标签、普通合法标签与英文思考前言。预览时 final=false 扣留未定内容；最终上屏传 final=true 与 FlushSentences 保持一致。</summary>
    public static string StripControlTags(string? text, bool final = false)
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

        if (final)
        {
            filter.Flush(final: true);
        }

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
        private const int MaxXmlTagChars = 256;

        private static readonly string[] ThinkingXmlTags =
        [
            "think",
            "thinking",
            "thinking_mode",
            "analysis",
            "reasoning",
        ];

        private enum PreambleState
        {
            Start,
            BufferingLeadingEnglish,
            Done,
        }

        private readonly StringBuilder _controlTagBuffer = new(MaxTagContentChars + 2);
        private readonly StringBuilder _xmlTagBuffer = new(MaxXmlTagChars + 2);
        private readonly StringBuilder _thinkingContentBuffer = new();
        private readonly StringBuilder _preambleBuffer = new();
        private bool _inControlTag;
        private string? _thinkingTagName;
        private PreambleState _preambleState = PreambleState.Start;
        private bool _inQuote;
        private bool _hasSentenceBoundary;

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

            if (_thinkingTagName is not null)
            {
                FeedInThinkingBlock(ch);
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

        public void Flush(bool final)
        {
            _controlTagBuffer.Clear();
            _inControlTag = false;

            if (!final)
            {
                return;
            }

            // 规则 3：思考标签没闭合时，回复结束时去掉标签，内容放出来。
            while (_thinkingTagName is not null)
            {
                if (_xmlTagBuffer.Length > 0)
                {
                    _thinkingContentBuffer.Append(_xmlTagBuffer);
                    _xmlTagBuffer.Clear();
                }

                var held = _thinkingContentBuffer.ToString();
                _thinkingContentBuffer.Clear();
                _thinkingTagName = null;

                foreach (var buffered in held)
                {
                    Feed(buffered);
                }

                // 再次清空可能因嵌套未闭合控制标签而残留的缓冲区
                _controlTagBuffer.Clear();
                _inControlTag = false;
            }

            // 规则 2 & 4：未闭合的 <... 不是合法标签，回复结束时原样放出。
            if (_xmlTagBuffer.Length > 0)
            {
                FlushXmlTagBufferAsText();
            }

            // 规则 2：回复结束时还扣着的开头英文（包括纯英文回复、未配对引号等），全部原样放出来。
            if (_preambleState == PreambleState.BufferingLeadingEnglish && _preambleBuffer.Length > 0)
            {
                for (var i = 0; i < _preambleBuffer.Length; i++)
                {
                    emitVisible(_preambleBuffer[i]);
                }

                _preambleBuffer.Clear();
                _preambleState = PreambleState.Done;
            }
        }

        private void FeedInThinkingBlock(char ch)
        {
            if (ch == '<')
            {
                if (_xmlTagBuffer.Length > 0)
                {
                    _thinkingContentBuffer.Append(_xmlTagBuffer);
                    _xmlTagBuffer.Clear();
                }

                _xmlTagBuffer.Append(ch);
                return;
            }

            if (_xmlTagBuffer.Length == 0)
            {
                _thinkingContentBuffer.Append(ch);
                return;
            }

            if (ch == '>')
            {
                if (_xmlTagBuffer.Length >= 2 && _xmlTagBuffer[1] == '/')
                {
                    var closeName = _xmlTagBuffer.ToString(2, _xmlTagBuffer.Length - 2).Trim();
                    if (closeName.Equals(_thinkingTagName, StringComparison.OrdinalIgnoreCase))
                    {
                        _xmlTagBuffer.Clear();
                        _thinkingContentBuffer.Clear();
                        _thinkingTagName = null;
                        return;
                    }
                }

                _thinkingContentBuffer.Append(_xmlTagBuffer);
                _thinkingContentBuffer.Append(ch);
                _xmlTagBuffer.Clear();
                return;
            }

            if (ch == '\n' || ch == '\r' || _xmlTagBuffer.Length > _thinkingTagName!.Length + 16)
            {
                _thinkingContentBuffer.Append(_xmlTagBuffer);
                _thinkingContentBuffer.Append(ch);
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

            if (ch == '<' || ch == '\n' || ch == '\r' || ch < 0x20 || ch > 0x7E || _xmlTagBuffer.Length >= MaxXmlTagChars)
            {
                AbortXmlTag(ch);
                return;
            }

            _xmlTagBuffer.Append(ch);
        }

        private void AbortXmlTag(char ch)
        {
            FlushXmlTagBufferAsText();
            Feed(ch);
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
            if (TryParseValidXmlTag(_xmlTagBuffer, out var tagName, out var isClosing, out var isSelfClosing))
            {
                _xmlTagBuffer.Clear();

                if (tagName.Equals("br", StringComparison.OrdinalIgnoreCase))
                {
                    if (!isClosing)
                    {
                        FeedAfterTags('\n');
                    }

                    return;
                }

                if (IsThinkingXmlTag(tagName) && !isClosing && !isSelfClosing)
                {
                    _thinkingTagName = tagName;
                    _thinkingContentBuffer.Clear();
                }

                // 其他合法标签只去掉标签本身，内容留下。
                return;
            }

            // 规则 4：非法标签原样保留。
            FlushXmlTagBufferAsText();
            FeedAfterTags('>');
        }

        private static bool TryParseValidXmlTag(StringBuilder buffer, out string tagName, out bool isClosing, out bool isSelfClosing)
        {
            tagName = string.Empty;
            isClosing = false;
            isSelfClosing = false;

            var len = buffer.Length;
            var i = 1; // skip '<'
            if (i < len && buffer[i] == '/')
            {
                isClosing = true;
                i++;
            }

            if (i >= len || !char.IsAsciiLetter(buffer[i]))
            {
                return false;
            }

            var nameStart = i;
            while (i < len && IsXmlNameChar(buffer[i]))
            {
                i++;
            }

            tagName = buffer.ToString(nameStart, i - nameStart);
            if (i == len)
            {
                return true;
            }

            if (isClosing)
            {
                while (i < len)
                {
                    if (buffer[i] is not (' ' or '\t'))
                    {
                        return false;
                    }

                    i++;
                }

                return true;
            }

            var end = len;
            while (end > i && buffer[end - 1] is ' ' or '\t')
            {
                end--;
            }

            if (end > i && buffer[end - 1] == '/')
            {
                isSelfClosing = true;
                end--;
            }

            if (i == end)
            {
                return true;
            }

            if (buffer[i] is not (' ' or '\t'))
            {
                return false;
            }

            while (i < end)
            {
                while (i < end && buffer[i] is ' ' or '\t')
                {
                    i++;
                }

                if (i >= end)
                {
                    break;
                }

                // 属性名必须以 ASCII 字母、_ 或 : 开头
                if (!char.IsAsciiLetter(buffer[i]) && buffer[i] is not ('_' or ':'))
                {
                    return false;
                }

                i++;
                while (i < end && (IsXmlNameChar(buffer[i]) || buffer[i] == '.'))
                {
                    i++;
                }

                while (i < end && buffer[i] is ' ' or '\t')
                {
                    i++;
                }

                if (i < end && buffer[i] == '=')
                {
                    i++;
                    while (i < end && buffer[i] is ' ' or '\t')
                    {
                        i++;
                    }

                    if (i >= end)
                    {
                        return false;
                    }

                    if (buffer[i] is '"' or '\'')
                    {
                        var quote = buffer[i++];
                        while (i < end && buffer[i] != quote)
                        {
                            i++;
                        }

                        if (i >= end)
                        {
                            return false;
                        }

                        i++;
                    }
                    else
                    {
                        var valueStart = i;
                        while (i < end && buffer[i] is not (' ' or '\t'))
                        {
                            if (buffer[i] is '=' or '"' or '\'' or '`')
                            {
                                return false;
                            }

                            i++;
                        }

                        if (i == valueStart)
                        {
                            return false;
                        }
                    }
                }

                if (i < end && buffer[i] is not (' ' or '\t'))
                {
                    return false;
                }
            }

            return true;
        }

        private static bool IsXmlNameChar(char ch) => char.IsAsciiLetterOrDigit(ch) || ch is '_' or '-' or ':';

        private static bool IsThinkingXmlTag(string tagName)
        {
            foreach (var known in ThinkingXmlTags)
            {
                if (tagName.Equals(known, StringComparison.OrdinalIgnoreCase))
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
                    _preambleState = PreambleState.BufferingLeadingEnglish;
                    _preambleBuffer.Append(ch);
                    _inQuote = false;
                    _hasSentenceBoundary = false;
                    return;
                }

                _preambleState = PreambleState.Done;
                emitVisible(ch);
                return;
            }

            // 规则 1：开头的英文先扣着；遇到引号外第一个中文时，前面有英文句末标点（.?!:; 或换行）才丢掉，否则原样放出。
            if (ch == '"')
            {
                _inQuote = !_inQuote;
                _preambleBuffer.Append(ch);
                return;
            }

            if (!_inQuote && IsCjk(ch))
            {
                if (!_hasSentenceBoundary)
                {
                    for (var i = 0; i < _preambleBuffer.Length; i++)
                    {
                        emitVisible(_preambleBuffer[i]);
                    }
                }

                _preambleBuffer.Clear();
                _preambleState = PreambleState.Done;
                emitVisible(ch);
                return;
            }

            _preambleBuffer.Append(ch);
            if (!_inQuote && ch is '.' or '?' or '!' or ':' or ';' or '\n')
            {
                _hasSentenceBoundary = true;
            }
        }

        private static bool IsCjk(char ch) => ch is >= '\u4E00' and <= '\u9FFF';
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
