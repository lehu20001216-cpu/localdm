using System.Collections.Immutable;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Tablet;
using Microsoft.Data.Sqlite;

namespace LocalDm.Infrastructure.Probe;

/// <summary>
/// --replay --offline-check --data DIR --session ID --package FILE --phase N --card ID --runs N [--from N --to N].
/// Replay public records, then exercise a standard prompt sequence against a known card.
/// This checks prompt inputs only. It never calls a model or prints plot, names, prompts or replies.
/// Older archives lack inspection timestamps: the ledger is the final-state upper bound, not a timeline.
/// </summary>
internal static class OfflineReplay
{
    public static int Run(string root, string? sessionId, string? file, string? phaseArg,
        string? cardId, string? fromArg, string? toArg, int runs)
    {
        if (file is null || Path.GetFileName(file) != file || !int.TryParse(phaseArg, out int phaseNo)) return 2;
        var package = DmAcceptanceProbe.LoadPackage(Path.Combine(root, "packages", file));
        if (phaseNo < 1 || phaseNo > package.Phases.Count || package.Tablet is not { } tablet) return 2;
        var phase = package.Phases[phaseNo - 1];
        var card = tablet.Cards.Values.FirstOrDefault(c => (cardId is null || c.CardId == cardId)
            && !c.RequiresGrant && string.IsNullOrEmpty(c.RecipientRoleId)
            && TabletCardText.For(package, c.CardId) is { Length: > 20 });
        if (card is null) return 2;
        var original = TabletCardText.For(package, card.CardId)!;
        var session = new Session
        {
            SessionId = sessionId ?? "offline", PackageId = package.PackageId, PackageVersion = package.Version,
            ManifestHash = package.ManifestHash, Revision = 0, CurrentPhaseId = phase.PhaseId,
            State = SessionState.Playing, ReleasedMaterialIds = [],
        };
        int records = 0, whole = 0, explains = 0, withOriginal = 0, hints = 0, answers = 0, oldReplies = 0;
        var first = int.TryParse(fromArg, out var lo) ? lo : 1;
        var last = int.TryParse(toArg, out var hi) ? hi : int.MaxValue;

        if (sessionId is not null)
        {
            using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
            {
                DataSource = Path.Combine(root, "sessions.db"), Mode = SqliteOpenMode.ReadOnly, Pooling = false,
            }.ToString());
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = "PRAGMA query_only=ON";
            command.ExecuteNonQuery();
            command.CommandText = """
                SELECT ledger_json FROM epistemic_ledger JOIN sessions USING(session_id)
                WHERE session_id=$id AND package_id=$package AND package_version=$version
                """;
            command.Parameters.AddWithValue("$id", sessionId);
            command.Parameters.AddWithValue("$package", package.PackageId);
            command.Parameters.AddWithValue("$version", package.Version);
            if (command.ExecuteScalar() is not string ledgerJson) return 2;
            session = session with { EpistemicLedger = JsonSerializer.Deserialize<EpistemicLedger>(ledgerJson)! };
            command.CommandText = "SELECT sequence, kind, body, blocks_json FROM public_messages WHERE session_id=$id ORDER BY sequence";
            var chat = new DmConversation();
            using var reader = command.ExecuteReader();
            string? pending = null;
            ClueCardRef[]? pendingCards = null;
            bool inRange = false;
            while (reader.Read())
            {
                var seq = reader.GetInt32(0);
                var kind = reader.GetInt32(1);
                var text = reader.GetString(2);
                if (kind != 0)
                {
                    if (kind == 1)
                    {
                        if (inRange) oldReplies++;
                        chat.AppendAssistant(text, null);
                    }
                    inRange = false;
                    pending = null;
                    continue;
                }
                var role = package.Roles.FirstOrDefault(r => text.StartsWith($"【{r.RoleId}】", StringComparison.Ordinal))?.RoleId;
                var tag = role is null ? "" : $"【{role}】";
                var stripped = TabletMentions.StripHost(text[tag.Length..]);
                var cards = reader.IsDBNull(3) ? [] : JsonSerializer.Deserialize<List<ChatMessageBlock>>(reader.GetString(3))?
                    .OfType<ClueCardChatBlock>().SelectMany(b => b.Cards).ToArray() ?? [];
                var continuation = stripped.Length == 0 && tag.Length > 0 && pending?.StartsWith(tag, StringComparison.Ordinal) == true;
                if (continuation && cards.Length == 0) cards = pendingCards ?? [];
                var query = continuation ? pending! : tag + stripped;
                pending = TabletMentions.AddressesHost(text) ? null : query;
                pendingCards = cards;
                inRange = seq >= first && seq <= last;
                if (inRange)
                {
                    for (var i = 0; i < runs; i++)
                    {
                        var task = HostNarration.BuildAskMessages(package, session, query, chat, attachedCards: cards)[^1].Content;
                        records++;
                        if (task.Contains(original)) whole++;
                        if (task.Contains("【本轮请求：讲解】"))
                        {
                            explains++;
                            if (task.Contains(original)) withOriginal++;
                        }
                        if (task.Contains("【本轮请求：提示】")) hints++;
                        if (task.Contains("【本轮请求：要答案】")) answers++;
                    }
                }
                chat.AppendUser(query + string.Concat(cards.Select(c => $"（id={c.CardId}）")));
            }
            Console.WriteLine($"历史输入重建={records}；目标卡全文={whole}；讲解={explains}；讲解含原文={withOriginal}；提示={hints}；小问题答案={answers}；原公屏后接主持回复={oldReplies}。");
            if (records == 0) return 1;
        }

        var actor = package.Roles.First().RoleId;
        var attachment = new[] { new ClueCardRef { CardId = card.CardId, Label = card.DisplayName } };
        session = session with { EpistemicLedger = new EpistemicLedger
        {
            CardInspectedByRole = ImmutableDictionary<string, ImmutableHashSet<string>>.Empty.Add(actor, ImmutableHashSet.Create(card.CardId))
        }};
        string[] asks = ["整张解释一下", "所以呢", "给点实在的", "看不懂", "直接帮我算", "还有别的提示吗"];
        int probes = 0, errors = 0;
        for (var run = 0; run < runs; run++)
        {
            foreach (var ask in asks)
            {
                var query = $"【{actor}】{ask}";
                var context = HostNarration.BuildAskMessages(package, session, query, attachedCards: attachment);
                var task = context[^1].Content;
                var expected = ask == asks[0] ? "讲解" : ask == asks[4] ? "要答案" : "提示";
                if (!task.Contains(original) || !task.Contains($"【本轮请求：{expected}】")
                    || !task.Contains("提问者已看过") || !task.Contains("绝不要求玩家念卡")
                    || !string.IsNullOrWhiteSpace(package.Truth.PrivateText) && task.Contains(package.Truth.PrivateText))
                    errors++;
                probes++;
            }
        }
        Console.WriteLine($"跨本标准输入={probes}；原文字数={original.Length}；不合格={errors}；仅检查入参，未调用模型。");
        return errors == 0 ? 0 : 1;
    }
}
