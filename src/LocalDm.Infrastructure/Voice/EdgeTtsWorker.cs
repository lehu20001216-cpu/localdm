using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace LocalDm.Infrastructure.Voice;

/// <summary>Edge-TTS MP3 合成端口（供常驻 worker 与测试替身实现）。</summary>
public interface IEdgeTtsSynthesizer
{
    Task<byte[]?> SynthesizeMp3Async(string text, string voice, CancellationToken cancellationToken);
    void Reset();
}

/// <summary>
/// 常驻 Python Edge-TTS 合成子进程：通过 UTF-8 JSON-Line stdin/stdout 并发返回 Base64 MP3，
/// 绑定进程代次防止旧 stdout 循环误杀新进程的挂起请求，并设 15 秒硬超时。
/// </summary>
public sealed class EdgeTtsWorker : IEdgeTtsSynthesizer, IDisposable
{
    private static readonly TimeSpan SynthesizeTimeout = TimeSpan.FromSeconds(15);
    private readonly object _procGate = new();
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private readonly ConcurrentDictionary<string, (int Gen, TaskCompletionSource<byte[]?> Tcs)> _pending = new(StringComparer.Ordinal);
    private Process? _proc;
    private int _processGen;
    private int _nextId;
    private bool _disposed;

    public async Task<byte[]?> SynthesizeMp3Async(string text, string voice, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(text) || !EdgeTtsEngine.IsAvailable())
        {
            return null;
        }

        var id = Interlocked.Increment(ref _nextId).ToString(System.Globalization.CultureInfo.InvariantCulture);
        var tcs = new TaskCompletionSource<byte[]?>(TaskCreationOptions.RunContinuationsAsynchronously);

        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeoutCts.CancelAfter(SynthesizeTimeout);
        using var reg = timeoutCts.Token.Register(() =>
        {
            if (_pending.TryRemove(id, out var waiting))
            {
                if (cancellationToken.IsCancellationRequested)
                {
                    waiting.Tcs.TrySetCanceled(cancellationToken);
                }
                else
                {
                    waiting.Tcs.TrySetResult(null);
                }
            }
        });

        try
        {
            var (proc, gen) = EnsureProcess();
            if (proc is null)
            {
                return null;
            }

            _pending[id] = (gen, tcs);
            var payload = JsonSerializer.Serialize(new { id, text, voice });
            await _writeLock.WaitAsync(timeoutCts.Token).ConfigureAwait(false);
            try
            {
                await proc.StandardInput.WriteLineAsync(payload.AsMemory(), timeoutCts.Token).ConfigureAwait(false);
                await proc.StandardInput.FlushAsync(timeoutCts.Token).ConfigureAwait(false);
            }
            finally
            {
                _writeLock.Release();
            }

            return await tcs.Task.ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            _pending.TryRemove(id, out _);
            throw;
        }
        catch (OperationCanceledException)
        {
            _pending.TryRemove(id, out _);
            LocalDm.Core.Diagnostics.RunLog.Write("EdgeTts", "常驻合成超时，降级到本地语音。");
            return null;
        }
        catch (Exception ex)
        {
            _pending.TryRemove(id, out _);
            LocalDm.Core.Diagnostics.RunLog.Write("EdgeTts", $"常驻合成失败（{ex.GetType().Name}），重置进程。");
            Reset();
            return null;
        }
    }

    public void Reset()
    {
        Process? toKill;
        int deadGen;
        lock (_procGate)
        {
            toKill = _proc;
            deadGen = _processGen;
            _proc = null;
        }

        if (toKill is not null)
        {
            try
            {
                if (!toKill.HasExited)
                {
                    toKill.Kill(entireProcessTree: true);
                }
            }
            catch { /* 忽略 */ }
            toKill.Dispose();
        }

        FailPendingForGeneration(deadGen);
    }

    private (Process? Proc, int Gen) EnsureProcess()
    {
        lock (_procGate)
        {
            if (_disposed)
            {
                return (null, 0);
            }

            if (_proc is { HasExited: false })
            {
                return (_proc, _processGen);
            }

            var python = ResolvePythonPath();
            var script = ResolveScriptPath();
            if (string.IsNullOrEmpty(python) || !File.Exists(script))
            {
                return (null, 0);
            }

            var psi = new ProcessStartInfo
            {
                FileName = python,
                CreateNoWindow = true,
                UseShellExecute = false,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardInputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false),
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            psi.ArgumentList.Add(script);
            psi.ArgumentList.Add("--worker");
            psi.Environment["PYTHONIOENCODING"] = "utf-8";

            var proc = Process.Start(psi);
            if (proc is null)
            {
                return (null, 0);
            }

            var gen = ++_processGen;
            _proc = proc;
            _ = Task.Run(() => ReadStdoutLoopAsync(proc, gen));
            _ = Task.Run(() => DrainStderrAsync(proc));
            return (proc, gen);
        }
    }

    private async Task ReadStdoutLoopAsync(Process proc, int gen)
    {
        try
        {
            while (!proc.HasExited)
            {
                var line = await proc.StandardOutput.ReadLineAsync().ConfigureAwait(false);
                if (line is null)
                {
                    break;
                }

                if (string.IsNullOrWhiteSpace(line))
                {
                    continue;
                }

                try
                {
                    using var doc = JsonDocument.Parse(line);
                    var root = doc.RootElement;
                    var id = root.TryGetProperty("id", out var idProp) ? idProp.GetString() : null;
                    if (id is null || !_pending.TryRemove(id, out var entry))
                    {
                        continue;
                    }

                    var ok = root.TryGetProperty("ok", out var okProp) && okProp.GetBoolean();
                    if (ok && root.TryGetProperty("mp3_base64", out var b64Prop) && b64Prop.GetString() is { } b64)
                    {
                        entry.Tcs.TrySetResult(Convert.FromBase64String(b64));
                    }
                    else
                    {
                        entry.Tcs.TrySetResult(null);
                    }
                }
                catch
                {
                    // 忽略非 JSON 噪声行
                }
            }
        }
        catch { /* 进程退出 */ }
        finally
        {
            // 仅终结属于当前退出进程代次的挂起请求，绝不误伤已重启的新进程请求
            FailPendingForGeneration(gen);
        }
    }

    private void FailPendingForGeneration(int gen)
    {
        foreach (var (key, value) in _pending)
        {
            if (value.Gen == gen && _pending.TryRemove(key, out var removed))
            {
                removed.Tcs.TrySetResult(null);
            }
        }
    }

    private static async Task DrainStderrAsync(Process proc)
    {
        try
        {
            while (!proc.HasExited)
            {
                var line = await proc.StandardError.ReadLineAsync().ConfigureAwait(false);
                if (line is null)
                {
                    break;
                }
            }
        }
        catch { /* 忽略 */ }
    }

    private static string? ResolvePythonPath()
    {
        var method = typeof(EdgeTtsEngine).GetMethod("ResolvePythonPath", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static);
        return method?.Invoke(null, null) as string;
    }

    private static string ResolveScriptPath()
    {
        var method = typeof(EdgeTtsEngine).GetMethod("ResolveScriptPath", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static);
        return method?.Invoke(null, null) as string ?? string.Empty;
    }

    public void Dispose()
    {
        _disposed = true;
        Reset();
        _writeLock.Dispose();
    }
}
