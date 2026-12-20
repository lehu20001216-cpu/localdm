using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapAudioEndpoint(
        WebApplication app,
        Func<IPublicFeedSource, Func<string, TabletTaskIdentity>, CancellationToken, Task<TabletTaskIdentity>> captureIdentity,
        Func<IPublicFeedSource, Func<string, bool>, CancellationToken, Task<bool>> invokeWithCurrentSession,
        Func<float[], string>? transcribe)
    {
        var gate = new SemaphoreSlim(1, 1);
        var admission = new TabletAudioAdmission();
        app.MapPost("/tablet/say/audio", async (
            HttpContext context,
            TabletSpikeState state,
            TabletRecordingGate recordingGate,
            TabletRecordingCache recordings,
            IPublicFeedSource source) =>
        {
            var device = TabletSessions.KeyFor(context);
            if (device is null) return Results.Unauthorized();
            var identity = await captureIdentity(source,
                liveId => state.CaptureTaskIdentity(liveId, device), context.RequestAborted);
            if (identity.RoleId is not { } roleId)
            {
                return Results.Json(new { ok = false, code = "NO_ROLE", message = "请先认领角色" }, statusCode: 403);
            }

            var recordingId = context.Request.Query.TryGetValue("recordingId", out var value) ? value.ToString() : null;
            var whisperTranscription = context.Request.Headers["x-localdm-whisper-transcription"] == "1";
            var directVoice = string.Equals(context.Request.Query["direct"], "1", StringComparison.Ordinal)
                || context.Request.Headers["x-localdm-direct-voice"] == "1";
            long? recordingSeq = null;
            if (context.Request.Query.TryGetValue("recordingSeq", out var sequenceValue))
            {
                if (!long.TryParse(sequenceValue, out var parsedSequence) || parsedSequence <= 0)
                {
                    return Results.BadRequest(new { ok = false, code = "INVALID_RECORDING_SEQUENCE" });
                }
                recordingSeq = parsedSequence;
            }
            if (!whisperTranscription) recordingGate.EndTabletRecording(device, identity.Generation, recordingId, recordingSeq);
            if (!directVoice && transcribe is null) return Results.Problem("电脑未配置语音识别。", statusCode: 503);
            const int maxAudioDurationSeconds = 180;
            const int wavHeaderAllowanceBytes = 4096;
            const int maximumBytes = 16000 * 2 * maxAudioDurationSeconds + wavHeaderAllowanceBytes;
            if (context.Request.ContentLength is > maximumBytes) return Results.StatusCode(413);
            // 在任何大缓冲分配之前准入：最多 6 台不同设备（包含正在识别的一台）。
            if (!admission.TryEnter(device))
            {
                context.Response.Headers["Retry-After"] = "2";
                return Results.Json(new { ok = false, code = "ASR_BUSY", message = "语音识别队列繁忙，请稍后重试。" }, statusCode: 429);
            }
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
            deadline.CancelAfter(TimeSpan.FromSeconds(120));
            var token = deadline.Token;
            try
            {
            using var data = new MemoryStream();
            var buffer = new byte[8192];
            int count;
            while ((count = await context.Request.Body.ReadAsync(buffer, token)) > 0)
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
            if (directVoice)
            {
                var effectiveRecordingId = string.IsNullOrWhiteSpace(recordingId) ? Guid.NewGuid().ToString("N") : recordingId;
                var directWav = Pcm16Wav.Build(bytes);
                var directStored = !string.IsNullOrEmpty(identity.SessionId) && await invokeWithCurrentSession(source,
                    liveId => state.TryCommitAudioIdentity(
                        identity,
                        device,
                        liveId,
                        requireLiveSession: true,
                        commit: () => recordings.TryStore(identity.Generation, identity.SessionId, roleId, device, effectiveRecordingId, directWav)),
                    token);
                return Results.Ok(new { text = "", recordingId = directStored ? effectiveRecordingId : null, direct = true });
            }
            var samples = new float[bytes.Length / 2];
            for (var i = 0; i < samples.Length; i++) samples[i] = System.Buffers.Binary.BinaryPrimitives.ReadInt16LittleEndian(bytes.AsSpan(i * 2, 2)) / 32768f;
            var transcribeFn = transcribe!;
            await gate.WaitAsync(token);
            try
            {
                // 原生同步识别可能无法立即取消。实际返回前不得释放准入/识别许可。
                var text = await Task.Run(() => transcribeFn(samples), token);
                var asrEnd = System.Diagnostics.Stopwatch.GetTimestamp();
                token.ThrowIfCancellationRequested();
                // 识别成功才留存原声：这段录音确实说出口了，才值得让人回听。
                // 留存失败（过大 / 没有 recordingId / 已换局或认领变化）不影响识别结果。
                var wav = Pcm16Wav.Build(bytes);
                var stored = !whisperTranscription && !string.IsNullOrEmpty(identity.SessionId) && await invokeWithCurrentSession(source,
                    liveId => state.TryCommitAudioIdentity(
                        identity,
                        device,
                        liveId,
                        requireLiveSession: true,
                        commit: () => recordings.TryStore(identity.Generation, identity.SessionId, roleId, device, recordingId, wav, asrEnd)),
                    token);
                return Results.Ok(new { text, recordingId = stored ? recordingId : null });
            }
            catch (InvalidOperationException ex) { return Results.Problem(ex.Message, statusCode: 503); }
            finally { gate.Release(); }
            }
            catch (OperationCanceledException) when (!context.RequestAborted.IsCancellationRequested)
            {
                return Results.Json(new { ok = false, code = "ASR_TIMEOUT", message = "识别等待超时，请重试。" }, statusCode: 408);
            }
            finally { admission.Exit(device); }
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

/// <summary>上传准入覆盖读请求体、PCM 转换、排队和实际同步识别全过程。</summary>
public sealed class TabletAudioAdmission
{
    public const int Capacity = 6;
    private readonly object _gate = new();
    private readonly HashSet<string> _devices = new(StringComparer.Ordinal);
    public bool TryEnter(string device)
    {
        lock (_gate)
            return _devices.Count < Capacity && _devices.Add(device);
    }
    public void Exit(string device)
    {
        lock (_gate) _devices.Remove(device);
    }
}
