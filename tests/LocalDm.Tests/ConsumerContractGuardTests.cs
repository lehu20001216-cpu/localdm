using System.IO;
using System.Reflection;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using LocalDm.App.PcUi;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;
using LocalDm.Core.Tablet;

namespace LocalDm.Tests;

/// <summary>
/// 自动化双端契约守卫（Consumer-Driven Contract Guard）与 Static Package Linter 测试：
/// 1) ChatMessageBlock 所有派生类型必须在后端/PC/AI 生产路径与 Tablet RN 消费端 100% 对齐；
/// 2) HostProposalKind 全部动作必须与解析器、提示词协议、HostViewModel 处理路径闭环对齐；
/// 3) PcCommand 与 PcIpcGuard / PcShellCommandRouter / pc-shell-contract.ts / ProductionShell.tsx 完全对齐；
/// 4) PackageStaticLinter 必须拦截未绑定 TargetRoleId 的单人暗室剧透音频、未知材料与缺卡规则。
/// </summary>
public sealed partial class ConsumerContractGuardTests
{
    private static string FindRepoRoot([System.Runtime.CompilerServices.CallerFilePath] string sourceFile = "")
    {
        var dir = new FileInfo(sourceFile).Directory;
        while (dir is not null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx")))
            {
                return dir.FullName;
            }
            dir = dir.Parent;
        }
        throw new InvalidOperationException("找不到仓库根目录 LocalDm.slnx");
    }

    [Fact]
    public void Every_chat_message_block_type_has_both_producer_and_tablet_consumer()
    {
        var root = FindRepoRoot();
        var derivedTypes = typeof(ChatMessageBlock)
            .GetCustomAttributes<JsonDerivedTypeAttribute>()
            .Select(attr => (Type: attr.DerivedType, Kind: (string)attr.TypeDiscriminator!))
            .ToArray();
        Assert.NotEmpty(derivedTypes);

        var tabletModels = File.ReadAllText(Path.Combine(root, "apps", "tablet-rn", "src", "data", "models.ts"));
        var tabletRenderer = File.ReadAllText(Path.Combine(root, "apps", "tablet-rn", "src", "components", "ChatMessageBlocks.tsx"));
        var sanitizer = File.ReadAllText(Path.Combine(root, "src", "LocalDm.Tablet", "ChatBlockSanitizer.cs"));
        var hostVm = File.ReadAllText(Path.Combine(root, "src", "LocalDm.App", "ViewModels", "HostViewModel.cs"));
        var protocol = File.ReadAllText(Path.Combine(root, "src", "LocalDm.Core", "Hosting", "HostReplyProtocol.cs"));

        foreach (var (blockType, kind) in derivedTypes)
        {
            Assert.Contains($"case '{kind}'", tabletModels, StringComparison.Ordinal);
            Assert.Contains($"'{kind}'", tabletRenderer, StringComparison.Ordinal);
            Assert.Contains(blockType.Name, sanitizer, StringComparison.Ordinal);

            var hasProducer = hostVm.Contains(blockType.Name, StringComparison.Ordinal)
                || protocol.Contains(blockType.Name, StringComparison.Ordinal)
                || sanitizer.Contains($"new {blockType.Name}", StringComparison.Ordinal);
            Assert.True(hasProducer, $"消息块类型 {blockType.Name} ({kind}) 缺少后端/AI 生产者路径。");
        }
    }

    [Fact]
    public void Every_host_proposal_kind_is_parsed_documented_in_prompt_and_handled_by_host()
    {
        var root = FindRepoRoot();
        var proposalSrc = File.ReadAllText(Path.Combine(root, "src", "LocalDm.Core", "Hosting", "CorrectionProposal.cs"));
        var narrationSrc = File.ReadAllText(Path.Combine(root, "src", "LocalDm.Core", "Hosting", "HostNarration.cs"));
        var protocolSrc = File.ReadAllText(Path.Combine(root, "src", "LocalDm.Core", "Hosting", "HostReplyProtocol.cs"));
        var hostVmSrc = File.ReadAllText(Path.Combine(root, "src", "LocalDm.App", "ViewModels", "HostViewModel.cs"));

        foreach (var kind in Enum.GetValues<HostProposalKind>().Where(k => k is not (HostProposalKind.CorrectVote or HostProposalKind.ReleaseMaterial)))
        {
            Assert.Contains($"HostProposalKind.{kind}", proposalSrc, StringComparison.Ordinal);
            Assert.Contains($"HostProposalKind.{kind}", protocolSrc, StringComparison.Ordinal);
            Assert.Contains($"HostProposalKind.{kind}", hostVmSrc, StringComparison.Ordinal);
        }

        // 所有模型可输出的协议标签必须在 HostNarration 提示词中明确说明，防止隐性断层
        Assert.Contains("〔提议：回到上一环节〕", narrationSrc, StringComparison.Ordinal);
        Assert.DoesNotContain("〔提议：重新录入票数〕", narrationSrc, StringComparison.Ordinal);
        Assert.Contains("〔提议：推进环节〕", narrationSrc, StringComparison.Ordinal);
        Assert.DoesNotContain("〔提议：发放材料|id=", narrationSrc, StringComparison.Ordinal);
        Assert.Contains("〔提议：倒计时|分钟=", narrationSrc, StringComparison.Ordinal);
        Assert.Contains("〔提议：播音频|id=", narrationSrc, StringComparison.Ordinal);
        Assert.Contains("〔提议：私发音频|角色=", narrationSrc, StringComparison.Ordinal);
        Assert.Contains("〔提议：私发线索|角色=", narrationSrc, StringComparison.Ordinal);
        Assert.Contains("〔展示线索：id=", narrationSrc, StringComparison.Ordinal);
        Assert.Contains("〔引用：type=", narrationSrc, StringComparison.Ordinal);
    }

    [Fact]
    public void Every_pc_ui_command_and_pc_command_enum_stays_closed_loop_without_orphans()
    {
        var root = FindRepoRoot();
        var pcUiDir = Path.Combine(root, "src", "LocalDm.App", "PcUi");
        var guardSrc = File.ReadAllText(Path.Combine(pcUiDir, "PcIpcGuard.cs"));
        var handlerSrc = string.Join("\n", Directory.GetFiles(pcUiDir, "*.cs")
            .Where(path => !string.Equals(Path.GetFileName(path), "PcIpcGuard.cs", StringComparison.OrdinalIgnoreCase))
            .OrderBy(path => path, StringComparer.OrdinalIgnoreCase)
            .Select(File.ReadAllText));
        var contractSrc = File.ReadAllText(Path.Combine(root, "apps", "pc-ui", "src", "pc-shell-contract.ts"));
        var shellSrc = File.ReadAllText(Path.Combine(root, "apps", "pc-ui", "src", "ProductionShell.tsx"));

        // 1) 每个 PcCommand 枚举值都必须在 PcIpcGuard 和 PC UI 端路由/端点处理器中有映射
        foreach (var cmd in Enum.GetValues<PcCommand>())
        {
            Assert.Contains($"PcCommand.{cmd}", guardSrc, StringComparison.Ordinal);
            Assert.Contains($"PcCommand.{cmd}", handlerSrc, StringComparison.Ordinal);
        }

        // 2) ProductionShell.tsx 中通过 run({ command: '...' }) 发出的每个字面量命令必须在 PcIpcGuard 与 pc-shell-contract 中存在
        var emittedCommands = RunCommandLiteralRegex()
            .Matches(shellSrc)
            .Select(m => m.Groups[1].Value)
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        Assert.Contains("session.dispatch-private-audio", emittedCommands);
        Assert.Contains("session.send-private-clue", emittedCommands);

        foreach (var cmdName in emittedCommands)
        {
            Assert.Contains($"\"{cmdName}\"", guardSrc, StringComparison.Ordinal);
            Assert.Contains($"'{cmdName}'", contractSrc, StringComparison.Ordinal);
        }
    }

    [Fact]
    public void Package_static_linter_catches_unbound_private_spoiler_cues_and_missing_materials_while_allowing_table_wide_cues()
    {
        var pkgWithErrors = new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-lint-bad",
            Version = "1",
            Title = "校验失败包",
            PlayerCount = 4,
            ManifestHash = new string('a', 64),
            SourceFiles = [],
            Spans = [],
            Segments = [],
            Roles =
            [
                new RoleIndex { RoleId = "森田木果", PrivateMaterialRef = "r1", SourceSpanIds = [] },
                new RoleIndex { RoleId = "小野可可", PrivateMaterialRef = "r2", SourceSpanIds = [] },
            ],
            Phases =
            [
                new ScriptPhase
                {
                    PhaseId = "step-1.4",
                    Title = "单独搜证",
                    PublicSegmentIds = [],
                    AllowedActions = [PublicAction.Advance],
                    Conditions = [],
                    MaterialIds = ["不存在的材料"],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                    AudioCues =
                    [
                        new PhaseAudioCue("sfx-1", "spoiler", "audio/序章_森田木果.mp3", "该角色进暗室时播放。", TargetRoleId: null),
                        new PhaseAudioCue("sfx-2", "spoiler", "audio/序章_未知.mp3", "该角色进暗室时播放。", TargetRoleId: "幽灵角色"),
                    ],
                },
                new ScriptPhase
                {
                    PhaseId = "step-1.5",
                    Title = "搜证发卡",
                    PublicSegmentIds = [],
                    AllowedActions = [PublicAction.Advance],
                    Conditions = [],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                    PhaseRules = ["两种破门工具至少发出一种，否则玩家无法逃生。"],
                },
            ],
            Materials = [],
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = "", IsConfirmedByHuman = false },
            Validation = PackageValidationState.NeedsReview,
        };

        var badReport = PackageStaticLinter.Lint(pkgWithErrors);
        Assert.True(badReport.HasErrors);
        Assert.Contains(badReport.Errors, e => e.Code == "UNBOUND_PRIVATE_SPOILER_CUE:step-1.4:sfx-1");
        Assert.Contains(badReport.Errors, e => e.Code == "AUDIO_CUE_UNKNOWN_ROLE:step-1.4:sfx-2:幽灵角色");
        Assert.Contains(badReport.Errors, e => e.Code == "UNKNOWN_PHASE_MATERIAL:step-1.4:不存在的材料");
        Assert.Contains(badReport.Errors, e => e.Code == "PHASE_RULE_MISSING_MATERIALS:step-1.5");

        // 全桌公放剧透音频（TargetRoleId=null 且无单人暗室指向）应放行无错误
        var cleanTableWide = pkgWithErrors with
        {
            Phases =
            [
                pkgWithErrors.Phases[0] with
                {
                    MaterialIds = [],
                    AudioCues =
                    [
                        new PhaseAudioCue("sfx-final", "spoiler", "audio/最终音频.mp3", "全员接读结束后立即播放。"),
                    ],
                },
            ],
        };
        var cleanReport = PackageStaticLinter.Lint(cleanTableWide);
        Assert.False(cleanReport.HasErrors);
    }

    [GeneratedRegex(@"run\(\{\s*command:\s*'([a-z0-9.-]+)'", RegexOptions.CultureInvariant)]
    private static partial Regex RunCommandLiteralRegex();
}
