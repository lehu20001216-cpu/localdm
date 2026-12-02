using System.Net.WebSockets;
using System.Text;

namespace LocalDm.Infrastructure.Voice;

public enum DashScopeFrameKind
{
    Text,
    Binary,
    Closed,
}

/// <summary>推理 WebSocket 上的一帧：服务端事件是 Text，合成音频是 Binary。</summary>
public readonly record struct DashScopeFrame(DashScopeFrameKind Kind, string? Text, byte[]? Data);

/// <summary>
/// 抽象百炼推理 WebSocket 传输层：单元测试用替身驱动状态机，生产实现见
/// <see cref="ClientWebSocketDashScopeTransport"/>。所有网络/鉴权失败都抛
/// <see cref="DashScopeTtsException"/>，由 TtsService 决定降级。
/// </summary>
public interface IDashScopeTransport : IAsyncDisposable
{
    Task ConnectAsync(Uri endpoint, string apiKey, CancellationToken token);

    Task SendTextAsync(string message, CancellationToken token);

    Task<DashScopeFrame> ReceiveAsync(CancellationToken token);
}

/// <summary>云端语音失败的公众可读原因；消息里不含密钥与请求头。</summary>
public sealed class DashScopeTtsException(string publicReason, Exception? inner = null)
    : Exception(publicReason, inner)
{
    public string PublicReason { get; } = publicReason;
}

/// <summary>
/// 纯 C# ClientWebSocket 实现：不依赖 python、不占显存。
/// 取消（用户点停止 / 切句）时立刻 Abort，不等对端回包，保证 200ms 内停声。
/// </summary>
public sealed class ClientWebSocketDashScopeTransport : IDashScopeTransport
{
    private readonly ClientWebSocket _socket = new();
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    private readonly byte[] _buffer = new byte[16 * 1024];
    private bool _disposed;
    private bool _connected;

    public async Task ConnectAsync(Uri endpoint, string apiKey, CancellationToken token)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            _socket.Options.SetRequestHeader("Authorization", "Bearer " + apiKey);
            await _socket.ConnectAsync(endpoint, timeout.Token).ConfigureAwait(false);
            _connected = true;
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested)
        {
            throw new DashScopeTtsException("连接云端语音超时", new TimeoutException());
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            throw new DashScopeTtsException(Describe(ex, "无法连接云端语音"), ex);
        }
    }

    public async Task SendTextAsync(string message, CancellationToken token)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        var bytes = Encoding.UTF8.GetBytes(message);
        await _sendLock.WaitAsync(token).ConfigureAwait(false);
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            timeout.CancelAfter(TimeSpan.FromSeconds(10));
            try
            {
                await _socket.SendAsync(bytes, WebSocketMessageType.Text, endOfMessage: true, timeout.Token)
                    .ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                throw new DashScopeTtsException(Describe(ex, "云端语音发送失败"), ex);
            }
        }
        finally
        {
            _sendLock.Release();
        }
    }

    public async Task<DashScopeFrame> ReceiveAsync(CancellationToken token)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        var assembly = new MemoryStream();
        while (true)
        {
            token.ThrowIfCancellationRequested();
            ValueWebSocketReceiveResult result;
            try
            {
                // 取消要能立刻断开：ReceiveAsync 自己不保证及时返回，注册 Abort 兜住。
                using var registration = token.Register(static state => ((ClientWebSocket)state!).Abort(), _socket);
                result = await _socket.ReceiveAsync(_buffer.AsMemory(), token).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception ex)
            {
                throw new DashScopeTtsException(Describe(ex, "云端语音连接中断"), ex);
            }

            if (result.MessageType == WebSocketMessageType.Close)
            {
                return new DashScopeFrame(DashScopeFrameKind.Closed, null, null);
            }

            if (result.Count > 0)
            {
                assembly.Write(_buffer, 0, result.Count);
            }

            if (!result.EndOfMessage)
            {
                continue;
            }

            return result.MessageType == WebSocketMessageType.Binary
                ? new DashScopeFrame(DashScopeFrameKind.Binary, null, assembly.ToArray())
                : new DashScopeFrame(DashScopeFrameKind.Text, Encoding.UTF8.GetString(assembly.GetBuffer(), 0, (int)assembly.Length), null);
        }
    }

    /// <summary>先礼后兵：给对端一个 close 帧，失败就直接丢。</summary>
    public async ValueTask DisposeAsync()
    {
        if (_disposed)
        {
            return;
        }

        _disposed = true;
        if (_connected && _socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
        {
            try
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromMilliseconds(300));
                await _socket.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, null, timeout.Token)
                    .ConfigureAwait(false);
            }
            catch (Exception)
            {
                // 收尾失败无关紧要：下面统一 Abort 释放。
            }
        }

        try
        {
            _socket.Abort();
        }
        catch (Exception)
        {
            // Abort 已关闭的连接会抛，忽略。
        }

        _socket.Dispose();
        _sendLock.Dispose();
    }

    private static string Describe(Exception ex, string fallback) => ex switch
    {
        WebSocketException { WebSocketErrorCode: WebSocketError.HeaderError } => "云端语音鉴权失败",
        System.Net.Http.HttpRequestException { StatusCode: System.Net.HttpStatusCode.Unauthorized } => "云端语音鉴权失败",
        System.Net.Sockets.SocketException => "云端语音网络不可达",
        _ => fallback,
    };
}
