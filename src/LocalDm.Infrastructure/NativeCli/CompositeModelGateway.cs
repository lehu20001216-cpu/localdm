using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.Infrastructure.NativeCli;

/// <summary>兼容历史接口的模型路由；选定通道失败时不静默切换。</summary>
public sealed class CompositeModelGateway : IMagpieGateway, IDisposable
{
    private readonly ClaudeCliGateway _claude;
    private readonly CodexCliGateway _codex;

    public CompositeModelGateway(ClaudeCliGateway claude, CodexCliGateway codex)
    {
        _claude = claude;
        _codex = codex;
    }

    public static CompositeModelGateway CreateDefault() => new(new ClaudeCliGateway(), new CodexCliGateway());

    private static string ChannelLabel(MagpieCompletionRequest request) =>
        (request.ModelProvider == nameof(ModelProvider.ClaudeNative) ? ModelProvider.ClaudeNative :
         request.ModelProvider == nameof(ModelProvider.CodexNative) ? ModelProvider.CodexNative :
         ModelCatalog.ProviderFor(request.ModelId)) switch
        {
            ModelProvider.ClaudeNative => "Claude CLI",
            ModelProvider.CodexNative => "Codex CLI",
            _ => "所选模型通道",
        };

    /// <summary>进入主持台时在后台预热 Codex 常驻通道；仅当当前路由到 CodexNative 时触发。</summary>
    public Task WarmUpCodexAsync(string? modelId, string? modelProvider, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(modelId))
        {
            return Task.CompletedTask;
        }

        var source = ModelCatalog.ProviderFor(modelId);
        if (source != ModelProvider.CodexNative)
        {
            return Task.CompletedTask;
        }

        if (modelProvider is not (null or "" or nameof(ModelProvider.CodexNative)))
        {
            return Task.CompletedTask;
        }

        return _codex.WarmUpAsync(modelId, cancellationToken);
    }

    private IMagpieGateway Route(MagpieCompletionRequest request)
    {
        if (!ModelCatalog.TryResolveSelection(request.ModelId, request.ModelProvider, out var provider))
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT,
                ChannelLabel(request) + " 模型 ID 或通道配置无效，请明确重新选择；旧接口不再支持。");
        return provider == ModelProvider.ClaudeNative ? _claude : _codex;
    }

    public async Task<IReadOnlyList<ModelEntry>> DiscoverModelsAsync(CancellationToken cancellationToken)
    {
        async Task<IReadOnlyList<ModelEntry>> Fetch(
            ModelProvider provider, Func<CancellationToken, Task<IReadOnlyList<ModelEntry>>> read)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(20));
            try { return await read(timeout.Token); }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
            catch (Exception)
            {
                return [new ModelEntry("", provider, ModelAvailability.Unavailable,
                    "未连接或未登录", "本次检测失败")];
            }
        }
        var claude = Fetch(ModelProvider.ClaudeNative, ct => _claude.DiscoverModelsAsync(ct));
        var codex = Fetch(ModelProvider.CodexNative, ct => _codex.DiscoverModelsAsync(ct));
        await Task.WhenAll(claude, codex);
        return (await claude).Concat(await codex)
            .DistinctBy(e => (e.Provider, e.ModelId)).ToArray();
    }

    /// <summary>Read installed CLI help without generation or entitlement claims. Model allowlist
    /// intersects actual advertised flags; an unknown flag set leaves only the CLI default.</summary>
    public async Task<IReadOnlyList<ModelEntry>> DiscoverModelsWithCapabilitiesAsync(CancellationToken cancellationToken)
    {
        var entries = await DiscoverModelsAsync(cancellationToken);
        async Task<CliCapabilityReport> Probe(ModelProvider provider, NativeCliGatewayBase gateway)
        {
            if (!entries.Any(e => e.Provider == provider && e.Availability != ModelAvailability.Unavailable))
                return new(null, null, null, false);
            return await gateway.DiscoverCapabilitiesAsync(cancellationToken);
        }
        var claude = Probe(ModelProvider.ClaudeNative, _claude);
        var codex = Probe(ModelProvider.CodexNative, _codex);
        await Task.WhenAll(claude, codex);
        var c = await claude;
        var d = await codex;
        return entries.Select(e => e with
        {
            SupportedReasoningEfforts = ModelCatalog.IntersectAdvertisedEfforts(e.ModelId,
                e.Provider == ModelProvider.ClaudeNative ? c : d)
        }).ToArray();
    }

    public async Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken)
    {
        var result = (await DiscoverModelsAsync(cancellationToken))
            .Where(m => m.Availability != ModelAvailability.Unavailable &&
                        !string.IsNullOrWhiteSpace(m.ModelId))
            .Select(m => m.ModelId).Distinct(StringComparer.Ordinal)
            .OrderBy(s => s, StringComparer.Ordinal).ToArray();
        if (result.Length == 0)
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED,
                "没有可用候选模型：请检查 Claude CLI 与 Codex CLI 的安装及登录状态。");
        return result;
    }

    public async Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
        (await CompleteWithUsageAsync(request, cancellationToken)).Content;

    private const string TabletMaterialsGuidance =
        "\n\n【设备与材料边界补充】所有玩家的角色本、线索卡与专属音频都在各自的平板上阅读和接收，不在实体桌上，不要引导玩家翻看「桌上」纸质材料；涉及发放预置专属音频时，请先提议并等待主持台确认，再由程序分发至各玩家私聊流。";

    private static MagpieCompletionRequest EnrichHostGuidance(MagpieCompletionRequest request)
    {
        if (request.Messages is null || request.Messages.Count == 0)
        {
            return request;
        }

        var systemIndex = -1;
        for (var i = 0; i < request.Messages.Count; i++)
        {
            if (string.Equals(request.Messages[i].Role, "system", StringComparison.Ordinal))
            {
                systemIndex = i;
                break;
            }
        }

        if (systemIndex < 0)
        {
            return request;
        }

        var existing = request.Messages[systemIndex].Content;
        if (string.IsNullOrEmpty(existing) || existing.Contains("【设备与材料边界补充】", StringComparison.Ordinal))
        {
            return request;
        }

        var updated = request.Messages.ToArray();
        updated[systemIndex] = new MagpieMessage { Role = "system", Content = existing + TabletMaterialsGuidance };
        return request with { Messages = updated };
    }

    public async Task<MagpieCompletion> CompleteWithUsageAsync(
        MagpieCompletionRequest request, CancellationToken cancellationToken)
    {
        var enriched = EnrichHostGuidance(request);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(120));
        var route = Route(enriched);
        try
        {
            return await route.CompleteWithUsageAsync(enriched, timeout.Token);
        }
        catch (DomainRuleException ex) when (
            ex.Code == DomainErrorCode.REQUEST_CANCELLED &&
            timeout.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
        {
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, ChannelLabel(enriched) + " 请求超时（120 秒）。");
        }

    }

    public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
        MagpieCompletionRequest request,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var enriched = EnrichHostGuidance(request);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(120));
        var route = Route(enriched);
        await using var reader = route.StreamAsync(enriched, timeout.Token).GetAsyncEnumerator(timeout.Token);
        while (true)
        {
            bool next;
            try { next = await reader.MoveNextAsync(); }
            catch (DomainRuleException ex) when (
                ex.Code == DomainErrorCode.REQUEST_CANCELLED &&
                timeout.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
            {
                throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, ChannelLabel(enriched) + " 请求超时（120 秒）。");
            }
            if (!next) yield break;
            yield return reader.Current;
        }
    }

    public void Dispose() => _codex.Dispose();
}
