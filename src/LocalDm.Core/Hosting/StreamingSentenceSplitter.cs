using System.Text;

namespace LocalDm.Core.Hosting;

/// <summary>
/// 流式增量按句切分器：
/// 1) 句末标点（。！？；以及非数字小数点 ./!/? 和换行）即切出一句交给 TTS 预合成；
/// 2) 若开头出现以「〔」起始的提议/状态标签行（如「〔提议：进入下一环节〕\n」），
///    必须扣留到换行或结束再剥离或放行，绝不让标签前缀被提前朗读。
/// </summary>
public sealed class StreamingSentenceSplitter
{
    private readonly StringBuilder _buffer = new();
    private bool _leadingTagPending = true;

    public IReadOnlyList<string> Push(string delta)
    {
        if (string.IsNullOrEmpty(delta))
        {
            return [];
        }

        _buffer.Append(delta);
        return Drain(flushAll: false);
    }

    public IReadOnlyList<string> Flush() => Drain(flushAll: true);

    private List<string> Drain(bool flushAll)
    {
        var sentences = new List<string>();
        while (_buffer.Length > 0)
        {
            if (_leadingTagPending)
            {
                var current = _buffer.ToString();
                var trimmedStart = current.TrimStart();
                if (trimmedStart.Length == 0)
                {
                    if (!flushAll)
                    {
                        break;
                    }

                    _buffer.Clear();
                    break;
                }

                if (trimmedStart[0] == '〔')
                {
                    var newlineIndex = current.IndexOf('\n');
                    if (newlineIndex < 0)
                    {
                        if (!flushAll)
                        {
                            // 仍在接收首行标签，扣留不吐句
                            break;
                        }

                        // 整段只有标签行，不朗读
                        _buffer.Clear();
                        break;
                    }

                    // 剥离首行标签后继续解析正文
                    _buffer.Remove(0, newlineIndex + 1);
                    _leadingTagPending = false;
                    continue;
                }

                _leadingTagPending = false;
            }

            var text = _buffer.ToString();
            var cut = FindSentenceBoundary(text);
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
                }

                break;
            }

            var piece = text[..(cut + 1)].Trim();
            _buffer.Remove(0, cut + 1);
            if (piece.Length > 0)
            {
                sentences.Add(piece);
            }
        }

        return sentences;
    }

    private static int FindSentenceBoundary(string text)
    {
        for (var i = 0; i < text.Length; i++)
        {
            var ch = text[i];
            if (ch is '。' or '！' or '？' or '；' or '!' or '?' or '\n')
            {
                return i;
            }

            if (ch == '.')
            {
                var prevDigit = i > 0 && char.IsDigit(text[i - 1]);
                var nextDigit = i + 1 < text.Length && char.IsDigit(text[i + 1]);
                if (!prevDigit || !nextDigit)
                {
                    return i;
                }
            }
        }

        return -1;
    }
}
