using System;
using System.Collections.Generic;
using System.Globalization;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;

namespace LocalDm.App.PcUi;

/// <summary>一段可以在电脑界面里直接播放的声音。</summary>
public sealed record PcAudioPayload(string ContentType, byte[] Bytes);

/// <summary>直接交给 WebView2 的响应：状态、头与（可选的）正文。</summary>
public sealed record PcAudioResponse(int StatusCode, string ReasonPhrase, byte[] Body,
    IReadOnlyDictionary<string, string> Headers);

/// <summary>
/// 电脑端同源音频：<c>https://paletale.local/audio/…</c>。
///
/// 走同源而不是另开端口，是为了三件事：不用给本机页面开 CORS、不用把字节塞进快照 JSON、
/// 也不给外部留第二个监听口。两种内容：
/// - <c>/audio/recording/{id}</c>：这一局里玩家说出口的原声（平板与电脑共用一份缓存）；
/// - <c>/audio/dictation/{id}</c>：刚录好、还没发出去的那一段（只在输入栏上方试听）。
/// 其它路径一律不认，交给固定资源映射或 403。
/// </summary>
public static class PcAudioResource
{
    public const string Root = "/audio/";

    private const string RecordingPrefix = "/audio/recording/";
    private const string DictationPrefix = "/audio/dictation/";

    /// <summary>按绝对路径取字节；路径不认识或片段已过期时返回 null。</summary>
    public static PcAudioPayload? Read(ShellViewModel shell, string absolutePath)
    {
        ArgumentNullException.ThrowIfNull(shell);
        if (string.IsNullOrEmpty(absolutePath)) return null;

        if (absolutePath.StartsWith(DictationPrefix, StringComparison.Ordinal))
        {
            var id = Unescape(absolutePath[DictationPrefix.Length..]);
            return id is not null && shell.Host.TryReadDictationClip(id, out var wav)
                ? new PcAudioPayload(Pcm16Wav.ContentType, wav)
                : null;
        }

        if (absolutePath.StartsWith(RecordingPrefix, StringComparison.Ordinal))
        {
            var id = Unescape(absolutePath[RecordingPrefix.Length..]);
            var tablet = shell.Library.Tablet;
            return id is not null && tablet is not null &&
                tablet.TryFindCurrentRecording(shell.Host.Session.Session?.SessionId, id, out var recording)
                ? new PcAudioPayload(Pcm16Wav.ContentType, recording.Wav)
                : null;
        }

        return null;
    }

    /// <summary>
    /// 组装响应。播放器拖动进度会发 <c>Range</c>，这里如实回 206，
    /// 否则拖动只能跳回开头。
    /// </summary>
    public static PcAudioResponse Build(PcAudioPayload payload, string? rangeHeader)
    {
        ArgumentNullException.ThrowIfNull(payload);
        var total = payload.Bytes.Length;
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["Content-Type"] = payload.ContentType,
            ["Cache-Control"] = "private, max-age=0, must-revalidate",
            ["Accept-Ranges"] = "bytes",
        };

        if (TryParseRange(rangeHeader, total, out var start, out var end))
        {
            var length = end - start + 1;
            var slice = new byte[length];
            Array.Copy(payload.Bytes, start, slice, 0, length);
            headers["Content-Range"] = $"bytes {start}-{end}/{total}";
            headers["Content-Length"] = length.ToString(CultureInfo.InvariantCulture);
            return new PcAudioResponse(206, "Partial Content", slice, headers);
        }

        headers["Content-Length"] = total.ToString(CultureInfo.InvariantCulture);
        return new PcAudioResponse(200, "OK", payload.Bytes, headers);
    }

    /// <summary>只接受单段 <c>bytes=start-end</c> / <c>bytes=start-</c> / <c>bytes=-suffix</c>。</summary>
    private static bool TryParseRange(string? header, int total, out int start, out int end)
    {
        start = 0;
        end = Math.Max(0, total - 1);
        if (string.IsNullOrWhiteSpace(header) || total == 0) return false;
        const string prefix = "bytes=";
        if (!header.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return false;
        var spec = header[prefix.Length..].Trim();
        if (spec.Contains(',', StringComparison.Ordinal)) return false; // 多段不支持，退回整段
        var dash = spec.IndexOf('-', StringComparison.Ordinal);
        if (dash < 0) return false;
        var from = spec[..dash].Trim();
        var to = spec[(dash + 1)..].Trim();
        if (from.Length == 0)
        {
            if (!int.TryParse(to, NumberStyles.None, CultureInfo.InvariantCulture, out var suffix) || suffix <= 0) return false;
            start = Math.Max(0, total - suffix);
            end = total - 1;
            return true;
        }

        if (!int.TryParse(from, NumberStyles.None, CultureInfo.InvariantCulture, out var first) || first >= total) return false;
        start = first;
        if (to.Length == 0)
        {
            end = total - 1;
            return true;
        }

        if (!int.TryParse(to, NumberStyles.None, CultureInfo.InvariantCulture, out var last) || last < start) return false;
        end = Math.Min(last, total - 1);
        return true;
    }

    private static string? Unescape(string segment)
    {
        if (segment.Length == 0) return null;
        try
        {
            var value = Uri.UnescapeDataString(segment);
            return value.Length == 0 || value.Contains('/', StringComparison.Ordinal) || value.Contains('\\', StringComparison.Ordinal)
                ? null
                : value;
        }
        catch (UriFormatException)
        {
            return null;
        }
    }
}
