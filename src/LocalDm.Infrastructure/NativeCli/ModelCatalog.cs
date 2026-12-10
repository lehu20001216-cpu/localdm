using LocalDm.Core.Domain;

namespace LocalDm.Infrastructure.NativeCli;

/// <summary>两种独立且由用户显式选择的 CLI 模型来源。</summary>
public enum ModelProvider { ClaudeNative, CodexNative }
public enum ModelAvailability { Verified, Unverified, Cached, Unavailable }
public sealed record ModelEntry(
    string ModelId, ModelProvider Provider, ModelAvailability Availability,
    string DisplayName, string DiscoveryMethod)
{
    public IReadOnlyList<string>? SupportedReasoningEfforts { get; init; }
    public string ProviderLabel => Provider == ModelProvider.ClaudeNative ? "Claude CLI" : "Codex CLI";
}
public sealed record ModelGroup(ModelProvider Provider, string Title);

/// <summary>
/// LocalDm 的原生模型白名单与 legacy ID 兼容表。未验证的 CLI 型号不能宣称可调用。
/// Claude CLI 模型名由本应用显式映射，不让短别名漂移到未来的默认版本。
/// </summary>
public static class ModelCatalog
{
    public static IReadOnlyList<string> ClaudeModels { get; } =
        ["claude/sonnet-5.5", "claude/opus-5.5"];

    public static IReadOnlyList<string> CodexModels { get; } =
        ["codex/gpt-6.2-sol", "codex/gpt-6.1-sol", "codex/gpt-6-luna"];

    private static readonly IReadOnlyDictionary<string, string> CliArguments =
        new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["claude/sonnet-5.5"] = "claude-sonnet-5-5",
            ["claude/opus-5.5"] = "claude-opus-5-5",
            ["claude/sonnet"] = "claude-sonnet-5-5",
            ["claude/opus"] = "claude-opus-5-5",
            ["claude-cli/sonnet"] = "claude-sonnet-5-5",
            ["claude-cli/opus"] = "claude-opus-5-5",
            ["claude-cli/sonnet-5.5"] = "claude-sonnet-5-5",
            ["claude-cli/opus-5.5"] = "claude-opus-5-5",
            ["codex/gpt-6.2-sol"] = "gpt-6.2-sol",
            ["codex/gpt-6.1-sol"] = "gpt-6.1-sol",
            ["codex/gpt-6-luna"] = "gpt-6-luna",
            ["codex-cli/gpt-6.2-sol"] = "gpt-6.2-sol",
            ["codex-cli/gpt-6.1-sol"] = "gpt-6.1-sol",
            ["codex-cli/gpt-6-luna"] = "gpt-6-luna",
            // 旧配置可以继续调用，但不进入新的发现清单。
            ["codex-cli/gpt-5.4"] = "gpt-5.4",
            ["codex-cli/o3"] = "o3",
        };

    public static string Canonicalize(string? modelId) => modelId switch
    {
        "claude/sonnet" or "claude-cli/sonnet" or "claude-cli/sonnet-5.5" => "claude/sonnet-5.5",
        "claude/opus" or "claude-cli/opus" or "claude-cli/opus-5.5" => "claude/opus-5.5",
        "codex-cli/gpt-6.2-sol" => "codex/gpt-6.2-sol",
        "codex-cli/gpt-6.1-sol" => "codex/gpt-6.1-sol",
        "codex-cli/gpt-6-luna" => "codex/gpt-6-luna",
        _ => modelId ?? string.Empty,
    };

    public static bool IsNativePrefix(string modelId) =>
        modelId.StartsWith("claude/", StringComparison.Ordinal) ||
        modelId.StartsWith("claude-cli/", StringComparison.Ordinal) ||
        modelId.StartsWith("codex/", StringComparison.Ordinal) ||
        modelId.StartsWith("codex-cli/", StringComparison.Ordinal);

    public static ModelProvider? ProviderFor(string? modelId)
    {
        if (modelId is null) return null;
        if (modelId.StartsWith("claude/", StringComparison.Ordinal) ||
            modelId.StartsWith("claude-cli/", StringComparison.Ordinal))
            return ModelProvider.ClaudeNative;
        if (modelId.StartsWith("codex/", StringComparison.Ordinal) ||
            modelId.StartsWith("codex-cli/", StringComparison.Ordinal))
            return ModelProvider.CodexNative;
        return null;
    }

    public static bool TryResolveSelection(string? modelId, string? savedProvider, out ModelProvider provider)
    {
        provider = default;
        if (modelId is null || !CliArguments.ContainsKey(modelId) || ProviderFor(modelId) is not { } source) return false;
        if (!string.IsNullOrWhiteSpace(savedProvider) && !string.Equals(savedProvider, source.ToString(), StringComparison.Ordinal)) return false;
        provider = source;
        return true;
    }

    public static string ToCliArgument(string? modelId)
    {
        if (modelId is null || !CliArguments.TryGetValue(modelId, out var value))
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "原生 CLI 模型 ID 无效或不受支持。");
        return value;
    }

    /// <summary>Conservative argument allowlist, not verified subscription capabilities.
    /// The installed CLI still decides availability; no retry or provider fallback.</summary>
    public static IReadOnlyList<string> AllowedReasoningEfforts(string modelId)
    {
        var canonical = Canonicalize(modelId);
        if (canonical == "codex/gpt-6.2-sol") return ["low", "medium", "high", "xhigh"];
        return ClaudeModels.Contains(canonical, StringComparer.Ordinal) || CodexModels.Contains(canonical, StringComparer.Ordinal)
            ? ["low", "medium", "high"] : [];
    }

    public static IReadOnlyList<string>? IntersectAdvertisedEfforts(string modelId, CliCapabilityReport report)
    {
        if (report.SupportsEffortFlag is null) return null;
        if (report.SupportsEffortFlag is false) return [];
        if (report.AdvertisedEfforts is { } advertised)
            return AllowedReasoningEfforts(modelId).Where(level => advertised.Contains(level, StringComparer.Ordinal)).ToArray();
        return ProviderFor(modelId) == ModelProvider.CodexNative ? AllowedReasoningEfforts(modelId) : null;
    }

    public static void ValidateReasoningEffort(string modelId, string? effort)
    {
        if (effort is null) return;
        if (AllowedReasoningEfforts(modelId).Contains(effort, StringComparer.Ordinal)) return;
        throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "所选 CLI 模型的思考档位不受支持。");
    }

    public static string? PreferredAvailable(IEnumerable<ModelEntry> discovered)
    {
        var available = discovered.Where(m => m.Availability == ModelAvailability.Verified &&
            TryResolveSelection(m.ModelId, m.Provider.ToString(), out _) &&
            !m.ModelId.StartsWith("group/auto", StringComparison.OrdinalIgnoreCase) &&
            !m.ModelId.StartsWith("auto/", StringComparison.OrdinalIgnoreCase))
            .ToArray();
        foreach (var preferred in new[] { "codex/gpt-6.2-sol", "codex/gpt-6.1-sol",
                                            "codex/gpt-6-luna" })
        {
            if (available.FirstOrDefault(m => m.ModelId == preferred) is { } hit) return hit.ModelId;
        }
        return available.FirstOrDefault()?.ModelId;
    }
}
