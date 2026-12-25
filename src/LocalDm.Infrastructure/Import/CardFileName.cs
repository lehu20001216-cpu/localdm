using System.Text.RegularExpressions;

namespace LocalDm.Infrastructure.Import;

/// <summary>文件名标出的是哪一面。</summary>
public enum CardSide
{
    /// <summary>没有标记：卡面。</summary>
    Plain,

    /// <summary>背 / back / b：卡背。</summary>
    Back,

    /// <summary>正 / front。</summary>
    Front,

    /// <summary>反：和「正」成对时哪面是卡面要猜、要人确认；单独配无标记文件时当卡背。</summary>
    Reverse,
}

/// <summary>从线索卡的文件名里认名字和正反面。</summary>
internal static partial class CardFileName
{
    /// <summary>
    /// 从文件名里读「名字主干 + 哪一面」。主干是去掉末尾正反标记后的文件名，正背面靠它配对，
    /// 所以「调查1」「随身物品1」不会撞，没编号的「人物卡正 / 人物卡反」也能配上。
    /// 只认「背 / 正 / 反 / back / front / b」这类通用字面，不认任何剧本专属别名。
    /// </summary>
    internal static (string Stem, CardSide Side) Parse(string path)
    {
        var name = Path.GetFileNameWithoutExtension(path).Trim();
        var marker = SideMarkerRegex().Match(name);
        if (marker.Success && marker.Index > 0)
        {
            var word = marker.Groups["word"].Value.ToLowerInvariant();
            var side = word switch
            {
                "正" or "正面" or "卡面" or "front" => CardSide.Front,
                "反" or "反面" => CardSide.Reverse,
                _ => CardSide.Back,
            };
            return (name[..marker.Index].TrimEnd(' ', '_', '-'), side);
        }

        // 「背」不在末尾（如「背3」）也算卡背：沿用以前的认法。
        return name.Contains('背', StringComparison.Ordinal)
            ? (name.Replace("背面", string.Empty, StringComparison.Ordinal).Replace("背", string.Empty, StringComparison.Ordinal), CardSide.Back)
            : (name, CardSide.Plain);
    }

    /// <summary>文件名末尾的正反标记：卡背 / 卡面 / 背面 / 背 / 正面 / 正 / 反面 / 反 / back / front / 分隔符后的 b，大小写不限。</summary>
    [GeneratedRegex(@"(?:[\s_\-]*(?<word>卡背面|卡背|背面|背|卡面|正面|正|反面|反|back|front)|[\s_\-]+(?<word>b))$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SideMarkerRegex();
}
