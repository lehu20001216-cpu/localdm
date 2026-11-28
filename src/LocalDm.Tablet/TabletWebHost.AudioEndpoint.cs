using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapAudioEndpoint(WebApplication app, Func<float[], string>? transcribe)
    {
        var gate = new SemaphoreSlim(1, 1);
        app.MapPost("/tablet/say/audio", async (HttpContext context, TabletSpikeState state) =>
        {
            if (TabletSessions.KeyFor(context) is null) return Results.Unauthorized();
            if (SessionRole(state, context) is null) return Results.Json(new { ok = false, code = "NO_ROLE", message = "请先认领角色" }, statusCode: 403);
            if (transcribe is null) return Results.Problem("电脑未配置语音识别。", statusCode: 503);
            const int maximumBytes = 16000 * 2 * 60;
            if (context.Request.ContentLength is > maximumBytes) return Results.StatusCode(413);
            using var data = new MemoryStream();
            var buffer = new byte[8192];
            int count;
            while ((count = await context.Request.Body.ReadAsync(buffer, context.RequestAborted)) > 0)
            {
                if (data.Length + count > maximumBytes) return Results.StatusCode(413);
                data.Write(buffer, 0, count);
            }
            var bytes = data.ToArray();
            var contentType = context.Request.ContentType;
            var isWav = (contentType is not null && (contentType.StartsWith("audio/wav", StringComparison.OrdinalIgnoreCase)
                || contentType.StartsWith("audio/wave", StringComparison.OrdinalIgnoreCase)
                || contentType.StartsWith("audio/x-wav", StringComparison.OrdinalIgnoreCase)))
                || (bytes.Length >= 12 && System.Text.Encoding.ASCII.GetString(bytes, 0, 4) == "RIFF" && System.Text.Encoding.ASCII.GetString(bytes, 8, 4) == "WAVE");
            if (isWav)
            {
                var pcm = ReadWav(bytes);
                if (pcm is null) return Results.BadRequest("需要 16 kHz 单声道 16 位 PCM WAV。");
                bytes = pcm;
            }
            if (bytes.Length == 0 || bytes.Length % 2 != 0) return Results.BadRequest();
            var samples = new float[bytes.Length / 2];
            for (var i = 0; i < samples.Length; i++) samples[i] = System.Buffers.Binary.BinaryPrimitives.ReadInt16LittleEndian(bytes.AsSpan(i * 2, 2)) / 32768f;
            await gate.WaitAsync(context.RequestAborted);
            try { return Results.Ok(new { text = await Task.Run(() => transcribe(samples), context.RequestAborted) }); }
            catch (InvalidOperationException ex) { return Results.Problem(ex.Message, statusCode: 503); }
            finally { gate.Release(); }
        });
    }

    private static byte[]? ReadWav(byte[] bytes)
    {
        if (bytes.Length < 12 || System.Text.Encoding.ASCII.GetString(bytes, 0, 4) != "RIFF" || System.Text.Encoding.ASCII.GetString(bytes, 8, 4) != "WAVE") return null;
        var validFormat = false;
        byte[]? pcm = null;
        for (var offset = 12; offset <= bytes.Length - 8;)
        {
            var id = System.Text.Encoding.ASCII.GetString(bytes, offset, 4);
            var size = System.Buffers.Binary.BinaryPrimitives.ReadUInt32LittleEndian(bytes.AsSpan(offset + 4, 4));
            if (size > bytes.Length - offset - 8) return null;
            var start = offset + 8;
            if (id == "fmt " && size >= 16)
            {
                var format = bytes.AsSpan(start, (int)size);
                validFormat = System.Buffers.Binary.BinaryPrimitives.ReadUInt16LittleEndian(format) == 1
                    && System.Buffers.Binary.BinaryPrimitives.ReadUInt16LittleEndian(format[2..]) == 1
                    && System.Buffers.Binary.BinaryPrimitives.ReadUInt32LittleEndian(format[4..]) == 16000
                    && System.Buffers.Binary.BinaryPrimitives.ReadUInt16LittleEndian(format[14..]) == 16;
            }
            if (id == "data") pcm = bytes.AsSpan(start, (int)size).ToArray();
            var next = (long)start + size + (size & 1);
            if (next > bytes.Length) return null;
            offset = (int)next;
        }
        return validFormat ? pcm : null;
    }
}
