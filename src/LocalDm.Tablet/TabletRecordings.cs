using System.Security.Cryptography;
using LocalDm.Core.Domain;

namespace LocalDm.Tablet;

/// <summary>本局临时保存的一段玩家原声。</summary>
public sealed record TabletRecording(
    string RecordingId,
    string SessionId,
    string RoleId,
    string DeviceKey,
    byte[] Wav,
    double DurationSeconds,
    string? ContentTag = null)
{
    private long _asrEnd;
    internal void RememberAsr(long value) => _asrEnd = value;
    internal long TakeAsr() => Interlocked.Exchange(ref _asrEnd, 0);
}

/// <summary>
/// 本局临时语音缓存：只留这一局里玩家录过、并且确实说出口的原声。
///
/// 三条边界，都为「不把上一局的声音留给下一局」：
/// 1. 按权威局次与内容代次（<c>ContentGeneration</c>）隔离，换局 / 散局后旧片段一条都取不到；
/// 2. 按条数与总字节数设上限，超出按先进先出淘汰，绝不无限增长；
/// 3. 只认本机内存，不落盘 —— 这是给当场回放的临时件，不是存档。
/// </summary>
public sealed class TabletRecordingCache
{
    /// <summary>单段上限：61 秒 16 kHz 单声道 16 位 PCM 再加 WAV 头。</summary>
    public const long MaxClipBytes = 16000L * 2 * 61 + 44;

    /// <summary>本局最多留 64 段。</summary>
    public const int MaxClips = 64;

    /// <summary>本局总字节上限 48 MB，够满桌每人各说几段。</summary>
    public const long MaxTotalBytes = 48L * 1024 * 1024;

    private readonly object _gate = new();
    private readonly Dictionary<string, TabletRecording> _clips = new(StringComparer.Ordinal);
    private readonly LinkedList<string> _order = new();
    private readonly Dictionary<string, LinkedListNode<string>> _orderNodes = new(StringComparer.Ordinal);
    private int _generation = int.MinValue;
    private string? _sessionId;
    private long _totalBytes;

    /// <summary>当前缓存里的条数（诊断与测试用）。</summary>
    public int Count { get { lock (_gate) return _clips.Count; } }

    /// <summary>当前占用的字节数（诊断与测试用）。</summary>
    public long Bytes { get { lock (_gate) return _totalBytes; } }

    /// <summary>清空全部片段：散局、换本、重新准备材料时调用。</summary>
    public void Clear()
    {
        lock (_gate) ClearCore();
    }

    /// <summary>
    /// 存一段原声。片段过大、没有有效局次、设备没认领角色、或 recordingId 不合法时返回 false，
    /// 不抛异常：语音留存失败不能把「已经识别出来的话」一起丢掉。
    /// </summary>
    public bool TryStore(int generation, string? sessionId, string? roleId, string? deviceKey, string? recordingId, byte[]? wav, long asrEnd = 0)
    {
        if (wav is null || wav.Length <= 44 || string.IsNullOrEmpty(sessionId) ||
            string.IsNullOrEmpty(roleId) || string.IsNullOrEmpty(deviceKey)) return false;
        if (!TabletRecordingIds.IsValid(recordingId)) return false;
        if (wav.Length > MaxClipBytes) return false;

        var duration = Pcm16Wav.DurationSeconds(wav.Length - 44);
        lock (_gate)
        {
            AlignToSession(generation, sessionId);
            if (_clips.Remove(recordingId!, out var previous))
            {
                _totalBytes -= previous.Wav.Length;
                _order.Remove(_orderNodes[recordingId!]);
                _orderNodes.Remove(recordingId!);
            }

            var tag = $"\"rec:{generation}:{Convert.ToHexString(SHA256.HashData(wav), 0, 12)}\"";
            _clips[recordingId!] = new TabletRecording(recordingId!, sessionId, roleId!, deviceKey!, wav, duration, tag);
            _clips[recordingId!].RememberAsr(asrEnd);
            _orderNodes[recordingId!] = _order.AddLast(recordingId!);
            _totalBytes += wav.Length;
            Evict();
            return true;
        }
    }

    /// <summary>按当前局次与内容代次取一段原声；任一不符都当作不存在。</summary>
    public bool TryFind(int generation, string? sessionId, string? recordingId, out TabletRecording recording)
    {
        recording = null!;
        if (string.IsNullOrEmpty(sessionId) || !TabletRecordingIds.IsValid(recordingId)) return false;
        lock (_gate)
        {
            if (generation != _generation || !string.Equals(sessionId, _sessionId, StringComparison.Ordinal)) return false;
            return _clips.TryGetValue(recordingId!, out recording!);
        }
    }

    private void AlignToSession(int generation, string sessionId)
    {
        if (_generation == generation && string.Equals(_sessionId, sessionId, StringComparison.Ordinal)) return;
        _generation = generation;
        _sessionId = sessionId;
        ClearCore();
    }

    private void ClearCore()
    {
        _clips.Clear();
        _order.Clear();
        _orderNodes.Clear();
        _totalBytes = 0;
    }

    private void Evict()
    {
        while (_clips.Count > MaxClips || _totalBytes > MaxTotalBytes)
        {
            var oldest = _order.First;
            if (oldest is null) return;
            _order.RemoveFirst();
            _orderNodes.Remove(oldest.Value);
            if (!_clips.Remove(oldest.Value, out var dropped)) continue;
            _totalBytes -= dropped.Wav.Length;
        }
    }
}

/// <summary>
/// 平板上传时带来的 recordingId 只允许出现在 URL 片段里，所以收窄到一个不会穿越目录、
/// 也不会被反代当成转义序列的字符集。
/// </summary>
public static class TabletRecordingIds
{
    public const int MaxLength = 64;

    public static bool IsValid(string? value)
    {
        if (string.IsNullOrEmpty(value) || value.Length > MaxLength) return false;
        foreach (var ch in value)
        {
            var ok = ch is >= 'a' and <= 'z' or >= 'A' and <= 'Z' or >= '0' and <= '9' or '-' or '_';
            if (!ok) return false;
        }
        return true;
    }
}
