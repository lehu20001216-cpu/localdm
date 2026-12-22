using System.Buffers;
using System.Text;
using System.Text.Json;
using LocalDm.Core.Diagnostics;

namespace LocalDm.App.PcUi;

/// <summary>
/// PC WebView2 快照合批节流与去重器：
/// 1) 对高频变化（句级字幕进度、倒计时 tick、麦克风电平、平板设备心跳）在 16–50ms 窗口内合批，消除重绘抖动；
/// 2) 对关键指令结果、停止/取消事件与核心状态切换走 0 延迟直通；
/// 3) 后台线程单次 UTF-8 序列化 + 字节级去重 + Utf8JsonWriter 直拼外层信封（零 JsonDocument.Parse，未实质变化绝不 postMessage）。
/// </summary>
public sealed class PcSnapshotCoalescer : IDisposable
{
    public static readonly TimeSpan DefaultCoalesceWindow = TimeSpan.FromMilliseconds(32);

    private static readonly HashSet<string> ThrottledProperties = new(StringComparer.Ordinal)
    {
        "CurrentSpeechSentenceIndex",
        "CurrentSpeechSentenceText",
        "CurrentSpeechSentenceStart",
        "SpeakingMessageId",
        "PhaseElapsedSeconds",
        "CountdownStatus",
        "DictationPartial",
        "DictationLevel",
        "MicTestLevel",
        "Status",
        // 导入：读文字有缓存时一秒跳上百页，起草完又一条条往列表里加；逐条直推会把前端压到报错
        "ImportItems",
        "ProgressText",
        "ExtractedPageCount",
        "CurrentExtractPageLabel",
        "ConnectedDevices",
        "JoinedSummary",
        "BgmVolume",
        "MessageText",
    };

    private readonly Func<PcShellSnapshot> _captureSnapshot;
    private readonly Func<Guid> _epochProvider;
    private readonly Func<bool> _canEmit;
    private readonly Action<string> _emitEnvelope;
    private readonly Action<Action> _dispatchToUi;
    private readonly TimeSpan _coalesceWindow;
    private readonly TimeProvider _timeProvider;
    private readonly bool _offloadSerialization;
    private readonly Action<Exception>? _onError;
    private readonly JsonSerializerOptions _wireJson = new(JsonSerializerDefaults.Web);

    private readonly object _gate = new();
    private readonly object _emitGate = new();
    private ITimer? _coalesceTimer;
    private bool _timerArmed;
    private bool _dirty = true;
    private int _suspendDepth;
    private bool _dirtyWhileSuspended;
    private bool _disposed;
    private long _captureSeq;
    private long _appliedSeq;
    private long _snapshotRevision;
    private long _lastEmittedRevision;
    private byte[]? _lastSnapshotBytes;

    private long _requestedCount;
    private long _coalescedCount;
    private long _deduplicatedSkippedCount;
    private long _publishedCount;
    private long _immediateCount;
    private long _offloadErrorCount;

    public PcSnapshotCoalescer(
        Func<PcShellSnapshot> captureSnapshot,
        Func<Guid> epochProvider,
        Func<bool> canEmit,
        Action<string> emitEnvelope,
        Action<Action> dispatchToUi,
        TimeSpan? coalesceWindow = null,
        TimeProvider? timeProvider = null,
        bool offloadSerialization = true,
        Action<Exception>? onError = null)
    {
        _captureSnapshot = captureSnapshot ?? throw new ArgumentNullException(nameof(captureSnapshot));
        _epochProvider = epochProvider ?? throw new ArgumentNullException(nameof(epochProvider));
        _canEmit = canEmit ?? throw new ArgumentNullException(nameof(canEmit));
        _emitEnvelope = emitEnvelope ?? throw new ArgumentNullException(nameof(emitEnvelope));
        _dispatchToUi = dispatchToUi ?? throw new ArgumentNullException(nameof(dispatchToUi));
        _coalesceWindow = coalesceWindow ?? DefaultCoalesceWindow;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _offloadSerialization = offloadSerialization;
        _onError = onError;
    }

    public long RequestedCount => Interlocked.Read(ref _requestedCount);
    public long CoalescedCount => Interlocked.Read(ref _coalescedCount);
    public long DeduplicatedSkippedCount => Interlocked.Read(ref _deduplicatedSkippedCount);
    public long PublishedCount => Interlocked.Read(ref _publishedCount);
    public long ImmediateCount => Interlocked.Read(ref _immediateCount);
    public long OffloadErrorCount => Interlocked.Read(ref _offloadErrorCount);
    public long SnapshotRevision { get { lock (_gate) return _snapshotRevision; } }
    public long LastEmittedRevision { get { lock (_gate) return _lastEmittedRevision; } }
    public bool IsDirty { get { lock (_gate) return _dirty; } }

    /// <summary>可重入挂起快照采集与推送（如 WPF 同步文件/目录对话框打开期间）；最外层释放时补发挂起期间的脏更新。</summary>
    public IDisposable Suspend()
    {
        lock (_gate)
        {
            _suspendDepth++;
            if (_timerArmed)
            {
                _timerArmed = false;
                _dirtyWhileSuspended = true;
                _coalesceTimer?.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            }
        }

        return new SuspendScope(this);
    }

    private void Resume()
    {
        bool shouldFlush;
        lock (_gate)
        {
            if (_suspendDepth <= 0) return;
            _suspendDepth--;
            shouldFlush = _suspendDepth == 0 && !_disposed && _dirtyWhileSuspended;
            if (shouldFlush)
            {
                _dirtyWhileSuspended = false;
            }
        }

        if (shouldFlush)
        {
            _dispatchToUi(() => FlushCaptured(force: false));
        }
    }

    private sealed class SuspendScope(PcSnapshotCoalescer owner) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                owner.Resume();
            }
        }
    }

    /// <summary>标记状态已变化；按属性名决定走合批窗口（32ms）还是 0 延迟直通。</summary>
    public void NotifyChange(string? propertyName)
    {
        Interlocked.Increment(ref _requestedCount);
        if (_disposed) return;

        if (!string.IsNullOrEmpty(propertyName) && ThrottledProperties.Contains(propertyName))
        {
            ScheduleThrottled();
        }
        else
        {
            Interlocked.Increment(ref _immediateCount);
            ScheduleImmediate();
        }
    }

    /// <summary>由周期定时器或外部轮询触发：走合批防抖，仅在实质变化时推送。</summary>
    public void ScheduleThrottled()
    {
        lock (_gate)
        {
            if (_disposed) return;
            _dirty = true;
            if (_suspendDepth > 0)
            {
                _dirtyWhileSuspended = true;
                return;
            }
            if (_timerArmed)
            {
                Interlocked.Increment(ref _coalescedCount);
                return;
            }

            _timerArmed = true;
            _coalesceTimer ??= _timeProvider.CreateTimer(OnCoalesceTimerFired, null, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            _coalesceTimer.Change(_coalesceWindow, Timeout.InfiniteTimeSpan);
        }
    }

    /// <summary>0 延迟直通（关键指令、停止/取消、强制刷新）。</summary>
    public void ScheduleImmediate()
    {
        lock (_gate)
        {
            if (_disposed) return;
            _dirty = true;
            if (_timerArmed)
            {
                _timerArmed = false;
                _coalesceTimer?.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            }
            if (_suspendDepth > 0)
            {
                _dirtyWhileSuspended = true;
                return;
            }
        }

        _dispatchToUi(() => FlushCaptured(force: false));
    }

    /// <summary>同步刷新并立即推送（在 UI 线程调用，如 WebMessage 命令响应后）。</summary>
    public void PublishNow(bool force = false)
    {
        lock (_gate)
        {
            if (_disposed) return;
            _dirty = true;
            if (_timerArmed)
            {
                _timerArmed = false;
                _coalesceTimer?.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            }
            if (_suspendDepth > 0)
            {
                _dirtyWhileSuspended = true;
                return;
            }
        }

        FlushCaptured(force);
    }

    /// <summary>返回最近一次已实际推送到前端的快照版本，绝不在未推送前提前递增版本号或清脏标记。</summary>
    public long RefreshRevision()
    {
        lock (_gate)
        {
            return _lastEmittedRevision;
        }
    }

    private void OnCoalesceTimerFired(object? state)
    {
        lock (_gate)
        {
            if (_disposed || !_timerArmed) return;
            _timerArmed = false;
        }

        _dispatchToUi(() => FlushCaptured(force: false));
    }

    private void FlushCaptured(bool force)
    {
        lock (_gate)
        {
            if (_disposed || _suspendDepth > 0)
            {
                if (_suspendDepth > 0) _dirtyWhileSuspended = true;
                return;
            }
        }

        if (!_canEmit()) return;

        var snapshot = _captureSnapshot();
        var epoch = _epochProvider();
        long seq;
        lock (_gate)
        {
            if (_disposed) return;
            seq = ++_captureSeq;
            _dirty = false;
        }

        if (_offloadSerialization && !force)
        {
            _ = Task.Run(() =>
            {
                try
                {
                    ProcessAndEmit(snapshot, epoch, seq, force: false);
                }
                catch (Exception ex)
                {
                    ReportOffloadError(ex);
                }
            });
        }
        else
        {
            ProcessAndEmit(snapshot, epoch, seq, force);
        }
    }

    private void ProcessAndEmit(PcShellSnapshot snapshot, Guid epoch, long seq, bool force)
    {
        if (_disposed) return;

        var bytes = JsonSerializer.SerializeToUtf8Bytes(snapshot, _wireJson);
        if (_offloadSerialization && !force)
        {
            // 版本号递增必须与 _emitEnvelope 在同一 UI 线程原子执行：
            // 否则后台线程先递增 _snapshotRevision、UI 线程后投递快照期间，
            // WebMessageReceived 调用 RefreshRevision() 会读到前端尚未收到的新版本而误拒 stale-context。
            _dispatchToUi(() =>
            {
                try
                {
                    CommitAndEmitOnUi(epoch, seq, bytes, force: false);
                }
                catch (Exception ex)
                {
                    ReportOffloadError(ex);
                }
            });
            return;
        }

        CommitAndEmitOnUi(epoch, seq, bytes, force);
    }

    private void CommitAndEmitOnUi(Guid epoch, long seq, byte[] bytes, bool force)
    {
        if (_disposed || !_canEmit()) return;

        long revision;
        bool changed;
        lock (_gate)
        {
            if (_disposed || seq < _appliedSeq)
            {
                return;
            }

            _appliedSeq = seq;
            changed = _lastSnapshotBytes is null || !bytes.AsSpan().SequenceEqual(_lastSnapshotBytes);
            if (changed)
            {
                _lastSnapshotBytes = bytes;
                _snapshotRevision++;
            }

            revision = _snapshotRevision;
        }

        if (!force && !changed)
        {
            Interlocked.Increment(ref _deduplicatedSkippedCount);
            return;
        }

        var envelope = BuildEnvelopeJson(epoch, revision, bytes);
        lock (_emitGate)
        {
            lock (_gate)
            {
                if (_disposed || revision < _lastEmittedRevision || (!force && revision <= _lastEmittedRevision))
                {
                    return;
                }

                _lastEmittedRevision = revision;
            }

            Interlocked.Increment(ref _publishedCount);
            _emitEnvelope(envelope);
        }
    }

    private void ReportOffloadError(Exception ex)
    {
        Interlocked.Increment(ref _offloadErrorCount);
        try
        {
            RunLog.Write("PcUi", "Offloaded snapshot publish failed: " + ex.GetType().Name);
        }
        catch (Exception)
        {
        }

        try
        {
            _onError?.Invoke(ex);
        }
        catch (Exception)
        {
        }
    }

    /// <summary>单次直拼快照信封，完全绕过 JsonDocument.Parse 二次解析。</summary>
    private static string BuildEnvelopeJson(Guid epoch, long revision, byte[] snapshotUtf8)
    {
        var buffer = new ArrayBufferWriter<byte>(snapshotUtf8.Length + 128);
        using var writer = new Utf8JsonWriter(buffer);
        writer.WriteStartObject();
        writer.WriteString("kind", "snapshot");
        writer.WriteNumber("version", 1);
        writer.WriteString("epoch", epoch);
        writer.WriteNumber("revision", revision);
        writer.WritePropertyName("data");
        writer.WriteRawValue(snapshotUtf8, skipInputValidation: true);
        writer.WriteEndObject();
        writer.Flush();
        return Encoding.UTF8.GetString(buffer.WrittenSpan);
    }

    public void Dispose()
    {
        lock (_gate)
        {
            if (_disposed) return;
            _disposed = true;
            _timerArmed = false;
            _coalesceTimer?.Dispose();
            _coalesceTimer = null;
        }
    }
}
