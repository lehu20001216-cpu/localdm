using LocalDm.Core.Domain;

namespace LocalDm.Core.Tablet;

/// <summary>在权威会话边界读取当前会话的公开认知账本。</summary>
public interface IEpistemicLedgerReader
{
    EpistemicLedger? ReadCurrentEpistemicLedger(string sessionId);
}
