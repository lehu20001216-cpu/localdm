using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using LocalDm.Core.Text;

namespace LocalDm.Infrastructure.Voice;

/// <summary>朗读前把对话里的 Markdown 标记清洗成纯口语文字，并规整时间/序数/编号等易错读法，不改动界面展示和聊天存档原串。</summary>
public static partial class TtsSpokenText
{
    private static readonly char[] ChineseDigits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

    // 时间：如 3:00、09:05、14:30、23：59
    [GeneratedRegex(@"(?<![\dA-Za-z_.:：])([01]?\d|2[0-3])[:：]([0-5]\d)(?![\dA-Za-z_.:：])")]
    private static partial Regex TimeRegex();

    // 时间范围：如 3点整-5点整、14点30分~15点整
    [GeneratedRegex(@"(\d+点(?:整|零?\d+分)?)\s*[-—～~]\s*(\d+点(?:整|零?\d+分)?)")]
    private static partial Regex TimeRangeRegex();

    // 第N幕/轮/页等序数词：如 第2幕、第10页、第1轮
    [GeneratedRegex(@"第\s*(\d{1,3})\s*(幕|章|回|轮|步|阶段|页|张|条|位|天|晚|夜|次|组|号|名|个|份|件|处)")]
    private static partial Regex OrdinalRegex();

    // 年份：19xx / 20xx 年
    [GeneratedRegex(@"(?<!\d)((?:19|20)\d{2})年")]
    private static partial Regex YearRegex();

    // 字母编号：单字母+数字（K16、M1、A03），带连字符编号（A-03、NO-12），或双大写字母+2位以上数字（AB12）
    [GeneratedRegex(@"(?<![A-Za-z0-9_])(?:([A-Za-z])-?(\d{1,4})|([A-Za-z]{2,3})-(\d{1,4})|([A-Z]{2})(\d{2,4}))(?![A-Za-z0-9_])")]
    private static partial Regex AlphaNumericCodeRegex();

    // 数字区间：3~5分钟、10～20%
    [GeneratedRegex(@"(\d+(?:\.\d+)?)\s*[~～]\s*(\d+(?:\.\d+)?)")]
    private static partial Regex NumericRangeRegex();

    // 在 Markdown、时间及编号转换之前删除原始控制标签，保留指定的长度边界。
    [GeneratedRegex(@"〔(?:提议：|展示线索：|引用：|cue:)[^〕]{0,120}〕")]
    private static partial Regex ControlTagRegex();

    public static string Normalize(string? text)
    {
        var withoutControlTags = ControlTagRegex().Replace(text ?? string.Empty, string.Empty);
        var plain = MarkdownText.ToPlainText(withoutControlTags);
        if (string.IsNullOrEmpty(plain))
        {
            return string.Empty;
        }

        // 1. 时间：3:00 -> 3点整，9:05 -> 9点零5分，14:30 -> 14点30分
        var normalized = TimeRegex().Replace(plain, static match =>
        {
            var hour = int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture);
            var minute = int.Parse(match.Groups[2].Value, CultureInfo.InvariantCulture);
            if (minute == 0)
            {
                return $"{hour}点整";
            }

            return minute < 10
                ? $"{hour}点零{minute}分"
                : $"{hour}点{minute}分";
        });

        // 2. 时间段：3点整-5点整 -> 3点整到5点整
        normalized = TimeRangeRegex().Replace(normalized, "$1到$2");

        // 3. 年份：2026年 -> 二零二六年
        normalized = YearRegex().Replace(normalized, static match =>
            DigitsToChineseChars(match.Groups[1].Value) + "年");

        // 4. 序数：第2幕 -> 第二幕
        normalized = OrdinalRegex().Replace(normalized, static match =>
        {
            var n = int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture);
            return $"第{IntToChinese(n)}{match.Groups[2].Value}";
        });

        // 5. 数字范围：3~5 -> 3到5
        normalized = NumericRangeRegex().Replace(normalized, "$1到$2");

        // 6. 字母+数字编号：K16 -> K 16，A-03 -> A 零三
        normalized = AlphaNumericCodeRegex().Replace(normalized, static match =>
        {
            var letters = match.Groups[1].Success ? match.Groups[1].Value
                : match.Groups[3].Success ? match.Groups[3].Value
                : match.Groups[5].Value;
            var digits = match.Groups[2].Success ? match.Groups[2].Value
                : match.Groups[4].Success ? match.Groups[4].Value
                : match.Groups[6].Value;

            // 前导零编号（如 A03、007）逐位汉字防吞零；普通编号加空格拆读（如 K16 -> K 16）
            var spokenDigits = digits.Length > 1 && digits[0] == '0'
                ? DigitsToChineseChars(digits)
                : digits;
            return $"{letters} {spokenDigits}";
        });

        return normalized;
    }

    private static string DigitsToChineseChars(string digits)
    {
        var sb = new StringBuilder(digits.Length);
        foreach (var ch in digits)
        {
            sb.Append(ch is >= '0' and <= '9' ? ChineseDigits[ch - '0'] : ch);
        }

        return sb.ToString();
    }

    private static string IntToChinese(int number)
    {
        if (number <= 0)
        {
            return "零";
        }

        if (number < 10)
        {
            return ChineseDigits[number].ToString();
        }

        if (number < 20)
        {
            return number == 10 ? "十" : "十" + ChineseDigits[number % 10];
        }

        if (number < 100)
        {
            var tens = number / 10;
            var ones = number % 10;
            return ones == 0 ? $"{ChineseDigits[tens]}十" : $"{ChineseDigits[tens]}十{ChineseDigits[ones]}";
        }

        if (number < 1000)
        {
            var hundreds = number / 100;
            var rest = number % 100;
            if (rest == 0)
            {
                return $"{ChineseDigits[hundreds]}百";
            }

            if (rest < 10)
            {
                return $"{ChineseDigits[hundreds]}百零{ChineseDigits[rest]}";
            }

            var tens = rest / 10;
            var ones = rest % 10;
            var mid = ones == 0 ? $"{ChineseDigits[tens]}十" : $"{ChineseDigits[tens]}十{ChineseDigits[ones]}";
            return $"{ChineseDigits[hundreds]}百{mid}";
        }

        return number.ToString(CultureInfo.InvariantCulture);
    }
}
