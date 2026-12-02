using LocalDm.Core.Domain;

namespace LocalDm.Tablet;

/// <summary>本局临时保存的一段玩家原声。</summary>
public sealed record TabletRecording(
    string RecordingId,
    string RoleId,
    string DeviceKey,
    byte[] Wav,
    double DurationSeconds);

/// <summary>
/// 本局临时语音缓存：只留这一局里玩家录过、并且确实说出口的原声。
///
/// 三条边界，都为「不把上一局的声音留给下一局」：
/// 1. 按内容代次（<c>ContentGeneration</c>）隔离，换局 / 散局后旧片段一条都取不到；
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
    private readonly Queue<string> _order = new();
    private int _generation = int.MinValue;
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
    /// 存一段原声。片段过大、正在听写的设备没认领角色、或 recordingId 不合法时返回 false，
    /// 不抛异常：语音留存失败不能把「已经识别出来的话」一起丢掉。
    /// </summary>
    public bool TryStore(int generation, string? roleId, string? deviceKey, string? recordingId, byte[]? wav)
    {
        if (wav is null || wav.Length <= 44 || string.IsNullOrEmpty(roleId) || string.IsNullOrEmpty(deviceKey)) return false;
        if (!TabletRecordingIds.IsValid(recordingId)) return false;
        if (wav.Length > MaxClipBytes) return false;

        var duration = Pcm16Wav.DurationSeconds(wav.Length - 44);
        lock (_gate)
        {
            AlignToGeneration(generation);
            if (_clips.Remove(recordingId!, out var previous))
            {
                _totalBytes -= previous.Wav.Length;
            }

            _clips[recordingId!] = new TabletRecording(recordingId!, roleId!, deviceKey!, wav, duration);
            _order.Enqueue(recordingId!);
            _totalBytes += wav.Length;
            Evict();
            return true;
        }
    }

    /// <summary>按当前代次取一段原声；代次不符一律当作不存在。</summary>
    public bool TryFind(int generation, string? recordingId, out TabletRecording recording)
    {
        recording = null!;
        if (!TabletRecordingIds.IsValid(recordingId)) return false;
        lock (_gate)
        {
            if (generation != _generation) return false;
            return _clips.TryGetValue(recordingId!, out recording!);
        }
    }

    /// <summary>
    /// 电脑本机回放：只认「这一局」里存下的片段。
    /// 缓存只在同一代次内保留，换局 / 散局会清空，所以这里是安全的同源入口。
    /// </summary>
    public bool TryFindCurrent(string? recordingId, out TabletRecording recording)
    {
        recording = null!;
        if (!TabletRecordingIds.IsValid(recordingId)) return false;
        lock (_gate) return _clips.TryGetValue(recordingId!, out recording!);
    }

    private void AlignToGeneration(int generation)
    {
        if (_generation == generation) return;
        _generation = generation;
        ClearCore();
    }

    private void ClearCore()
    {
        _clips.Clear();
        _order.Clear();
        _totalBytes = 0;
    }

    private void Evict()
    {
        while (_clips.Count > MaxClips || _totalBytes > MaxTotalBytes)
        {
            if (!_order.TryDequeue(out var oldest)) return;
            if (!_clips.Remove(oldest, out var dropped)) continue;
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
