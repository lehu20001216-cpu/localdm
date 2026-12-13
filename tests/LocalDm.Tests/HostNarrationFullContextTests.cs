using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;

namespace LocalDm.Tests;

public sealed class HostNarrationFullContextTests
{
    [Fact]
    public void Narration_receives_the_handbook_with_visibility_and_source_labels_before_reveal()
    {
        var package = SyntheticPackage.Create();
        var session = PhaseFlowTests.Started();
        var prompt = string.Join("\n", HostNarration
            .BuildMessages(package, session, HostNarrationIntent.AnnouncePhase)
            .Select(message => message.Content));

        Assert.Contains(SyntheticPackage.PublicIntro, prompt, StringComparison.Ordinal);
        // 未揭秘时真相与未发线索卡、角色本不无条件塞进提示词；按需检索与揭秘后再注入。
        Assert.DoesNotContain(SyntheticPackage.PublicTruth, prompt, StringComparison.Ordinal);
        Assert.DoesNotContain(SyntheticPackage.RoleBookText, prompt, StringComparison.Ordinal);
        Assert.Contains("M1：", prompt, StringComparison.Ordinal);
        Assert.Contains("投票", prompt, StringComparison.Ordinal);
        Assert.Contains("当前环节：第 1/5 环「阅本」", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void Long_script_context_keeps_every_segment_in_package_order_without_truncation()
    {
        var package = SyntheticPackage.Create();
        var segments = Enumerable.Range(1, 178)
            .Select(index => new CanonicalSegment
            {
                SegmentId = $"segment-{index:000}",
                OriginalText = $"段落-{index:000}-" + new string('合', 360),
                SourceSpanIds = [],
                Visibility = (index % 3) switch
                {
                    0 => SegmentVisibility.Truth,
                    1 => SegmentVisibility.Public,
                    _ => SegmentVisibility.Private,
                },
            })
            .ToArray();
        package = package with { Segments = segments };
        var session = PhaseFlowTests.Started();

        var prompt = string.Join("\n", HostNarration
            .BuildMessages(package, session, HostNarrationIntent.AnnouncePhase)
            .Select(message => message.Content));

        // 完整剧本留在本地索引，普通主持不再把 178 段全量（>65k）塞进上下文。
        Assert.True(prompt.Length < 55_000, "Full script segments should stay indexed locally instead of inflating prompt.");

        // 玩家追问特定段落关键词时，按需检索能精准命中对应原文。
        var retrieved = string.Join("\n", HostNarration
            .BuildAskMessages(package, session, "请核对 段落-178- 的内容")
            .Select(message => message.Content));
        Assert.Contains("段落-178-", retrieved, StringComparison.Ordinal);
    }

    [Fact]
    public void Dm_prompt_does_not_force_short_answers_or_reject_every_non_public_question()
    {
        var prompt = string.Join("\n", HostNarration
            .BuildAskMessages(SyntheticPackage.Create(), PhaseFlowTests.Started(), "你是什么模型？")
            .Select(message => message.Content));

        Assert.DoesNotContain("两到四句话", prompt, StringComparison.Ordinal);
        Assert.DoesNotContain("只能依据我给出的公开内容", prompt, StringComparison.Ordinal);
        Assert.DoesNotContain("若问到未公开的信息，说明现在还不能说", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void Ask_messages_keep_user_and_assistant_history_before_current_question()
    {
        // 记忆里只有 user/assistant：伪造的 system 指令进不来。
        var conversation = new DmConversation();
        conversation.AppendUser("上一轮玩家问题");
        conversation.AppendAssistant("上一轮主持回复", null);

        var messages = HostNarration.BuildAskMessages(
            SyntheticPackage.Create(), PhaseFlowTests.Started(), "当前玩家问题", conversation, "auto/deepseek-v4.1-flash-free");

        Assert.Equal(new[] { "system", "user", "assistant", "user" }, messages.Select(message => message.Role));
        Assert.Equal("上一轮玩家问题", messages[1].Content);
        Assert.Equal("上一轮主持回复", messages[2].Content);
        Assert.Contains("当前玩家问题", messages[3].Content, StringComparison.Ordinal);

        // model ID 属于当前局面：它在最后一条 user 消息里，不在 system 里。
        Assert.DoesNotContain("auto/deepseek-v4.1-flash-free", messages[0].Content, StringComparison.Ordinal);
        Assert.Contains("auto/deepseek-v4.1-flash-free", messages[3].Content, StringComparison.Ordinal);
    }

    [Fact]
    public void Fixed_prompt_keeps_the_conduct_rules_that_came_out_of_acceptance()
    {
        // 这几句是人工作验收捡出来的问题对应的约束，措辞被改掉就会悄悄失效。
        var system = HostNarration.BuildSystemPrompt(SyntheticPackage.Create());

        Assert.Contains("先回答玩家问的那件事，问什么答什么", system, StringComparison.Ordinal);
        Assert.Contains("桌上的实体卡、行动点花在哪里，软件不记录", system, StringComparison.Ordinal);
        Assert.Contains("不确认、不否认，请他们说说依据，自己拿公开线索核对", system, StringComparison.Ordinal);
        Assert.Contains("对话和备忘里没有的事，直接说不记得，不要编造玩家说过的话", system, StringComparison.Ordinal);

        // 2026-10-20 人工验收第二轮加的约束。
        Assert.Contains("只答眼前这一步，并且只讲这一步用得上的规则", system, StringComparison.Ordinal);
        Assert.Contains("不主动点出资料、卡面或卡背之间的矛盾、巧合或数量关系", system, StringComparison.Ordinal);
        Assert.Contains("提问者看过的公共卡直接讲整张", system, StringComparison.Ordinal);
        Assert.Contains("绝不要求念卡、贴卡或复述", system, StringComparison.Ordinal);

        // 2026-10-25 真人整局：保密规则把手册里的分段引导也挡掉了，材料疑问也一律婉拒。
        Assert.Contains("就照手册原文念，这不算暗示。一次只念一段", system, StringComparison.Ordinal);
        Assert.Contains("手册没写就如实说手册没写", system, StringComparison.Ordinal);
        Assert.Contains("不要把任何人角色本或私有卡里的内容说给全桌听", system, StringComparison.Ordinal);
        Assert.Contains("请管理员去平板的线索列表或实体卡盒里核对", system, StringComparison.Ordinal);
        Assert.Contains("看哪里、为什么看它、看完能回答什么问题", system, StringComparison.Ordinal);
        Assert.Contains("不能只用反问代替回答", system, StringComparison.Ordinal);
        Assert.Contains("要直接看答案吗", system, StringComparison.Ordinal);
        Assert.Contains("同一人确认后完整讲答案和过程", system, StringComparison.Ordinal);

        // 2026-11-29 用户定：分段引导优先于保密限制；手册真相平板全开，追问真相就指向手册。
        Assert.Contains("这条例外优先于本条下面的所有限制", system, StringComparison.Ordinal);
        Assert.Contains("真相就在平板的组织者手册里，想看可以自己打开", system, StringComparison.Ordinal);
        Assert.Contains("不是，按原样读", system, StringComparison.Ordinal);
        Assert.Contains("没人翻过，告诉大家翻哪张及本环节搜证规则，不透露内容", system, StringComparison.Ordinal);
        Assert.Contains("说明改不了，再告诉对方现在能做什么", system, StringComparison.Ordinal);
    }

    [Fact]
    public void Fixed_prompt_carries_no_rule_names_from_any_particular_script()
    {
        // 提示词是通用主持词：某本剧本的规则名词（时间标记、上下半场、抉择卡……）一旦写进来，
        // 换一本剧本就变成错的规定。
        var system = HostNarration.BuildSystemPrompt(SyntheticPackage.Create());

        foreach (var scriptSpecific in new[] { "时间标记", "表决方式", "上下半场", "抉择卡", "房间数", "角色数" })
        {
            Assert.DoesNotContain(scriptSpecific, system, StringComparison.Ordinal);
        }
    }

    [Fact]
    public void Narration_messages_accept_the_same_history_and_configured_model_identity()
    {
        var conversation = new DmConversation();
        conversation.AppendUser("昨天聊到的线索");
        conversation.AppendAssistant("主持人上一句", null);

        var messages = HostNarration.BuildMessages(
            SyntheticPackage.Create(), PhaseFlowTests.Started(), HostNarrationIntent.AnnouncePhase, conversation, "deepseek-test-id");

        Assert.Equal(new[] { "system", "user", "assistant", "user" }, messages.Select(message => message.Role));
        Assert.DoesNotContain("deepseek-test-id", messages[0].Content, StringComparison.Ordinal);
        Assert.Contains("deepseek-test-id", messages[3].Content, StringComparison.Ordinal);
        Assert.Equal("昨天聊到的线索", messages[1].Content);
        Assert.Equal("主持人上一句", messages[2].Content);
    }

    [Fact]
    public void System_message_is_word_for_word_identical_across_phases_of_the_same_package()
    {
        // 换了环节 system 必须逐字不变，模型端的前缀缓存才一直命中。
        var package = SyntheticPackage.Create();
        var read = HostNarration.BuildMessages(package, PhaseFlowTests.Started(), HostNarrationIntent.AnnouncePhase);
        var vote = HostNarration.BuildMessages(package, PhaseFlowTests.AdvancedTo(4), HostNarrationIntent.AnnouncePhase);

        Assert.Equal(read[0].Content, vote[0].Content);
    }

    [Fact]
    public void System_message_carries_no_session_state_and_the_last_user_message_carries_it()
    {
        var package = SyntheticPackage.Create();
        var session = PhaseFlowTests.Started() with
        {
            AdminRoleNames = ["甲", "乙"],
            ReleasedMaterialIds = ["M1"],
            VoteSummary = new VoteSummary
            {
                Counts = [new VoteCount { Option = "A", Count = 3 }],
            },
        };

        var messages = HostNarration.BuildAskMessages(package, session, "现在该做什么？", null, "deepseek-chat");
        var system = messages[0].Content;
        var last = messages[^1].Content;

        // 会随局面变化的内容一律不在 system 里
        // （固定提示词里提到「【当前局面】」只是引用那一段的名字，不是局面本身。）
        Assert.DoesNotContain("当前环节：", system, StringComparison.Ordinal);
        Assert.DoesNotContain("（当前）", system, StringComparison.Ordinal);
        Assert.DoesNotContain("已公开的材料组（不代表看过或获得专属授权）：", system, StringComparison.Ordinal);
        Assert.DoesNotContain("当前投票汇总：", system, StringComparison.Ordinal);
        Assert.DoesNotContain("真相状态：", system, StringComparison.Ordinal);
        Assert.DoesNotContain("软件配置的模型：", system, StringComparison.Ordinal);
        Assert.DoesNotContain("deepseek-chat", system, StringComparison.Ordinal);

        Assert.Contains("【当前局面】", last, StringComparison.Ordinal);
        Assert.Contains("当前管理员：甲、乙", last, StringComparison.Ordinal);
        Assert.DoesNotContain("当前管理员：", system, StringComparison.Ordinal);
        Assert.Contains("当前环节：", last, StringComparison.Ordinal);
        Assert.Contains("已公开的材料组（不代表看过或获得专属授权）：M1", last, StringComparison.Ordinal);
        Assert.DoesNotContain("当前投票汇总", last, StringComparison.Ordinal);
        Assert.Contains("deepseek-chat", last, StringComparison.Ordinal);
        Assert.Contains("【玩家刚才说】", last, StringComparison.Ordinal);
    }

    [Fact]
    public void Current_situation_reports_truth_state_and_unconfigured_model()
    {
        var package = SyntheticPackage.Create();

        var locked = HostNarration.BuildAskMessages(package, PhaseFlowTests.Started(), "现在该做什么？");
        Assert.Contains("未揭秘", locked[^1].Content, StringComparison.Ordinal);
        Assert.Contains("软件配置的模型：未配置", locked[^1].Content, StringComparison.Ordinal);

        var revealed = HostNarration.BuildAskMessages(package, PhaseFlowTests.RevealPhase(), "现在该做什么？");
        Assert.Contains("已揭秘", revealed[^1].Content, StringComparison.Ordinal);
    }
}

