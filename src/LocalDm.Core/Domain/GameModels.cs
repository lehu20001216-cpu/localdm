using System.Collections.Immutable;
using LocalDm.Core.Game;

namespace LocalDm.Core.Domain;

/// <summary>
/// 一局的状态、命令与事件。
/// 应用数据模型 C04 / C06 / C07 / C08 / C09。
/// </summary>
public sealed record Session
{
    // Current device assignments are runtime prompt context, never part of a save or a package.
    [System.Text.Json.Serialization.JsonIgnore]
    public IReadOnlyList<string> AdminRoleNames { get; init; } = [];

    public required string SessionId { get; init; }

    public required string PackageId { get; init; }

    public required string PackageVersion { get; init; }

    public required string ManifestHash { get; init; }

    public required SessionState State { get; init; }

    public required string? CurrentPhaseId { get; init; }

    /// <summary>从 0 开始，每次成功提交恰加 1。</summary>
    public required int Revision { get; init; }

    /// <summary>已累计的非暂停时长（整秒）。</summary>
    public long ElapsedActiveSeconds { get; init; }

    /// <summary>当前运行片段的开始时刻；暂停或结束时为空。</summary>
    public DateTimeOffset? ActiveSinceUtc { get; init; }

    public required IReadOnlyList<string> ReleasedMaterialIds { get; init; }

    /// <summary>采用 CarryToBackfill 策略离开阶段后进入的可补发残余材料编号池。</summary>
    public IReadOnlyList<string> BackfillableMaterialIds { get; init; } = [];

    /// <summary>
    /// 当前生效的票数汇总。它是<b>某个投票环节</b>的汇总，不是整局共用的一个数 ——
    /// 第二个投票环节必须重新提交，否则会沿用上一轮票数直接推进。
    /// </summary>
    public VoteSummary? VoteSummary { get; init; }

    /// <summary>当前生效的汇总属于哪个投票环节。旧存档没有这一项，为 null。</summary>
    public string? VoteSummaryPhaseId { get; init; }

    /// <summary>历次投票汇总，按提交顺序。多轮投票时用来保留每一轮的结果。</summary>
    public IReadOnlyList<PhaseVoteRecord> VoteHistory { get; init; } = [];

    /// <summary>Pause 时记录；Resume 恢复它，不能覆盖揭秘状态。</summary>
    public SessionState? ResumeState { get; init; }

    /// <summary>每次真正进入投票环节（开局、推进、退回）递增，暂停/恢复等不改变该序号。</summary>
    public int VoteRoundSequence { get; init; }

    /// <summary>公共事实与材料进度账本，不包含任何卡面或角色本文字。</summary>
    public EpistemicLedger EpistemicLedger { get; init; } = EpistemicLedger.Empty;

    public void ValidateBindings(string packageId, string packageVersion, string manifestHash)
    {
        if (!string.Equals(PackageId, packageId, StringComparison.Ordinal)
            || !string.Equals(PackageVersion, packageVersion, StringComparison.Ordinal)
            || !string.Equals(ManifestHash, manifestHash, StringComparison.Ordinal))
        {
            throw new DomainRuleException(
                DomainErrorCode.PACKAGE_MISMATCH,
                "这份存档绑定的剧本内容与当前包不一致（来源或流程被改写过）。请用原来的冻结包继续这一局。");
        }
    }
}

/// <summary>供主持上下文使用的公共认知与进度记录。</summary>
public sealed record EpistemicLedger
{
    public static EpistemicLedger Empty { get; } = new();

    /// <summary>已公开翻开的线索卡 ID；不保存卡面正文。</summary>
    public ImmutableHashSet<string> PubliclyOpenedCardIds { get; init; } =
        ImmutableHashSet.Create<string>(StringComparer.Ordinal);

    /// <summary>每张公开线索卡的状态版本；拒绝更早的锁外写入覆盖较新的卡片状态。</summary>
    public ImmutableDictionary<string, long> PublicCardVersionsById { get; init; } =
        ImmutableDictionary.Create<string, long>(StringComparer.Ordinal);

    /// <summary>每个角色本已拆封的页数；不保存角色本正文。</summary>
    public ImmutableDictionary<string, int> RoleBookProgressByRole { get; init; } =
        ImmutableDictionary.Create<string, int>(StringComparer.Ordinal);

    /// <summary>每个角色实际点开查看过的线索卡 ID 集合；仅存 ID，不保存卡面正文。</summary>
    public ImmutableDictionary<string, ImmutableHashSet<string>> CardInspectedByRole { get; init; } =
        ImmutableDictionary.Create<string, ImmutableHashSet<string>>(StringComparer.Ordinal);

    /// <summary>每个角色、每张卡第一次看到正文的时间。旧存档没有时间，不从手动标记推断。</summary>
    public ImmutableDictionary<string, ImmutableDictionary<string, DateTimeOffset>> CardFirstInspectedAtByRole { get; init; }
        = ImmutableDictionary<string, ImmutableDictionary<string, DateTimeOffset>>.Empty;

    /// <summary>当前环节已进行秒数。</summary>
    public long PhaseElapsedSeconds { get; init; }

    /// <summary>玩家在桌上明确说出的公共事实。</summary>
    public ImmutableArray<string> DeclaredFacts { get; init; } = ImmutableArray<string>.Empty;
}

/// <summary>某一轮投票的汇总结果：绑定到具体环节，不与其它轮次混用。</summary>
public sealed record PhaseVoteRecord
{
    public required string PhaseId { get; init; }

    public required VoteSummary Summary { get; init; }
}

public enum SessionState
{
    Prepared = 0,
    Playing = 1,
    Paused = 2,
    Revealed = 3,
    Completed = 4,
}

public sealed record VoteSummary
{
    public required IReadOnlyList<VoteCount> Counts { get; init; }

    public int Total => Counts.Sum(c => c.Count);

    public VoteSummary Validate(int participantCount)
    {
        if (Counts is null || Counts.Count == 0)
        {
            throw new DomainRuleException(DomainErrorCode.VOTE_INVALID, "票数汇总不能为空。");
        }

        foreach (var count in Counts)
        {
            SourceFile.RequireNonEmpty(count.Option, nameof(count.Option));
            if (count.Count < 0)
            {
                throw new DomainRuleException(DomainErrorCode.VOTE_INVALID, "票数必须为非负整数。");
            }
        }

        if (Total != participantCount)
        {
            throw new DomainRuleException(
                DomainErrorCode.VOTE_INVALID,
                $"票数汇总总数必须等于参与人数 {participantCount}。");
        }

        var duplicated = Counts
            .GroupBy(c => c.Option, StringComparer.Ordinal)
            .Any(g => g.Count() > 1);
        if (duplicated)
        {
            throw new DomainRuleException(DomainErrorCode.VOTE_INVALID, "票数选项不能重复。");
        }

        return this;
    }
}

public sealed record VoteCount
{
    public required string Option { get; init; }

    public required int Count { get; init; }
}

/// <summary>
/// 命令载荷只含该命令需要的明确数据：票数或材料 ID。
/// 不含自由代码，也不含模型可写的状态。
/// 「确认」不是数据：点的就是那个按钮本身，页面不再保留勾选框字段。
/// </summary>
public sealed record GameCommand
{
    public required string SessionId { get; init; }

    public required string OperationId { get; init; }

    public required int ExpectedRevision { get; init; }

    public required GameCommandType Type { get; init; }

    public IReadOnlyList<string> MaterialIds { get; init; } = [];

    public VoteSummary? Votes { get; init; }

    /// <summary>真人操作入口可设为 true 以覆写未达标的必过暗表门控；AI/AutoPilot 通道硬编码 false。</summary>
    public bool OverrideCheckpointGate { get; init; }

    /// <summary>命令发起方身份；默认 HumanOperator 以兼容既有调用方。</summary>
    public AutonomyActor Actor { get; init; } = AutonomyActor.HumanOperator;

    public void Validate()
    {
        SourceFile.RequireNonEmpty(SessionId, nameof(SessionId));
        SourceFile.RequireNonEmpty(OperationId, nameof(OperationId));
        if (ExpectedRevision < 0)
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "expectedRevision 不能为负。");
        }
    }

    /// <summary>
    /// 相同 operationId 的内容比较：只比较影响结果的字段，用于判断是重放还是冲突。
    /// </summary>
    public string PayloadFingerprint()
    {
        var materials = string.Join(',', MaterialIds.OrderBy(m => m, StringComparer.Ordinal));
        var votes = Votes is null
            ? "-"
            : string.Join(',', Votes.Counts
                .OrderBy(c => c.Option, StringComparer.Ordinal)
                .Select(c => $"{c.Option}={c.Count}"));
        return string.Join(
            '|',
            Type,
            ExpectedRevision,
            materials,
            votes,
            OverrideCheckpointGate ? "1" : "0",
            (int)Actor);
    }
}

public enum GameCommandType
{
    Start = 0,
    Advance = 1,
    ReleaseMaterials = 2,
    SubmitVoteSummary = 3,
    Reveal = 4,
    Pause = 5,
    Resume = 6,
    Complete = 7,
    /// <summary>退回上一环节：只由主持人点确认触发（ADR 0010）。</summary>
    RevertPhase = 8,
    /// <summary>显式补发残余池（CarryToBackfill）中的指定材料编号。</summary>
    BackfillMaterials = 9,
}

public sealed record GameEvent
{
    public required string EventId { get; init; }

    public required string SessionId { get; init; }

    public required string OperationId { get; init; }

    public required int Revision { get; init; }

    public required GameCommandType Type { get; init; }

    /// <summary>脱敏载荷：不拷贝完整真相，只记录阶段、编号与计数。</summary>
    public required string SafePayload { get; init; }

    public required long CommittedAtUnixMs { get; init; }
}

/// <summary>
/// 一次已提交操作的凭证。同一 session 内 operationId 唯一。
/// </summary>
public sealed record OperationReceipt
{
    public required string SessionId { get; init; }

    public required string OperationId { get; init; }

    public required string PayloadFingerprint { get; init; }

    public required int Revision { get; init; }

    public required GameCommandType Type { get; init; }

    public required long CommittedAtUnixMs { get; init; }
}

/// <summary>暗表节点在一局里的进展状态。数值要稳定：它们会落盘。</summary>
public enum CheckpointStatus
{
    /// <summary>玩家还没碰过这个卡点。</summary>
    Untouched = 0,

    /// <summary>玩家走到了这一步但没对上（走偏了）。</summary>
    OffTrack = 1,

    /// <summary>玩家自己撞到了（已解决）。</summary>
    Solved = 2,
}

/// <summary>
/// 一个暗表节点在一局里的进展：状态 + 已经给到第几档提示。
///
/// 只记状态与档位，不存提示原文：提示文本随剧本包走，换版本时不会被旧存档带偏。
/// <see cref="HintLevelGiven"/> 为 0 表示一档都没给，1/2/3 分别是轻/中/重。
/// </summary>
public sealed record CheckpointProgress(
    string PhaseId,
    string CheckpointId,
    CheckpointStatus Status,
    int HintLevelGiven,
    DateTimeOffset UpdatedAt);
