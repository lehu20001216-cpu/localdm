using System.Text.RegularExpressions;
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

    private static readonly string[] HintExclusions =
    [
        "别给提示", "不要提示", "不用提示", "不需要提示", "不用给提示", "别提示", "不提示",
        "先别", "不想听", "提示卡", "是什么意思", "啥意思", "什么意思",
        "刚才的提示", "上一条提示", "上一个提示", "之前的提示", "没听清",
    ];

    private static readonly Regex HintRequestPattern = new(
        @"^(?:.*(?:卡住了?|卡死了?|没思路了?|没头绪了?|想不出来了?))?(?:那|就)?(?:关于.+?)?(?:能不能|可不可以|可以|能|帮我们|帮我|请|麻烦|想要|想|需要)?(?:再)?(?:(?:给|来|要|发|求)(?:我们|我)?(?:(?:一|两)?[个条点些])?(?:.{1,20}的)?提示(?:一下)?|提示一下(?:(?!大家|他们|各位).{1,12}?)?)(?:吧|吗|呀|啊|呢|嘛)?$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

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

        if (IsExplicitHintRequest(sentence))
        {
            return new HostIntent(HostIntentKind.HintRequest, null);
        }

        // 其余一律交给模型：「谁是凶手？」这类问题由主持提示词里的准则回应。
        return new HostIntent(HostIntentKind.PublicQuestion, null);
    }

    private static bool IsExplicitHintRequest(string sentence)
    {
        if (!sentence.Contains("提示", StringComparison.Ordinal))
        {
            return false;
        }

        foreach (var excluded in HintExclusions)
        {
            if (sentence.Contains(excluded, StringComparison.Ordinal))
            {
                return false;
            }
        }

        if (HintRequestPattern.IsMatch(sentence))
        {
            return true;
        }

        // 支持「我们卡住了，给个提示吧」这类前面带背景说明、后半句明确要提示的表达
        var clauses = sentence.Split(['，', ',', '；', ';', '。', '！', '!', '？', '?'], StringSplitOptions.RemoveEmptyEntries);
        return clauses.Any(clause => HintRequestPattern.IsMatch(clause.Trim()));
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
