namespace LocalDm.Core.Tablet;

/// <summary>平板端流程/投票请求的权威上下文：防止迟到请求作用于已推进的新环节或新对局。</summary>
public sealed record TabletActionContext(
    string SessionId,
    int ContentGeneration,
    string PhaseId,
    int ExpectedRevision,
    string OperationId,
    string? VoteRoundId = null,
    TabletUiControlKind? ExpectedIntent = null,
    IReadOnlyList<string>? MaterialIds = null,
    bool OverrideCheckpointGate = false);

/// <summary>平板端流程/投票操作执行结果。</summary>
public sealed record TabletFlowActionResult(bool Ok, string Code, string Message, int HttpStatus);

/// <summary>平板流程与投票桥接端口：把平板端已确认的流程推进、退回、发材料、揭秘与投票汇总提交给本局状态机。</summary>
public interface ITabletFlow
{
    Task<TabletFlowActionResult> ExecuteAsync(
        TabletUiControlKind kind,
        TabletActionContext context,
        string actorLabel,
        CancellationToken cancellationToken);

    Task<TabletFlowActionResult> SubmitVoteAsync(
        IReadOnlyDictionary<string, int> counts,
        TabletActionContext context,
        string actorLabel,
        CancellationToken cancellationToken);
}
