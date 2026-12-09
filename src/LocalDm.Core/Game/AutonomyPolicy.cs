using System.Text.Json.Serialization;
using LocalDm.Core.Domain;

namespace LocalDm.Core.Game;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum HostAutonomyMode
{
    Manual = 0,
    Assisted = 1,
    AutoPilot = 2,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum AutonomyPermission
{
    Auto = 0,
    Propose = 1,
    HumanOnly = 2,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum AutonomyActor
{
    HumanOperator = 0,
    AiDirector = 1,
    AutoPilotScheduler = 2,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum AutonomyActionKind
{
    EnterPhaseBgm = 0,
    PlayNonSpoilerCue = 1,
    PlaySpoilerCue = 2,
    ProactiveHint = 3,
    RecordCheckpointProgress = 4,
    ProgressiveHint = 5,
    UnlockPasscodeMaterials = 6,
    PublishNonTerminalSubmissionSummary = 7,
    AdvancePhase = 8,
    Reveal = 9,
    RevertPhase = 10,
    CorrectVote = 11,
    ReleaseMaterial = 12,
    BackfillMaterials = 13,
    SendPrivateCue = 14,
    SendPrivateClue = 15,
    StartCountdown = 16,
}

public sealed record AutonomyDecision(
    bool Allowed,
    AutonomyPermission Level,
    DomainErrorCode? ErrorCode,
    string Reason);

/// <summary>
/// 无人主持与半自动控流的确定性权限校验器：
/// - Reveal / RevertPhase / PlaySpoilerCue 在任何模式下强制 Human-Only，AI 提议或 AutoPilot 调度一律拦截拒绝；
/// - AutoPilot 白名单允许非剧透 Cue、密码校验通过后发放绑定材料、非终局提交收齐广播与安全阶段推进（禁止自动进入 Reveal）。
/// </summary>
public static class AutonomyPolicy
{
    public static bool IsHardHumanOnly(AutonomyActionKind action) =>
        action is AutonomyActionKind.Reveal
            or AutonomyActionKind.RevertPhase
            or AutonomyActionKind.PlaySpoilerCue;

    public static AutonomyPermission PermissionFor(
        HostAutonomyMode mode,
        AutonomyActionKind action,
        bool nextPhaseIsReveal = false)
    {
        if (IsHardHumanOnly(action))
        {
            return AutonomyPermission.HumanOnly;
        }

        if (action == AutonomyActionKind.AdvancePhase && nextPhaseIsReveal && mode == HostAutonomyMode.AutoPilot)
        {
            return AutonomyPermission.HumanOnly;
        }

        return mode switch
        {
            HostAutonomyMode.Manual => action switch
            {
                AutonomyActionKind.EnterPhaseBgm => AutonomyPermission.Auto,
                AutonomyActionKind.PlayNonSpoilerCue => AutonomyPermission.Auto,
                AutonomyActionKind.RecordCheckpointProgress => AutonomyPermission.Auto,
                _ => AutonomyPermission.HumanOnly,
            },
            HostAutonomyMode.Assisted => action switch
            {
                AutonomyActionKind.EnterPhaseBgm => AutonomyPermission.Auto,
                AutonomyActionKind.PlayNonSpoilerCue => AutonomyPermission.Auto,
                AutonomyActionKind.ProactiveHint => AutonomyPermission.Auto,
                AutonomyActionKind.RecordCheckpointProgress => AutonomyPermission.Auto,
                AutonomyActionKind.ProgressiveHint => AutonomyPermission.Auto,
                AutonomyActionKind.SendPrivateCue => AutonomyPermission.Auto,
                AutonomyActionKind.SendPrivateClue => AutonomyPermission.Auto,
                _ => AutonomyPermission.Propose,
            },
            HostAutonomyMode.AutoPilot => action switch
            {
                AutonomyActionKind.EnterPhaseBgm => AutonomyPermission.Auto,
                AutonomyActionKind.PlayNonSpoilerCue => AutonomyPermission.Auto,
                AutonomyActionKind.ProactiveHint => AutonomyPermission.Auto,
                AutonomyActionKind.RecordCheckpointProgress => AutonomyPermission.Auto,
                AutonomyActionKind.ProgressiveHint => AutonomyPermission.Auto,
                AutonomyActionKind.UnlockPasscodeMaterials => AutonomyPermission.Auto,
                AutonomyActionKind.PublishNonTerminalSubmissionSummary => AutonomyPermission.Auto,
                AutonomyActionKind.AdvancePhase => AutonomyPermission.Auto,
                AutonomyActionKind.SendPrivateClue => AutonomyPermission.Auto,
                AutonomyActionKind.SendPrivateCue => AutonomyPermission.Auto,
                AutonomyActionKind.CorrectVote => AutonomyPermission.HumanOnly,
                AutonomyActionKind.BackfillMaterials => AutonomyPermission.HumanOnly,
                _ => AutonomyPermission.Propose,
            },
            _ => AutonomyPermission.HumanOnly,
        };
    }

    public static AutonomyDecision EvaluateExecution(
        HostAutonomyMode mode,
        AutonomyActor actor,
        AutonomyActionKind action,
        bool nextPhaseIsReveal = false)
    {
        var permission = PermissionFor(mode, action, nextPhaseIsReveal);

        if (actor == AutonomyActor.HumanOperator)
        {
            return new AutonomyDecision(true, permission, null, string.Empty);
        }

        if (IsHardHumanOnly(action))
        {
            return new AutonomyDecision(
                false,
                AutonomyPermission.HumanOnly,
                DomainErrorCode.AUTONOMY_FORBIDDEN,
                $"动作「{action}」属于 Human-Only 红线操作，禁止 AI 或无人调度自动执行。");
        }

        if (action == AutonomyActionKind.AdvancePhase && nextPhaseIsReveal)
        {
            return new AutonomyDecision(
                false,
                AutonomyPermission.HumanOnly,
                DomainErrorCode.AUTONOMY_FORBIDDEN,
                "下一环节为揭秘阶段，禁止无人调度或 AI 自动推进，必须由真人确认。");
        }

        if (actor == AutonomyActor.AutoPilotScheduler)
        {
            if (mode != HostAutonomyMode.AutoPilot)
            {
                return new AutonomyDecision(
                    false,
                    permission,
                    DomainErrorCode.AUTONOMY_FORBIDDEN,
                    $"当前桌控模式为 {mode}，未启用 AutoPilot 无人调度。");
            }

            return permission == AutonomyPermission.Auto
                ? new AutonomyDecision(true, permission, null, string.Empty)
                : new AutonomyDecision(
                    false,
                    permission,
                    DomainErrorCode.AUTONOMY_FORBIDDEN,
                    $"动作「{action}」不在 AutoPilot 自动执行白名单内。");
        }

        // AiDirector 仅在明确属于 Auto 白名单的静默/提示动作时可直接执行；其余动作一律拦截。
        return permission == AutonomyPermission.Auto
            ? new AutonomyDecision(true, permission, null, string.Empty)
            : new AutonomyDecision(
                false,
                permission,
                DomainErrorCode.AUTONOMY_FORBIDDEN,
                $"动作「{action}」需要真人确认，AI 不得直接执行。");
    }

    public static AutonomyDecision ValidateProposal(
        HostAutonomyMode mode,
        AutonomyActor actor,
        AutonomyActionKind action,
        bool nextPhaseIsReveal = false)
    {
        if (actor == AutonomyActor.HumanOperator)
        {
            return new AutonomyDecision(true, PermissionFor(mode, action, nextPhaseIsReveal), null, string.Empty);
        }

        if (IsHardHumanOnly(action))
        {
            return new AutonomyDecision(
                false,
                AutonomyPermission.HumanOnly,
                DomainErrorCode.AUTONOMY_FORBIDDEN,
                $"动作「{action}」属于 Human-Only 红线操作，禁止 AI 提议或无人调度触发。");
        }

        var permission = PermissionFor(mode, action, nextPhaseIsReveal);
        if (mode == HostAutonomyMode.Manual && permission == AutonomyPermission.HumanOnly)
        {
            return new AutonomyDecision(
                false,
                permission,
                DomainErrorCode.AUTONOMY_FORBIDDEN,
                "Manual 模式下禁止 AI 主动提议控流动作。");
        }

        return new AutonomyDecision(true, permission, null, string.Empty);
    }

    public static AutonomyDecision ValidateCommand(
        GameCommand command,
        HostAutonomyMode mode,
        ScriptPackage package,
        Session current)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(package);
        ArgumentNullException.ThrowIfNull(current);

        if (command.Actor == AutonomyActor.HumanOperator)
        {
            return new AutonomyDecision(true, AutonomyPermission.HumanOnly, null, string.Empty);
        }

        if (command.OverrideCheckpointGate)
        {
            return new AutonomyDecision(
                false,
                AutonomyPermission.HumanOnly,
                DomainErrorCode.AUTONOMY_FORBIDDEN,
                "AI 或 AutoPilot 通道严禁设置 OverrideCheckpointGate=true。");
        }

        var action = command.Type switch
        {
            GameCommandType.Reveal => AutonomyActionKind.Reveal,
            GameCommandType.RevertPhase => AutonomyActionKind.RevertPhase,
            GameCommandType.Advance => AutonomyActionKind.AdvancePhase,
            GameCommandType.ReleaseMaterials => AutonomyActionKind.ReleaseMaterial,
            GameCommandType.BackfillMaterials => AutonomyActionKind.BackfillMaterials,
            GameCommandType.SubmitVoteSummary => AutonomyActionKind.CorrectVote,
            _ => (AutonomyActionKind?)null,
        };

        if (action is null)
        {
            return new AutonomyDecision(
                false,
                AutonomyPermission.HumanOnly,
                DomainErrorCode.AUTONOMY_FORBIDDEN,
                $"命令「{command.Type}」仅限真人操作触发。");
        }

        var nextPhaseIsReveal = false;
        if (command.Type == GameCommandType.Advance && !string.IsNullOrWhiteSpace(current.CurrentPhaseId))
        {
            for (var i = 0; i < package.Phases.Count - 1; i++)
            {
                if (string.Equals(package.Phases[i].PhaseId, current.CurrentPhaseId, StringComparison.Ordinal))
                {
                    nextPhaseIsReveal = package.Phases[i + 1].IsRevealPhase;
                    break;
                }
            }
        }

        return EvaluateExecution(mode, command.Actor, action.Value, nextPhaseIsReveal);
    }
}
