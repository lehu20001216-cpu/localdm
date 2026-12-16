using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CodexAppServerStreamTests
{
    private sealed class FakeAppServerProcess : ICodexAppServerProcess
    {
        private readonly Channel<string?> _stdout = Channel.CreateUnbounded<string?>();
        private readonly Action<FakeAppServerProcess, JsonElement> _onRequest;
        private readonly ConcurrentQueue<string> _methods = new();
        private int _killCount;
        private int _disposed;

        public FakeAppServerProcess(Action<FakeAppServerProcess, JsonElement> onRequest)
        {
            _onRequest = onRequest;
        }

        public bool HasExited => Volatile.Read(ref _killCount) > 0 || Volatile.Read(ref _disposed) > 0;
        public int KillCount => Volatile.Read(ref _killCount);
        public bool IsDisposed => Volatile.Read(ref _disposed) > 0;
        public IReadOnlyList<string> RecordedMethods => _methods.ToArray();

        public void EnqueueLine(string? line) => _stdout.Writer.TryWrite(line);

        public ValueTask WriteLineAsync(string line, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            using var doc = JsonDocument.Parse(line);
            if (doc.RootElement.TryGetProperty("method", out var methodEl) && methodEl.ValueKind == JsonValueKind.String)
            {
                _methods.Enqueue(methodEl.GetString()!);
            }

            _onRequest(this, doc.RootElement.Clone());
            return ValueTask.CompletedTask;
        }

        public async ValueTask<string?> ReadLineAsync(CancellationToken cancellationToken)
        {
            return await _stdout.Reader.ReadAsync(cancellationToken).ConfigureAwait(false);
        }

        public void Kill()
        {
            Interlocked.Increment(ref _killCount);
            _stdout.Writer.TryComplete();
        }

        public void Dispose()
        {
            Interlocked.Exchange(ref _disposed, 1);
            _stdout.Writer.TryComplete();
        }
    }

    private static MagpieCompletionRequest CreateRequest(string userContent = "测试输入") =>
        new()
        {
            ModelId = "codex/gpt-6.2-sol",
            Stream = true,
            ReasoningEffort = "low",
            Messages = [new MagpieMessage { Role = "user", Content = userContent }],
        };

    private static FakeAppServerProcess CreateHealthyProcess(string replyText = "恢复成功")
    {
        var threadSeq = 0;
        var turnSeq = 0;
        return new FakeAppServerProcess((proc, req) =>
        {
            var method = req.GetProperty("method").GetString();
            var id = req.GetProperty("id").GetInt32();
            switch (method)
            {
                case "initialize":
                    proc.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { } }));
                    break;
                case "thread/start":
                    var tid = $"th-ok-{Interlocked.Increment(ref threadSeq)}";
                    proc.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { thread = new { id = tid } } }));
                    break;
                case "turn/start":
                    var turnId = $"turn-ok-{Interlocked.Increment(ref turnSeq)}";
                    proc.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { turn = new { id = turnId } } }));
                    proc.EnqueueLine(JsonSerializer.Serialize(new { method = "item/agentMessage/delta", @params = new { delta = replyText } }));
                    proc.EnqueueLine(JsonSerializer.Serialize(new { method = "turn/completed", @params = new { turn = new { id = turnId, status = "completed" } } }));
                    break;
            }
        });
    }

    private static async Task<string> ReadAllDeltasAsync(
        CodexAppServerClient client,
        MagpieCompletionRequest request,
        CancellationToken cancellationToken)
    {
        var sb = new StringBuilder();
        await foreach (var chunk in client.StreamAsync(request, cancellationToken))
        {
            sb.Append(chunk.Delta);
        }

        return sb.ToString();
    }

    [Fact]
    public void Default_turn_timeout_is_120_seconds()
    {
        Assert.Equal(TimeSpan.FromSeconds(120), CodexAppServerClient.DefaultTurnTimeout);
    }

    [Fact]
    public async Task Hung_stream_before_first_delta_times_out_resets_daemon_and_releases_turn_lock()
    {
        var processes = new List<FakeAppServerProcess>();
        using var client = new CodexAppServerClient(
            _ => "fake-codex",
            new Dictionary<string, string?>(),
            processFactory: (_, _, _) =>
            {
                FakeAppServerProcess proc = processes.Count == 0
                    ? new FakeAppServerProcess((p, req) =>
                    {
                        var method = req.GetProperty("method").GetString();
                        var id = req.GetProperty("id").GetInt32();
                        if (method == "initialize")
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { } }));
                        else if (method == "thread/start")
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { thread = new { id = "th-hang-1" } } }));
                        else if (method == "turn/start")
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { turn = new { id = "turn-hang-1" } } }));
                        // Intentionally emit nothing further so ReadLineAsync stalls.
                    })
                    : CreateHealthyProcess("第二轮成功");
                processes.Add(proc);
                return proc;
            },
            turnTimeout: TimeSpan.FromMilliseconds(120));

        await Assert.ThrowsAsync<CodexAppServerFallbackException>(
            () => ReadAllDeltasAsync(client, CreateRequest("第一轮"), TestContext.Current.CancellationToken));

        Assert.Single(processes);
        Assert.Equal(1, processes[0].KillCount);
        Assert.True(processes[0].IsDisposed);

        // Next turn must acquire _turnLock immediately and succeed on a fresh process.
        var recovered = await ReadAllDeltasAsync(client, CreateRequest("第二轮"), TestContext.Current.CancellationToken);
        Assert.Equal("第二轮成功", recovered);
        Assert.Equal(2, processes.Count);
    }

    [Fact]
    public async Task Hung_stream_after_first_delta_times_out_resets_daemon_throws_model_failed_and_releases_turn_lock()
    {
        var processes = new List<FakeAppServerProcess>();
        using var client = new CodexAppServerClient(
            _ => "fake-codex",
            new Dictionary<string, string?>(),
            processFactory: (_, _, _) =>
            {
                FakeAppServerProcess proc = processes.Count == 0
                    ? new FakeAppServerProcess((p, req) =>
                    {
                        var method = req.GetProperty("method").GetString();
                        var id = req.GetProperty("id").GetInt32();
                        if (method == "initialize")
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { } }));
                        else if (method == "thread/start")
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { thread = new { id = "th-hang-2" } } }));
                        else if (method == "turn/start")
                        {
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { turn = new { id = "turn-hang-2" } } }));
                            p.EnqueueLine(JsonSerializer.Serialize(new { method = "item/agentMessage/delta", @params = new { delta = "半句" } }));
                            // Stall after emitting first delta.
                        }
                    })
                    : CreateHealthyProcess("恢复成功");
                processes.Add(proc);
                return proc;
            },
            turnTimeout: TimeSpan.FromMilliseconds(120));

        var received = new StringBuilder();
        var ex = await Assert.ThrowsAsync<DomainRuleException>(async () =>
        {
            await foreach (var chunk in client.StreamAsync(CreateRequest("第一轮"), TestContext.Current.CancellationToken))
            {
                received.Append(chunk.Delta);
            }
        });

        Assert.Equal("半句", received.ToString());
        Assert.Equal(DomainErrorCode.MODEL_FAILED, ex.Code);
        Assert.Single(processes);
        Assert.Equal(1, processes[0].KillCount);
        Assert.True(processes[0].IsDisposed);

        var recovered = await ReadAllDeltasAsync(client, CreateRequest("第二轮"), TestContext.Current.CancellationToken);
        Assert.Equal("恢复成功", recovered);
        Assert.Equal(2, processes.Count);
    }

    [Fact]
    public async Task Hung_initialize_times_out_resets_daemon_and_releases_turn_lock()
    {
        var processes = new List<FakeAppServerProcess>();
        using var client = new CodexAppServerClient(
            _ => "fake-codex",
            new Dictionary<string, string?>(),
            processFactory: (_, _, _) =>
            {
                FakeAppServerProcess proc = processes.Count == 0
                    ? new FakeAppServerProcess((_, _) => { /* hang on initialize */ })
                    : CreateHealthyProcess("初始化恢复");
                processes.Add(proc);
                return proc;
            },
            turnTimeout: TimeSpan.FromMilliseconds(120));

        await Assert.ThrowsAsync<CodexAppServerFallbackException>(
            () => ReadAllDeltasAsync(client, CreateRequest(), TestContext.Current.CancellationToken));

        Assert.Single(processes);
        Assert.Equal(1, processes[0].KillCount);
        Assert.True(processes[0].IsDisposed);

        var recovered = await ReadAllDeltasAsync(client, CreateRequest(), TestContext.Current.CancellationToken);
        Assert.Equal("初始化恢复", recovered);
        Assert.Equal(2, processes.Count);
    }

    [Fact]
    public async Task Cancelled_stream_invokes_interrupt_once_and_keeps_warm_daemon_alive()
    {
        var processes = new List<FakeAppServerProcess>();
        var threadSeq = 0;
        var turnSeq = 0;
        using var client = new CodexAppServerClient(
            _ => "fake-codex",
            new Dictionary<string, string?>(),
            processFactory: (_, _, _) =>
            {
                var proc = new FakeAppServerProcess((p, req) =>
                {
                    var method = req.GetProperty("method").GetString();
                    var id = req.GetProperty("id").GetInt32();
                    switch (method)
                    {
                        case "initialize":
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { } }));
                            break;
                        case "thread/start":
                            var tid = $"th-warm-{Interlocked.Increment(ref threadSeq)}";
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { thread = new { id = tid } } }));
                            break;
                        case "turn/start":
                            var turnNum = Interlocked.Increment(ref turnSeq);
                            var turnId = $"turn-{turnNum}";
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { turn = new { id = turnId } } }));
                            if (turnNum == 1)
                            {
                                // First turn emits one delta and waits for cancellation/interrupt.
                                p.EnqueueLine(JsonSerializer.Serialize(new { method = "item/agentMessage/delta", @params = new { delta = "开场" } }));
                            }
                            else
                            {
                                p.EnqueueLine(JsonSerializer.Serialize(new { method = "item/agentMessage/delta", @params = new { delta = "温热复用" } }));
                                p.EnqueueLine(JsonSerializer.Serialize(new { method = "turn/completed", @params = new { turn = new { id = turnId, status = "completed" } } }));
                            }
                            break;
                        case "turn/interrupt":
                            p.EnqueueLine(JsonSerializer.Serialize(new { method = "turn/completed", @params = new { turn = new { id = "turn-1", status = "interrupted" } } }));
                            break;
                    }
                });
                processes.Add(proc);
                return proc;
            },
            turnTimeout: TimeSpan.FromSeconds(5),
            interruptDrainTimeout: TimeSpan.FromSeconds(2));

        using var turnCts = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        var received = new StringBuilder();
        var ex = await Assert.ThrowsAsync<DomainRuleException>(async () =>
        {
            await foreach (var chunk in client.StreamAsync(CreateRequest("第一轮"), turnCts.Token))
            {
                received.Append(chunk.Delta);
                turnCts.Cancel();
            }
        });

        Assert.Equal("开场", received.ToString());
        Assert.Equal(DomainErrorCode.REQUEST_CANCELLED, ex.Code);
        Assert.Single(processes);
        Assert.Equal(1, processes[0].RecordedMethods.Count(m => m == "turn/interrupt"));
        Assert.Equal(0, processes[0].KillCount);
        Assert.False(processes[0].IsDisposed);

        // Second turn reuses the same warm daemon process without restarting or re-initializing.
        var nextReply = await ReadAllDeltasAsync(client, CreateRequest("第二轮"), TestContext.Current.CancellationToken);
        Assert.Equal("温热复用", nextReply);
        Assert.Single(processes);
        Assert.Equal(1, processes[0].RecordedMethods.Count(m => m == "initialize"));
        Assert.Equal(1, processes[0].RecordedMethods.Count(m => m == "turn/interrupt"));
    }

    [Fact]
    public async Task Early_enumeration_break_invokes_interrupt_once_and_keeps_warm_daemon_alive()
    {
        var processes = new List<FakeAppServerProcess>();
        var threadSeq = 0;
        var turnSeq = 0;
        using var client = new CodexAppServerClient(
            _ => "fake-codex",
            new Dictionary<string, string?>(),
            processFactory: (_, _, _) =>
            {
                var proc = new FakeAppServerProcess((p, req) =>
                {
                    var method = req.GetProperty("method").GetString();
                    var id = req.GetProperty("id").GetInt32();
                    switch (method)
                    {
                        case "initialize":
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { } }));
                            break;
                        case "thread/start":
                            var tid = $"th-break-{Interlocked.Increment(ref threadSeq)}";
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { thread = new { id = tid } } }));
                            break;
                        case "turn/start":
                            var turnNum = Interlocked.Increment(ref turnSeq);
                            var turnId = $"turn-break-{turnNum}";
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { turn = new { id = turnId } } }));
                            if (turnNum == 1)
                            {
                                p.EnqueueLine(JsonSerializer.Serialize(new { method = "item/agentMessage/delta", @params = new { delta = "首段" } }));
                            }
                            else
                            {
                                p.EnqueueLine(JsonSerializer.Serialize(new { method = "item/agentMessage/delta", @params = new { delta = "续用" } }));
                                p.EnqueueLine(JsonSerializer.Serialize(new { method = "turn/completed", @params = new { turn = new { id = turnId, status = "completed" } } }));
                            }
                            break;
                        case "turn/interrupt":
                            p.EnqueueLine(JsonSerializer.Serialize(new { method = "turn/completed", @params = new { turn = new { id = "turn-break-1", status = "interrupted" } } }));
                            break;
                    }
                });
                processes.Add(proc);
                return proc;
            },
            turnTimeout: TimeSpan.FromSeconds(5),
            interruptDrainTimeout: TimeSpan.FromSeconds(2));

        var firstDelta = string.Empty;
        await foreach (var chunk in client.StreamAsync(CreateRequest("第一轮"), TestContext.Current.CancellationToken))
        {
            firstDelta = chunk.Delta;
            break;
        }

        Assert.Equal("首段", firstDelta);
        Assert.Single(processes);
        Assert.Equal(1, processes[0].RecordedMethods.Count(m => m == "turn/interrupt"));
        Assert.Equal(0, processes[0].KillCount);

        var nextReply = await ReadAllDeltasAsync(client, CreateRequest("第二轮"), TestContext.Current.CancellationToken);
        Assert.Equal("续用", nextReply);
        Assert.Single(processes);
    }

    [Fact]
    public async Task Malformed_json_in_stream_before_first_delta_resets_daemon_and_throws_fallback()
    {
        var processes = new List<FakeAppServerProcess>();
        using var client = new CodexAppServerClient(
            _ => "fake-codex",
            new Dictionary<string, string?>(),
            processFactory: (_, _, _) =>
            {
                FakeAppServerProcess proc = processes.Count == 0
                    ? new FakeAppServerProcess((p, req) =>
                    {
                        var method = req.GetProperty("method").GetString();
                        var id = req.GetProperty("id").GetInt32();
                        if (method == "initialize")
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { } }));
                        else if (method == "thread/start")
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { thread = new { id = "th-json-1" } } }));
                        else if (method == "turn/start")
                        {
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { turn = new { id = "turn-json-1" } } }));
                            p.EnqueueLine("{\"method\":\"item/agentMessage/delta\",\"params\":");
                        }
                    })
                    : CreateHealthyProcess("JSON恢复");
                processes.Add(proc);
                return proc;
            });

        await Assert.ThrowsAsync<CodexAppServerFallbackException>(
            () => ReadAllDeltasAsync(client, CreateRequest("第一轮"), TestContext.Current.CancellationToken));

        Assert.Single(processes);
        Assert.Equal(1, processes[0].KillCount);
        Assert.True(processes[0].IsDisposed);

        var recovered = await ReadAllDeltasAsync(client, CreateRequest("第二轮"), TestContext.Current.CancellationToken);
        Assert.Equal("JSON恢复", recovered);
        Assert.Equal(2, processes.Count);
    }

    [Fact]
    public async Task Malformed_json_in_stream_after_first_delta_resets_daemon_and_throws_model_failed()
    {
        var processes = new List<FakeAppServerProcess>();
        using var client = new CodexAppServerClient(
            _ => "fake-codex",
            new Dictionary<string, string?>(),
            processFactory: (_, _, _) =>
            {
                FakeAppServerProcess proc = processes.Count == 0
                    ? new FakeAppServerProcess((p, req) =>
                    {
                        var method = req.GetProperty("method").GetString();
                        var id = req.GetProperty("id").GetInt32();
                        if (method == "initialize")
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { } }));
                        else if (method == "thread/start")
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { thread = new { id = "th-json-2" } } }));
                        else if (method == "turn/start")
                        {
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { turn = new { id = "turn-json-2" } } }));
                            p.EnqueueLine(JsonSerializer.Serialize(new { method = "item/agentMessage/delta", @params = new { delta = "前文" } }));
                            p.EnqueueLine("{broken-json");
                        }
                    })
                    : CreateHealthyProcess("后续正常");
                processes.Add(proc);
                return proc;
            });

        var received = new StringBuilder();
        var ex = await Assert.ThrowsAsync<DomainRuleException>(async () =>
        {
            await foreach (var chunk in client.StreamAsync(CreateRequest("第一轮"), TestContext.Current.CancellationToken))
            {
                received.Append(chunk.Delta);
            }
        });

        Assert.Equal("前文", received.ToString());
        Assert.Equal(DomainErrorCode.MODEL_FAILED, ex.Code);
        Assert.Single(processes);
        Assert.Equal(1, processes[0].KillCount);
        Assert.True(processes[0].IsDisposed);

        var recovered = await ReadAllDeltasAsync(client, CreateRequest("第二轮"), TestContext.Current.CancellationToken);
        Assert.Equal("后续正常", recovered);
        Assert.Equal(2, processes.Count);
    }

    [Fact]
    public async Task Malformed_json_in_initialize_response_resets_daemon_and_throws_fallback()
    {
        var processes = new List<FakeAppServerProcess>();
        using var client = new CodexAppServerClient(
            _ => "fake-codex",
            new Dictionary<string, string?>(),
            processFactory: (_, _, _) =>
            {
                FakeAppServerProcess proc = processes.Count == 0
                    ? new FakeAppServerProcess((p, req) =>
                    {
                        if (req.GetProperty("method").GetString() == "initialize")
                            p.EnqueueLine("{not-valid-json");
                    })
                    : CreateHealthyProcess("初始化后正常");
                processes.Add(proc);
                return proc;
            });

        await Assert.ThrowsAsync<CodexAppServerFallbackException>(
            () => ReadAllDeltasAsync(client, CreateRequest(), TestContext.Current.CancellationToken));

        Assert.Single(processes);
        Assert.Equal(1, processes[0].KillCount);
        Assert.True(processes[0].IsDisposed);

        var recovered = await ReadAllDeltasAsync(client, CreateRequest(), TestContext.Current.CancellationToken);
        Assert.Equal("初始化后正常", recovered);
        Assert.Equal(2, processes.Count);
    }

    [Fact]
    public async Task Malformed_json_in_thread_start_response_resets_daemon_and_throws_fallback()
    {
        var processes = new List<FakeAppServerProcess>();
        using var client = new CodexAppServerClient(
            _ => "fake-codex",
            new Dictionary<string, string?>(),
            processFactory: (_, _, _) =>
            {
                FakeAppServerProcess proc = processes.Count == 0
                    ? new FakeAppServerProcess((p, req) =>
                    {
                        var method = req.GetProperty("method").GetString();
                        var id = req.GetProperty("id").GetInt32();
                        if (method == "initialize")
                            p.EnqueueLine(JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result = new { } }));
                        else if (method == "thread/start")
                            p.EnqueueLine("{truncated-thread-response");
                    })
                    : CreateHealthyProcess("建线程后正常");
                processes.Add(proc);
                return proc;
            });

        await Assert.ThrowsAsync<CodexAppServerFallbackException>(
            () => ReadAllDeltasAsync(client, CreateRequest(), TestContext.Current.CancellationToken));

        Assert.Single(processes);
        Assert.Equal(1, processes[0].KillCount);
        Assert.True(processes[0].IsDisposed);

        var recovered = await ReadAllDeltasAsync(client, CreateRequest(), TestContext.Current.CancellationToken);
        Assert.Equal("建线程后正常", recovered);
        Assert.Equal(2, processes.Count);
    }
}
