using System.Globalization;
using System.Text.RegularExpressions;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Storage;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.Infrastructure.Probe;

/// <summary>
/// 对真实模型网关 + 真实流式 TTS 连续跑多轮合成测试请求，采集 RunLog 中的分段耗时数据（只记 ms，不记正文）。
/// 用法：dotnet run --project tools/LocalDm.Probe -- --latency-probe [--rounds 5] [--model <id>] [--provider <p>]
/// </summary>
public static class LatencyProbe
{
    public static async Task<int> RunAsync(string[] args)
    {
        var rounds = int.TryParse(DmAcceptanceProbe.ArgumentValue(args, "--rounds"), out var parsedRounds) && parsedRounds > 0
            ? parsedRounds
            : 5;
        var enableWarmup = args.Contains("--warmup", StringComparer.Ordinal);
        var warmupWaitMs = int.TryParse(DmAcceptanceProbe.ArgumentValue(args, "--warmup-wait-ms"), out var parsedWait) && parsedWait >= 0
            ? parsedWait
            : 0;
        var dataRoot = SessionContext.ResolveDataRoot();
        var settingsPath = DmAcceptanceProbe.ArgumentValue(args, "--settings")
            ?? Path.Combine(dataRoot, "settings.json");
        var settings = new SettingsStore(settingsPath, Path.Combine(dataRoot, "secrets")).Load();

        var modelId = DmAcceptanceProbe.ArgumentValue(args, "--model") ?? settings.ModelId ?? "codex/gpt-6.2-sol";
        var modelProvider = DmAcceptanceProbe.ArgumentValue(args, "--provider") ?? settings.ModelProvider;
        var voiceId = DmAcceptanceProbe.ArgumentValue(args, "--voice") ?? settings.VoiceId ?? "local-kokoro";

        var repoRoot = DmAcceptanceProbe.FindRepoRoot();
        var logDir = Path.Combine(repoRoot, "artifacts", "latency-probe", DateTime.Now.ToString("yyyyMMdd-HHmmss"));
        Directory.CreateDirectory(logDir);
        RunLog.Folder = logDir;

        var package = CreateSyntheticPackage();
        var session = new Session
        {
            SessionId = "latency-probe-1",
            PackageId = package.PackageId,
            PackageVersion = package.Version,
            ManifestHash = package.ManifestHash,
            State = SessionState.Playing,
            CurrentPhaseId = "phase-read",
            Revision = 1,
            ReleasedMaterialIds = [],
        };
        var conversation = new DmConversation();

        using var gateway = CompositeModelGateway.CreateDefault();
        using var tts = new TtsService(dataRoot);
        CloudVoiceConfigurator.Apply(tts, settings, dataRoot);
        var director = new HostDirector(gateway, tts);

        Console.WriteLine($"Rounds={rounds}, Warmup={enableWarmup}");
        Console.WriteLine($"RunLogDir={logDir}");

        if (enableWarmup)
        {
            await gateway.WarmUpCodexAsync(modelId, modelProvider, CancellationToken.None);
            if (warmupWaitMs > 0)
            {
                await Task.Delay(warmupWaitMs);
            }
        }

        var prompts = new[]
        {
            "请简短开场并欢迎五位玩家。",
            "我们现在第一步先做什么？请两句话内回答。",
            "如果准备好了进入下一环节，我们该怎么翻线索卡？请简短说明。",
            "现在公开规则里提示我们调查哪里？一两句话说明即可。",
            "K16房间3:00的时钟提示算公开线索吗？简短回答。",
        };

        for (var i = 0; i < rounds; i++)
        {
            var userText = prompts[i % prompts.Length];
            if (i == 2)
            {
                session = session with { CurrentPhaseId = "phase-search", ReleasedMaterialIds = ["M1"] };
            }

            var messages = i == 0
                ? HostNarration.BuildMessages(package, session, HostNarrationIntent.OpenSession, conversation, modelId)
                : HostNarration.BuildAskMessages(package, session, userText, conversation, modelId);

            var result = await director.StreamGenerateAndSpeakAsync(
                modelId,
                messages,
                autoRead: true,
                voiceId,
                onAccumulatedText: null,
                CancellationToken.None,
                modelProvider: modelProvider);

            Console.WriteLine($"Round {i + 1}: late={result.Late}, spoken={result.Spoken}, chars={result.FullText?.Length ?? 0}, failed={result.PublicReason is not null || result.SpeechFailureReason is not null}");

            if (!string.IsNullOrWhiteSpace(result.FullText))
            {
                conversation.AppendUser(userText);
                conversation.AppendAssistant(result.FullText, director.LastUsage);
            }

            await Task.Delay(300);
        }

        var logFile = Path.Combine(logDir, $"run-{DateTime.Now:yyyyMMdd}.log");
        if (File.Exists(logFile))
        {
            Console.WriteLine("=== RunLog Summary ===");
            var lines = await File.ReadAllLinesAsync(logFile);
            PrintPercentiles(lines);
        }

        return 0;
    }

    private static void PrintPercentiles(string[] lines)
    {
        var turns = lines.Where(l => l.Contains("TurnLatency:", StringComparison.Ordinal));
        string[] keys = ["t_asr_end", "t_llm_first_token", "t_tts_ws_ready", "t_tts_first_sentence_sent",
            "t_pcm_first_frame", "proc", "firstEvent", "firstDelta", "firstSent", "firstPlay", "genDone", "total"];
        // Never mix typed requests and ASR-relative latencies. Missing marks are not zeros.
        foreach (var group in turns.GroupBy(line => line.Contains("origin=asr", StringComparison.Ordinal) ? "asr" : "request"))
        {
            Console.WriteLine($"Latency (ms), origin={group.Key}, n={group.Count()}");
            foreach (var key in keys)
            {
                var values = new List<double>();
                foreach (var line in group)
                {
                    var m = Regex.Match(line, $@"\b{key}=(\d+(?:\.\d+)?)(?:ms)?\b");
                    if (m.Success && double.TryParse(m.Groups[1].Value, NumberStyles.AllowDecimalPoint,
                        CultureInfo.InvariantCulture, out var ms)) values.Add(ms);
                }
                values.Sort();
                string Percentile(double p) => values.Count == 0 ? "na"
                    : values[(int)Math.Ceiling(p * values.Count) - 1].ToString("F2", CultureInfo.InvariantCulture);
                Console.WriteLine($"  {key}: P50={Percentile(.50)} P95={Percentile(.95)} n={values.Count}");
            }
        }
    }

    private static ScriptPackage CreateSyntheticPackage()
    {
        var file = new SourceFile
        {
            FileId = "synthetic-file",
            PrivatePath = "synthetic.pdf",
            ContentHash = new string('a', 64),
            PageCount = 8,
            Origin = SourceOrder.PageOrder,
            ToolIdentity = "mineru 4.0.1",
            ParseState = FileParseState.Complete,
        };

        var spans = Enumerable.Range(1, 8).Select(p => new SourceSpan
        {
            SpanId = $"s{p}",
            FileId = "synthetic-file",
            PageNumber = p,
            BlockNumber = 1,
            ToolLocator = $"doc:syn/tier:standard/page:{p}/block:1",
            TextHash = new string('c', 64),
            OriginalText = $"合成页 {p}",
        }).ToArray();

        var segments = new[]
        {
            Seg("seg-intro", "欢迎来到合成测试剧本，请先阅读第一幕。", SegmentVisibility.Public, "s1"),
            Seg("seg-search", "现在开始第一轮搜证，请按编号领取线索。", SegmentVisibility.Public, "s2"),
            Seg("seg-discuss", "请就目前的线索进行讨论。", SegmentVisibility.Public, "s3"),
            Seg("seg-vote", "请用纸笔投票，由主持人汇总。", SegmentVisibility.Public, "s4"),
            Seg("seg-truth", "这是合成真相，只用于验证揭秘投影。", SegmentVisibility.Truth, "s5"),
            Seg("seg-secret", "这是合成角色的秘密，公共界面不应出现。", SegmentVisibility.Private, "s6"),
            Seg("seg-clue", "这是合成线索卡正文，只给 DM 看。", SegmentVisibility.Private, "s7"),
            Seg("seg-host", "这是合成主持人专用说明。", SegmentVisibility.Private, "s8"),
        };

        var phases = new[]
        {
            Phase("phase-read", "阅本", [PublicAction.Start, PublicAction.Advance, PublicAction.Pause], [], false, false, "seg-intro"),
            Phase("phase-search", "搜证", [PublicAction.Advance, PublicAction.ReleaseMaterials, PublicAction.Pause], ["M1", "M2"], false, false, "seg-search"),
            Phase("phase-discuss", "讨论", [PublicAction.Advance, PublicAction.Pause], [], false, false, "seg-discuss"),
            Phase("phase-vote", "投票", [PublicAction.Advance, PublicAction.SubmitVoteSummary], [], true, false, "seg-vote"),
            Phase("phase-reveal", "真相", [PublicAction.Reveal, PublicAction.Advance], [], false, true, "seg-truth"),
        };

        return new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-synthetic",
            Version = "1",
            Title = "合成测试剧本《灯塔回声》",
            PlayerCount = 5,
            ManifestHash = new string('b', 64),
            SourceFiles = [file],
            Spans = spans,
            Segments = segments,
            Roles = [new RoleIndex { RoleId = "role-1", PrivateMaterialRef = "外部材料包 #1", SourceSpanIds = ["s6"] }],
            Phases = phases,
            Materials =
            [
                new Material { MaterialId = "M1", Label = "线索包一", SourceSpanIds = ["s2", "s7"] },
                new Material { MaterialId = "M2", Label = "线索包二", SourceSpanIds = ["s2"] },
            ],
            Truth = new TruthSection
            {
                RevealedSegmentIds = ["seg-truth"],
                PrivateText = "这是合成真相，只用于验证揭秘投影。",
                IsConfirmedByHuman = false,
            },
            Validation = PackageValidationState.Ready,
        };

        static CanonicalSegment Seg(string id, string text, SegmentVisibility vis, string spanId) => new()
        {
            SegmentId = id,
            OriginalText = text,
            SourceSpanIds = [spanId],
            Visibility = vis,
        };

        static ScriptPhase Phase(
            string id,
            string title,
            IReadOnlyList<PublicAction> actions,
            IReadOnlyList<string> materials,
            bool isVote,
            bool isReveal,
            string publicSegmentId) => new()
        {
            PhaseId = id,
            Title = title,
            PublicSegmentIds = [publicSegmentId],
            AllowedActions = actions,
            Conditions = [$"原本条件：{title}阶段满足剧本条件"],
            Hint = $"{title}环节当前提示",
            MaterialIds = materials,
            IsVotePhase = isVote,
            IsRevealPhase = isReveal,
            SourceSpanIds = ["s1"],
        };
    }
}
