using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text.Json;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletMentionTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-mention-" + Guid.NewGuid().ToString("N"));
    private readonly List<SessionStore> _stores = [];

    public TabletMentionTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        foreach (var store in _stores)
        {
            store.Dispose();
        }
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    private sealed class FakeGateway : IMagpieGateway
    {
        public TaskCompletionSource? Gate { get; init; }
        public List<MagpieCompletionRequest> Requests { get; } = [];
        public int CompletionCount { get; private set; }

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            Requests.Add(request);
            if (Gate is not null)
            {
                await Gate.Task.WaitAsync(cancellationToken);
            }
            CompletionCount++;
            yield return new MagpieStreamChunk("收到，继续。");
        }
    }

    private sealed class NullTts : ITtsService
    {
        public bool IsSpeaking => false;
        public bool IsSpeechPaused => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void PauseSpeech() { }
        public void ResumeSpeech() { }
        public void Stop() { }
    }

    private async Task<HostViewModel> NewHostAsync(
        FakeGateway gateway,
        bool mentionOnly = true,
        string? modelId = "test-model")
    {
        var store = new SessionStore(Path.Combine(_root, $"s-{Guid.NewGuid():N}.db"));
        _stores.Add(store);
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var settings = ToolSettings.Default with
        {
            ModelId = modelId,
            AutoRead = false,
            TabletMentionOnly = mentionOnly,
        };
        return new HostViewModel(
            new HostDirector(gateway, new NullTts()),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            new NullTts());
    }

    [Fact]
    public async Task Plain_chat_without_mention_skips_model_and_succeeds_even_when_busy()
    {
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var gateway = new FakeGateway { Gate = gate };
        using var host = await NewHostAsync(gateway, mentionOnly: true);
        await host.LoadDemoAsync();

        var mentionAck = host.SubmitTabletSpeech("林晚", "@主持人 第一句问题");
        Assert.Equal(TabletSpeechOutcome.Accepted, mentionAck.Outcome);
        Assert.True(host.IsBusy);

        // 主持忙时普通聊天依然立即成功（Posted），不打断、不进模型
        var chatAck = host.SubmitTabletSpeech("沈秋", "我先和大家对一下时间线");
        Assert.Equal(TabletSpeechOutcome.Posted, chatAck.Outcome);
        Assert.True(chatAck.Completion.IsCompletedSuccessfully);
        Assert.Contains(host.Messages, m => m.Text == "【沈秋】我先和大家对一下时间线");

        gate.SetResult();
        await mentionAck.Completion;
        Assert.Equal(1, gateway.CompletionCount);
    }

    [Fact]
    public async Task Table_chat_enters_memory_and_is_visible_to_next_mention_without_merging_question()
    {
        var gateway = new FakeGateway();
        using var host = await NewHostAsync(gateway, mentionOnly: true);
        await host.LoadDemoAsync();

        var chat1 = host.SubmitTabletSpeech("沈秋", "刚才钥匙在书房");
        var chat2 = host.SubmitTabletSpeech("周行", "我也看见了");
        Assert.Equal(TabletSpeechOutcome.Posted, chat1.Outcome);
        Assert.Equal(TabletSpeechOutcome.Posted, chat2.Outcome);
        Assert.Equal(0, gateway.CompletionCount);

        var ask = host.SubmitTabletSpeech("林晚", "@主持人 钥匙在哪？");
        Assert.Equal(TabletSpeechOutcome.Accepted, ask.Outcome);
        await ask.Completion;

        Assert.Equal(1, gateway.CompletionCount);
        var reqMessages = gateway.Requests[0].Messages;
        var userContents = reqMessages.Where(m => m.Role == "user").Select(m => m.Content).ToList();
        Assert.Contains(userContents, c =>
            c.StartsWith(DmConversation.TableChatPrefix, StringComparison.Ordinal)
            && c.Contains("【沈秋】刚才钥匙在书房", StringComparison.Ordinal)
            && c.Contains("【周行】我也看见了", StringComparison.Ordinal));
        // 提问单独成条，不并入「不用回应」条目里
        Assert.Contains(userContents, c => c.Contains("【林晚】钥匙在哪？", StringComparison.Ordinal));
        Assert.Equal(3, host.Conversation.Turns.Count);
        Assert.StartsWith(DmConversation.TableChatPrefix, host.Conversation.Turns[0].Content, StringComparison.Ordinal);
        Assert.False(DmConversation.IsTableChat(host.Conversation.Turns[1]));
        Assert.Contains("【林晚】钥匙在哪？", host.Conversation.Turns[1].Content, StringComparison.Ordinal);
        Assert.Equal("assistant", host.Conversation.Turns[2].Role);
    }

    [Fact]
    public async Task Mention_while_host_busy_is_rejected_with_Busy()
    {
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var gateway = new FakeGateway { Gate = gate };
        using var host = await NewHostAsync(gateway, mentionOnly: true);
        await host.LoadDemoAsync();

        var first = host.SubmitTabletSpeech("林晚", "@主持人 第一个问题");
        Assert.Equal(TabletSpeechOutcome.Accepted, first.Outcome);
        Assert.True(host.IsBusy);

        var second = host.SubmitTabletSpeech("沈秋", "＠主持人 第二个问题");
        Assert.Equal(TabletSpeechOutcome.Busy, second.Outcome);

        gate.SetResult();
        await first.Completion;
    }

    [Fact]
    public async Task Disabling_mention_only_restores_reply_on_every_message()
    {
        var gateway = new FakeGateway();
        using var host = await NewHostAsync(gateway, mentionOnly: true);
        await host.LoadDemoAsync();

        host.TabletMentionOnly = false;
        var ack = host.SubmitTabletSpeech("林晚", "不用艾特也能问");
        Assert.Equal(TabletSpeechOutcome.Accepted, ack.Outcome);
        await ack.Completion;
        Assert.Equal(1, gateway.CompletionCount);
    }

    [Fact]
    public async Task Multiple_topics_are_answered_without_a_menu_and_bare_mention_resumes_same_speaker()
    {
        var gateway = new FakeGateway();
        using var host = await NewHostAsync(gateway, mentionOnly: true);
        var basePkg = SyntheticPackage.Create();
        var searchPhase = basePkg.Phases[1] with
        {
            Checkpoints =
            [
                new PhaseCheckpoint("cp1", "目标甲", "轻甲", TopicLabel: "议题甲"),
                new PhaseCheckpoint("cp2", "目标乙", "轻乙", TopicLabel: "议题乙"),
            ],
        };
        var package = basePkg with
        {
            Phases = [basePkg.Phases[0], searchPhase, .. basePkg.Phases.Skip(2)],
        };
        await host.LoadPackageAsync(package);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await host.Session.ExecuteAsync(GameCommandType.Advance);

        var before = gateway.CompletionCount;
        Assert.Equal(TabletSpeechOutcome.Posted, host.SubmitTabletSpeech("甲", "议题乙还有什么别的提示能给吗").Outcome);
        var askHint = host.SubmitTabletSpeech("甲", "@主持人");
        Assert.Equal(TabletSpeechOutcome.Accepted, askHint.Outcome);
        await askHint.Completion;
        Assert.Equal(before + 1, gateway.CompletionCount);
        Assert.Contains("轻乙", gateway.Requests[^1].Messages[^1].Content);
        Assert.DoesNotContain(host.Messages, m => m.Text.Contains("想要哪一项的提示？", StringComparison.Ordinal));
        Assert.Equal(TabletSpeechOutcome.Posted, host.SubmitTabletSpeech("甲", "议题甲").Outcome);
        Assert.Equal(before + 1, gateway.CompletionCount);
    }

    [Fact]
    public async Task Bare_mention_cannot_route_another_speakers_question_or_reuse_a_stale_turn()
    {
        var gateway = new FakeGateway();
        using var host = await NewHostAsync(gateway, mentionOnly: true);
        await host.LoadDemoAsync();
        Assert.Equal(TabletSpeechOutcome.Posted, host.SubmitTabletSpeech("甲", "直接帮我算").Outcome);
        await host.SubmitTabletSpeech("乙", "@主持人").Completion;
        Assert.DoesNotContain("【本轮请求：要答案】", gateway.Requests[^1].Messages[^1].Content);
        await host.SubmitTabletSpeech("甲", "@主持人").Completion;
        Assert.DoesNotContain("【本轮请求：要答案】", gateway.Requests[^1].Messages[^1].Content);
        Assert.Equal(2, gateway.CompletionCount);
    }

    [Fact]
    public async Task Proposal_command_works_without_mention_when_idle()
    {
        var gateway = new FakeGateway();
        using var host = await NewHostAsync(gateway, mentionOnly: true);
        await host.LoadDemoAsync();

        var ack = host.SubmitTabletSpeech("林晚", "进入下一环节");
        Assert.Equal(TabletSpeechOutcome.Proposed, ack.Outcome);
        Assert.Equal(0, gateway.CompletionCount);
    }

    [Fact]
    public void Legacy_settings_without_TabletMentionOnly_default_to_false()
    {
        var path = Path.Combine(_root, "settings.json");
        File.WriteAllText(path, """{"MagpieBaseUri":"http://127.0.0.1:4310/","ModelId":"gpt-test"}""");
        var store = new SettingsStore(path, Path.Combine(_root, "secrets"));
        var loaded = store.Load();
        Assert.False(loaded.TabletMentionOnly);
    }

    [Fact]
    public async Task Default_settings_reply_to_plain_message_without_mention()
    {
        var gateway = new FakeGateway();
        var store = new SessionStore(Path.Combine(_root, $"s-{Guid.NewGuid():N}.db"));
        _stores.Add(store);
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var settings = ToolSettings.Default with
        {
            ModelId = "test-model",
            AutoRead = false,
        };
        using var host = new HostViewModel(
            new HostDirector(gateway, new NullTts()),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            new NullTts());
        await host.LoadDemoAsync();

        var ack = host.SubmitTabletSpeech("林晚", "不用点名直接问一句");
        Assert.Equal(TabletSpeechOutcome.Accepted, ack.Outcome);
        await ack.Completion;
        Assert.Equal(1, gateway.CompletionCount);
        Assert.Contains(host.Messages, m => !m.IsPlayer && m.Text.Contains("收到，继续。", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Legacy_settings_with_true_migrates_once_to_false_and_preserves_user_reenable()
    {
        var path = Path.Combine(_root, "legacy-settings.json");
        File.WriteAllText(path, """
            {
              "ModelId": "claude/sonnet-5.5",
              "ModelProvider": "ClaudeCli",
              "AutoRead": false,
              "UiScale": 1.2,
              "LightTheme": true,
              "TabletMentionOnly": true,
              "BeforeExperience": { "Volume": 45, "MentionOnly": true, "Feedback": true }
            }
            """);
        var store = new SettingsStore(path, Path.Combine(_root, "secrets"));

        var loaded = store.Load();
        Assert.False(loaded.TabletMentionOnly);
        Assert.False(loaded.BeforeExperience!.MentionOnly);
        Assert.Equal(45, loaded.BeforeExperience.Volume);
        Assert.True(loaded.BeforeExperience.Feedback);
        Assert.Equal("claude/sonnet-5.5", loaded.ModelId);
        Assert.False(loaded.AutoRead);
        Assert.Equal(1.2, loaded.UiScale);
        Assert.True(loaded.LightTheme);

        var migrated = await store.RetireLegacyModelSettingsAsync(TestContext.Current.CancellationToken);
        Assert.False(migrated.TabletMentionOnly);

        // 用户手动重新打开后保存再加载，必须保留为 true
        store.Save(migrated with { TabletMentionOnly = true });
        var reloadedAfterOptIn = await store.RetireLegacyModelSettingsAsync(TestContext.Current.CancellationToken);
        Assert.True(reloadedAfterOptIn.TabletMentionOnly);
        Assert.True(store.Load().TabletMentionOnly);
        Assert.Equal(1.2, store.Load().UiScale);
        Assert.False(store.Load().AutoRead);
        Assert.True(store.Load().LightTheme);
    }

    [Fact]
    public void Legacy_active_preset_cannot_bring_the_old_mention_switch_back()
    {
        var path = Path.Combine(_root, "preset-settings.json");
        var store = new SettingsStore(path, Path.Combine(_root, "secrets"));
        var preset = ExperiencePack.Presets[0];
        var old = preset with { Soundscapes = preset.Soundscapes with { MentionOnly = true } };
        store.Save(ToolSettings.Default with { TabletMentionOnly = true, Experience = old });
        var file = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path))!.AsObject();
        file.Remove("TabletMentionOnlyDefaultMigrated");
        File.WriteAllText(path, file.ToJsonString());

        var loaded = store.Load();
        Assert.False(loaded.TabletMentionOnly);
        Assert.Equal(preset with { Soundscapes = preset.Soundscapes with { MentionOnly = false } }, loaded.Experience);

        // 用户之后自己打开的，照样留着。
        store.Save(loaded with { TabletMentionOnly = true, Experience = old });
        Assert.True(store.Load().Experience!.Soundscapes.MentionOnly);
    }

    [Fact]
    public void Built_in_presets_default_to_reply_on_every_message()
    {
        Assert.All(ExperiencePack.Presets, preset => Assert.False(preset.Soundscapes.MentionOnly));
    }

    [Fact]
    public async Task Mbti_avatar_validates_id_and_persists_across_role_release()
    {
        var ct = TestContext.Current.CancellationToken;
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new("r1", "林风"), new("r2", "苏晴")],
            Cards = [],
            AssetRoot = Path.GetTempPath(),
            StoryTitle = "测试局",
            RoleBooks = new Dictionary<string, RoleBookText>(),
        });
        await using var app = TabletWebHost.Create(
            content,
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            Path.GetTempPath());
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var devA = new HttpClient(new HttpClientHandler { UseCookies = false })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };
            devA.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string('m', 20));
            devA.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('m', 48));

            await devA.PostAsync("/tablet/join", null, ct);
            await devA.PostAsync("/tablet/claim?roleId=r1", null, ct);

            Assert.Equal(HttpStatusCode.BadRequest, (await devA.PostAsync("/tablet/avatar?kind=mbti&id=INVALID-m", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await devA.PostAsync("/tablet/avatar?kind=mbti&id=INFJ-x", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await devA.PostAsync("/tablet/avatar?kind=mbti", null, ct)).StatusCode);

            using var okResp = await devA.PostAsync("/tablet/avatar?kind=mbti&id=INFJ-m", null, ct);
            Assert.Equal(HttpStatusCode.OK, okResp.StatusCode);

            var state = app.Services.GetRequiredService<TabletSpikeState>();
            Assert.Equal("mbti:INFJ-m", state.Session("app-" + new string('m', 20)).AvatarToken);

            await devA.PostAsync("/tablet/release", null, ct);
            Assert.Equal("mbti:INFJ-m", state.Session("app-" + new string('m', 20)).AvatarToken);

            await devA.PostAsync("/tablet/claim?roleId=r2", null, ct);
            var catalogJson = await devA.GetFromJsonAsync<JsonElement>("/tablet/catalog", ct);
            Assert.Equal("mbti:INFJ-m", catalogJson.GetProperty("avatars").GetProperty("r2").GetString());
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }
}
