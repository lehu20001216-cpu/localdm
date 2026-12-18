using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Core.Ports;

/// <summary>
/// Windows Magpie 普通文字模型契约。仅为本项目验证的最小子集：/v1/models 与非流式 /v1/chat/completions。
/// </summary>
public interface IMagpieGateway
{
    /// <summary>
    /// 列出实际可用的 model ID。/health 返回 404 是正常现象，不能据此判定离线。
    /// </summary>
    Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken);

    /// <summary>
    /// 非流式生成：返回 choices[0].message.content 的非空文字；空内容或无效 JSON 一律视为失败。
    /// </summary>
    Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken);

    /// <summary>
    /// 非流式生成并带回 token 用量。
    ///
    /// 默认实现退回到 <see cref="CompleteAsync"/>：拿不到用量不是错误，
    /// 只是这一轮只能按估算计量上下文占用。
    /// </summary>
    async Task<MagpieCompletion> CompleteWithUsageAsync(
        MagpieCompletionRequest request,
        CancellationToken cancellationToken) =>
        new(await CompleteAsync(request, cancellationToken), null);

    /// <summary>
    /// 流式生成：按 SSE 增量返回文本片段，最后一个块可附带 usage。
    /// 默认回退到 <see cref="CompleteWithUsageAsync"/>，兼容未实现流式的测试替身。
    /// </summary>
    async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
        MagpieCompletionRequest request,
        [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var completion = await CompleteWithUsageAsync(request, cancellationToken);
        yield return new MagpieStreamChunk(completion.Content, completion.Usage);
    }
}

/// <summary>流式生成返回的一段增量文字及可选用量。</summary>
public sealed record MagpieStreamChunk(string Delta, MagpieUsage? Usage = null);

/// <summary>
/// 一次模型调用的 token 用量。
/// CacheHitTokens 是 DeepSeek 的可选字段：命中前缀缓存的那部分 prompt token。
/// </summary>
public sealed record MagpieUsage(int PromptTokens, int CompletionTokens, int? CacheHitTokens);

/// <summary>模型返回的文字与用量。用量为 null 表示这次响应没有带来可用的 usage。</summary>
public sealed record MagpieCompletion(string Content, MagpieUsage? Usage);

public sealed record MagpieCompletionRequest
{
    public required string ModelId { get; init; }

    /// <summary>显式选定的来源；旧请求未指定时保留 ID 路由兼容。</summary>
    public string? ModelProvider { get; init; }

    /// <summary>显式原生 CLI 思考档位；null 保留旧请求行为。</summary>
    public string? ReasoningEffort { get; init; }

    /// <summary>普通输入只包含当前公开内容，绝不含私有剧本或真相。</summary>
    public required IReadOnlyList<MagpieMessage> Messages { get; init; }

    public bool Stream { get; init; }

    [System.Text.Json.Serialization.JsonIgnore]
    public TurnTimingRecorder? Timing { get; init; }
}

public sealed record MagpieMessage
{
    public required string Role { get; init; }

    public required string Content { get; init; }
}

/// <summary>
/// Windows TTS 契约：单队列、单段播放，Speak/Stop/Replay。
/// </summary>
public interface ITtsService
{
    /// <summary>已安装的中文声音。</summary>
    IReadOnlyList<TtsVoice> GetChineseVoices();

    /// <summary>把 safeText 排入唯一播放队列；返回播完或失败。</summary>
    Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken);

    /// <summary>取消当前及队列中的播音，清空待播项；不生成游戏事件。</summary>
    void Stop();

    /// <summary>复用已有 safeText 重播：不请求模型、不写状态、不重新提交操作。</summary>
    Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken);

    /// <summary>当前是否在播音。</summary>
    bool IsSpeaking { get; }

    /// <summary>当前朗读是否处于暂停状态（与背景音乐暂停独立）。</summary>
    bool IsSpeechPaused => false;

    /// <summary>暂停当前朗读；未在朗读时无操作。</summary>
    void PauseSpeech() { }

    /// <summary>继续已暂停的朗读。</summary>
    void ResumeSpeech() { }

    /// <summary>开启一次流式按句播音会话；默认回退为逐句排队调用 <see cref="SpeakAsync"/>。</summary>
    ITtsStreamSession BeginStream(string? voiceId) => new FallbackTtsStreamSession(this, voiceId);

    /// <summary>开启一次带分段计时的流式按句播音会话。</summary>
    ITtsStreamSession BeginStream(string? voiceId, TurnTimingRecorder? timing) => BeginStream(voiceId);
}

/// <summary>流式播音会话：边收句边预合成并按顺序播放，CompleteAsync 等待全部播完。</summary>
public interface ITtsStreamSession : IAsyncDisposable
{
    bool Silent => false;
    Task EnqueueSentenceAsync(string rawText, CancellationToken cancellationToken);

    Task EnqueueSentenceAsync(string rawText, string? voiceId, CancellationToken cancellationToken, Action? onPlaybackStarted = null)
    {
        onPlaybackStarted?.Invoke();
        return EnqueueSentenceAsync(rawText, cancellationToken);
    }

    Task EnqueueSentenceAsync(
        string rawText,
        string? voiceId,
        CancellationToken cancellationToken,
        Action? onPlaybackStarted,
        bool isExplicitVoiceCue) =>
        EnqueueSentenceAsync(rawText, voiceId, cancellationToken, onPlaybackStarted);

    Task CompleteAsync(CancellationToken cancellationToken);
}

internal sealed class FallbackTtsStreamSession(ITtsService tts, string? voiceId) : ITtsStreamSession
{
    private readonly CancellationTokenSource _abort = new();
    private Task _playback = Task.CompletedTask;
    private int _seq;

    public Task EnqueueSentenceAsync(string rawText, CancellationToken cancellationToken) =>
        EnqueueSentenceAsync(rawText, voiceId, cancellationToken);

    public Task EnqueueSentenceAsync(
        string rawText,
        string? sentenceVoiceId,
        CancellationToken cancellationToken,
        Action? onPlaybackStarted = null)
    {
        if (string.IsNullOrWhiteSpace(rawText))
        {
            return Task.CompletedTask;
        }

        var seq = Interlocked.Increment(ref _seq);
        var item = new SpeechItem
        {
            SpeechId = $"stream-{seq}",
            RequestId = $"stream-req-{seq}",
            GenerationId = $"gen-{seq}",
            SafeText = rawText,
        };
        // Match the native stream contract: enqueue in order, drain only at CompleteAsync.
        _playback = PlayAfterAsync(_playback);
        return Task.CompletedTask;

        async Task PlayAfterAsync(Task previous)
        {
            await previous;
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, _abort.Token);
            linked.Token.ThrowIfCancellationRequested();
            onPlaybackStarted?.Invoke();
            await tts.SpeakAsync(item, sentenceVoiceId ?? voiceId, linked.Token);
        }
    }

    public Task CompleteAsync(CancellationToken cancellationToken) => _playback;

    public async ValueTask DisposeAsync()
    {
        // A failed model stream can exit before CompleteAsync. Do not speak queued sentences afterwards.
        try
        {
            if (!_playback.IsCompleted) _abort.Cancel();
            await _playback;
        }
        catch (OperationCanceledException) { }
        catch (DomainRuleException) { } // CompleteAsync reports playback errors to the director.
        finally { _abort.Dispose(); }
    }
}

/// <summary>
/// 一个可用的中文音色。
/// 只描述「是什么」，不描述「怎么展示」：面向用户的中文名属于界面层，
/// 放在 Core 会让领域模型承担展示职责。
/// </summary>
public sealed record TtsVoice
{
    public required string Name { get; init; }

    public required string Culture { get; init; }
}

/// <summary>
/// 文档工具（MinerU 4.0.1）契约。调用前必须通过隐私预检，未知边界返回 TOOL_NOT_READY。
/// </summary>
public interface IDocumentTool
{
    Task<ToolIdentity> GetIdentityAsync(CancellationToken cancellationToken);

    /// <summary>
    /// 提取一个文件；PDF 必须显式 --pages all，图片不带 --pages。
    /// 返回的批次可能带下一请求，调用方必须续读到 next_request=null。
    /// </summary>
    Task<DocumentExtraction> ParseAsync(DocumentParseRequest request, CancellationToken cancellationToken);
}

public sealed record ToolIdentity
{
    public required string Tool { get; init; }

    public required string Version { get; init; }

    /// <summary>应用专属 MINERU_HOME，不指向用户全局配置。</summary>
    public required string AppOwnedHome { get; init; }
}

public sealed record DocumentParseRequest
{
    public required string FileId { get; init; }

    public required string AbsolutePath { get; init; }

    public required DocumentKind Kind { get; init; }

    /// <summary>应用层已确认的外发边界；Blocked 时实现必须拒绝调用。</summary>
    public required PrivacyDecision PrivacyDecision { get; init; }

    /// <summary>
    /// 解析档位。必须由调用方显式指定，不自动降级：
    /// flash 是本机轻量档，basic/standard/advanced 需要 parse-server（不自动启用）。
    /// </summary>
    public ParseTier Tier { get; init; } = ParseTier.Flash;
}

/// <summary>与 MinerU 4.0.1 公开档位一一对应。</summary>
public enum ParseTier
{
    /// <summary>本机轻量档：无需额外服务，能读文本层与图片页。</summary>
    Flash = 0,

    Basic = 1,
    Standard = 2,
    Advanced = 3,
}

public enum DocumentKind
{
    TextPdf = 0,
    ScanPdf = 1,
    Image = 2,
}

public sealed record DocumentExtraction
{
    public required string FileId { get; init; }

    /// <summary>工具层是否完成：parse.status=done、content 非 null、无 error、无待继续请求。</summary>
    public required bool ToolComplete { get; init; }

    public required IReadOnlyList<ExtractionBatch> Batches { get; init; }

    public ContinuationRequest? NextRequest { get; init; }

    /// <summary>脱敏警告，例如 stderr 已擦除后的要点。</summary>
    public IReadOnlyList<string> Warnings { get; init; } = [];
}

/// <summary>
/// 会话存储契约：event、receipt 与 session projection 在同一事务提交。
/// </summary>
public interface ISessionStore
{
    Task InitializeAsync(CancellationToken cancellationToken);

    /// <summary>读取当前会话；不存在返回 null。</summary>
    Task<Session?> LoadSessionAsync(string sessionId, CancellationToken cancellationToken);

    Task<OperationReceipt?> FindReceiptAsync(string sessionId, string operationId, CancellationToken cancellationToken);

    /// <summary>
    /// 原子提交：校验 revision → 去重 receipt → 插入 event → 更新投影。
    /// 事务失败时三者均不改变。
    /// </summary>
    Task CommitAsync(
        Session current,
        Session next,
        GameCommand command,
        GameEvent gameEvent,
        OperationReceipt receipt,
        CancellationToken cancellationToken);

    Task<IReadOnlyList<GameEvent>> ReadEventsAsync(string sessionId, CancellationToken cancellationToken);

    Task SaveSessionAsync(Session session, CancellationToken cancellationToken);

    /// <summary>
    /// 列出所有存档的绑定信息（只有 id、包标识、状态与 revision，不含剧情内容）。
    /// 用来发现「存档还在、绑定的剧本包已经不在」的局面：那种局面必须明说不能恢复。
    /// </summary>
    Task<IReadOnlyList<StoredSessionRef>> ListSessionsAsync(CancellationToken cancellationToken);

    /// <summary>
    /// 保存本局 DM 对话记忆。同一 session 再次保存会覆盖上一次。
    /// 这里存的是桌上公开说过的话和备忘，不含角色本，也不含真相原文。
    /// </summary>
    Task SaveDmConversationAsync(string sessionId, DmConversationSnapshot snapshot, CancellationToken cancellationToken);

    /// <summary>读取本局 DM 对话记忆；没有记录返回 null。</summary>
    Task<DmConversationSnapshot?> LoadDmConversationAsync(string sessionId, CancellationToken cancellationToken);

    /// <summary>
    /// 读取本局暗表进度：每个环节每个卡点一行，按环节与节点 ID 排序。
    ///
    /// 默认返回空集合：没实现暗表存储的旧测试替身与旧存档照旧能用，
    /// 主持上下文把它当「所有节点都还没动过」。
    /// </summary>
    Task<IReadOnlyList<CheckpointProgress>> ReadCheckpointProgressAsync(
        string sessionId,
        CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyList<CheckpointProgress>>([]);

    /// <summary>
    /// 写入或覆盖一个卡点的进展（同一 session + 环节 + 节点只有一行）。
    /// 默认什么都不做，理由同 <see cref="ReadCheckpointProgressAsync"/>。
    /// </summary>
    Task UpsertCheckpointProgressAsync(
        string sessionId,
        CheckpointProgress progress,
        CancellationToken cancellationToken) => Task.CompletedTask;

    /// <summary>读取指定环节的 QLab 固定演出播控游标；未记录返回 null。</summary>
    Task<CuePlaybackCursor?> ReadCuePlaybackCursorAsync(
        string sessionId,
        string phaseId,
        CancellationToken cancellationToken) =>
        Task.FromResult<CuePlaybackCursor?>(null);

    /// <summary>写入或覆盖指定环节的 QLab 固定演出播控游标。</summary>
    Task UpsertCuePlaybackCursorAsync(
        string sessionId,
        CuePlaybackCursor cursor,
        CancellationToken cancellationToken) => Task.CompletedTask;
}

/// <summary>
/// 公开消息的读写契约：桌上公开说过的话按本局顺序落盘，再按序号交给平板同步。
///
/// 和 <see cref="ISessionStore"/> 的对话记忆分开：
/// 这里没有备忘、没有角色本、没有真相，也不会从 AI 备忘里重建。
/// </summary>
public interface IPublicMessageFeed
{
    /// <summary>
    /// 追加一条公开消息，返回入库后的那一条（带存储层分配的序号）。
    /// 同一局内同一个消息 ID 只存一次：重试不会多出一条，也不会让序号跳号。
    /// </summary>
    Task<PublicMessage> AppendPublicMessageAsync(PublicMessage message, CancellationToken cancellationToken);

    /// <summary>
    /// 按 after 序号分页读取本局的公开消息：只给序号大于 after 的，按序号升序。
    /// 平板重连时用 after 补发；after 为 0 表示从头要。
    /// </summary>
    Task<IReadOnlyList<PublicMessage>> ReadPublicMessagesAsync(
        string sessionId,
        long after,
        int limit,
        CancellationToken cancellationToken);
}

/// <summary>主持台按需回看较早记录；平板仍使用 <see cref="IPublicMessageFeed"/> 的增量读取。</summary>
public interface IPublicMessageHistory
{
    Task<PublicMessageHistoryPage> ReadLatestPublicMessagesAsync(
        string sessionId,
        int limit,
        CancellationToken cancellationToken);

    Task<PublicMessageHistoryPage> ReadEarlierPublicMessagesAsync(
        string sessionId,
        long beforeSequence,
        int limit,
        CancellationToken cancellationToken);
}

public sealed record PublicMessageHistoryPage(IReadOnlyList<PublicMessage> Messages, bool HasEarlierMessages);

/// <summary>按对局与角色隔离的私聊历史；这类消息不进入公开消息流或 DM 备忘。</summary>
public interface IPrivateMessageStore
{
    Task<PrivateMessage> AppendPrivateTurnAsync(
        string sessionId,
        string roleId,
        string userText,
        string assistantText,
        CancellationToken cancellationToken);

    Task<PrivateMessage> AppendPrivateTurnAsync(
        string sessionId,
        string roleId,
        string userText,
        string assistantText,
        IReadOnlyList<ChatMessageBlock>? userBlocks,
        IReadOnlyList<ChatMessageBlock>? assistantBlocks,
        CancellationToken cancellationToken) =>
        AppendPrivateTurnAsync(sessionId, roleId, userText, assistantText, cancellationToken);

    /// <summary>在 SQLite 写事务内核验请求局次，并在提交边界执行带身份校验的提交；过期请求返回 null。</summary>
    Task<PrivateMessage?> TryAppendPrivateTurnAsync(
        string sessionId,
        string roleId,
        string userText,
        string assistantText,
        Func<bool> isCurrent,
        ConditionalPrivateMessageCommit commitIfCurrent,
        CancellationToken cancellationToken);

    /// <summary>带可选富内容块的事务化私聊写入重载。</summary>
    Task<PrivateMessage?> TryAppendPrivateTurnAsync(
        string sessionId,
        string roleId,
        string userText,
        string assistantText,
        IReadOnlyList<ChatMessageBlock>? userBlocks,
        IReadOnlyList<ChatMessageBlock>? assistantBlocks,
        Func<bool> isCurrent,
        ConditionalPrivateMessageCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        TryAppendPrivateTurnAsync(sessionId, roleId, userText, assistantText, isCurrent, commitIfCurrent, cancellationToken);

    Task<IReadOnlyList<PrivateMessage>> ReadPrivateMessagesAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken);

    /// <summary>
    /// DM 主动私发的一条消息：只落一条 assistant 记录，不伪造玩家发言、不调模型。
    ///
    /// 尚未支持这能力的数据源默认报「未就绪」，而不是默默丢掉这条私发。
    /// </summary>
    Task<PrivateMessage> AppendPrivateHostMessageAsync(
        string sessionId,
        string roleId,
        string text,
        IReadOnlyList<ChatMessageBlock>? blocks,
        CancellationToken cancellationToken) =>
        Task.FromException<PrivateMessage>(new DomainRuleException(DomainErrorCode.NOT_READY, "本局存档还不支持主持主动私发。"));

    /// <summary>
    /// 玩家向同局另一位角色私聊出示线索卡：在同一事务内写入目标角色收到的线索卡消息与发送方侧的出示记录，绝不调模型。
    /// </summary>
    Task<TabletShareCardMessages?> TryAppendPrivateCardShareAsync(
        string sessionId,
        string senderRoleId,
        string senderText,
        IReadOnlyList<ChatMessageBlock>? senderBlocks,
        string targetRoleId,
        string targetText,
        IReadOnlyList<ChatMessageBlock>? targetBlocks,
        Func<bool> isCurrent,
        ConditionalPrivateMessageCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        Task.FromException<TabletShareCardMessages?>(
            new DomainRuleException(DomainErrorCode.NOT_READY, "本局存档还不支持私聊出示线索卡。"));
}

/// <summary>一个存档绑定了哪份冻结包。只有标识与进度，没有任何剧情文本。</summary>
public sealed record StoredSessionRef(
    string SessionId,
    string PackageId,
    string PackageVersion,
    string ManifestHash,
    SessionState State,
    string? CurrentPhaseId,
    int Revision);

/// <summary>
/// 一局 DM 对话记忆的快照：桌上公开说过的话、备忘与整理次数。
/// 不含角色本，也不含真相原文。
/// </summary>
public sealed record DmConversationSnapshot
{
    /// <summary>本局备忘；没整理过为 null。</summary>
    public string? Memo { get; init; }

    /// <summary>备忘之后的原话轮次，只有 user / assistant。</summary>
    public IReadOnlyList<MagpieMessage> Turns { get; init; } = [];

    /// <summary>已经整理过几次。</summary>
    public int CompactionCount { get; init; }

    /// <summary>最近一次真实 token 用量；没有就按估算。</summary>
    public MagpieUsage? LastUsage { get; init; }
}

public static class PrivateAssetDispatchKind
{
    public const string Audio = "audio";
    public const string Clue = "clue";
}

/// <summary>一条私发音频或私发线索卡的持久化派发与播放回执记录。</summary>
public sealed record PrivateAssetDispatchRecord(
    string SessionId,
    string PhaseId,
    string AssetKind,
    string AssetId,
    string RoleId,
    long DeliverySequence,
    DateTimeOffset DispatchedAt,
    DateTimeOffset? PlayedAt = null);

/// <summary>私发音频/私发线索派发状态与收听回执存储契约（按 session/phase/asset/role 幂等持久化）。</summary>
public interface IPrivateAssetDispatchStore
{
    Task<IReadOnlyList<PrivateAssetDispatchRecord>> ReadPrivateAssetDispatchesAsync(
        string sessionId,
        CancellationToken cancellationToken);

    Task<bool> TryRecordPrivateAssetDispatchAsync(
        PrivateAssetDispatchRecord record,
        CancellationToken cancellationToken);

    Task MarkPrivateAudioPlayedAsync(
        string sessionId,
        string phaseId,
        string cueId,
        string roleId,
        DateTimeOffset playedAt,
        CancellationToken cancellationToken);
}

/// <summary>一条角色本阅读进度与阅读设置的持久化记录（按 session_id + role_id 键控）。</summary>
public sealed record RoleReadingProgressRecord(
    string SessionId,
    string RoleId,
    long CharacterOffset,
    LocalDm.Core.Tablet.ReadingSettings Settings,
    DateTimeOffset UpdatedAt);

public delegate bool ConditionalReadingProgressCommit(Func<bool> isCurrent, Action commit);

/// <summary>角色本阅读进度与阅读设置存储契约。</summary>
public interface IReadingProgressStore
{
    Task SaveReadingProgressAsync(
        string sessionId,
        string roleId,
        long characterOffset,
        LocalDm.Core.Tablet.ReadingSettings settings,
        CancellationToken cancellationToken);

    Task<bool> SaveReadingProgressAsync(
        string sessionId,
        string roleId,
        long characterOffset,
        LocalDm.Core.Tablet.ReadingSettings settings,
        Func<bool> isCurrent,
        ConditionalReadingProgressCommit commitIfCurrent,
        CancellationToken cancellationToken);

    Task<RoleReadingProgressRecord?> LoadReadingProgressAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken);

    Task<IReadOnlyDictionary<string, RoleReadingProgressRecord>> LoadSessionReadingProgressAsync(
        string sessionId,
        CancellationToken cancellationToken);
}
