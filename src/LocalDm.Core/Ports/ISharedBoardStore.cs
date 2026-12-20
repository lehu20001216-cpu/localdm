using LocalDm.Core.Tablet;

namespace LocalDm.Core.Ports;

/// <summary>
/// 共享黑板只增事件流持久化端口：按 (sessionId, generation) 隔离，单调递增序号 seq，
/// 按 (sessionId, generation, clientOpId) 保证断网重发幂等。
/// </summary>
public interface ISharedBoardStore
{
    Task<IReadOnlyList<SharedBoardEventRecord>> ReadSharedBoardEventsAsync(
        string sessionId,
        int generation,
        long afterSeq,
        CancellationToken cancellationToken);

    Task<SharedBoardAppendResult> AppendSharedBoardEventAsync(
        SharedBoardEventWrite write,
        CancellationToken cancellationToken);

    int LoadContentGeneration(string sessionId) => 0;

    void SaveContentGeneration(string sessionId, int generation) { }
}
