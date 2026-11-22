using System.Text;
using System.Text.RegularExpressions;

namespace LocalDm.Core.Text;

public enum MarkdownSpanKind
{
    Plain = 0,
    Bold = 1,
    Italic = 2,
    BoldItalic = 3,
    Code = 4,
}

public sealed record MarkdownSpan(string Text, MarkdownSpanKind Kind);

/// <summary>
/// 轻量行内 Markdown 解析器：
/// 在保留算式符号（如 <c>2 * 3 = 6</c>）和下划线标识（如 <c>card_view_state</c>）的前提下，
/// 解析标题、列表、引用、链接、行内代码与加粗/斜体标记，供桌面排版与语音朗读清洗共用。
/// </summary>
public static class MarkdownText
{
    private static readonly Regex FenceLine = new(@"^\s*(```|~~~)", RegexOptions.Compiled);
    private static readonly Regex HorizontalRule = new(@"^\s*(?:[-*_]\s*){3,}$", RegexOptions.Compiled);
    private static readonly Regex TableSeparator = new(@"^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$", RegexOptions.Compiled);
    private static readonly Regex QuotePrefix = new(@"^\s{0,3}(?:>[ \t]?)+", RegexOptions.Compiled);
    private static readonly Regex HeadingPrefix = new(@"^\s{0,3}#{1,6}[ \t]+", RegexOptions.Compiled);
    private static readonly Regex BulletPrefix = new(@"^\s*[-*+][ \t]+", RegexOptions.Compiled);
    private static readonly Regex MultiHorizontalSpace = new(@"[ \t]{2,}", RegexOptions.Compiled);
    private static readonly Regex ExcessBlankLines = new(@"\n{3,}", RegexOptions.Compiled);

    public static IReadOnlyList<MarkdownSpan> ParseSpans(string? input, bool spoken = false)
    {
        if (string.IsNullOrEmpty(input))
        {
            return [];
        }

        var normalized = input.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');
        var rawLines = normalized.Split('\n');
        var spans = new List<MarkdownSpan>();
        var inFence = false;
        var hasEmittedLine = false;

        foreach (var rawLine in rawLines)
        {
            var trimmed = rawLine.Trim();
            if (FenceLine.IsMatch(rawLine))
            {
                inFence = !inFence;
                continue;
            }

            if (inFence)
            {
                if (hasEmittedLine)
                {
                    AppendSpan(spans, "\n", MarkdownSpanKind.Plain);
                }

                AppendSpan(spans, rawLine.TrimEnd(), MarkdownSpanKind.Code);
                hasEmittedLine = true;
                continue;
            }

            if (trimmed.Length == 0)
            {
                if (hasEmittedLine)
                {
                    AppendSpan(spans, "\n", MarkdownSpanKind.Plain);
                }

                continue;
            }

            if (HorizontalRule.IsMatch(rawLine) || TableSeparator.IsMatch(rawLine))
            {
                continue;
            }

            var line = QuotePrefix.Replace(rawLine, string.Empty);
            var isHeading = false;
            if (HeadingPrefix.IsMatch(line))
            {
                isHeading = true;
                line = HeadingPrefix.Replace(line, string.Empty, 1);
            }
            else if (BulletPrefix.IsMatch(line))
            {
                line = BulletPrefix.Replace(line, spoken ? string.Empty : "• ", 1);
            }

            if (spoken && line.Trim() is { Length: >= 2 } t && t.StartsWith('|') && t.EndsWith('|'))
            {
                var cells = t.Trim('|')
                    .Split('|')
                    .Select(c => c.Trim())
                    .Where(c => c.Length > 0);
                line = string.Join("，", cells);
            }

            if (hasEmittedLine)
            {
                AppendSpan(spans, "\n", MarkdownSpanKind.Plain);
            }

            ParseInline(line.TrimEnd(), bold: !spoken && isHeading, italic: false, spans);
            hasEmittedLine = true;
        }

        return spans;
    }

    public static string ToPlainText(string? input)
    {
        if (string.IsNullOrWhiteSpace(input))
        {
            return string.Empty;
        }

        var builder = new StringBuilder();
        foreach (var span in ParseSpans(input, spoken: true))
        {
            builder.Append(span.Text);
        }

        var compact = MultiHorizontalSpace.Replace(builder.ToString(), " ");
        compact = ExcessBlankLines.Replace(compact, "\n\n");
        return compact.Trim();
    }

    private static void ParseInline(string text, bool bold, bool italic, List<MarkdownSpan> output)
    {
        var i = 0;
        var plainStart = 0;

        void FlushPlain(int end)
        {
            if (end > plainStart)
            {
                AppendSpan(output, text[plainStart..end], SpanKind(bold, italic));
            }
        }

        while (i < text.Length)
        {
            // 反斜杠转义 Markdown 标点
            if (text[i] == '\\' && i + 1 < text.Length && IsEscapablePunctuation(text[i + 1]))
            {
                FlushPlain(i);
                AppendSpan(output, text[i + 1].ToString(), SpanKind(bold, italic));
                i += 2;
                plainStart = i;
                continue;
            }

            // 行内代码 `code` 或 ``code``
            if (text[i] == '`')
            {
                var tickLen = CountRepeated(text, i, '`');
                var close = FindClosingBackticks(text, i + tickLen, tickLen);
                if (close >= 0)
                {
                    FlushPlain(i);
                    var code = text[(i + tickLen)..close].Trim();
                    if (code.Length > 0)
                    {
                        AppendSpan(output, code, MarkdownSpanKind.Code);
                    }

                    i = close + tickLen;
                    plainStart = i;
                    continue;
                }
            }

            // 图片/链接 ![alt](url) 或 [label](url)
            if ((text[i] == '[' || (text[i] == '!' && i + 1 < text.Length && text[i + 1] == '['))
                && TryReadLink(text, i, out var label, out var nextIndex))
            {
                FlushPlain(i);
                ParseInline(label, bold, italic, output);
                i = nextIndex;
                plainStart = i;
                continue;
            }

            // 删除线 ~~text~~
            if (text[i] == '~'
                && i + 3 < text.Length
                && text[i + 1] == '~'
                && !char.IsWhiteSpace(text[i + 2]))
            {
                var close = FindClosingDelimiter(text, i + 2, "~", 2, requireWordBoundary: false);
                if (close > i + 2)
                {
                    FlushPlain(i);
                    ParseInline(text[(i + 2)..close], bold, italic, output);
                    i = close + 2;
                    plainStart = i;
                    continue;
                }
            }

            // 强调标记 ***, **, *, ___, __, _
            if (text[i] is '*' or '_')
            {
                var markerChar = text[i];
                var runLen = Math.Min(3, CountRepeated(text, i, markerChar));
                if (TryMatchEmphasis(text, i, markerChar, runLen, out var len, out var close))
                {
                    FlushPlain(i);
                    var nextBold = bold || len >= 2;
                    var nextItalic = italic || len is 1 or 3;
                    ParseInline(text[(i + len)..close], nextBold, nextItalic, output);
                    i = close + len;
                    plainStart = i;
                    continue;
                }

                // 连续相同分隔符（如 "2 ** 3"）整体当普通文本跳过，防止拆成单个 '*'。
                i += CountRepeated(text, i, markerChar);
                continue;
            }

            i++;
        }

        FlushPlain(text.Length);
    }

    private static bool TryMatchEmphasis(string text, int start, char marker, int maxLen, out int matchedLen, out int closeIndex)
    {
        var isUnderscore = marker == '_';
        if (isUnderscore && start > 0 && IsAsciiAlphaNum(text[start - 1]))
        {
            matchedLen = 0;
            closeIndex = -1;
            return false;
        }

        for (var len = maxLen; len >= 1; len--)
        {
            if (start + len >= text.Length || char.IsWhiteSpace(text[start + len]))
            {
                continue;
            }

            var close = FindClosingDelimiter(text, start + len, marker.ToString(), len, isUnderscore);
            if (close > start + len)
            {
                matchedLen = len;
                closeIndex = close;
                return true;
            }
        }

        matchedLen = 0;
        closeIndex = -1;
        return false;
    }

    private static int FindClosingDelimiter(string text, int searchFrom, string markerChar, int len, bool requireWordBoundary)
    {
        var marker = markerChar[0];
        var index = searchFrom;
        while (index <= text.Length - len)
        {
            var found = text.IndexOf(marker, index);
            if (found < 0 || found > text.Length - len)
            {
                return -1;
            }

            var run = CountRepeated(text, found, marker);
            var previousIsValid = found > searchFrom && !char.IsWhiteSpace(text[found - 1]) && text[found - 1] != '\\';
            var afterIndex = found + len;
            var afterBoundaryValid = !requireWordBoundary
                || afterIndex >= text.Length
                || !IsAsciiAlphaNum(text[afterIndex]);

            if (run >= len && previousIsValid && afterBoundaryValid)
            {
                return found;
            }

            index = found + Math.Max(1, run);
        }

        return -1;
    }

    private static int FindClosingBackticks(string text, int searchFrom, int len)
    {
        var index = searchFrom;
        while (index <= text.Length - len)
        {
            var found = text.IndexOf('`', index);
            if (found < 0)
            {
                return -1;
            }

            var run = CountRepeated(text, found, '`');
            if (run == len)
            {
                return found;
            }

            index = found + run;
        }

        return -1;
    }

    private static bool TryReadLink(string text, int start, out string label, out int nextIndex)
    {
        label = string.Empty;
        nextIndex = start;

        var bracketOpen = text[start] == '!' ? start + 1 : start;
        var bracketClose = text.IndexOf(']', bracketOpen + 1);
        if (bracketClose <= bracketOpen + 1 || bracketClose + 1 >= text.Length || text[bracketClose + 1] != '(')
        {
            return false;
        }

        var parenOpen = bracketClose + 1;
        var depth = 0;
        for (var j = parenOpen; j < text.Length; j++)
        {
            var ch = text[j];
            if (char.IsWhiteSpace(ch) && depth <= 1)
            {
                break;
            }

            if (ch == '(')
            {
                depth++;
            }
            else if (ch == ')')
            {
                depth--;
                if (depth == 0)
                {
                    label = text[(bracketOpen + 1)..bracketClose];
                    nextIndex = j + 1;
                    return true;
                }
            }
        }

        return false;
    }

    private static int CountRepeated(string text, int start, char ch)
    {
        var count = 0;
        while (start + count < text.Length && text[start + count] == ch)
        {
            count++;
        }

        return count;
    }

    private static MarkdownSpanKind SpanKind(bool bold, bool italic) => (bold, italic) switch
    {
        (true, true) => MarkdownSpanKind.BoldItalic,
        (true, false) => MarkdownSpanKind.Bold,
        (false, true) => MarkdownSpanKind.Italic,
        _ => MarkdownSpanKind.Plain,
    };

    private static void AppendSpan(List<MarkdownSpan> spans, string text, MarkdownSpanKind kind)
    {
        if (text.Length == 0)
        {
            return;
        }

        if (spans.Count > 0 && spans[^1].Kind == kind)
        {
            spans[^1] = spans[^1] with { Text = spans[^1].Text + text };
            return;
        }

        spans.Add(new MarkdownSpan(text, kind));
    }

    private static bool IsAsciiAlphaNum(char ch) =>
        (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');

    private static bool IsEscapablePunctuation(char ch) =>
        ch is '\\' or '*' or '_' or '`' or '~' or '[' or ']';
}
