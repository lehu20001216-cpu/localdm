using LocalDm.Core.Domain;

namespace LocalDm.Infrastructure.NativeCli;

/// <summary>退役旧服务地址与凭据引用；不读取旧密文，也不猜测旧模型的替代型号。</summary>
public static class ModelSettingsMigration
{
    public static ToolSettings Normalize(ToolSettings settings)
    {
        var valid = ModelCatalog.TryResolveSelection(settings.ModelId, settings.ModelProvider, out var provider);
        return settings with
        {
            MagpieBaseUri = ToolSettings.DefaultMagpieUri, // Core 的必填历史字段，不作为网络地址使用。
            CallerKeyRef = null,
            ModelId = valid ? settings.ModelId : null,
            ModelProvider = valid ? provider.ToString() : null,
        };
    }

    public static ToolSettings Select(ToolSettings settings, string modelId)
    {
        if (!ModelCatalog.TryResolveSelection(modelId, null, out var provider))
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "请选择有效的 Claude CLI 或 Codex CLI 模型 ID。");
        return Normalize(settings) with { ModelId = ModelCatalog.Canonicalize(modelId), ModelProvider = provider.ToString() };
    }
}
