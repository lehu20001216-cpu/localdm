using System.Text;

namespace LocalDm.Core.Hosting;

/// <summary>
/// 流式增量按句切分器：先跨增量剥离任意位置的〔...〕控制标签，再将正文按标点切句。
/// 未闭合标签最多扣留 96 个内部字符，超限后按普通正文处理，避免阻塞朗读。
/// </summary>
public sealed class StreamingSentenceSplitter
{
    public const int FirstSentenceCommaMinChars = 12;
    private const int MaxTagContentChars = 96;

    private enum TagState
    {
        Normal,
        InTag,
    }

    private readonly StringBuilder _buffer = new();
    private readonly StringBuilder _tagBuffer = new(MaxTagContentChars + 2);
    private TagState _tagState = TagState.Normal;
    private bool _firstSentenceEmitted;

    public IReadOnlyList<string> Push(string delta)
    {
        if (string.IsNullOrEmpty(delta))
        {
            return [];
        }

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
                    _buffer.Append(ch);
                }

                continue;
            }

            // 闭合符优先处理，因此恰好 96 个内部字符的标签仍可正常剥离。
            if (ch == '〕')
            {
                _tagBuffer.Clear();
                _tagState = TagState.Normal;
                continue;
            }

            _tagBuffer.Append(ch);
            if (_tagBuffer.Length > MaxTagContentChars + 1)
            {
                // 不重新解析已经扣留的字符；原样放行，随后继续识别新的标签。
                _buffer.Append(_tagBuffer);
                _tagBuffer.Clear();
                _tagState = TagState.Normal;
            }
        }

        return Drain(flushAll: false);
    }

    public IReadOnlyList<string> Flush()
    {
        // 流已结束，未达熔断上限的未闭合标签不参与朗读。
        _tagBuffer.Clear();
        _tagState = TagState.Normal;
        return Drain(flushAll: true);
    }

    private List<string> Drain(bool flushAll)
    {
        var sentences = new List<string>();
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

                var tail = text.Trim();
                _buffer.Clear();
                if (tail.Length > 0)
                {
                    sentences.Add(tail);
                    _firstSentenceEmitted = true;
                }

                break;
            }

            var piece = text[..(cut + 1)].Trim();
            _buffer.Remove(0, cut + 1);
            if (piece.Length > 0)
            {
                sentences.Add(piece);
                _firstSentenceEmitted = true;
            }
        }

        return sentences;
    }

    private static int FindSentenceBoundary(string text, bool allowComma, bool flushAll)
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

                // 逗号本身不计入有效字数，累计至少 12 个非空白字符后再遇到逗号即切出首句。
                if (nonWhitespaceChars - 1 >= FirstSentenceCommaMinChars)
                {
                    return i;
                }
            }
        }

        return -1;
    }
}
