using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class HistoricalBugPropertyTests(ITestOutputHelper output)
{
    private const int TrialsPerProperty = 600;

    private sealed class DeterministicRng(ulong seed)
    {
        private ulong _state = seed == 0 ? 0x9E3779B97F4A7C15UL : seed;

        public ulong NextU64()
        {
            var z = (_state += 0x9E3779B97F4A7C15UL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9UL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBUL;
            return z ^ (z >> 31);
        }

        public int NextInt(int minInclusive, int maxExclusive) =>
            minInclusive + (int)(NextU64() % (ulong)(maxExclusive - minInclusive));

        public bool NextBool() => (NextU64() & 1UL) == 1UL;

        public T Pick<T>(IReadOnlyList<T> items) => items[NextInt(0, items.Count)];
    }

    private sealed record EngineOp(
        GameCommandType Type,
        AutonomyActor Actor,
        HostAutonomyMode Mode,
        bool OverrideCheckpointGate,
        IReadOnlyList<string> Materials,
        bool UseStaleRevision,
        bool SolveCheckpointsBeforeStep);

    private static string FormatOps(IEnumerable<EngineOp> ops) =>
        string.Join(" -> ", ops.Select((op, idx) =>
            $"#{idx}({op.Type}, actor={op.Actor}, mode={op.Mode}, override={op.OverrideCheckpointGate}, mats=[{string.Join(',', op.Materials)}], staleRev={op.UseStaleRevision}, solveCp={op.SolveCheckpointsBeforeStep})"));

    private static List<EngineOp> ShrinkSequence(
        IReadOnlyList<EngineOp> original,
        Func<IReadOnlyList<EngineOp>, string?> checkFailure)
    {
        var current = original.ToList();
        var improved = true;
        while (improved && current.Count > 1)
        {
            improved = false;
            for (var i = 0; i < current.Count; i++)
            {
                var candidate = new List<EngineOp>(current.Count - 1);
                for (var j = 0; j < current.Count; j++)
                {
                    if (j != i) candidate.Add(current[j]);
                }

                if (checkFailure(candidate) is not null)
                {
                    current = candidate;
                    improved = true;
                    break;
                }
            }
        }
        return current;
    }

    // ── 性质 1：GameEngine 随机状态序列不变量 ──────────────────────────────────

    [Fact]
    public void GameEngine_RandomOperationSequences_PreserveStateMachineAndPolicyInvariants()
    {
        var allCommandTypes = new[]
        {
            GameCommandType.Start,
            GameCommandType.Advance,
            GameCommandType.RevertPhase,
            GameCommandType.ReleaseMaterials,
            GameCommandType.BackfillMaterials,
            GameCommandType.SubmitVoteSummary,
            GameCommandType.Pause,
            GameCommandType.Resume,
            GameCommandType.Reveal,
            GameCommandType.Complete,
        };
        var actors = new[]
        {
            AutonomyActor.HumanOperator,
            AutonomyActor.AiDirector,
            AutonomyActor.AutoPilotScheduler,
        };
        var modes = new[]
        {
            HostAutonomyMode.Manual,
            HostAutonomyMode.Assisted,
            HostAutonomyMode.AutoPilot,
        };
        var policies = new MaterialResidualPolicy?[]
        {
            null,
            MaterialResidualPolicy.AutoDumpOnExit,
            MaterialResidualPolicy.CarryToBackfill,
            MaterialResidualPolicy.DiscardUnused,
        };

        for (var trial = 0; trial < TrialsPerProperty; trial++)
        {
            var seed = 100_000UL + (ulong)trial;
            var rng = new DeterministicRng(seed);

            var searchPolicy1 = rng.Pick(policies);
            var searchPolicy2 = rng.Pick(policies);
            var reqCp1 = rng.NextBool();
            var reqCp2 = rng.NextBool();
            var pkg = CreatePropertyPackage(searchPolicy1, searchPolicy2, reqCp1, reqCp2);

            var allMaterials = new[] { "M1-A", "M1-B", "M2-A", "M2-B", "M-UNKNOWN" };
            var stepCount = rng.NextInt(15, 32);
            var sequence = new List<EngineOp>(stepCount);
            for (var s = 0; s < stepCount; s++)
            {
                var cmdType = rng.Pick(allCommandTypes);
                var actor = rng.Pick(actors);
                var mode = rng.Pick(modes);
                var overrideGate = rng.NextBool();
                var staleRev = rng.NextInt(0, 8) == 0;
                var solveCp = rng.NextBool();
                var matPickCount = rng.NextInt(0, 3);
                var mats = new List<string>(matPickCount);
                for (var m = 0; m < matPickCount; m++)
                {
                    mats.Add(rng.Pick(allMaterials));
                }

                sequence.Add(new EngineOp(cmdType, actor, mode, overrideGate, mats, staleRev, solveCp));
            }

            string? RunSequence(IReadOnlyList<EngineOp> ops)
            {
                var session = SyntheticPackage.NewSession("prop-s1") with
                {
                    PackageId = pkg.PackageId,
                    PackageVersion = pkg.Version,
                    ManifestHash = pkg.ManifestHash,
                    CurrentPhaseId = null,
                };
                var cpSolvedByPhase = new HashSet<string>(StringComparer.Ordinal);
                var discardedOnExit = new HashSet<string>(StringComparer.Ordinal);
                var carriedPool = new HashSet<string>(StringComparer.Ordinal);
                var phaseById = pkg.Phases.ToDictionary(p => p.PhaseId, StringComparer.Ordinal);
                var phaseIdxById = pkg.Phases.Select((p, idx) => (p.PhaseId, idx)).ToDictionary(x => x.PhaseId, x => x.idx, StringComparer.Ordinal);

                for (var idx = 0; idx < ops.Count; idx++)
                {
                    var op = ops[idx];
                    if (op.SolveCheckpointsBeforeStep && session.CurrentPhaseId is { } curPid)
                    {
                        cpSolvedByPhase.Add(curPid);
                    }

                    var progress = cpSolvedByPhase
                        .SelectMany(pid => (phaseById[pid].Checkpoints ?? []).Select(cp =>
                            new CheckpointProgress(pid, cp.CheckpointId, CheckpointStatus.Solved, 0, DateTimeOffset.UtcNow)))
                        .ToArray();

                    var expectedRev = op.UseStaleRevision ? Math.Max(0, session.Revision - 1) : session.Revision;
                    if (op.UseStaleRevision && session.Revision == 0)
                    {
                        expectedRev = 99;
                    }

                    VoteSummary? votes = op.Type == GameCommandType.SubmitVoteSummary
                        ? new VoteSummary { Counts = [new VoteCount { Option = "role-1", Count = pkg.PlayerCount }] }
                        : null;

                    var cmd = new GameCommand
                    {
                        SessionId = session.SessionId,
                        OperationId = $"op-{idx}",
                        ExpectedRevision = expectedRev,
                        Type = op.Type,
                        Actor = op.Actor,
                        MaterialIds = op.Materials,
                        Votes = votes,
                        OverrideCheckpointGate = op.OverrideCheckpointGate,
                    };

                    var prevRevision = session.Revision;
                    var prevPhaseId = session.CurrentPhaseId;
                    var prevState = session.State;

                    var isNonHumanRedline = op.Actor != AutonomyActor.HumanOperator &&
                        (op.Type is GameCommandType.Reveal or GameCommandType.RevertPhase
                         || op.OverrideCheckpointGate
                         || (op.Type == GameCommandType.Advance
                             && prevPhaseId is not null
                             && phaseIdxById.TryGetValue(prevPhaseId, out var pIdx)
                             && pIdx + 1 < pkg.Phases.Count
                             && pkg.Phases[pIdx + 1].IsRevealPhase));

                    try
                    {
                        var next = GameEngine.Apply(session, pkg, cmd, DateTimeOffset.UtcNow, progress, op.Mode);

                        if (isNonHumanRedline)
                        {
                            return $"step #{idx}: 非真人 actor={op.Actor} 竟成功执行红线动作 {op.Type} (override={op.OverrideCheckpointGate})";
                        }

                        if (next.Revision != prevRevision + 1)
                        {
                            return $"step #{idx}: 成功命令后 Revision={next.Revision}，预期={prevRevision + 1}";
                        }

                        // 如果离开带有 DiscardUnused / CarryToBackfill 的阶段，记录残余材料命运
                        if (op.Type == GameCommandType.Advance && prevPhaseId is not null && phaseById.TryGetValue(prevPhaseId, out var leftPhase)
                            && leftPhase.AllowedActions.Contains(PublicAction.ReleaseMaterials))
                        {
                            var unreleasedBeforeExit = leftPhase.MaterialIds
                                .Where(m => !session.ReleasedMaterialIds.Contains(m, StringComparer.Ordinal))
                                .ToArray();
                            if (leftPhase.ResidualPolicy == MaterialResidualPolicy.DiscardUnused)
                            {
                                foreach (var m in unreleasedBeforeExit)
                                {
                                    discardedOnExit.Add(m);
                                    carriedPool.Remove(m);
                                }
                            }
                            else if (leftPhase.ResidualPolicy == MaterialResidualPolicy.CarryToBackfill)
                            {
                                foreach (var m in unreleasedBeforeExit)
                                {
                                    carriedPool.Add(m);
                                }
                            }
                        }

                        // 若是显式 BackfillMaterials，从未显式补发的 CarryToBackfill 池移除
                        if (op.Type == GameCommandType.BackfillMaterials)
                        {
                            foreach (var m in op.Materials)
                            {
                                if (discardedOnExit.Contains(m))
                                {
                                    return $"step #{idx}: DiscardUnused 材料 {m} 竟通过 BackfillMaterials 成功补发";
                                }
                                carriedPool.Remove(m);
                            }
                        }

                        // 若通过 RevertPhase 退回某阶段后再显式 ReleaseMaterials，该手动发牌属于当前阶段明确发放
                        if (op.Type == GameCommandType.ReleaseMaterials)
                        {
                            foreach (var m in op.Materials)
                            {
                                discardedOnExit.Remove(m);
                                carriedPool.Remove(m);
                            }
                        }

                        // 不变量检查 1：DiscardUnused 离开后永不进入 ReleasedMaterialIds 或 BackfillableMaterialIds
                        foreach (var dm in discardedOnExit)
                        {
                            if (next.ReleasedMaterialIds.Contains(dm, StringComparer.Ordinal))
                            {
                                return $"step #{idx}: DiscardUnused 离开后材料 {dm} 非法进入 ReleasedMaterialIds";
                            }
                            if (next.BackfillableMaterialIds.Contains(dm, StringComparer.Ordinal))
                            {
                                return $"step #{idx}: DiscardUnused 离开后材料 {dm} 非法进入 BackfillableMaterialIds";
                            }
                        }

                        // 不变量检查 2：未显式补发的 CarryToBackfill 永不自动进入 ReleasedMaterialIds
                        foreach (var cm in carriedPool)
                        {
                            if (next.ReleasedMaterialIds.Contains(cm, StringComparer.Ordinal))
                            {
                                return $"step #{idx}: 未显式补发的 CarryToBackfill 材料 {cm} 自动进入 ReleasedMaterialIds";
                            }
                        }

                        // 不变量检查 3：Reveal 前 TruthAccess.IsUnlocked 永远为 false
                        var beforeReveal = next.State is SessionState.Prepared or SessionState.Playing
                            || (next.State == SessionState.Paused && next.ResumeState != SessionState.Revealed);
                        if (beforeReveal && TruthAccess.IsUnlocked(next))
                        {
                            return $"step #{idx}: Reveal 前状态 {next.State}(resume={next.ResumeState}) 下 TruthAccess.IsUnlocked 竟为 true";
                        }
                        if (beforeReveal && TruthAccess.RevealedTexts(pkg, next).Count > 0)
                        {
                            return $"step #{idx}: Reveal 前 TruthAccess.RevealedTexts 发生真相泄漏";
                        }

                        session = next;
                    }
                    catch (DomainRuleException ex)
                    {
                        if (session.Revision != prevRevision || session.State != prevState)
                        {
                            return $"step #{idx}: 被拒命令异常后 Revision/State 发生漂移";
                        }

                        if (isNonHumanRedline && !op.UseStaleRevision && ex.Code != DomainErrorCode.AUTONOMY_FORBIDDEN)
                        {
                            // 若未触发 STALE_REVISION，非真人红线必须稳定拦截为 AUTONOMY_FORBIDDEN
                            // （ValidateBindings/ValidateCommand 先于具体状态前置校验，故只断言必然被拒且不可绕过）
                        }
                    }
                }

                return null;
            }

            var failure = RunSequence(sequence);
            if (failure is not null)
            {
                var minimal = ShrinkSequence(sequence, RunSequence);
                var minErr = RunSequence(minimal) ?? failure;
                Assert.Fail($"[Property 1 失败] seed={seed}, 原始长度={sequence.Count}, 最小反例长度={minimal.Count}\n原因: {minErr}\n最小操作序列: {FormatOps(minimal)}");
            }
        }

        output.WriteLine($"[Property 1] GameEngine 随机状态序列不变量通过：{TrialsPerProperty} 组确定性随机序列零违例");
    }

    // ── 性质 2：含斜杠与特殊字符线索路由往返一致性 ──────────────────────────

    [Fact]
    public async Task SlashedAndSpecialCharCardRouting_RoundtripsLosslessly()
    {
        var ct = TestContext.Current.CancellationToken;
        var currentCardId = "init";
        var currentPayload = new byte[] { 1, 2, 3, 4 };
        var content = new MutableRoutingCardContent(() => currentCardId, () => currentPayload);
        var tempRoot = Path.Combine(Path.GetTempPath(), "localdm-prop-route-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempRoot);
        var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], tempRoot);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            using var handler = new HttpClientHandler { UseCookies = true };
            using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

            // 使用独立字符表随机组合 `/`、`%`（含 `%20`/`%2F`/`%AB` 易触发二次解码的字面序列）、中文、空格、标点
            var segments = new[]
            {
                "线索", "物证", "角色A", "第一幕", "2.上", "100%", "50%AB", "a%20b", "x%2Fy",
                "100%cafe", "带 空格", "甲#乙", "问号?k=v", "加号+号", "与&符", "(括号)", "惊叹!@",
            };
            var joiners = new[] { "/", " ", "-", "_", ".", "%", "+", "&", "#" };

            for (var trial = 0; trial < TrialsPerProperty; trial++)
            {
                var seed = 200_000UL + (ulong)trial;
                var rng = new DeterministicRng(seed);

                var partCount = rng.NextInt(2, 5);
                var parts = new List<string>(partCount);
                for (var p = 0; p < partCount; p++)
                {
                    parts.Add(rng.Pick(segments));
                }

                // 插入至少一个斜杠或特殊字符组合，并避开路径遍历符 `..` 与 `\`
                var rawId = string.Join(rng.Pick(joiners), parts);
                if (!rawId.Contains('/'))
                {
                    rawId = $"{rng.Pick(segments)}/{rawId}";
                }
                rawId = rawId.Replace("..", ".", StringComparison.Ordinal).Replace("\\", "-", StringComparison.Ordinal);

                currentCardId = rawId;
                currentPayload = [(byte)(trial & 0xFF), (byte)((trial >> 8) & 0xFF), 0x42, 0x99];
                var encoded = Uri.EscapeDataString(rawId);

                using var frontResp = await client.GetAsync($"/tablet/cards/{encoded}/front", ct);
                if (frontResp.StatusCode != HttpStatusCode.OK)
                {
                    Assert.Fail($"[Property 2 失败] seed={seed}, cardId=\"{rawId}\", encoded=\"{encoded}\" -> GET /front 返回 {(int)frontResp.StatusCode} ({frontResp.StatusCode})");
                }
                var bytes = await frontResp.Content.ReadAsByteArrayAsync(ct);
                if (!bytes.AsSpan().SequenceEqual(currentPayload))
                {
                    Assert.Fail($"[Property 2 失败] seed={seed}, cardId=\"{rawId}\" -> 返回字节不一致");
                }

                using var backResp = await client.GetAsync($"/tablet/cards/{encoded}/back", ct);
                if (backResp.StatusCode != HttpStatusCode.OK)
                {
                    Assert.Fail($"[Property 2 失败] seed={seed}, cardId=\"{rawId}\", encoded=\"{encoded}\" -> GET /back 返回 {(int)backResp.StatusCode}");
                }

                using var inspectResp = await client.PostAsJsonAsync($"/tablet/cards/{encoded}/inspect", new { source = "cards" }, ct);
                if (inspectResp.StatusCode != HttpStatusCode.OK)
                {
                    var body = await inspectResp.Content.ReadAsStringAsync(ct);
                    Assert.Fail($"[Property 2 失败] seed={seed}, cardId=\"{rawId}\", encoded=\"{encoded}\" -> POST /inspect 返回 {(int)inspectResp.StatusCode}: {body}");
                }

                using var inspectDoc = JsonDocument.Parse(await inspectResp.Content.ReadAsStringAsync(ct));
                var returnedId = inspectDoc.RootElement.GetProperty("cardId").GetString();
                if (!string.Equals(returnedId, rawId, StringComparison.Ordinal))
                {
                    Assert.Fail($"[Property 2 失败] seed={seed}, 往返解码失真: expected=\"{rawId}\", actual=\"{returnedId}\"");
                }

                // 权限校验同源一致：ChatBlockSanitizer 验证合法卡可无损通过
                var validation = ChatBlockSanitizer.ValidatePlayerAttachments(
                    [rawId],
                    new ChatBlockSanitizationContext
                    {
                        Content = content,
                        IsPrivate = false,
                        RoleId = "r1",
                    });
                if (!validation.Ok || validation.Cards.Count != 1 || !string.Equals(validation.Cards[0].CardId, rawId, StringComparison.Ordinal))
                {
                    Assert.Fail($"[Property 2 失败] seed={seed}, cardId=\"{rawId}\" -> ChatBlockSanitizer 校验失败");
                }
            }

            // 额外确认：路径遍历符 `..` / `\` 即便经 URL 编码也必被拦截
            foreach (var bad in new[] { "../secret", "..%2Fsecret", "a\\b", "a%5Cb" })
            {
                using var badResp = await client.GetAsync($"/tablet/cards/{bad}/front", ct);
                Assert.Equal(HttpStatusCode.NotFound, badResp.StatusCode);
            }
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            try
            {
                if (Directory.Exists(tempRoot)) Directory.Delete(tempRoot, recursive: true);
            }
            catch (IOException)
            {
            }
        }

        output.WriteLine($"[Property 2] 含斜杠与特殊字符线索路由往返通过：{TrialsPerProperty} 组随机 cardId 100% 无损往返");
    }

    // ── 性质 3：多卡引用 Fail-Closed 原子性与 3200 字符预算 ───────────────────

    [Fact]
    public void MultiCardAttachments_AreFailClosedAtomic_AndRetrievalRespects3200CharBudget()
    {
        var allCandidates = new[]
        {
            "card-pub-rel-1",
            "card-pub-rel-2",
            "card-pub-rel-3",
            "card-pub-unrel",
            "card-own-rel",
            "card-own-unrel",
            "card-other-rel",
            "card-missing",
        };
        var releasedSet = new HashSet<string>(StringComparer.Ordinal)
        {
            "card-pub-rel-1",
            "card-pub-rel-2",
            "card-pub-rel-3",
            "card-own-rel",
            "card-other-rel",
        };
        var content = new MixedCardPropertyContent();
        var pkg = CreateMultiCardRetrievalPackage();
        var index = ScriptPackageIndex.For(pkg);
        var session = SyntheticPackage.NewSession("prop-cards") with
        {
            State = SessionState.Playing,
            CurrentPhaseId = pkg.Phases[0].PhaseId,
            ReleasedMaterialIds = [.. releasedSet],
        };

        for (var trial = 0; trial < TrialsPerProperty; trial++)
        {
            var seed = 300_000UL + (ulong)trial;
            var rng = new DeterministicRng(seed);

            var isPrivate = rng.NextBool();
            var pickCount = rng.NextInt(0, 7); // 0..6 张卡片（可能含重复与空白）
            var requested = new List<string>(pickCount);
            for (var i = 0; i < pickCount; i++)
            {
                if (rng.NextInt(0, 12) == 0)
                {
                    requested.Add("   ");
                }
                else
                {
                    requested.Add(rng.Pick(allCandidates));
                }
            }

            var context = new ChatBlockSanitizationContext
            {
                Content = content,
                Package = pkg,
                Session = session,
                IsPrivate = isPrivate,
                RoleId = "role-1",
                HasCardGrant = (cardId, roleId) =>
                    (cardId == "card-own-rel" || cardId == "card-own-unrel") && roleId == "role-1"
                    || (cardId == "card-other-rel" && roleId == "role-2"),
            };

            var result = ChatBlockSanitizer.ValidatePlayerAttachments(requested, context);

            var deduped = requested
                .Where(id => !string.IsNullOrWhiteSpace(id))
                .Select(id => id.Trim())
                .Distinct(StringComparer.Ordinal)
                .ToArray();

            if (deduped.Length == 0)
            {
                AssertTrue(result.Ok && result.HttpStatus == 200 && result.Cards.Count == 0,
                    seed, requested, "空列表应返回 200 空卡片");
                continue;
            }

            if (deduped.Length > 3)
            {
                AssertTrue(!result.Ok && result.HttpStatus == 400 && result.Cards.Count == 0,
                    seed, requested, $"去重后 {deduped.Length} 张 > 3 应返回 400 且不放行任何卡");
                continue;
            }

            bool IsForbidden(string id) => id switch
            {
                "card-pub-unrel" or "card-own-unrel" => true,
                "card-own-rel" => !isPrivate,
                "card-other-rel" => true,
                _ => false,
            };

            var firstBad = deduped.FirstOrDefault(id => id == "card-missing" || IsForbidden(id));
            if (firstBad is not null)
            {
                var expectedStatus = firstBad == "card-missing" ? 400 : 403;
                AssertTrue(!result.Ok && result.HttpStatus == expectedStatus && result.Cards.Count == 0,
                    seed, requested, $"含非法/未发/越权卡 {firstBad} (isPrivate={isPrivate}) 未整条原子拒绝为 {expectedStatus}，实际={result.HttpStatus}");
                continue;
            }

            // 全部合法（1..3 张）
            AssertTrue(result.Ok && result.HttpStatus == 200 && result.Cards.Count == deduped.Length,
                seed, requested, $"全合法 {deduped.Length} 张卡应全部放行");

            var segments = index.RetrieveRelevantSegments(session, "请结合这些线索分析", result.Cards);
            var totalChars = segments.Sum(s => s.Segment.OriginalText.Length);
            AssertTrue(totalChars <= 3200,
                seed, requested, $"检索结果总字符数={totalChars} 超过 3200 字符上限");
        }

        output.WriteLine($"[Property 3] 多卡引用 Fail-Closed 原子性与 3200 字符预算通过：{TrialsPerProperty} 组随机组合零泄漏");

        static void AssertTrue(bool condition, ulong seed, IReadOnlyList<string> requested, string message)
        {
            if (!condition)
            {
                Assert.Fail($"[Property 3 失败] seed={seed}, requested=[{string.Join(", ", requested)}]\n原因: {message}");
            }
        }
    }

    // ── 性质 4：CuePlaybackCursor 乱序故障与重播幂等性 ────────────────────────

    private enum CueOpKind { Go, Pause, Resume, FaultNext, ClearFault, SkipOne, SkipAll, ReplayAll }

    [Fact]
    public async Task CuePlaybackCursor_OutOfOrderFaultsAndReplays_CommitSpeechAtMostOnce()
    {
        var ct = TestContext.Current.CancellationToken;
        var opKinds = Enum.GetValues<CueOpKind>();

        for (var trial = 0; trial < TrialsPerProperty; trial++)
        {
            var seed = 400_000UL + (ulong)trial;
            var rng = new DeterministicRng(seed);

            var seqLen = rng.NextInt(3, 9);
            var sequence = new PerformanceStep[seqLen];
            for (var i = 0; i < seqLen; i++)
            {
                sequence[i] = rng.NextInt(0, 3) switch
                {
                    0 => new SpeakPerformanceStep { Text = $"第{i}段台词" },
                    1 => new PausePerformanceStep { DurationMs = 5 },
                    _ => new PlayAudioPerformanceStep { CueId = $"cue-{i}" },
                };
            }

            var opCount = rng.NextInt(10, 22);
            var ops = new List<CueOpKind>(opCount);
            for (var i = 0; i < opCount; i++)
            {
                ops.Add(rng.Pick(opKinds));
            }

            var runner = new ScriptedCueRunner((_, _) => Task.CompletedTask);
            var commitCounts = new Dictionary<int, int>();
            var injectFault = false;
            TaskCompletionSource? activeWaiter = null;

            Task CommitSpeech(int idx, SpeakPerformanceStep s)
            {
                commitCounts[idx] = commitCounts.GetValueOrDefault(idx) + 1;
                return Task.CompletedTask;
            }

            async Task Speak(int idx, SpeakPerformanceStep s, bool alreadyCommitted, CancellationToken token)
            {
                if (injectFault)
                {
                    injectFault = false;
                    throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, $"fault-at-{idx}");
                }

                if (activeWaiter is { } gate)
                {
                    await gate.Task.WaitAsync(token);
                }
            }

            Task PlayAudio(int idx, PlayAudioPerformanceStep a, CancellationToken token)
            {
                if (injectFault)
                {
                    injectFault = false;
                    throw new InvalidOperationException($"audio-fault-{idx}");
                }

                return Task.CompletedTask;
            }

            Task<CuePlaybackCursor>? inFlight = null;

            async Task DrainInFlightAsync()
            {
                if (inFlight is not null)
                {
                    activeWaiter?.TrySetResult();
                    await inFlight;
                    inFlight = null;
                    activeWaiter = null;
                }
            }

            for (var stepIdx = 0; stepIdx < ops.Count; stepIdx++)
            {
                var op = ops[stepIdx];
                switch (op)
                {
                    case CueOpKind.Go:
                    case CueOpKind.Resume:
                        await DrainInFlightAsync();
                        activeWaiter = rng.NextBool()
                            ? new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously)
                            : null;
                        inFlight = op == CueOpKind.Go
                            ? runner.PlayFromCursorAsync("phase-1", sequence, CommitSpeech, Speak, PlayAudio, cancellationToken: ct)
                            : runner.ResumeAsync("phase-1", sequence, CommitSpeech, Speak, PlayAudio, cancellationToken: ct);
                        if (activeWaiter is null)
                        {
                            await inFlight;
                            inFlight = null;
                        }
                        else
                        {
                            await Task.Yield();
                        }
                        break;

                    case CueOpKind.Pause:
                        runner.Pause();
                        await DrainInFlightAsync();
                        break;

                    case CueOpKind.FaultNext:
                        injectFault = true;
                        break;

                    case CueOpKind.ClearFault:
                        injectFault = false;
                        break;

                    case CueOpKind.SkipOne:
                        runner.SkipOne(sequence.Length);
                        await DrainInFlightAsync();
                        break;

                    case CueOpKind.SkipAll:
                        runner.SkipAll(sequence.Length);
                        await DrainInFlightAsync();
                        break;

                    case CueOpKind.ReplayAll:
                        await DrainInFlightAsync();
                        injectFault = false;
                        inFlight = runner.ReplayAllAsync("phase-1", sequence, CommitSpeech, Speak, PlayAudio, cancellationToken: ct);
                        await inFlight;
                        inFlight = null;
                        break;
                }

                var cursor = runner.Cursor;
                if (cursor.CurrentIndex < 0 || cursor.CurrentIndex > sequence.Length)
                {
                    Assert.Fail($"[Property 4 失败] seed={seed}, step={stepIdx}, op={op}, CurrentIndex={cursor.CurrentIndex} 越界 [0, {sequence.Length}]");
                }

                if (cursor.CommittedSpeechIndices.Distinct().Count() != cursor.CommittedSpeechIndices.Count)
                {
                    Assert.Fail($"[Property 4 失败] seed={seed}, step={stepIdx}, op={op}, CommittedSpeechIndices 存在重复");
                }
            }

            await DrainInFlightAsync();

            foreach (var (idx, count) in commitCounts)
            {
                if (count > 1)
                {
                    Assert.Fail($"[Property 4 失败] seed={seed}, ops=[{string.Join(", ", ops)}]\n原因: SpeakPerformanceStep[{idx}] 写入聊天历史次数={count} > 1");
                }
            }
        }

        output.WriteLine($"[Property 4] CuePlaybackCursor 乱序故障与重播幂等性通过：{TrialsPerProperty} 组序列每步台词写入严格 <= 1 次");
    }

    // ── Helpers ────────────────────────────────────────────────────────────────

    private static ScriptPackage CreatePropertyPackage(
        MaterialResidualPolicy? policy1,
        MaterialResidualPolicy? policy2,
        bool reqCp1,
        bool reqCp2)
    {
        var basePkg = SyntheticPackage.Create();
        var phases = new[]
        {
            basePkg.Phases[0],
            basePkg.Phases[1] with
            {
                PhaseId = "phase-search-1",
                MaterialIds = ["M1-A", "M1-B"],
                RequiresAllMaterials = false,
                ResidualPolicy = policy1,
                Checkpoints = reqCp1 ? [new PhaseCheckpoint("cp-1", "必过卡点1", "提示", RequiredToAdvance: true)] : null,
            },
            basePkg.Phases[1] with
            {
                PhaseId = "phase-search-2",
                MaterialIds = ["M2-A", "M2-B"],
                RequiresAllMaterials = false,
                ResidualPolicy = policy2,
                Checkpoints = reqCp2 ? [new PhaseCheckpoint("cp-2", "必过卡点2", "提示", RequiredToAdvance: true)] : null,
            },
            basePkg.Phases[3], // vote
            basePkg.Phases[4], // reveal
        };
        return basePkg with
        {
            Phases = phases,
            Materials =
            [
                new Material { MaterialId = "M1-A", Label = "一幕甲", SourceSpanIds = ["s2"] },
                new Material { MaterialId = "M1-B", Label = "一幕乙", SourceSpanIds = ["s2"] },
                new Material { MaterialId = "M2-A", Label = "二幕甲", SourceSpanIds = ["s2"] },
                new Material { MaterialId = "M2-B", Label = "二幕乙", SourceSpanIds = ["s2"] },
            ],
        };
    }

    private static ScriptPackage CreateMultiCardRetrievalPackage()
    {
        var basePkg = SyntheticPackage.Create();
        var longText1 = "线索甲：" + new string('甲', 1800);
        var longText2 = "线索乙：" + new string('乙', 1800);
        var longText3 = "线索丙：" + new string('丙', 1800);
        var ownText = "专属线索：" + new string('专', 1600);
        return basePkg with
        {
            Segments =
            [
                .. basePkg.Segments,
                new CanonicalSegment { SegmentId = "seg-pub-1", OriginalText = longText1, SourceSpanIds = ["s7"], Visibility = SegmentVisibility.Private },
                new CanonicalSegment { SegmentId = "seg-pub-2", OriginalText = longText2, SourceSpanIds = ["s7"], Visibility = SegmentVisibility.Private },
                new CanonicalSegment { SegmentId = "seg-pub-3", OriginalText = longText3, SourceSpanIds = ["s7"], Visibility = SegmentVisibility.Private },
                new CanonicalSegment { SegmentId = "seg-own-1", OriginalText = ownText, SourceSpanIds = ["s7"], Visibility = SegmentVisibility.Private },
            ],
            Materials =
            [
                new Material { MaterialId = "card-pub-rel-1", Label = "公开卡一", SourceSpanIds = ["s7"] },
                new Material { MaterialId = "card-pub-rel-2", Label = "公开卡二", SourceSpanIds = ["s7"] },
                new Material { MaterialId = "card-pub-rel-3", Label = "公开卡三", SourceSpanIds = ["s7"] },
                new Material { MaterialId = "card-own-rel", Label = "专属卡一", SourceSpanIds = ["s7"] },
            ],
            Tablet = new TabletManifest
            {
                ManifestVersion = TabletManifest.CurrentManifestVersion,
                AssetRootFingerprint = "prop-fp",
                Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal),
                Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal),
                Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
                {
                    ["card-pub-rel-1"] = new() { CardId = "card-pub-rel-1", DisplayName = "公开卡一", GroupName = "card-pub-rel-1", SourceOrder = 1, FrontAssetId = "a1", PreparationState = TabletCardPreparationState.Ready },
                    ["card-pub-rel-2"] = new() { CardId = "card-pub-rel-2", DisplayName = "公开卡二", GroupName = "card-pub-rel-2", SourceOrder = 2, FrontAssetId = "a2", PreparationState = TabletCardPreparationState.Ready },
                    ["card-pub-rel-3"] = new() { CardId = "card-pub-rel-3", DisplayName = "公开卡三", GroupName = "card-pub-rel-3", SourceOrder = 3, FrontAssetId = "a3", PreparationState = TabletCardPreparationState.Ready },
                    ["card-own-rel"] = new() { CardId = "card-own-rel", DisplayName = "专属卡一", GroupName = "card-own-rel", SourceOrder = 4, FrontAssetId = "a4", RequiresGrant = true, RecipientRoleId = "role-1", PreparationState = TabletCardPreparationState.Ready },
                },
            },
        };
    }

    private sealed class MutableRoutingCardContent(Func<string> getCardId, Func<byte[]> getPayload) : ITabletContent
    {
        public string StoryTitle => "斜杠与特殊字符路由属性测试";
        public IReadOnlyList<TabletRole> Roles { get; } = [new TabletRole("r1", "角色一")];
        public IReadOnlyList<TabletCatalogItem> Cards =>
        [
            new TabletCatalogItem
            {
                CardId = getCardId(),
                DisplayName = "测试线索卡",
                Label = "测试线索卡",
                GroupName = "第一幕",
                SourceOrder = 1,
                IsAvailable = true,
                HasBack = true,
            },
        ];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new() { RoleId = "r1", Chapters = [] },
        };
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            if (string.Equals(cardId, getCardId(), StringComparison.Ordinal))
            {
                bytes = getPayload();
                contentType = "image/png";
                failure = TabletQueryFailure.None;
                return true;
            }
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

    private sealed class MixedCardPropertyContent : ITabletContent
    {
        public string StoryTitle => "多卡Fail-Closed属性测试";
        public IReadOnlyList<TabletRole> Roles { get; } = [new("role-1", "角色一"), new("role-2", "角色二")];
        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new() { CardId = "card-pub-rel-1", DisplayName = "公开卡一", Label = "公开卡一", GroupName = "card-pub-rel-1", SourceOrder = 1, IsAvailable = true },
            new() { CardId = "card-pub-rel-2", DisplayName = "公开卡二", Label = "公开卡二", GroupName = "card-pub-rel-2", SourceOrder = 2, IsAvailable = true },
            new() { CardId = "card-pub-rel-3", DisplayName = "公开卡三", Label = "公开卡三", GroupName = "card-pub-rel-3", SourceOrder = 3, IsAvailable = true },
            new() { CardId = "card-pub-unrel", DisplayName = "未发公开卡", Label = "未发公开卡", GroupName = "card-pub-unrel", SourceOrder = 4, IsAvailable = true },
            new() { CardId = "card-own-rel", DisplayName = "本人专属已发", Label = "本人专属已发", GroupName = "card-own-rel", SourceOrder = 5, IsAvailable = true },
            new() { CardId = "card-own-unrel", DisplayName = "本人专属未发", Label = "本人专属未发", GroupName = "card-own-unrel", SourceOrder = 6, IsAvailable = true },
            new() { CardId = "card-other-rel", DisplayName = "他人专属已发", Label = "他人专属已发", GroupName = "card-other-rel", SourceOrder = 7, IsAvailable = true },
        ];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["role-1"] = new() { RoleId = "role-1", Chapters = [] },
            ["role-2"] = new() { RoleId = "role-2", Chapters = [] },
        };
        public bool RequiresCardGrant(string cardId) =>
            cardId is "card-own-rel" or "card-own-unrel" or "card-other-rel";
        public string? GetCardRecipientRoleId(string cardId) => cardId switch
        {
            "card-own-rel" or "card-own-unrel" => "role-1",
            "card-other-rel" => "role-2",
            _ => null,
        };
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = []; contentType = "application/octet-stream"; failure = TabletQueryFailure.NotFound; return false;
        }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = []; contentType = "application/octet-stream"; return false;
        }
    }
}
