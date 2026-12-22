#if DEBUG
using System.Collections.Concurrent;
using System.ComponentModel;
using System.IO;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Threading;
using LocalDm.App.ViewModels;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;

namespace LocalDm.App.PcUi;

/// <summary>
/// 仅限 Debug 与本机回环（127.0.0.1）的 PC Dual-Transport WebSocket Bridge。
/// 让普通桌面浏览器中的 ProductionApp 也能联调真实 .NET 主持台、剧本库与 Range 语音胶囊。
/// Release 编译完全不包含此类型。
/// </summary>
internal sealed class PcDevWebSocketBridge : IAsyncDisposable
{
    private readonly ShellViewModel _shell;
    private readonly Dispatcher _dispatcher;
    private readonly Func<IReadOnlyList<LibraryPackageRow>> _catalog;
    private readonly Func<IReadOnlyDictionary<string, long>>? _lastPlayedLookup;
    private readonly Func<string, PcAudioPayload?>? _audio;
    private readonly PcShellCommandRouter _router;
    private readonly string _bridgeOrigin;
    private readonly JsonSerializerOptions _wireJson = new(JsonSerializerDefaults.Web);
    private readonly ConcurrentDictionary<Guid, ClientSession> _clients = new();
    private PcShellSubscription? _shellSubscription;
    private WebApplication? _server;
    private string? _lastSnapshot;
    private long _snapshotRevision;
    private int _publishQueued;
    private bool _disposed;

    private sealed class ClientSession
    {
        public required Guid Id { get; init; }
        public required WebSocket Socket { get; init; }
        public required SemaphoreSlim SendGate { get; init; }
        public Guid Epoch { get; set; }
        public PcLibraryEndpoint Endpoint { get; set; } = null!;
    }

    public int Port { get; }

    public string WebSocketUrl => $"ws://127.0.0.1:{Port}/pc-ws";

    private PcDevWebSocketBridge(
        int port,
        ShellViewModel shell,
        Dispatcher dispatcher,
        Func<IReadOnlyList<LibraryPackageRow>> catalog,
        Func<IReadOnlyDictionary<string, long>>? lastPlayedLookup,
        Func<string, PcAudioPayload?>? audio)
    {
        Port = port;
        _shell = shell;
        _dispatcher = dispatcher;
        _catalog = catalog;
        _lastPlayedLookup = lastPlayedLookup;
        _audio = audio;
        _bridgeOrigin = $"http://127.0.0.1:{port}";
        _router = new PcShellCommandRouter(shell, null, _ => true);
    }

    public static int? ResolveConfiguredPort()
    {
        var raw = Environment.GetEnvironmentVariable("LOCALDM_PC_WS_PORT");
        return int.TryParse(raw, out var port) && port is >= 1024 and <= 65535 ? port : null;
    }

    public static async Task<PcDevWebSocketBridge?> TryStartAsync(
        ShellViewModel shell,
        Dispatcher dispatcher,
        Func<IReadOnlyList<LibraryPackageRow>> catalog,
        Func<IReadOnlyDictionary<string, long>>? lastPlayedLookup,
        Func<string, PcAudioPayload?>? audio)
    {
        var port = ResolveConfiguredPort();
        if (port is null) return null;

        var bridge = new PcDevWebSocketBridge(port.Value, shell, dispatcher, catalog, lastPlayedLookup, audio);
        await bridge.StartAsync();
        return bridge;
    }

    private async Task StartAsync()
    {
        SubscribeShell();

        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            ApplicationName = typeof(PcDevWebSocketBridge).Assembly.GetName().Name,
        });
        builder.WebHost.UseUrls($"http://127.0.0.1:{Port}");
        var app = builder.Build();
        app.UseWebSockets();

        app.Use(async (context, next) =>
        {
            var remoteIp = context.Connection.RemoteIpAddress;
            if (remoteIp is not null && !IPAddress.IsLoopback(remoteIp))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }

            var origin = context.Request.Headers.Origin.ToString();
            if (!string.IsNullOrWhiteSpace(origin))
            {
                if (!TryGetLoopbackOrigin(origin, out var normalized))
                {
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    return;
                }
                context.Response.Headers["Access-Control-Allow-Origin"] = normalized;
                context.Response.Headers["Vary"] = "Origin";
                context.Response.Headers["Access-Control-Allow-Methods"] = "GET, HEAD, OPTIONS";
                context.Response.Headers["Access-Control-Allow-Headers"] = "Range";
                context.Response.Headers["Access-Control-Expose-Headers"] = "Content-Range, Accept-Ranges, Content-Length";
                if (HttpMethods.IsOptions(context.Request.Method))
                {
                    context.Response.StatusCode = StatusCodes.Status204NoContent;
                    return;
                }
            }

            await next(context);
        });

        app.MapGet("/pc-ws", async context =>
        {
            if (!context.WebSockets.IsWebSocketRequest)
            {
                context.Response.StatusCode = StatusCodes.Status400BadRequest;
                return;
            }

            using var ws = await context.WebSockets.AcceptWebSocketAsync();
            await HandleClientAsync(ws, context.RequestAborted);
        });

        app.MapMethods("/audio/{**rest}", ["GET", "HEAD"], async (string rest, HttpContext context) =>
        {
            var path = PcAudioResource.Root + (rest ?? string.Empty);
            var payload = await _dispatcher.InvokeAsync(() => _audio?.Invoke(path));
            if (payload is null) return Results.NotFound();

            var range = context.Request.Headers.Range.ToString();
            var response = PcAudioResource.Build(payload, string.IsNullOrEmpty(range) ? null : range);
            foreach (var (name, value) in response.Headers)
            {
                context.Response.Headers[name] = value;
            }
            context.Response.StatusCode = response.StatusCode;
            if (HttpMethods.IsHead(context.Request.Method))
            {
                return Results.Empty;
            }
            await context.Response.Body.WriteAsync(response.Body, context.RequestAborted);
            return Results.Empty;
        });

        await app.StartAsync();
        _server = app;
    }

    private async Task HandleClientAsync(WebSocket ws, CancellationToken ct)
    {
        var sessionId = Guid.NewGuid();
        var (epoch, revision, snapshotJson) = await _dispatcher.InvokeAsync(() =>
        {
            var rev = RefreshRevision();
            var ep = Guid.NewGuid();
            var endpoint = new PcLibraryEndpoint(ep, _catalog, _router.Dispatch, _lastPlayedLookup, _bridgeOrigin, () => _shell.Library.QuarantinedPackages);
            _clients[sessionId] = new ClientSession
            {
                Id = sessionId,
                Socket = ws,
                SendGate = new SemaphoreSlim(1, 1),
                Epoch = ep,
                Endpoint = endpoint,
            };
            return (ep, rev, _lastSnapshot!);
        });

        var client = _clients[sessionId];
        try
        {
            using (var doc = JsonDocument.Parse(snapshotJson))
            {
                var hello = JsonSerializer.Serialize(new
                {
                    kind = "bridge-hello",
                    version = 1,
                    mode = "shell",
                    epoch,
                    revision,
                    snapshot = doc.RootElement,
                }, _wireJson);
                await SendTextAsync(client, hello, ct);
            }

            var buffer = new byte[65536];
            while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested && !_disposed)
            {
                using var ms = new MemoryStream();
                WebSocketReceiveResult result;
                do
                {
                    result = await ws.ReceiveAsync(buffer, ct);
                    if (result.MessageType == WebSocketMessageType.Close)
                    {
                        return;
                    }
                    ms.Write(buffer, 0, result.Count);
                    if (ms.Length > 65536)
                    {
                        await ws.CloseAsync(WebSocketCloseStatus.MessageTooBig, "Envelope too large", CancellationToken.None);
                        return;
                    }
                } while (!result.EndOfMessage);

                if (result.MessageType != WebSocketMessageType.Text) continue;
                var json = Encoding.UTF8.GetString(ms.ToArray());

                Interlocked.Increment(ref _commandsInFlight);
                try
                {
                var (replyTask, rotatedMessage) = await _dispatcher.InvokeAsync(() =>
                {
                    if (_disposed) return (Task.FromResult<string?>(null), (string?)null);
                    // 和正式版一样比上次推出去的版本；重算会因计时跳秒把命令误判成过期
                    var task = client.Endpoint.HandleAsync(_bridgeOrigin, _bridgeOrigin, _snapshotRevision, json, ct);
                    string? rotated = null;
                    if (client.Endpoint.NeedsEpochRotation)
                    {
                        var previousEpoch = client.Epoch;
                        client.Epoch = Guid.NewGuid();
                        client.Endpoint = new PcLibraryEndpoint(client.Epoch, _catalog, _router.Dispatch, _lastPlayedLookup, _bridgeOrigin, () => _shell.Library.QuarantinedPackages);
                        rotated = JsonSerializer.Serialize(new
                        {
                            kind = "context-rotated",
                            version = 1,
                            previousEpoch,
                            epoch = client.Epoch,
                            revision = RefreshRevision(),
                        }, _wireJson);
                    }
                    return (task, rotated);
                });

                var reply = await replyTask;
                var outgoing = new List<string>(2);
                if (reply is not null) outgoing.Add(reply);
                if (rotatedMessage is not null) outgoing.Add(rotatedMessage);

                // 先发送已执行请求的响应（及代次轮换通知），再推送最新快照，
                // 避免浏览器先收到 revision+1 的 snapshot 而把在途命令误拒为 context-changed。
                foreach (var msg in outgoing)
                {
                    await SendTextAsync(client, msg, ct);
                }
                await _dispatcher.InvokeAsync(() => PublishSnapshots(force: true));
                }
                finally
                {
                    Interlocked.Decrement(ref _commandsInFlight);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // 关闭连接
        }
        catch (WebSocketException)
        {
            // 对端断开
        }
        finally
        {
            _clients.TryRemove(sessionId, out _);
            if (ws.State is WebSocketState.Open or WebSocketState.CloseReceived)
            {
                try { await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "closed", CancellationToken.None); } catch { }
            }
            client.SendGate.Dispose();
        }
    }

    private void SubscribeShell()
    {
        _shellSubscription?.Dispose();
        _shellSubscription = new PcShellSubscription(_shell, _router, _ => QueuePublish());
    }

    private int _commandsInFlight;

    private void QueuePublish()
    {
        if (_disposed || Interlocked.CompareExchange(ref _publishQueued, 1, 0) != 0) return;
        _dispatcher.BeginInvoke(DispatcherPriority.Render, new Action(() =>
        {
            Volatile.Write(ref _publishQueued, 0);
            // 命令执行中由回包后的强制推送负责，避免新快照抢在回包前到达。
            if (Volatile.Read(ref _commandsInFlight) > 0) return;
            PublishSnapshots(force: false);
        }));
    }

    private long RefreshRevision()
    {
        var json = JsonSerializer.Serialize(_router.Snapshot(), _wireJson);
        if (!string.Equals(_lastSnapshot, json, StringComparison.Ordinal))
        {
            _lastSnapshot = json;
            _snapshotRevision++;
        }
        return _snapshotRevision;
    }

    private void PublishSnapshots(bool force)
    {
        if (_disposed || _clients.IsEmpty) return;
        var before = _snapshotRevision;
        var revision = RefreshRevision();
        if (!force && revision == before) return;

        using var doc = JsonDocument.Parse(_lastSnapshot!);
        foreach (var client in _clients.Values)
        {
            if (client.Socket.State != WebSocketState.Open) continue;
            var payload = JsonSerializer.Serialize(new
            {
                kind = "snapshot",
                version = 1,
                epoch = client.Epoch,
                revision,
                data = doc.RootElement,
            }, _wireJson);
            _ = SendTextAsync(client, payload, CancellationToken.None);
        }
    }

    private static async Task SendTextAsync(ClientSession client, string text, CancellationToken ct)
    {
        var bytes = Encoding.UTF8.GetBytes(text);
        await client.SendGate.WaitAsync(ct);
        try
        {
            if (client.Socket.State == WebSocketState.Open)
            {
                await client.Socket.SendAsync(bytes, WebSocketMessageType.Text, endOfMessage: true, ct);
            }
        }
        catch (WebSocketException)
        {
            // 客户端断开时忽略
        }
        catch (ObjectDisposedException)
        {
            // 会话已销毁
        }
        finally
        {
            try { client.SendGate.Release(); } catch (ObjectDisposedException) { }
        }
    }

    private static bool TryGetLoopbackOrigin(string rawOrigin, out string normalized)
    {
        normalized = string.Empty;
        if (!Uri.TryCreate(rawOrigin.Trim(), UriKind.Absolute, out var uri)
            || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)
            || !uri.IsLoopback
            || uri.UserInfo.Length != 0)
        {
            return false;
        }

        normalized = uri.GetLeftPart(UriPartial.Authority);
        return true;
    }

    public async ValueTask DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        await _dispatcher.InvokeAsync(() =>
        {
            _shellSubscription?.Dispose();
            _shellSubscription = null;
        });
        foreach (var client in _clients.Values)
        {
            try { client.Socket.Abort(); } catch { }
        }
        _clients.Clear();
        if (_server is not null)
        {
            await _server.DisposeAsync();
            _server = null;
        }
    }
}
#endif
