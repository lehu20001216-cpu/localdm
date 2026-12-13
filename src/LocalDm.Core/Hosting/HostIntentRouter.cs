using LocalDm.Core.Domain;

namespace LocalDm.Core.Hosting;

/// <summary>
/// 把主持台文字分成普通公共请求、提示请求和状态意图提案。
/// 状态意图只能产生待确认提案，绝不调用 CommandDispatcher、不写状态。
/// </summary>
public sealed class HostIntentRouter
{
    /// <summary>整句说出来才是推进命令。</summary>
    private static readonly string[] AdvanceCommands =
    [
        "下一环节", "进入下一环节", "下一阶段", "进入下一阶段", "开始下一轮", "推进",
    ];

    /// <summary>整句说出来才是揭秘命令。</summary>
    private static readonly string[] RevealCommands =
    [
        "揭秘", "公布真相", "揭露真相", "公开真相",
    ];

    /// <summary>整句输入就等于这条命令，不夹带别的意思。</summary>
    private static readonly string[] CompactCommands =
    [
        "/compact", "压缩上下文",
    ];

    // Turn intent is a combination of a speech act, a target and polarity,
    // rather than an exact sentence pattern. Keep command matching separate.
    public static HostHelpKind HelpKind(string text)
    {
        // A later positive request can replace an earlier rejected option ("不要提示，直接帮我算").
        var compact = string.Concat(text.Where(c => !char.IsWhiteSpace(c)));
        var clauses = compact.Split(['，', ',', '。', '？', '?', '！', '!', '；', ';'], StringSplitOptions.RemoveEmptyEntries);
        foreach (var clause in clauses.Reverse())
        {
            var result = ClauseKind(clause);
            if (result is not HostHelpKind.Other) return result;
        }
        return HostHelpKind.Other;
    }

    private static HostHelpKind ClauseKind(string value)
    {
        bool Has(params string[] words) => words.Any(w => value.Contains(w, StringComparison.Ordinal));
        if (Has("不想听", "不要提示", "别给提示", "不需要提示", "不要给提示", "不用提示",
            "不用给提示", "别提示", "先别", "不提示", "不给提示", "提示卡", "没听清",
            "提示一下大家", "提示一下他们", "提示一下各位", "不要答案", "不要直接", "别直接", "不用解释", "不要解释", "别解释", "不用讲", "别帮我算"))
            return HostHelpKind.Other;
        if (Has("帮我算", "帮我们算", "算出来", "直接说", "直接告诉", "直接给", "要答案", "给答案", "直接报", "算一下", "求答案")
            && !Has("提示", "讲解", "解释")) return HostHelpKind.Answer;
        if (Has("讲解", "解释", "讲述", "讲一讲", "什么含义", "什么意思", "啥意思", "是什么意思", "讲讲", "讲一下", "整张", "逐段", "解读"))
            return HostHelpKind.Explain;
        if (Has("讲") && Has("这张", "线索", "卡片")) return HostHelpKind.Explain;
        if (Has("没头绪", "没思路", "卡住", "想不出", "不知道怎么", "往哪想", "看不懂", "听不懂", "所以呢",
            "实在的", "别让我们看", "具体一点", "更具体", "说具体", "再具体")) return HostHelpKind.Hint;
        if (Has("提示", "给点方向", "给个方向", "思路", "指点", "引导")
            && !Has("给的提示", "给了提示", "刚才的提示", "之前的提示", "上一条提示", "上一个提示")
            && (Has("给", "来", "要", "求", "另", "还", "再", "有没有", "提示一下", "提示下", "能", "可以", "请", "指点")
                || value.TrimEnd('！','!','。','？','?') == "提示"))
            return HostHelpKind.Hint;
        return HostHelpKind.Other;
    }

    public HostIntent Route(string? text)
    {
        var trimmed = text?.Trim() ?? string.Empty;
        if (trimmed.Length == 0)
        {
            return new HostIntent(HostIntentKind.PublicQuestion, null);
        }

        // 整句匹配：「下一步我该做什么？」是在问，不是在下令。
        var sentence = StripTrailingPunctuation(trimmed);

        if (IsWholeSentence(sentence, CompactCommands))
        {
            return new HostIntent(HostIntentKind.Compact, null);
        }

        if (IsWholeSentence(sentence, RevealCommands))
        {
            return new HostIntent(HostIntentKind.ProposeCommand, PublicAction.Reveal);
        }

        if (IsWholeSentence(sentence, AdvanceCommands))
        {
            return new HostIntent(HostIntentKind.ProposeCommand, PublicAction.Advance);
        }

        if (HelpKind(sentence) == HostHelpKind.Hint)
        {
            return new HostIntent(HostIntentKind.HintRequest, null);
        }

        // 其余一律交给模型：「谁是凶手？」这类问题由主持提示词里的准则回应。
        return new HostIntent(HostIntentKind.PublicQuestion, null);
    }

    /// <summary>
    /// 整句匹配：去掉首尾空白与末尾标点之后，整句等于命令词才算这条命令。
    /// 「帮我压缩上下文吧」不是命令，「压缩上下文」才是。
    /// </summary>
    private static bool IsWholeSentence(string text, IEnumerable<string> commands) =>
        commands.Contains(text, StringComparer.Ordinal);

    /// <summary>去掉末尾的标点与空白。</summary>
    private static string StripTrailingPunctuation(string text)
    {
        var trimmed = text.Trim();
        while (trimmed.Length > 0 && "。！？!?，, ".Contains(trimmed[^1]))
        {
            trimmed = trimmed[..^1].TrimEnd();
        }

        return trimmed;
    }
}

public enum HostHelpKind { Other, Explain, Hint, Answer }

public enum HostIntentKind
{
    /// <summary>普通公共请求：走 PublicHostRequest。</summary>
    PublicQuestion = 0,

    /// <summary>状态意图：只打开确认视图，不提交。</summary>
    ProposeCommand = 1,

    /// <summary>整理上下文：等同点「压缩上下文」按钮，不进入对话记忆。</summary>
    Compact = 2,

    /// <summary>明确的要提示请求：走分档提示或议题分流。</summary>
    HintRequest = 3,
}

public sealed record HostIntent(HostIntentKind Kind, PublicAction? ProposedAction)
{
    public static HostIntent Public() => new(HostIntentKind.PublicQuestion, null);
}
