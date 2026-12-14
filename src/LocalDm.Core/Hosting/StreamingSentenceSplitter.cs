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

    private enum TagState
    {
        Normal,
        InTag,
    }

    private readonly StringBuilder _buffer = new();
    private readonly StringBuilder _tagBuffer = new(MaxTagContentChars + 2);
    private readonly IShowControlBus? _showControlBus;
    private TagState _tagState = TagState.Normal;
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
    }

    public IReadOnlyList<string> Push(string delta) => PushSentences(delta).Select(sentence => sentence.Text).ToArray();

    public IReadOnlyList<StreamingSentence> PushSentences(string delta)
    {
        if (string.IsNullOrEmpty(delta))
        {
            return [];
        }

        var sentences = new List<StreamingSentence>();
        foreach (var ch in delta)
        {
            if (_tagState == TagState.Normal)
            {
                if (ch == '〔')
                {
                    _tagBuffer.Append(ch);
                    _tagState = TagState.InTag;
                }
                else
                {
                    AppendVisible(ch);
                }

                continue;
            }

            // 闭合符优先处理，因此恰好 96 个内部字符的标签仍可正常剥离。
            if (ch == '〕')
            {
                HandleClosedTag(sentences);
                continue;
            }

            _tagBuffer.Append(ch);
            if (_tagBuffer.Length > MaxTagContentChars + 1)
            {
                // 不重新解析已经扣留的字符；原样放行，随后继续识别新的标签。
                if (_buffer.Length == 0)
                {
                    _bufferStartOffset = _visibleOffset;
                }

                _buffer.Append(_tagBuffer);
                _visibleOffset += _tagBuffer.Length;
                _tagBuffer.Clear();
                _tagState = TagState.Normal;
            }
        }

        sentences.AddRange(Drain(flushAll: false));
        return sentences;
    }

    public IReadOnlyList<string> Flush() => FlushSentences().Select(sentence => sentence.Text).ToArray();

    public IReadOnlyList<StreamingSentence> FlushSentences()
    {
        // 流已结束，未达熔断上限的未闭合标签不参与朗读。
        _tagBuffer.Clear();
        _tagState = TagState.Normal;
        return Drain(flushAll: true);
    }

    /// <summary>从展示文本中剥离控制标签，保留与流式分句相同的 96 字符熔断边界。</summary>
    public static string StripControlTags(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return string.Empty;
        }

        var visible = new StringBuilder(text.Length);
        var tag = new StringBuilder(MaxTagContentChars + 2);
        var inTag = false;
        foreach (var ch in text)
        {
            if (!inTag)
            {
                if (ch == '〔')
                {
                    tag.Append(ch);
                    inTag = true;
                }
                else
                {
                    visible.Append(ch);
                }

                continue;
            }

            if (ch == '〕')
            {
                tag.Clear();
                inTag = false;
                continue;
            }

            tag.Append(ch);
            if (tag.Length > MaxTagContentChars + 1)
            {
                visible.Append(tag);
                tag.Clear();
                inTag = false;
            }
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

    private void HandleClosedTag(List<StreamingSentence> sentences)
    {
        var tag = _tagBuffer.ToString();
        _tagBuffer.Clear();
        _tagState = TagState.Normal;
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
            sentences.AddRange(Drain(flushAll: true));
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
