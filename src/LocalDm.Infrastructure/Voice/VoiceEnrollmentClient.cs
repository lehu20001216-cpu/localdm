using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace LocalDm.Infrastructure.Voice;

public enum VoiceReview { Waiting, Ready, Rejected }

/// <summary>Fixed first-party endpoint; no caller-supplied URLs, redirects or response-body logging.</summary>
public sealed class VoiceEnrollmentClient
{
    internal const string Route = "/api/v1/services/audio/tts/customization";
    public const string Model = "cosyvoice-v3.5-plus";
    private static readonly HttpClient Shared = new(new HttpClientHandler { AllowAutoRedirect = false })
    {
        Timeout = TimeSpan.FromSeconds(50),
        MaxResponseContentBufferSize = 32768,
    };
    private readonly HttpClient _client;
    private readonly string _key;
    private readonly Uri _endpoint;

    public VoiceEnrollmentClient(string key, HttpClient? client = null, string? server = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        _key = key.Trim();
        _client = client ?? Shared;
        var origin = new Uri(server ?? new DashScopeCosyVoiceOptions().WithEndpointOverride().Endpoint.AbsoluteUri);
        if (origin.Scheme != "wss" || !origin.IsDefaultPort || !string.IsNullOrEmpty(origin.UserInfo) ||
            origin.Host is not ("dashscope.aliyuncs.com" or "dashscope-intl.aliyuncs.com"))
            throw new InvalidOperationException("复刻仅支持百炼官方地域端点。");
        // The fixed v3.5-plus target is not offered in Singapore. Never reroute its key to Beijing.
        if (origin.Host == "dashscope-intl.aliyuncs.com")
            throw new InvalidOperationException("当前复刻模型仅支持百炼北京地域，未录音或上传。");
        _endpoint = new Uri("https://" + origin.Host + Route);
    }

    private async Task<JsonElement> RequestAsync(object input, CancellationToken token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, _endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _key);
        // Use the same non-chunked POST as the successful direct-upload probe.
        var payload = JsonSerializer.SerializeToUtf8Bytes(new { model = "voice-enrollment", input });
        request.Content = new ByteArrayContent(payload);
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        using var result = await SendAsync(request, payload, token).ConfigureAwait(false);
        if (!result.IsSuccessStatusCode)
            throw new HttpRequestException("百炼未接受请求。", null, result.StatusCode);
        var body = await result.Content.ReadFromJsonAsync<JsonElement>(token).ConfigureAwait(false);
        if (body.TryGetProperty("code", out var error) && !string.IsNullOrWhiteSpace(error.ToString()))
            throw new InvalidDataException("百炼未接受请求。");
        if (!body.TryGetProperty("output", out var output) || output.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("复刻结果不完整。");
        return output;
    }

    private async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, byte[] payload, CancellationToken token)
    {
        try { return await _client.SendAsync(request, token).ConfigureAwait(false); }
        finally { System.Security.Cryptography.CryptographicOperations.ZeroMemory(payload); }
    }

    public static bool IsCreatedHere(string? id) => id is not null &&
        Regex.IsMatch(id, @"\Acosyvoice-v3\.5-plus-ld[0-9a-f]{8}-[0-9a-zA-Z]{8,100}\z");

    public async Task<string> CreateAsync(byte[] wav, string prefix, bool consent, CancellationToken token)
    {
        if (!consent) throw new InvalidOperationException("须经本人授权。");
        // A successful creation must yield a receipt that QueryAsync/DeleteAsync accept.
        if (!Regex.IsMatch(prefix, @"\Ald[0-9a-f]{8}\z"))
            throw new ArgumentException("请使用本机向导生成的复刻前缀。", nameof(prefix));
        VoiceSample.Verify(wav);
        var output = await RequestAsync(new
        {
            action = "create_voice", target_model = Model, prefix,
            audio = "data:audio/wav;base64," + Convert.ToBase64String(wav)
        }, token).ConfigureAwait(false);
        var id = output.GetProperty("voice_id").GetString();
        if (id is null || !Regex.IsMatch(id, @"\Acosyvoice-v3\.5-plus-" + prefix + @"-[0-9a-zA-Z]{8,100}\z"))
            throw new InvalidDataException("复刻结果不匹配。");
        return id;
    }

    public async Task<VoiceReview> QueryAsync(string id, CancellationToken token)
    {
        if (!IsCreatedHere(id)) throw new ArgumentException("不是本机向导生成的音色。", nameof(id));
        var output = await RequestAsync(new { action = "query_voice", voice_id = id }, token).ConfigureAwait(false);
        if ((output.TryGetProperty("voice_id", out var returned) && returned.GetString() != id) ||
            (output.TryGetProperty("target_model", out var target) && target.GetString() != Model))
            throw new InvalidDataException("复刻结果不匹配。");
        return output.GetProperty("status").GetString() switch
        {
            "OK" => VoiceReview.Ready,
            "DEPLOYING" => VoiceReview.Waiting,
            "UNDEPLOYED" => VoiceReview.Rejected,
            _ => throw new InvalidDataException("未知复刻状态。"),
        };
    }

    public async Task DeleteAsync(string id, CancellationToken token)
    {
        if (!IsCreatedHere(id)) throw new ArgumentException("不是本机向导生成的音色。", nameof(id));
        var output = await RequestAsync(new { action = "delete_voice", voice_id = id }, token).ConfigureAwait(false);
        if (output.TryGetProperty("voice_id", out var removed) && removed.GetString() != id)
            throw new InvalidDataException("删除结果不匹配。");
    }
}
