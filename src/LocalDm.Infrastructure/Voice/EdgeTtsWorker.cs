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
/// 消除每次发言重新冷启动 python + edge_tts + soundfile 的 ~600ms 开销。
/// </summary>
public sealed class EdgeTtsWorker : IEdgeTtsSynthesizer, IDisposable
{
    private readonly object _procGate = new();
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private readonly ConcurrentDictionary<string, TaskCompletionSource<byte[]?>> _pending = new(StringComparer.Ordinal);
    private Process? _proc;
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
        _pending[id] = tcs;

        using var reg = cancellationToken.Register(() =>
        {
            if (_pending.TryRemove(id, out var waiting))
            {
                waiting.TrySetCanceled(cancellationToken);
            }
        });

        try
        {
            var proc = EnsureProcess();
            if (proc is null)
            {
                _pending.TryRemove(id, out _);
                return null;
            }

            var payload = JsonSerializer.Serialize(new { id, text, voice });
            await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                await proc.StandardInput.WriteLineAsync(payload.AsMemory(), cancellationToken).ConfigureAwait(false);
                await proc.StandardInput.FlushAsync(cancellationToken).ConfigureAwait(false);
            }
            finally
            {
                _writeLock.Release();
            }

            return await tcs.Task.ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            _pending.TryRemove(id, out _);
            throw;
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
        lock (_procGate)
        {
            toKill = _proc;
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

        foreach (var key in _pending.Keys)
        {
            if (_pending.TryRemove(key, out var tcs))
            {
                tcs.TrySetResult(null);
            }
        }
    }

    private Process? EnsureProcess()
    {
        lock (_procGate)
        {
            if (_disposed)
            {
                return null;
            }

            if (_proc is { HasExited: false })
            {
                return _proc;
            }

            var python = ResolvePythonPath();
            var script = ResolveScriptPath();
            if (string.IsNullOrEmpty(python) || !File.Exists(script))
            {
                return null;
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
                return null;
            }

            _proc = proc;
            _ = Task.Run(() => ReadStdoutLoopAsync(proc));
            _ = Task.Run(() => DrainStderrAsync(proc));
            return proc;
        }
    }

    private async Task ReadStdoutLoopAsync(Process proc)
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
                    if (id is null || !_pending.TryRemove(id, out var tcs))
                    {
                        continue;
                    }

                    var ok = root.TryGetProperty("ok", out var okProp) && okProp.GetBoolean();
                    if (ok && root.TryGetProperty("mp3_base64", out var b64Prop) && b64Prop.GetString() is { } b64)
                    {
                        tcs.TrySetResult(Convert.FromBase64String(b64));
                    }
                    else
                    {
                        tcs.TrySetResult(null);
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
            foreach (var key in _pending.Keys)
            {
                if (_pending.TryRemove(key, out var tcs))
                {
                    tcs.TrySetResult(null);
                }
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
