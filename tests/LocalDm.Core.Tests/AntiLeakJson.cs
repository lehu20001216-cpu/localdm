using System.Text.Encodings.Web;
using System.Text.Json;

namespace LocalDm.Tests;

/// <summary>
/// 防泄密测试专用 JSON 序列化工具：固定启用 <see cref="JavaScriptEncoder.UnsafeRelaxedJsonEscaping"/>，
/// 避免 System.Text.Json 默认把中文转义成 \uXXXX 导致 Assert.DoesNotContain("中文秘密", json) 永久假绿。
/// </summary>
internal static class AntiLeakJson
{
    /// <summary>默认防泄密序列化选项（保留中文原文，只读不可篡改）。</summary>
    public static JsonSerializerOptions Options { get; } = CreateReadOnlyOptions();

    /// <summary>Web 风格（camelCase）防泄密序列化选项（保留中文原文，只读不可篡改）。</summary>
    public static JsonSerializerOptions WebOptions { get; } = CreateReadOnlyOptions(JsonSerializerDefaults.Web);

    /// <summary>基于指定默认值创建保留中文原文的序列化选项。</summary>
    public static JsonSerializerOptions CreateOptions(JsonSerializerDefaults defaults = JsonSerializerDefaults.General) =>
        new(defaults)
        {
            Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        };

    private static JsonSerializerOptions CreateReadOnlyOptions(JsonSerializerDefaults defaults = JsonSerializerDefaults.General)
    {
        var options = CreateOptions(defaults);
        options.MakeReadOnly(populateMissingResolver: true);
        return options;
    }

    /// <summary>使用保留中文原文的编码序列化对象，用于后续防泄密不含断言。</summary>
    public static string Serialize<T>(T value, JsonSerializerOptions? options = null)
    {
        if (options is null)
        {
            return JsonSerializer.Serialize(value, Options);
        }

        if (!ReferenceEquals(options.Encoder, JavaScriptEncoder.UnsafeRelaxedJsonEscaping))
        {
            throw new InvalidOperationException(
                "防泄密序列化选项必须显式配置 JavaScriptEncoder.UnsafeRelaxedJsonEscaping，避免中文被转义导致断言假绿。");
        }

        return JsonSerializer.Serialize(value, options);
    }

    /// <summary>序列化并断言所有敏感短语均未出现在保留中文原文的 JSON 中。</summary>
    public static string AssertDoesNotContainSecrets<T>(
        T value,
        IEnumerable<string> forbiddenSubstrings,
        StringComparison comparison = StringComparison.Ordinal,
        JsonSerializerOptions? options = null)
    {
        ArgumentNullException.ThrowIfNull(forbiddenSubstrings);

        var json = Serialize(value, options);
        foreach (var forbidden in forbiddenSubstrings)
        {
            if (string.IsNullOrEmpty(forbidden))
            {
                continue;
            }

            Assert.DoesNotContain(forbidden, json, comparison);
        }

        return json;
    }
}
