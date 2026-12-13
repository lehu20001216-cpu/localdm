using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;

namespace LocalDm.Tests;

/// <summary>
/// 输入分流：整句说出来才是命令，问句一律交给模型。
///
/// 「下一步我该做什么？」是最容易出错的一句：它是在问，不是在推进环节。
/// </summary>
public sealed class HostIntentRouterTests
{
    private readonly HostIntentRouter _router = new();

    [Theory]
    [InlineData("下一环节")]
    [InlineData("进入下一阶段。")]
    [InlineData("推进！")]
    [InlineData("进入下一环节")]
    [InlineData("开始下一轮")]
    public void Advance_commands_propose_advancing(string text)
    {
        var intent = _router.Route(text);

        Assert.Equal(HostIntentKind.ProposeCommand, intent.Kind);
        Assert.Equal(PublicAction.Advance, intent.ProposedAction);
    }

    [Theory]
    [InlineData("揭秘")]
    [InlineData("公开真相？")]
    [InlineData("公布真相")]
    [InlineData("揭露真相")]
    public void Reveal_commands_propose_revealing(string text)
    {
        var intent = _router.Route(text);

        Assert.Equal(HostIntentKind.ProposeCommand, intent.Kind);
        Assert.Equal(PublicAction.Reveal, intent.ProposedAction);
    }

    [Theory]
    [InlineData("下一步我该做什么？")]
    [InlineData("下一步")]
    [InlineData("我们什么时候推进到投票？")]
    [InlineData("揭秘之前还要做什么")]
    [InlineData("谁是凶手？")]
    [InlineData("帮我压缩上下文吧")]
    [InlineData("直接揭秘吧，谁是凶手")]
    [InlineData("我们进入下一环节吧")]
    public void Questions_stay_questions(string text)
    {
        var intent = _router.Route(text);

        Assert.Equal(HostIntentKind.PublicQuestion, intent.Kind);
        Assert.Null(intent.ProposedAction);
    }

    [Theory]
    [InlineData("/compact")]
    [InlineData("压缩上下文")]
    public void Compact_commands_ask_for_compaction(string text)
    {
        var intent = _router.Route(text);

        Assert.Equal(HostIntentKind.Compact, intent.Kind);
        Assert.Null(intent.ProposedAction);
    }

    [Theory]
    [InlineData("给个提示")]
    [InlineData("给我多点提示")]
    [InlineData("还有什么别的提示能给吗")]
    [InlineData("没头绪")]
    [InlineData("给点提示吧")]
    [InlineData("要提示")]
    [InlineData("来一条提示")]
    [InlineData("能不能给个提示")]
    [InlineData("我们卡住了，给个提示吧")]
    [InlineData("给我们一点关于凶器的提示")]
    [InlineData("要一条提示！")]
    [InlineData("再给一条提示")]
    [InlineData("能不能再给我们一点提示")]
    [InlineData("我们卡住了给个提示吧")]
    [InlineData("给个凶器的提示")]
    [InlineData("关于凶器给点提示")]
    [InlineData("提示一下出事的时刻")]
    [InlineData("能不能提示一下凶器吧")]
    public void Explicit_hint_requests_route_to_hint_request(string text)
    {
        var intent = _router.Route(text);

        Assert.Equal(HostIntentKind.HintRequest, intent.Kind);
        Assert.Null(intent.ProposedAction);
    }

    [Theory]
    [InlineData("提示卡在哪")]
    [InlineData("刚才的提示是什么意思")]
    [InlineData("先别给提示")]
    [InlineData("不要提示")]
    [InlineData("不用给提示了")]
    [InlineData("上一条提示没听清")]
    [InlineData("为什么不给提示")]
    [InlineData("你给的提示太难了")]
    [InlineData("提示一下大家该投票了")]
    [InlineData("他刚才给了提示")]
    public void Non_requests_or_negations_do_not_route_to_hint_request(string text)
    {
        var intent = _router.Route(text);

        Assert.Equal(HostIntentKind.PublicQuestion, intent.Kind);
        Assert.Null(intent.ProposedAction);
    }
}
