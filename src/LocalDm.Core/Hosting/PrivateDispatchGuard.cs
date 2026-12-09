using System.Text.RegularExpressions;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Tablet;

namespace LocalDm.Core.Hosting;

public sealed record PrivateDispatchDecision(
    bool Allowed,
    string Code,
    string Reason,
    PhaseAudioCue? Cue = null,
    TabletCatalogItem? Card = null,
    string? CardRecipientRoleId = null);

/// <summary>
/// 私聊与私发动作的确定性 Guard：
/// - 私聊通道内严禁触发 Advance/Revert/Vote/Release/Countdown/PlaySpoilerCue 等全桌动作；
/// - 私聊通道内严禁跨角色发送（RoleId 必须严格等于当前私聊角色）；
/// - 校验资产存在性、专属角色归属与当前环节/已发放材料范围；
/// - 校验 AutonomyPolicy 权限分级（Assisted/AutoPilot 自动放行已通过 Guard 的私发，Manual 拦截）；
/// - 拦截后提供话术清洗，防止模型空口宣称“已发送”。
/// </summary>
public static partial class PrivateDispatchGuard
{
    [GeneratedRegex(@"(已经?(?:私?发|推送|发送)给你|请查收(?:以下)?(?:线索|音频|卡片)|已把.{0,20}发(?:给|送)你)", RegexOptions.CultureInvariant)]
    private static partial Regex FalseDeliveryClaimRegex();

    public static PrivateDispatchDecision Evaluate(
        ScriptPackage package,
        Session session,
        HostAutonomyMode autonomyMode,
        HostProposal proposal,
        string? whisperRoleId,
        IReadOnlyList<TabletCatalogItem>? catalogCards = null,
        Func<string, string?>? getCardRecipientRoleId = null,
        Func<string, string, bool>? hasCardGrant = null,
        AutonomyActor actor = AutonomyActor.AiDirector)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(proposal);

        if (whisperRoleId is not null
            && proposal.Kind is not (HostProposalKind.SendPrivateCue or HostProposalKind.SendPrivateClue))
        {
            return new PrivateDispatchDecision(
                false,
                "WHISPER_PROPOSAL_FORBIDDEN",
                "私聊通道不能触发全桌流程或公放控制动作。");
        }

        if (proposal.Kind is not (HostProposalKind.SendPrivateCue or HostProposalKind.SendPrivateClue))
        {
            return new PrivateDispatchDecision(
                false,
                "NOT_PRIVATE_DISPATCH",
                "该提议不属于私发动作。");
        }

        if (string.IsNullOrWhiteSpace(proposal.RoleId)
            || !package.Roles.Any(role => string.Equals(role.RoleId, proposal.RoleId, StringComparison.Ordinal)))
        {
            return new PrivateDispatchDecision(
                false,
                "UNKNOWN_ROLE",
                "目标角色不存在于本局剧本中。");
        }

        if (whisperRoleId is not null && !string.Equals(proposal.RoleId, whisperRoleId, StringComparison.Ordinal))
        {
            return new PrivateDispatchDecision(
                false,
                "CROSS_ROLE_TARGET_FORBIDDEN",
                $"私聊内只能给当前角色「{whisperRoleId}」发送内容，禁止跨角色发往「{proposal.RoleId}」。");
        }

        var action = proposal.Kind == HostProposalKind.SendPrivateCue
            ? AutonomyActionKind.SendPrivateCue
            : AutonomyActionKind.SendPrivateClue;
        var autonomy = AutonomyPolicy.EvaluateExecution(autonomyMode, actor, action);
        if (!autonomy.Allowed)
        {
            return new PrivateDispatchDecision(
                false,
                "AUTONOMY_FORBIDDEN",
                autonomy.Reason);
        }

        var currentPhase = package.Phases.FirstOrDefault(phase =>
            string.Equals(phase.PhaseId, session.CurrentPhaseId, StringComparison.Ordinal));
        if (currentPhase is null)
        {
            return new PrivateDispatchDecision(
                false,
                "PHASE_NOT_FOUND",
                "当前环节不存在。");
        }

        if (proposal.Kind == HostProposalKind.SendPrivateCue)
        {
            if (string.IsNullOrWhiteSpace(proposal.CueId))
            {
                return new PrivateDispatchDecision(false, "INVALID_PRIVATE_CUE", "缺少音频编号。");
            }

            var cue = currentPhase.AudioCues?.FirstOrDefault(c =>
                string.Equals(c.CueId, proposal.CueId, StringComparison.Ordinal));
            if (cue is null || !cue.IsPrivateCue || !string.Equals(cue.TargetRoleId, proposal.RoleId, StringComparison.Ordinal))
            {
                return new PrivateDispatchDecision(
                    false,
                    "INVALID_PRIVATE_CUE",
                    $"当前环节不存在绑定到角色「{proposal.RoleId}」的专属音频「{proposal.CueId}」。");
            }

            return new PrivateDispatchDecision(true, "OK", string.Empty, Cue: cue);
        }

        // SendPrivateClue
        if (string.IsNullOrWhiteSpace(proposal.CardId))
        {
            return new PrivateDispatchDecision(false, "INVALID_CARD", "缺少线索卡编号。");
        }

        var effectiveCards = catalogCards is { Count: > 0 }
            ? catalogCards
            : package.Tablet is not null
                ? TabletQueries.BuildCatalog(package.Tablet)
                : null;
        var hasCatalog = effectiveCards is { Count: > 0 } || package.Tablet is not null;
        if (!hasCatalog)
        {
            // 无平板清单的纯纸质/合成包只校验角色合法性。
            return new PrivateDispatchDecision(true, "OK", string.Empty);
        }

        var card = effectiveCards?.FirstOrDefault(c =>
            string.Equals(c.CardId, proposal.CardId, StringComparison.Ordinal));
        if (card is null || !card.IsAvailable)
        {
            return new PrivateDispatchDecision(
                false,
                "INVALID_CARD",
                $"线索卡「{proposal.CardId}」不存在或尚未准备好。");
        }

        var recipientRoleId = getCardRecipientRoleId?.Invoke(card.CardId)
            ?? (package.Tablet?.Cards.TryGetValue(card.CardId, out var manifestCard) == true
                ? manifestCard.RecipientRoleId
                : null);
        if (!string.IsNullOrEmpty(recipientRoleId)
            && !string.Equals(recipientRoleId, proposal.RoleId, StringComparison.Ordinal))
        {
            return new PrivateDispatchDecision(
                false,
                "CROSS_ROLE_EXCLUSIVE_CARD",
                $"线索卡「{card.DisplayName}」属于角色「{recipientRoleId}」专属，不能私发给「{proposal.RoleId}」。");
        }

        var released = session.ReleasedMaterialIds;
        var inReleased = released.Contains(card.GroupName, StringComparer.Ordinal)
            || released.Contains(card.CardId, StringComparer.Ordinal);
        var inCurrentPhase = currentPhase.MaterialIds.Contains(card.GroupName, StringComparer.Ordinal)
            || currentPhase.MaterialIds.Contains(card.CardId, StringComparer.Ordinal);
        var granted = hasCardGrant?.Invoke(card.CardId, proposal.RoleId) == true;

        if (!inReleased && !inCurrentPhase && !granted)
        {
            return new PrivateDispatchDecision(
                false,
                "PHASE_MATERIAL_NOT_ELIGIBLE",
                $"线索卡「{card.DisplayName}」不属于当前环节可发或已发放材料，不能提前私发。");
        }

        return new PrivateDispatchDecision(true, "OK", string.Empty, Card: card, CardRecipientRoleId: recipientRoleId);
    }

    /// <summary>当私发动作被 Guard 拦截时，防止模型在正文里空口宣称“已经发给你/请查收”。</summary>
    public static string SanitizeBlockedReply(string replyText, PrivateDispatchDecision decision)
    {
        ArgumentNullException.ThrowIfNull(decision);
        if (decision.Allowed)
        {
            return replyText;
        }

        if (string.IsNullOrWhiteSpace(replyText) || FalseDeliveryClaimRegex().IsMatch(replyText))
        {
            return $"目前不能发送该内容：{decision.Reason}";
        }

        return replyText;
    }
}
