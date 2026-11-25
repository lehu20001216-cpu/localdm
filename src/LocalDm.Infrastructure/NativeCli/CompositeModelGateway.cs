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
public sealed class CompositeModelGateway : IMagpieGateway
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

    public async Task<MagpieCompletion> CompleteWithUsageAsync(
        MagpieCompletionRequest request, CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(120));
        var route = Route(request);
        try
        {
            return await route.CompleteWithUsageAsync(request, timeout.Token);
        }
        catch (DomainRuleException ex) when (
            ex.Code == DomainErrorCode.REQUEST_CANCELLED &&
            timeout.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
        {
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, ChannelLabel(request) + " 请求超时（120 秒）。");
        }

    }

    public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
        MagpieCompletionRequest request,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(120));
        var route = Route(request);
        await using var reader = route.StreamAsync(request, timeout.Token).GetAsyncEnumerator(timeout.Token);
        while (true)
        {
            bool next;
            try { next = await reader.MoveNextAsync(); }
            catch (DomainRuleException ex) when (
                ex.Code == DomainErrorCode.REQUEST_CANCELLED &&
                timeout.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
            {
                throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, ChannelLabel(request) + " 请求超时（120 秒）。");
            }
            if (!next) yield break;
            yield return reader.Current;
        }
    }
}
