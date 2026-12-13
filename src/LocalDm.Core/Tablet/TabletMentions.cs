using System.Text.RegularExpressions;

namespace LocalDm.Core.Tablet;

/// <summary>
/// 平板群聊中的 @主持人 识别与剥离。
/// </summary>
public static partial class TabletMentions
{
    public const string HostName = "主持人";

    /// <summary>文本中是否包含 @主持人（支持全角 ＠）。</summary>
    public static bool AddressesHost(string? text) =>
        !string.IsNullOrEmpty(text) && HostMentionRegex().IsMatch(text);

    /// <summary>剥离文本中的 @主持人 / ＠主持人，并清理多余水平空白。</summary>
    public static string StripHost(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return string.Empty;
        }

        var stripped = HostMentionWithSpacesRegex().Replace(text, match =>
        {
            var leading = match.Groups["lead"].Length > 0;
            var trailing = match.Groups["trail"].Length > 0;
            return leading && trailing ? " " : string.Empty;
        });

        return stripped.Trim();
    }

    [GeneratedRegex(@"[@＠]主持人", RegexOptions.CultureInvariant)]
    private static partial Regex HostMentionRegex();

    [GeneratedRegex(@"(?<lead>[ \t]*)[@＠]主持人(?<trail>[ \t]*)", RegexOptions.CultureInvariant)]
    private static partial Regex HostMentionWithSpacesRegex();
}
