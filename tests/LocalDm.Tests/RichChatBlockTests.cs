using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using LocalDm.App;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Infrastructure.Voice;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class RichChatBlockTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-rich-blocks-" + Guid.NewGuid().ToString("N"));

    public RichChatBlockTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
            // 测试目录清理失败不影响结果判定。
        }
    }

    [Fact]
    public void Chat_message_blocks_roundtrip_all_four_kinds_and_omit_null_blocks()
    {
        IReadOnlyList<ChatMessageBlock> blocks =
        [
            new TextChatBlock { Text = "请核对这两张线索。" },
            new ClueCardChatBlock
            {
                Cards =
                [
                    new ClueCardRef { CardId = "c1", Label = "码头照片", Side = "front", HasBack = true },
                    new ClueCardRef { CardId = "c2", Label = "船票存根", HasBack = false },
                ],
            },
            new EntityLinkChatBlock { TargetType = "manual_page", TargetId = "handbook", Label = "规则第 2 页", Page = 2 },
            new ActionCardChatBlock { ProposalKind = "ReleaseMaterial", Label = "发放材料 M1", MaterialId = "M1" },
        ];

        var json = ChatMessageBlockJson.Serialize(blocks);
        Assert.NotNull(json);
        Assert.Contains("\"kind\":\"clue_card\"", json, StringComparison.Ordinal);
        Assert.Contains("\"kind\":\"entity_link\"", json, StringComparison.Ordinal);
        Assert.Contains("\"kind\":\"action_card\"", json, StringComparison.Ordinal);

        var restored = ChatMessageBlockJson.Deserialize(json);
        Assert.NotNull(restored);
        Assert.Equal(4, restored.Count);
        var clue = Assert.IsType<ClueCardChatBlock>(restored[1]);
        Assert.Equal(["c1", "c2"], clue.Cards.Select(c => c.CardId));
        Assert.True(clue.Cards[0].HasBack);
        var link = Assert.IsType<EntityLinkChatBlock>(restored[2]);
        Assert.Equal("manual_page", link.TargetType);
        Assert.Equal(2, link.Page);
        var action = Assert.IsType<ActionCardChatBlock>(restored[3]);
        Assert.Equal("M1", action.MaterialId);

        var plainPublic = new PublicMessage
        {
            SessionId = "s1",
            MessageId = "m1",
            Author = PublicMessageAuthor.Host,
            Text = "纯文本",
            CreatedAt = DateTimeOffset.UtcNow,
            Kind = PublicMessageKind.HostReply,
        };
        var plainJson = JsonSerializer.Serialize(plainPublic, ChatMessageBlockJson.Options);
        Assert.DoesNotContain("blocks", plainJson, StringComparison.Ordinal);
    }

    [Fact]
    public void Protocol_extractor_merges_cards_strips_malformed_lines_and_withholds_unclosed_streaming_tail()
    {
        const string streamingPartial = "请先看码头记录。\n〔展示线索：id=card-1〕\n〔引用：type=manual|id=hb|label=手册第2页|page=2〕\n〔展示线索：id=unclos";
        var preview = HostReplyProtocol.ExtractPreview(streamingPartial);
        Assert.Equal("请先看码头记录。", preview);
        Assert.DoesNotContain("〔", preview, StringComparison.Ordinal);

        const string fullReply = """
            请仔细比对这两条线索。
            〔展示线索：id=card-1〕
            〔展示线索：id=card-2|side=back〕
            〔展示线索：id=card-1〕
            〔展示线索：id=〕
            〔展示线索：unclosed
            〔引用：type=card|id=card-2|label=船票〕
            〔引用：type=role|id=role-a|label=角色本第1页|page=1〕
            〔引用：type=unknown|id=x|label=y〕
            〔提议：推进环节〕
            """;

        var extracted = HostReplyProtocol.Extract(fullReply);
        Assert.Equal("请仔细比对这两条线索。", extracted.Text);
        Assert.True(extracted.HadProtocolLine);
        Assert.Equal(HostProposalKind.AdvancePhase, extracted.Proposal?.Kind);
        Assert.DoesNotContain("〔", extracted.Text, StringComparison.Ordinal);
        Assert.DoesNotContain("〕", extracted.Text, StringComparison.Ordinal);

        var clueBlock = Assert.Single(extracted.Blocks.OfType<ClueCardChatBlock>());
        Assert.Equal(["card-1", "card-2"], clueBlock.Cards.Select(c => c.CardId));
        Assert.Equal("back", clueBlock.Cards[1].Side);

        var links = extracted.Blocks.OfType<EntityLinkChatBlock>().ToArray();
        Assert.Equal(2, links.Length);
        Assert.Equal("card", links[0].TargetType);
        Assert.Equal("role_page", links[1].TargetType);
        Assert.Equal(1, links[1].Page);

        // TTS 口语清洗与分句器也绝不泄漏新控制标签
        Assert.Equal("请仔细比对这两条线索。", TtsSpokenText.Normalize("请仔细比对这两条线索。〔展示线索：id=card-1〕〔引用：type=manual|id=hb|label=手册〕"));
    }

    [Fact]
    public async Task Streaming_host_turn_keeps_zero_tag_leaks_across_preview_tts_memory_and_storage()
    {
        using var fixture = await CreateRichHostAsync(autoRead: true, releasedMaterials: ["M1"]);
        var host = fixture.Host;
        var continueStream = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.Gateway.Deltas =
        [
            "请大家看线索。\n〔展示线",
            "索：id=pub-m1〕\n〔引用：type=card|id=pub-m1|label=伪造标签〕\n〔提议：倒计时|分钟=5〕",
        ];
        fixture.Gateway.ContinueAfterFirstDelta = continueStream;

        host.InputText = "刚才搜到了什么？";
        var sending = host.SendAsync();
        await WaitUntilAsync(() => host.Messages.Any(m => m.IsModelReply && m.Text.Contains("请大家看线索。", StringComparison.Ordinal)));

        var streamingReply = host.Messages.Last(m => m.IsModelReply);
        Assert.Equal("请大家看线索。", streamingReply.Text);
        Assert.DoesNotContain("〔", streamingReply.Text, StringComparison.Ordinal);

        continueStream.SetResult();
        await sending;
        await WaitUntilAsync(() => !host.IsBusy);

        var finalReply = host.Messages.Last(m => m.IsModelReply);
        Assert.Equal("请大家看线索。", finalReply.Text);
        Assert.DoesNotContain("〔", finalReply.Text, StringComparison.Ordinal);
        Assert.True(host.HasPendingCorrection);

        // TTS 与对话记忆中不能出现原始控制标签
        Assert.All(fixture.Tts.SpokenTexts, spoken => Assert.DoesNotContain("〔", spoken, StringComparison.Ordinal));
        Assert.Equal(["请大家看线索。"], fixture.Tts.SpokenTexts);

        var sessionId = host.Session.Session!.SessionId;
        var conv = await fixture.Store.LoadDmConversationAsync(sessionId, TestContext.Current.CancellationToken);
        Assert.NotNull(conv);
        Assert.All(conv.Turns, turn => Assert.DoesNotContain("〔", turn.Content, StringComparison.Ordinal));

        // 落盘公开消息带权威补齐后的 clue_card + entity_link + action_card
        var savedPublic = await fixture.Store.ReadPublicMessagesAsync(sessionId, 0, 50, TestContext.Current.CancellationToken);
        var hostMsg = savedPublic.Last(m => m.Kind == PublicMessageKind.HostReply);
        Assert.NotNull(hostMsg.Blocks);
        var clue = Assert.Single(hostMsg.Blocks.OfType<ClueCardChatBlock>());
        var card = Assert.Single(clue.Cards);
        Assert.Equal("pub-m1", card.CardId);
        Assert.Equal("码头账本（权威名）", card.Label);
        Assert.True(card.HasBack);

        var link = Assert.Single(hostMsg.Blocks.OfType<EntityLinkChatBlock>());
        Assert.Equal("码头账本（权威名）", link.Label);

        var action = Assert.Single(hostMsg.Blocks.OfType<ActionCardChatBlock>());
        Assert.Equal("StartCountdown", action.ProposalKind);
        Assert.Equal(5, action.Minutes);
    }

    [Fact]
    public void Automatic_publication_does_not_authorize_exclusive_cards_or_links_on_the_shared_screen()
    {
        var package = CreateRichPackage();
        var prepared = StartedSession(package, []) with
        {
            CurrentPhaseId = package.Phases[0].PhaseId, Revision = 0, State = SessionState.Prepared,
        };
        var playing = GameEngine.Apply(prepared, package, SyntheticPackage.Command(
            GameCommandType.Start, 0, "op-start", sessionId: prepared.SessionId));
        var entered = GameEngine.Apply(playing, package, SyntheticPackage.Command(
            GameCommandType.Advance, playing.Revision, "op-enter", sessionId: prepared.SessionId));
        Assert.Contains("M1", entered.ReleasedMaterialIds);
        var ids = new[] { "pub-m1", "priv-role-a-m1", "grant-only-m1" };
        var blocks = ChatBlockSanitizer.Sanitize([
            new ClueCardChatBlock { Cards = ids.Select(id => new ClueCardRef { CardId = id, Label = "引用" }).ToArray() },
            .. ids.Select(id => new EntityLinkChatBlock { TargetType = "card", TargetId = id, Label = "引用" }),
        ], new ChatBlockSanitizationContext
        {
            Content = new RichTestTabletContent(package), Package = package, Session = entered,
            IsPrivate = false, HasCardGrant = (_, _) => true,
        });
        Assert.NotNull(blocks);
        Assert.Equal("pub-m1", Assert.Single(Assert.Single(blocks.OfType<ClueCardChatBlock>()).Cards).CardId);
        Assert.Equal("pub-m1", Assert.Single(blocks.OfType<EntityLinkChatBlock>()).TargetId);
    }

    [Fact]
    public void Block_sanitizer_drops_hallucinated_unreleased_and_unauthorized_exclusive_cards()
    {
        var package = CreateRichPackage();
        var session = StartedSession(package, releasedMaterials: ["M1"]);
        var content = new RichTestTabletContent(package);

        IReadOnlyList<ChatMessageBlock> rawBlocks =
        [
            new ClueCardChatBlock
            {
                Cards =
                [
                    new ClueCardRef { CardId = "hallucinated-999", Label = "幻觉卡" },
                    new ClueCardRef { CardId = "pub-m1", Label = "模型瞎写的名" },
                    new ClueCardRef { CardId = "pub-m2-unreleased", Label = "未发放卡" },
                    new ClueCardRef { CardId = "priv-role-a-m1", Label = "A的专属卡" },
                    new ClueCardRef { CardId = "priv-role-b-m1", Label = "B的专属卡" },
                    new ClueCardRef { CardId = "grant-only-m1", Label = "需授权专属卡" },
                ],
            },
            new EntityLinkChatBlock { TargetType = "card", TargetId = "hallucinated-999", Label = "幻觉引用" },
            new EntityLinkChatBlock { TargetType = "card", TargetId = "pub-m2-unreleased", Label = "未发放引用" },
            new EntityLinkChatBlock { TargetType = "card", TargetId = "priv-role-a-m1", Label = "专属引用" },
            new EntityLinkChatBlock { TargetType = "card", TargetId = "pub-m1", Label = "随便写" },
            new EntityLinkChatBlock { TargetType = "role_page", TargetId = "role-b", Label = "B角色本", Page = 1 },
            new ActionCardChatBlock { ProposalKind = "AdvancePhase", Label = "推进环节" },
        ];

        // 1. 公屏裁剪：不存在、未发放、两类专属卡全部丢弃；只留已发放公开卡 pub-m1 与 action_card
        var publicResult = ChatBlockSanitizer.Sanitize(rawBlocks, new ChatBlockSanitizationContext
        {
            Content = content,
            Package = package,
            Session = session,
            IsPrivate = false,
        });
        Assert.NotNull(publicResult);
        var pubClue = Assert.Single(publicResult.OfType<ClueCardChatBlock>());
        var pubCard = Assert.Single(pubClue.Cards);
        Assert.Equal("pub-m1", pubCard.CardId);
        Assert.Equal("码头账本（权威名）", pubCard.Label);
        Assert.True(pubCard.HasBack);

        var pubLink = Assert.Single(publicResult.OfType<EntityLinkChatBlock>(), l => l.TargetType == "card");
        Assert.Equal("pub-m1", pubLink.TargetId);
        Assert.Equal("码头账本（权威名）", pubLink.Label);
        Assert.Single(publicResult.OfType<ActionCardChatBlock>());

        // 2. 私聊(role-a)裁剪：丢弃不存在、未发放、role-b专属卡、未授权grant卡、role-b角色本与action_card；保留 pub-m1 与 priv-role-a-m1
        var privateResult = ChatBlockSanitizer.Sanitize(rawBlocks, new ChatBlockSanitizationContext
        {
            Content = content,
            Package = package,
            Session = session,
            IsPrivate = true,
            RoleId = "role-a",
            HasCardGrant = (_, _) => false,
        });
        Assert.NotNull(privateResult);
        var privClue = Assert.Single(privateResult.OfType<ClueCardChatBlock>());
        Assert.Equal(["pub-m1", "priv-role-a-m1"], privClue.Cards.Select(c => c.CardId));
        Assert.DoesNotContain(privateResult, b => b is ActionCardChatBlock);
        Assert.DoesNotContain(privateResult.OfType<EntityLinkChatBlock>(), l => l.TargetType == "role_page" && l.TargetId == "role-b");
    }

    [Fact]
    public async Task Tablet_public_say_validates_attached_card_and_injects_into_prompt_and_feed()
    {
        using var fixture = await CreateRichHostAsync(autoRead: false, releasedMaterials: ["M1"]);
        var package = fixture.Host.Session.Package!;
        var content = new RichTestTabletContent(package);
        var feedSource = new HostTestPublicFeedSource(fixture.Store, fixture.Host);
        var speechBridge = new DirectTabletSpeechBridge(fixture.Host);

        var contentRoot = Path.Combine(_root, "tablet-public-say");
        Directory.CreateDirectory(contentRoot);
        await using var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            contentRoot,
            speech: speechBridge,
            time: new SteppingTimeProvider());
        var ct = TestContext.Current.CancellationToken;
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var clientA = new HttpClient(new HttpClientHandler { UseCookies = true })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };
            Assert.Equal(HttpStatusCode.OK, (await clientA.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);

            // 非法附卡：幻觉卡 -> 400；未发放卡 -> 403；专属卡 -> 403；混选未发放卡(Fail-Closed) -> 403；超过 3 张卡 -> 400
            var badHallucinated = await clientA.PostAsJsonAsync("/tablet/say", new { text = "看这张", attachedCardId = "nope" }, ct);
            Assert.Equal(HttpStatusCode.BadRequest, badHallucinated.StatusCode);

            var badUnreleased = await clientA.PostAsJsonAsync("/tablet/say", new { text = "看这张", attachedCardId = "pub-m2-unreleased" }, ct);
            Assert.Equal(HttpStatusCode.Forbidden, badUnreleased.StatusCode);

            var badExclusive = await clientA.PostAsJsonAsync("/tablet/say", new { text = "看这张", attachedCardId = "priv-role-a-m1" }, ct);
            Assert.Equal(HttpStatusCode.Forbidden, badExclusive.StatusCode);

            var badMixedUnreleased = await clientA.PostAsJsonAsync("/tablet/say", new { text = "看两张", attachedCardIds = new[] { "pub-m1", "pub-m2-unreleased" } }, ct);
            Assert.Equal(HttpStatusCode.Forbidden, badMixedUnreleased.StatusCode);

            var badTooMany = await clientA.PostAsJsonAsync("/tablet/say", new { text = "看四张", attachedCardIds = new[] { "pub-m1", "pub-m2-unreleased", "priv-role-a-m1", "priv-role-b-m1" } }, ct);
            Assert.Equal(HttpStatusCode.BadRequest, badTooMany.StatusCode);

            Assert.Empty(fixture.Gateway.Requests);

            // 合法附卡：已发放公开卡
            fixture.Gateway.NextReply = "这张账本记录了昨晚九点的货物。\n〔展示线索：id=pub-m1〕";
            var okSay = await clientA.PostAsJsonAsync("/tablet/say", new
            {
                text = "@主持人 这张账本上的数字是什么意思？",
                attachedCardIds = new[] { "pub-m1" },
            }, ct);
            Assert.Equal(HttpStatusCode.Accepted, okSay.StatusCode);
            await WaitUntilAsync(() => !fixture.Host.IsBusy && fixture.Gateway.Requests.Count == 1);
            await WaitUntilAsync(async () =>
                (await fixture.Store.ReadPublicMessagesAsync(fixture.Host.Session.Session!.SessionId, 0, 50, ct)).Count >= 2);

            // 1) AI user prompt 必须注入线索名与 cardId
            var userPrompt = fixture.Gateway.Requests[0].Messages.Last(m => m.Role == "user").Content;
            Assert.Contains("码头账本（权威名）", userPrompt, StringComparison.Ordinal);
            Assert.Contains("pub-m1", userPrompt, StringComparison.Ordinal);

            // 2) /tablet/public 下发可选 blocks（玩家附卡 + DM 展示线索）
            using var pubDoc = JsonDocument.Parse(await clientA.GetStringAsync("/tablet/public?after=0", ct));
            var messages = pubDoc.RootElement.GetProperty("messages").EnumerateArray().ToArray();
            var playerWire = messages.Last(m => m.GetProperty("kind").GetString() == "PlayerSpeech");
            var playerCardId = playerWire.GetProperty("blocks")[1].GetProperty("cards")[0].GetProperty("cardId").GetString();
            Assert.Equal("pub-m1", playerCardId);
            var hostWire = messages.Last(m => m.GetProperty("kind").GetString() == "HostReply");
            Assert.Equal("pub-m1", hostWire.GetProperty("blocks")[1].GetProperty("cards")[0].GetProperty("cardId").GetString());
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Tablet_private_whisper_validates_attached_card_injects_prompt_and_pushes_blocks_over_sse()
    {
        using var fixture = await CreateRichHostAsync(autoRead: false, releasedMaterials: ["M1"]);
        var package = fixture.Host.Session.Package!;
        var content = new RichTestTabletContent(package);
        var feedSource = new HostTestPublicFeedSource(fixture.Store, fixture.Host);
        var whisperBridge = new DirectTabletWhisperBridge(fixture.Host);

        var contentRoot = Path.Combine(_root, "tablet-whisper");
        Directory.CreateDirectory(contentRoot);
        await using var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            contentRoot,
            whisper: whisperBridge);
        var ct = TestContext.Current.CancellationToken;
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var baseUri = new Uri($"http://127.0.0.1:{port}");
            using var clientA = new HttpClient(new HttpClientHandler { UseCookies = true }) { BaseAddress = baseUri };

            Assert.Equal(HttpStatusCode.OK, (await clientA.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await clientA.GetAsync("/tablet/catalog", ct)).StatusCode);

            // 订阅 SSE
            using var eventsResponse = await clientA.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, ct);
            Assert.Equal(HttpStatusCode.OK, eventsResponse.StatusCode);
            await using var eventStream = await eventsResponse.Content.ReadAsStreamAsync(ct);
            using var reader = new StreamReader(eventStream);

            // 非法附卡：role-a 附带 role-b 专属卡 -> 403；附带未发放卡 -> 403；附带不存在卡 -> 400
            Assert.Equal(HttpStatusCode.Forbidden, (await clientA.PostAsJsonAsync("/tablet/whisper", new { text = "看B卡", attachedCardId = "priv-role-b-m1" }, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await clientA.PostAsJsonAsync("/tablet/whisper", new { text = "看未发卡", attachedCardId = "pub-m2-unreleased" }, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await clientA.PostAsJsonAsync("/tablet/whisper", new { text = "看假卡", attachedCardId = "fake" }, ct)).StatusCode);
            Assert.Empty(fixture.Gateway.Requests);

            // 合法附卡：role-a 附带自己的已发放专属卡 priv-role-a-m1；模型回复混入跨角色越权卡 priv-role-b-m1 与非法提议，均须被裁掉
            fixture.Gateway.NextReply = """
                这是只有你收到的密钥。
                〔展示线索：id=priv-role-a-m1〕
                〔展示线索：id=priv-role-b-m1〕
                〔提议：推进环节〕
                """;
            var okWhisper = await clientA.PostAsJsonAsync("/tablet/whisper", new
            {
                text = "我自己的密信是什么意思？",
                attachedCardId = "priv-role-a-m1",
            }, ct);
            Assert.Equal(HttpStatusCode.OK, okWhisper.StatusCode);

            // 1) AI user prompt 注入了专属卡名字和 id
            var userPrompt = fixture.Gateway.Requests[0].Messages.Last(m => m.Role == "user").Content;
            Assert.Contains("甲的密信（权威名）", userPrompt, StringComparison.Ordinal);
            Assert.Contains("priv-role-a-m1", userPrompt, StringComparison.Ordinal);

            // 2) HTTP 响应、GET /tablet/whisper 历史与 SSE 事件均含 blocks 且已裁剪掉 priv-role-b-m1 和 action_card
            var replyJson = await okWhisper.Content.ReadAsStringAsync(ct);
            Assert.DoesNotContain("〔", replyJson, StringComparison.Ordinal);
            Assert.DoesNotContain("priv-role-b-m1", replyJson, StringComparison.Ordinal);
            Assert.DoesNotContain("action_card", replyJson, StringComparison.Ordinal);
            Assert.Contains("priv-role-a-m1", replyJson, StringComparison.Ordinal);

            var sseChunk = await ReadUntilAsync(reader, "priv-role-a-m1", TimeSpan.FromSeconds(5), ct);
            Assert.Contains("event: whisper", sseChunk, StringComparison.Ordinal);
            Assert.Contains("\"blocks\"", sseChunk, StringComparison.Ordinal);
            Assert.DoesNotContain("priv-role-b-m1", sseChunk, StringComparison.Ordinal);

            using var historyDoc = JsonDocument.Parse(await clientA.GetStringAsync("/tablet/whisper", ct));
            var historyMessages = historyDoc.RootElement.GetProperty("messages");
            Assert.Equal(2, historyMessages.GetArrayLength());
            Assert.Equal("user", historyMessages[0].GetProperty("role").GetString());
            Assert.Equal("priv-role-a-m1", historyMessages[0].GetProperty("blocks")[1].GetProperty("cards")[0].GetProperty("cardId").GetString());
            Assert.Equal("assistant", historyMessages[1].GetProperty("role").GetString());
            Assert.Equal("priv-role-a-m1", historyMessages[1].GetProperty("blocks")[1].GetProperty("cards")[0].GetProperty("cardId").GetString());
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public void Multi_card_sanitizer_supports_up_to_three_cards_deduplicates_and_fails_closed()
    {
        var package = CreateRichPackage();
        var session = StartedSession(package, releasedMaterials: ["M1", "M2"]);
        var content = new RichTestTabletContent(package);

        // 1. 去重去空白：重复传入等价于 2 张卡，合法放行
        var dedupResult = ChatBlockSanitizer.ValidatePlayerAttachments(
            ["pub-m1", " ", " pub-m1 ", "pub-m2-unreleased"],
            new ChatBlockSanitizationContext
            {
                Content = content,
                Package = package,
                Session = session,
                IsPrivate = false,
            });
        Assert.True(dedupResult.Ok);
        Assert.Equal(["pub-m1", "pub-m2-unreleased"], dedupResult.Cards.Select(c => c.CardId));

        // 2. 超过 3 张卡 -> 400 TOO_MANY_CARDS
        var overLimit = ChatBlockSanitizer.ValidatePlayerAttachments(
            ["pub-m1", "pub-m2-unreleased", "priv-role-a-m1", "priv-role-b-m1"],
            new ChatBlockSanitizationContext
            {
                Content = content,
                Package = package,
                Session = session,
                IsPrivate = true,
                RoleId = "role-a",
            });
        Assert.False(overLimit.Ok);
        Assert.Equal(400, overLimit.HttpStatus);
        Assert.Equal("TOO_MANY_CARDS", overLimit.Code);

        // 3. 公屏混选 [公开卡, 专属卡] -> Fail-Closed 整批拒绝 403，不剥卡放行
        var publicMix = ChatBlockSanitizer.ValidatePlayerAttachments(
            ["pub-m1", "priv-role-a-m1"],
            new ChatBlockSanitizationContext
            {
                Content = content,
                Package = package,
                Session = session,
                IsPrivate = false,
            });
        Assert.False(publicMix.Ok);
        Assert.Equal(403, publicMix.HttpStatus);
        Assert.Empty(publicMix.Cards);

        // 4. 私聊(role-a)混选 [公开卡, role-a专属卡, role-b专属卡] -> Fail-Closed 整批拒绝 403
        var privateMix = ChatBlockSanitizer.ValidatePlayerAttachments(
            ["pub-m1", "priv-role-a-m1", "priv-role-b-m1"],
            new ChatBlockSanitizationContext
            {
                Content = content,
                Package = package,
                Session = session,
                IsPrivate = true,
                RoleId = "role-a",
                HasCardGrant = (_, _) => false,
            });
        Assert.False(privateMix.Ok);
        Assert.Equal(403, privateMix.HttpStatus);
        Assert.Empty(privateMix.Cards);

        // 5. 私聊(role-a)合法 3 卡：[公开卡, role-a专属卡, 已授权grant卡] -> 200 全部通过
        var privateOk = ChatBlockSanitizer.ValidatePlayerAttachments(
            ["pub-m1", "priv-role-a-m1", "grant-only-m1"],
            new ChatBlockSanitizationContext
            {
                Content = content,
                Package = package,
                Session = session,
                IsPrivate = true,
                RoleId = "role-a",
                HasCardGrant = (cardId, roleId) => cardId == "grant-only-m1" && roleId == "role-a",
            });
        Assert.True(privateOk.Ok);
        Assert.Equal(["pub-m1", "priv-role-a-m1", "grant-only-m1"], privateOk.Cards.Select(c => c.CardId));
    }

    [Fact]
    public void Package_index_guarantees_all_three_attached_cards_hit_within_3200_char_budget()
    {
        var basePkg = CreateRichPackage();
        var longText1 = "甲卡长文：" + new string('甲', 2200);
        var longText2 = "乙卡长文：" + new string('乙', 2200);
        var longText3 = "丙卡长文：" + new string('丙', 2200);

        var pkg = basePkg with
        {
            Materials =
            [
                new Material { MaterialId = "M1", Label = "第一份材料", SourceSpanIds = ["sp-m1"] },
                new Material { MaterialId = "M2", Label = "第二份材料", SourceSpanIds = ["sp-m2"] },
                new Material { MaterialId = "M3", Label = "第三份材料", SourceSpanIds = ["sp-m3"] },
            ],
            Spans =
            [
                .. basePkg.Spans,
                basePkg.Spans[0] with { SpanId = "sp-m1", OriginalText = longText1 },
                basePkg.Spans[0] with { SpanId = "sp-m2", OriginalText = longText2 },
                basePkg.Spans[0] with { SpanId = "sp-m3", OriginalText = longText3 },
            ],
            Segments =
            [
                new CanonicalSegment { SegmentId = "seg-m1", OriginalText = longText1, SourceSpanIds = ["sp-m1"], Visibility = SegmentVisibility.Public },
                new CanonicalSegment { SegmentId = "seg-m2", OriginalText = longText2, SourceSpanIds = ["sp-m2"], Visibility = SegmentVisibility.Public },
                new CanonicalSegment { SegmentId = "seg-m3", OriginalText = longText3, SourceSpanIds = ["sp-m3"], Visibility = SegmentVisibility.Public },
            ],
        };
        var session = StartedSession(pkg, releasedMaterials: ["M1", "M2", "M3"]);
        var index = ScriptPackageIndex.For(pkg);

        var retrieved = index.RetrieveRelevantSegments(
            session,
            "请把三张卡对照看看",
            [
                new ClueCardRef { CardId = "M1", Label = "第一份材料" },
                new ClueCardRef { CardId = "M2", Label = "第二份材料" },
                new ClueCardRef { CardId = "M3", Label = "第三份材料" },
            ]);

        Assert.Equal(3, retrieved.Count);
        Assert.Contains(retrieved, s => s.Segment.SegmentId == "seg-m1");
        Assert.Contains(retrieved, s => s.Segment.SegmentId == "seg-m2");
        Assert.Contains(retrieved, s => s.Segment.SegmentId == "seg-m3");
        Assert.True(retrieved.Sum(s => s.Segment.OriginalText.Length) <= 3200);
    }

    [Fact]
    public async Task Legacy_sqlite_tables_without_blocks_json_migrate_idempotently_and_preserve_plaintext_messages()
    {
        var dbPath = Path.Combine(_root, "legacy-blocks.db");
        await using (var conn = new SqliteConnection($"Data Source={dbPath}"))
        {
            await conn.OpenAsync(TestContext.Current.CancellationToken);
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                CREATE TABLE public_messages (
                    session_id TEXT NOT NULL,
                    sequence   INTEGER NOT NULL,
                    message_id TEXT NOT NULL,
                    author     INTEGER NOT NULL,
                    kind       INTEGER NOT NULL,
                    body       TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (session_id, sequence),
                    UNIQUE (session_id, message_id)
                );
                CREATE TABLE private_messages (
                    session_id TEXT NOT NULL,
                    role_id    TEXT NOT NULL,
                    sequence   INTEGER NOT NULL,
                    role       TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
                    content    TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (session_id, role_id, sequence)
                );
                INSERT INTO public_messages (session_id, sequence, message_id, author, kind, body, created_at)
                VALUES ('s-old', 1, 'm-old-1', 1, 1, '旧版纯文本公屏消息', '2026-01-01T00:00:00.0000000+00:00');
                INSERT INTO private_messages (session_id, role_id, sequence, role, content, created_at)
                VALUES ('s-old', 'role-a', 1, 'user', '旧版纯文本私聊提问', '2026-01-01T00:00:00.0000000+00:00');
                """;
            await cmd.ExecuteNonQueryAsync(TestContext.Current.CancellationToken);
        }

        var ct = TestContext.Current.CancellationToken;
        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(ct);
        // 幂等再初始化一次，不能抛重复列错误
        await store.InitializeAsync(ct);

        var oldPublic = await store.ReadPublicMessagesAsync("s-old", 0, 50, ct);
        var oldPublicMsg = Assert.Single(oldPublic);
        Assert.Equal("旧版纯文本公屏消息", oldPublicMsg.Text);
        Assert.Null(oldPublicMsg.Blocks);

        var oldPrivate = await store.ReadPrivateMessagesAsync("s-old", "role-a", ct);
        var oldPrivateMsg = Assert.Single(oldPrivate);
        Assert.Equal("旧版纯文本私聊提问", oldPrivateMsg.Content);
        Assert.Null(oldPrivateMsg.Blocks);

        // 新消息可以带 Blocks 读写
        IReadOnlyList<ChatMessageBlock> newBlocks =
        [
            new TextChatBlock { Text = "新版带卡公屏消息" },
            new ClueCardChatBlock { Cards = [new ClueCardRef { CardId = "c1", Label = "码头照片", HasBack = true }] },
        ];
        await store.AppendPublicMessageAsync(new PublicMessage
        {
            SessionId = "s-old",
            MessageId = "m-new-2",
            Author = PublicMessageAuthor.Host,
            Kind = PublicMessageKind.HostReply,
            Text = "新版带卡公屏消息",
            CreatedAt = DateTimeOffset.UtcNow,
            Blocks = newBlocks,
        }, ct);

        var allPublic = await store.ReadPublicMessagesAsync("s-old", 0, 50, ct);
        Assert.Equal(2, allPublic.Count);
        Assert.Null(allPublic[0].Blocks);
        Assert.NotNull(allPublic[1].Blocks);
        Assert.Equal("c1", Assert.IsType<ClueCardChatBlock>(allPublic[1].Blocks![1]).Cards[0].CardId);

        await store.AppendPrivateTurnAsync(
            "s-old",
            "role-a",
            "带卡私聊",
            "私聊回复",
            [new ClueCardChatBlock { Cards = [new ClueCardRef { CardId = "c-u", Label = "玩家附卡" }] }],
            [new EntityLinkChatBlock { TargetType = "manual_page", TargetId = "hb", Label = "手册第1页", Page = 1 }],
            ct);

        var allPrivate = await store.ReadPrivateMessagesAsync("s-old", "role-a", ct);
        Assert.Equal(3, allPrivate.Count);
        Assert.Equal("c-u", Assert.IsType<ClueCardChatBlock>(allPrivate[1].Blocks![0]).Cards[0].CardId);
        Assert.Equal(1, Assert.IsType<EntityLinkChatBlock>(allPrivate[2].Blocks![0]).Page);
    }

    [Fact]
    public async Task Host_sending_clue_cards_to_chat_does_not_auto_record_ledger_until_role_inspects()
    {
        var ct = TestContext.Current.CancellationToken;
        using var fixture = await CreateRichHostAsync(autoRead: false, releasedMaterials: ["M1"]);
        var host = fixture.Host;
        var package = host.Session.Package!;
        var content = new RichTestTabletContent(package);

        // 1. 主持人在公屏和私聊中发卡，未点开前 CardInspectedByRole 与 PubliclyOpenedCardIds 均不得自动记入
        fixture.Gateway.NextReply = "请看公屏卡。\n〔展示线索：id=pub-m1〕";
        host.InputText = "看看第一轮公开线索";
        await host.SendAsync();
        await WaitUntilAsync(() => !host.IsBusy);

        var sessionId = host.Session.Session!.SessionId;
        fixture.Gateway.NextReply = "这是给你的线索。\n〔展示线索：id=priv-role-a-m1〕";
        await host.ReplyWhisperAsync(sessionId, "role-a", "给我看线索", ct);

        Assert.Empty(host.Session.Session.EpistemicLedger.CardInspectedByRole);
        Assert.Empty(host.Session.Session.EpistemicLedger.PubliclyOpenedCardIds);

        // 2. 仅 role-a 通过 inspect 点开放大后，只记入 role-a，不影响 role-b，也不污染 PubliclyOpenedCardIds
        var feedSource = new CurrentSessionPublicFeedSource(fixture.Store, () => host.Session);
        var webRoot = Path.Combine(_root, "web-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(webRoot);
        var app = TabletWebHost.Create(content, feedSource, ["--urls", TabletTestEndpoint.ListenUrl], webRoot);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var clientA = new HttpClient(new HttpClientHandler { CookieContainer = new CookieContainer() })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };
            _ = await clientA.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await clientA.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);

            using var inspectRes = await clientA.PostAsJsonAsync(
                "/tablet/cards/pub-m1/inspect",
                new { source = "chat" },
                ct);
            Assert.Equal(HttpStatusCode.OK, inspectRes.StatusCode);

            var ledger = host.Session.Session.EpistemicLedger;
            Assert.Equal(["pub-m1"], ledger.CardInspectedByRole["role-a"].OrderBy(id => id, StringComparer.Ordinal));
            Assert.False(ledger.CardInspectedByRole.ContainsKey("role-b"));
            Assert.Empty(ledger.PubliclyOpenedCardIds);
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Audio_endpoint_blocks_cross_role_access_supports_range_and_records_idempotent_receipts()
    {
        using var fixture = await CreateRichHostAsync(autoRead: false, releasedMaterials: []);
        var package = fixture.Host.Session.Package!;
        var content = new RichTestTabletContent(package);
        var feedSource = new HostTestPublicFeedSource(fixture.Store, fixture.Host);

        var audioRoot = Path.Combine(_root, "audio-cues");
        Directory.CreateDirectory(audioRoot);
        var privateFile = Path.Combine(audioRoot, "role-a-only.mp3");
        // 1 秒静音 WAV 内容即可：端点只测鉴权、Range 与回执，不解码音频。
        await File.WriteAllBytesAsync(privateFile, new byte[2048], TestContext.Current.CancellationToken);
        var publicFile = Path.Combine(audioRoot, "all-table.mp3");
        await File.WriteAllBytesAsync(publicFile, new byte[1024], TestContext.Current.CancellationToken);
        var library = new FakeAudioLibrary(
            new TabletAudioCue("cue-a", privateFile, "audio/mpeg", "role-a", "只给甲"),
            new TabletAudioCue("cue-all", publicFile, "audio/mpeg"));

        var contentRoot = Path.Combine(_root, "tablet-audio");
        Directory.CreateDirectory(contentRoot);
        await using var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            contentRoot,
            whisper: new StoreTabletWhisper(fixture.Store),
            audioLibrary: library);
        var ct = TestContext.Current.CancellationToken;
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var baseUri = new Uri($"http://127.0.0.1:{port}");
            using var anonymous = new HttpClient { BaseAddress = baseUri };
            using var clientA = new HttpClient(new HttpClientHandler { UseCookies = true }) { BaseAddress = baseUri };
            using var clientB = new HttpClient(new HttpClientHandler { UseCookies = true }) { BaseAddress = baseUri };

            // 没有设备会话：401，不泄露音频是否存在。
            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/tablet/audio/cue-a", ct)).StatusCode);

            Assert.Equal(HttpStatusCode.OK, (await clientA.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await clientB.PostAsync("/tablet/claim?roleId=role-b", null, ct)).StatusCode);

            // 仅知道 cueId 不构成实际私发记录：没有成功投递消息时，播放与完成回执都不可用。
            Assert.Equal(HttpStatusCode.NotFound, (await clientA.GetAsync("/tablet/audio/cue-a", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await clientA.PostAsync("/tablet/audio/cue-a/played", null, ct)).StatusCode);

            AudioClipChatBlock PrivateAudio() => new()
            {
                CueId = "cue-a",
                Label = "只给甲",
                Url = "/tablet/audio/cue-a",
                TargetRoleId = "role-a",
            };
            var firstDelivery = await fixture.Host.SendPrivateWhisperAsync("role-a", "第一条私发", [PrivateAudio()], ct);
            var secondDelivery = await fixture.Host.SendPrivateWhisperAsync("role-a", "再次私发", [PrivateAudio()], ct);

            // 投递序号来自已落库的私聊消息；同一个 cue 的两次投递可分别读取。
            Assert.Equal(HttpStatusCode.OK,
                (await clientA.GetAsync($"/tablet/audio/cue-a?deliveryId={firstDelivery.Sequence}", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK,
                (await clientA.GetAsync($"/tablet/audio/cue-a?deliveryId={secondDelivery.Sequence}", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound,
                (await clientA.GetAsync($"/tablet/audio/cue-a?deliveryId={secondDelivery.Sequence + 100}", ct)).StatusCode);

            using (var ranged = new HttpRequestMessage(HttpMethod.Get,
                       $"/tablet/audio/cue-a?deliveryId={firstDelivery.Sequence}"))
            {
                ranged.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(0, 1);
                var response = await clientA.SendAsync(ranged, ct);
                Assert.Equal(HttpStatusCode.PartialContent, response.StatusCode);
                Assert.Equal(2, (await response.Content.ReadAsByteArrayAsync(ct)).Length);
            }

            // 别的角色：403（防串号）；公放音频不绑定角色，任设备可读。
            Assert.Equal(HttpStatusCode.Forbidden, (await clientB.GetAsync("/tablet/audio/cue-a", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await clientB.GetAsync("/tablet/audio/cue-all", ct)).StatusCode);

            // 回执幂等：重复上报不重复计数，也不接受别的角色替别人报。
            Assert.Equal(HttpStatusCode.Forbidden,
                (await clientB.PostAsync($"/tablet/audio/cue-a/played?deliveryId={firstDelivery.Sequence}", null, ct)).StatusCode);
            using (var firstResponse = await clientA.PostAsync(
                       $"/tablet/audio/cue-a/played?deliveryId={firstDelivery.Sequence}", null, ct))
            using (var first = JsonDocument.Parse(await firstResponse.Content.ReadAsStringAsync(ct)))
            {
                Assert.Equal(1, first.RootElement.GetProperty("done").GetInt32());
                Assert.Equal(1, first.RootElement.GetProperty("total").GetInt32());
            }

            using (var secondResponse = await clientA.PostAsync(
                       $"/tablet/audio/cue-a/played?deliveryId={firstDelivery.Sequence}", null, ct))
            using (var second = JsonDocument.Parse(await secondResponse.Content.ReadAsStringAsync(ct)))
            {
                Assert.Equal(1, second.RootElement.GetProperty("done").GetInt32());
                Assert.Equal(["role-a"], second.RootElement.GetProperty("played").EnumerateArray().Select(e => e.GetString()).ToArray());
            }

            Assert.Equal(HttpStatusCode.NotFound,
                (await clientA.PostAsync($"/tablet/audio/cue-a/played?deliveryId={secondDelivery.Sequence + 100}", null, ct)).StatusCode);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Dm_private_audio_push_reaches_only_the_target_role_device_over_sse()
    {
        using var fixture = await CreateRichHostAsync(autoRead: false, releasedMaterials: []);
        var package = fixture.Host.Session.Package!;
        var content = new RichTestTabletContent(package);
        var feedSource = new HostTestPublicFeedSource(fixture.Store, fixture.Host);

        var contentRoot = Path.Combine(_root, "tablet-push");
        Directory.CreateDirectory(contentRoot);
        await using var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            contentRoot);
        var ct = TestContext.Current.CancellationToken;
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var baseUri = new Uri($"http://127.0.0.1:{port}");
            using var clientA = new HttpClient(new HttpClientHandler { UseCookies = true }) { BaseAddress = baseUri };
            using var clientB = new HttpClient(new HttpClientHandler { UseCookies = true }) { BaseAddress = baseUri };
            Assert.Equal(HttpStatusCode.OK, (await clientA.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await clientB.PostAsync("/tablet/claim?roleId=role-b", null, ct)).StatusCode);

            using var eventsA = await clientA.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, ct);
            using var eventsB = await clientB.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, ct);
            using var readerA = new StreamReader(await eventsA.Content.ReadAsStreamAsync(ct));
            using var readerB = new StreamReader(await eventsB.Content.ReadAsStreamAsync(ct));

            var state = app.Services.GetRequiredService<TabletSpikeState>();
            var stream = app.Services.GetRequiredService<TabletEventStream>();
            var pusher = new TabletPrivateWhisperPusher(state, stream);
            var sessionId = state.CaptureCurrentTaskIdentity("app-placeholder").SessionId;
            pusher.Publish(sessionId, "role-a", new PrivateMessage
            {
                Sequence = 1,
                Role = PrivateMessageRole.Assistant,
                Content = "只给甲的录音",
                CreatedAt = DateTimeOffset.UtcNow,
                Blocks = [new AudioClipChatBlock
                {
                    CueId = "cue-a",
                    Label = "只给甲",
                    Url = "/tablet/audio/cue-a",
                    TargetRoleId = "role-a",
                }],
            });

            var chunkA = await ReadUntilAsync(readerA, "cue-a", TimeSpan.FromSeconds(5), ct);
            Assert.Contains("event: whisper", chunkA, StringComparison.Ordinal);
            Assert.Contains("audio_clip", chunkA, StringComparison.Ordinal);

            // 另一个角色的设备不应该收到这条私发事件。
            var chunkB = await ReadUntilAsync(readerB, "NEVER-APPEARS", TimeSpan.FromSeconds(1), ct);
            Assert.DoesNotContain("cue-a", chunkB, StringComparison.Ordinal);
            Assert.DoesNotContain("whisper", chunkB, StringComparison.Ordinal);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    private sealed class FakeAudioLibrary(params TabletAudioCue[] cues) : ITabletAudioLibrary
    {
        private readonly Dictionary<string, TabletAudioCue> _cues = cues.ToDictionary(cue => cue.CueId, StringComparer.Ordinal);

        public bool TryFind(string cueId, out TabletAudioCue cue) => _cues.TryGetValue(cueId, out cue!);
    }

    private sealed class StoreTabletWhisper(IPrivateMessageStore store) : ITabletWhisper
    {
        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(
            string sessionId,
            string roleId,
            CancellationToken cancellationToken) =>
            store.ReadPrivateMessagesAsync(sessionId, roleId, cancellationToken);

        public Task<PrivateMessage?> ReplyAsync(
            string sessionId,
            string roleId,
            string text,
            ConditionalWhisperCommit commitIfCurrent,
            CancellationToken cancellationToken) =>
            throw new NotSupportedException();
    }

    private async Task<RichHostFixture> CreateRichHostAsync(bool autoRead, IReadOnlyList<string> releasedMaterials)
    {
        var store = new SessionStore(Path.Combine(_root, "host-" + Guid.NewGuid().ToString("N") + ".db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var package = CreateRichPackage();
        package = package with
        {
            Phases = [package.Phases[0], package.Phases[1] with { MaterialIds = releasedMaterials }, .. package.Phases.Skip(2)],
        };
        var content = new RichTestTabletContent(package);
        var gateway = new RecordingGateway();
        var tts = new SilentTts();
        var settings = ToolSettings.Default with { ModelId = "synthetic-model", AutoRead = autoRead };
        var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts)
        {
            TabletContent = content,
        };

        await host.LoadPackageAsync(package);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        if (releasedMaterials.Count > 0)
        {
            await host.Session.ExecuteAsync(GameCommandType.Advance);
            await WaitUntilAsync(() => !host.IsBusy);
        }

        gateway.Requests.Clear();
        tts.SpokenTexts.Clear();
        return new RichHostFixture(host, store, gateway, tts);
    }

    private static ScriptPackage CreateRichPackage()
    {
        var basePkg = SyntheticPackage.Create();
        var cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
        {
            ["pub-m1"] = new()
            {
                CardId = "pub-m1",
                DisplayName = "码头账本（权威名）",
                GroupName = "M1",
                SourceOrder = 1,
                FrontAssetId = "a-pub-m1-f",
                BackAssetId = "a-pub-m1-b",
                PreparationState = TabletCardPreparationState.Ready,
            },
            ["pub-m2-unreleased"] = new()
            {
                CardId = "pub-m2-unreleased",
                DisplayName = "二轮密室图（未发放）",
                GroupName = "M2",
                SourceOrder = 1,
                FrontAssetId = "a-pub-m2-f",
                PreparationState = TabletCardPreparationState.Ready,
            },
            ["priv-role-a-m1"] = new()
            {
                CardId = "priv-role-a-m1",
                DisplayName = "甲的密信（权威名）",
                GroupName = "M1",
                SourceOrder = 2,
                FrontAssetId = "a-priv-a-f",
                RequiresGrant = true,
                RecipientRoleId = "role-a",
                PreparationState = TabletCardPreparationState.Ready,
            },
            ["priv-role-b-m1"] = new()
            {
                CardId = "priv-role-b-m1",
                DisplayName = "乙的密信（权威名）",
                GroupName = "M1",
                SourceOrder = 3,
                FrontAssetId = "a-priv-b-f",
                RequiresGrant = true,
                RecipientRoleId = "role-b",
                PreparationState = TabletCardPreparationState.Ready,
            },
            ["grant-only-m1"] = new()
            {
                CardId = "grant-only-m1",
                DisplayName = "待授权专用卡",
                GroupName = "M1",
                SourceOrder = 4,
                FrontAssetId = "a-grant-f",
                RequiresGrant = true,
                RecipientRoleId = null,
                PreparationState = TabletCardPreparationState.Ready,
            },
        };
        var groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
        {
            ["M1"] = new() { GroupName = "M1", Readiness = TabletGroupReadiness.Ready },
            ["M2"] = new() { GroupName = "M2", Readiness = TabletGroupReadiness.Ready },
        };
        var assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
        {
            ["a-pub-m1-f"] = DummyAsset("a-pub-m1-f", TabletAssetKind.CardFront),
            ["a-pub-m1-b"] = DummyAsset("a-pub-m1-b", TabletAssetKind.CardBack),
            ["a-pub-m2-f"] = DummyAsset("a-pub-m2-f", TabletAssetKind.CardFront),
            ["a-priv-a-f"] = DummyAsset("a-priv-a-f", TabletAssetKind.CardFront),
            ["a-priv-b-f"] = DummyAsset("a-priv-b-f", TabletAssetKind.CardFront),
            ["a-grant-f"] = DummyAsset("a-grant-f", TabletAssetKind.CardFront),
        };
        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = new string('a', 64),
            Cards = cards,
            Groups = groups,
            Assets = assets,
            PublicHandbookPageAssetIds = ["hb-1", "hb-2"],
        };
        return basePkg with
        {
            Roles =
            [
                new RoleIndex { RoleId = "role-a", PrivateMaterialRef = "A", SourceSpanIds = ["s6"] },
                new RoleIndex { RoleId = "role-b", PrivateMaterialRef = "B", SourceSpanIds = ["s6"] },
            ],
            Materials =
            [
                new Material { MaterialId = "M1", Label = "第一轮线索", SourceSpanIds = ["s5"] },
                new Material { MaterialId = "M2", Label = "第二轮线索", SourceSpanIds = ["s5"] },
            ],
            Phases =
            [
                basePkg.Phases[0],
                basePkg.Phases[1] with { MaterialIds = ["M1", "M2"] },
                basePkg.Phases[2],
                basePkg.Phases[3],
            ],
            Tablet = manifest,
        };
    }

    private static TabletAsset DummyAsset(string id, TabletAssetKind kind) => new()
    {
        AssetId = id,
        RelativePath = id + ".png",
        ContentHash = new string('1', 64),
        Kind = kind,
        SourceFileId = "f1",
        SourcePageNumber = 1,
    };

    private static Session StartedSession(ScriptPackage package, IReadOnlyList<string> releasedMaterials) => new()
    {
        SessionId = "s-test",
        PackageId = package.PackageId,
        PackageVersion = package.Version,
        ManifestHash = package.ManifestHash,
        State = SessionState.Playing,
        CurrentPhaseId = package.Phases[1].PhaseId,
        Revision = 1,
        ReleasedMaterialIds = releasedMaterials,
    };

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 150 && !condition(); i++)
        {
            await Task.Delay(20, TestContext.Current.CancellationToken);
        }

        Assert.True(condition(), "等待异步操作完成超时。");
    }

    private static async Task WaitUntilAsync(Func<Task<bool>> condition)
    {
        for (var i = 0; i < 150; i++)
        {
            if (await condition())
            {
                return;
            }

            await Task.Delay(20, TestContext.Current.CancellationToken);
        }

        Assert.Fail("等待异步条件超时。");
    }

    private static async Task<string> ReadUntilAsync(StreamReader reader, string marker, TimeSpan timeout, CancellationToken cancellationToken)
    {
        using var bounded = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        bounded.CancelAfter(timeout);
        var text = new StringBuilder();
        try
        {
            while (await reader.ReadLineAsync(bounded.Token) is { } line)
            {
                text.AppendLine(line);
                if (line.Contains(marker, StringComparison.Ordinal))
                {
                    break;
                }
            }
        }
        catch (OperationCanceledException)
        {
        }

        return text.ToString();
    }

    private sealed class RichHostFixture(HostViewModel host, SessionStore store, RecordingGateway gateway, SilentTts tts) : IDisposable
    {
        public HostViewModel Host { get; } = host;
        public SessionStore Store { get; } = store;
        public RecordingGateway Gateway { get; } = gateway;
        public SilentTts Tts { get; } = tts;

        public void Dispose()
        {
            Host.Dispose();
            Store.Dispose();
        }
    }

    private sealed class RichTestTabletContent : ITabletContent
    {
        private readonly TabletManifest _manifest;

        public RichTestTabletContent(ScriptPackage package)
        {
            StoryTitle = package.Title;
            _manifest = package.Tablet!;
            Roles = package.Roles.Select(r => new TabletRole(r.RoleId, r.RoleId)).ToArray();
            Cards = TabletQueries.BuildCatalog(_manifest);
            RoleBooks = package.Roles.ToDictionary(
                r => r.RoleId,
                r => new RoleBookText
                {
                    RoleId = r.RoleId,
                    Chapters = [],
                    SourcePageAssetIds = ["p1"],
                    Confidence = new RoleBookTextConfidence { TotalBlocks = 0, EmptyOrSuspectBlocks = 0, HasSourcePages = true },
                },
                StringComparer.Ordinal);
        }

        public string StoryTitle { get; }
        public IReadOnlyList<TabletRole> Roles { get; }
        public IReadOnlyList<TabletCatalogItem> Cards { get; }
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; }
        public int PublicHandbookPageCount => _manifest.PublicHandbookPageAssetIds.Count;

        public bool RequiresCardGrant(string cardId) =>
            _manifest.Cards.TryGetValue(cardId, out var card) && card.RequiresGrant;

        public string? GetCardRecipientRoleId(string cardId) =>
            _manifest.Cards.TryGetValue(cardId, out var card) ? card.RecipientRoleId : null;

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = "application/octet-stream";
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "application/octet-stream";
            return false;
        }
    }

    private sealed class HostTestPublicFeedSource(SessionStore store, HostViewModel host) : IPublicFeedSource, ISessionSnapshotReader
    {
        public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot() =>
            (host.Session.Package, host.Session.Session);

        public async Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            var session = host.Session.Session;
            if (session is null)
            {
                return new PublicFeedSnapshot { SessionId = string.Empty, Messages = [], NextSequence = after };
            }

            var messages = await store.ReadPublicMessagesAsync(session.SessionId, after, 200, cancellationToken);
            var next = messages.Count > 0 ? messages[^1].Sequence : after;
            return new PublicFeedSnapshot
            {
                SessionId = session.SessionId,
                PhaseId = session.CurrentPhaseId ?? string.Empty,
                PhaseTitle = host.Session.PhaseTitle,
                Messages = messages,
                NextSequence = next,
            };
        }
    }

    private sealed class DirectTabletSpeechBridge(HostViewModel host) : ITabletSpeech
    {
        public bool IsBusy => host.IsBusy;
        public bool IsSpeaking => host.IsSpeaking;

        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(host.SubmitTabletSpeech(roleName, text));

        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text, IReadOnlyList<ClueCardRef>? attachedCards, Func<string?, bool> isCurrent) =>
            Task.FromResult(host.SubmitTabletSpeech(roleName, text, attachedCards));

        public bool StopSpeaking() => host.StopSpeakingForTablet();
    }

    private sealed class DirectTabletWhisperBridge(HostViewModel host) : ITabletWhisper
    {
        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(string sessionId, string roleId, CancellationToken cancellationToken) =>
            host.ReadWhispersAsync(sessionId, roleId, cancellationToken);

        public Task<PrivateMessage?> ReplyAsync(string sessionId, string roleId, string text, ConditionalWhisperCommit commitIfCurrent, CancellationToken cancellationToken) =>
            host.ReplyWhisperForTabletAsync(sessionId, roleId, text, commitIfCurrent, cancellationToken);

        public Task<PrivateMessage?> ReplyAsync(
            string sessionId,
            string roleId,
            string text,
            IReadOnlyList<ClueCardRef>? attachedCards,
            ConditionalWhisperCommit commitIfCurrent,
            CancellationToken cancellationToken) =>
            host.ReplyWhisperForTabletAsync(sessionId, roleId, text, attachedCards, commitIfCurrent, cancellationToken);
    }

    private sealed class RecordingGateway : IMagpieGateway
    {
        public List<MagpieCompletionRequest> Requests { get; } = [];
        public IReadOnlyList<string>? Deltas { get; set; }
        public TaskCompletionSource? ContinueAfterFirstDelta { get; set; }
        public string NextReply { get; set; } = "测试默认回复";

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["synthetic-model"]);

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            Requests.Add(request);
            if (Deltas is not { } deltas)
            {
                yield return new MagpieStreamChunk(NextReply);
                yield break;
            }

            Deltas = null;
            for (var i = 0; i < deltas.Count; i++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                yield return new MagpieStreamChunk(deltas[i]);
                if (i == 0 && ContinueAfterFirstDelta is { } gate)
                {
                    await gate.Task.WaitAsync(cancellationToken);
                }
            }
        }

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            return Task.FromResult(NextReply);
        }
    }

    private sealed class SilentTts : ITtsService
    {
        public bool IsSpeaking => false;
        public List<string> SpokenTexts { get; } = [];
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            SpokenTexts.Add(item.SafeText);
            return Task.CompletedTask;
        }
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }

    private sealed class SteppingTimeProvider : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow()
        {
            _now = _now.AddSeconds(10);
            return _now;
        }
    }
}
