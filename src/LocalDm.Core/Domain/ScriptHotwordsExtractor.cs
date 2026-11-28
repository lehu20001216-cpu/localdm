using System.Text.RegularExpressions;

namespace LocalDm.Core.Domain;

/// <summary>
/// 从任意冻结剧本包里提取公开角色名与场景/线索地点名作为 ASR 热词。
/// 通用逻辑：不针对任何剧本写死规则，也不读取 TruthSection 或角色私人正文。
/// </summary>
public static partial class ScriptHotwordsExtractor
{
    private const int MaxHotwords = 40;

    private static readonly HashSet<string> StopWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "线索", "道具", "记忆", "角色", "公共", "真相", "结局", "调查", "搜证",
        "第一轮", "第二轮", "第三轮", "开场", "投票", "复盘", "主持人", "玩家",
        "待命名", "未知", "其他", "全部"
    };

    [GeneratedRegex(@"[\s\-_#()（）\[\]【】""'‘’“”《》:：,，.。!！?？/\\]+")]
    private static partial Regex SeparatorRegex();

    [GeneratedRegex(@"^\d+$")]
    private static partial Regex DigitsOnlyRegex();

    public static IReadOnlyList<string> Extract(ScriptPackage? package)
    {
        if (package is null)
        {
            return [];
        }

        var result = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void TryAddRaw(string? raw, bool splitTokens)
        {
            if (string.IsNullOrWhiteSpace(raw) || result.Count >= MaxHotwords)
            {
                return;
            }

            if (!splitTokens)
            {
                AddNormalized(raw);
                return;
            }

            foreach (var part in SeparatorRegex().Split(raw))
            {
                if (result.Count >= MaxHotwords)
                {
                    break;
                }
                AddNormalized(part);
            }
        }

        void AddNormalized(string token)
        {
            var trimmed = token.Trim();
            if (trimmed.Length < 2 || trimmed.Length > 16)
            {
                return;
            }

            if (DigitsOnlyRegex().IsMatch(trimmed) || StopWords.Contains(trimmed))
            {
                return;
            }

            if (seen.Add(trimmed))
            {
                result.Add(trimmed);
            }
        }

        // 1. 角色名（最高优先级）
        foreach (var role in package.Roles)
        {
            TryAddRaw(role.RoleId, splitTokens: true);
        }

        if (package.Tablet?.PublicRoleIntroductions is { } intros)
        {
            foreach (var roleId in intros.Keys)
            {
                TryAddRaw(roleId, splitTokens: true);
            }
        }

        // 2. 剧本材料与分组/地点名称
        foreach (var material in package.Materials)
        {
            TryAddRaw(material.Label, splitTokens: true);
        }

        if (package.Tablet is { } tablet)
        {
            foreach (var group in tablet.Groups.Keys)
            {
                TryAddRaw(group, splitTokens: true);
            }

            foreach (var card in tablet.Cards.Values)
            {
                TryAddRaw(card.GroupName, splitTokens: true);
                TryAddRaw(card.DisplayName, splitTokens: true);
            }
        }

        // 3. 剧本名
        TryAddRaw(package.Title, splitTokens: true);

        return result;
    }
}
