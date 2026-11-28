using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;

namespace LocalDm.Infrastructure.NativeCli;

/// <summary>兼容 IMagpieGateway 的模型路由；配额失败最多回退一次 Claude 原生 CLI。</summary>
public sealed class CompositeModelGateway : IMagpieGateway, IDisposable
{
    private readonly IMagpieGateway _magpie;
    private readonly ClaudeCliGateway _claude;
    private readonly CodexCliGateway _codex;

    public CompositeModelGateway(IMagpieGateway magpie, ClaudeCliGateway claude, CodexCliGateway codex)
    {
        _magpie = magpie;
        _claude = claude;
        _codex = codex;
    }

    /// <summary>主程序与探针共用的默认模型网关装配入口，避免新增提供方时漂移。</summary>
    public static CompositeModelGateway CreateDefault(Uri magpieBaseUri, string? callerKey)
    {
        var magpie = new MagpieGateway
        {
            BaseUri = magpieBaseUri,
            CallerKey = callerKey,
        };
        return new CompositeModelGateway(magpie, new ClaudeCliGateway(), new CodexCliGateway());
    }

    /// <summary>供设置页更新 loopback URI 和 caller key，保留原始 MagpieGateway。</summary>
    public MagpieGateway? Magpie => _magpie as MagpieGateway;

    /// <summary>进入主持台时在后台预热 Codex 常驻通道；仅当当前路由到 CodexNative 时触发。</summary>
    public Task WarmUpCodexAsync(string? modelId, string? modelProvider, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(modelId) || modelProvider == nameof(ModelProvider.Magpie))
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
        var modelId = request.ModelId;
        if (string.IsNullOrWhiteSpace(modelId))
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "必须选择模型 ID。");

        // 显式来源优先于前缀：Magpie 本身可能返回 claude/... 或 codex/...。
        if (request.ModelProvider == nameof(ModelProvider.Magpie)) return _magpie;
        var source = ModelCatalog.ProviderFor(modelId);
        if (request.ModelProvider is nameof(ModelProvider.ClaudeNative) &&
            source != ModelProvider.ClaudeNative ||
            request.ModelProvider is nameof(ModelProvider.CodexNative) &&
            source != ModelProvider.CodexNative)
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "模型 ID 与来源不匹配。");
        if (source == ModelProvider.ClaudeNative)
        {
            _ = ModelCatalog.ToCliArgument(modelId);
            return _claude;
        }
        if (source == ModelProvider.CodexNative)
        {
            _ = ModelCatalog.ToCliArgument(modelId);
            return _codex;
        }
        if (request.ModelProvider is nameof(ModelProvider.ClaudeNative) or nameof(ModelProvider.CodexNative))
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "原生模型来源无效。");
        return _magpie;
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
        var magpie = Fetch(ModelProvider.Magpie, async ct =>
            (await _magpie.ListModelsAsync(ct)).Select(id =>
                new ModelEntry(id, ModelProvider.Magpie, ModelAvailability.Verified, id, "Magpie API"))
                .ToArray());
        var claude = Fetch(ModelProvider.ClaudeNative, ct => _claude.DiscoverModelsAsync(ct));
        var codex = Fetch(ModelProvider.CodexNative, ct => _codex.DiscoverModelsAsync(ct));
        await Task.WhenAll(magpie, claude, codex);
        return (await magpie).Concat(await claude).Concat(await codex)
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
                "没有可用模型：Magpie 未连接，Claude 与 Codex 原生 CLI 未登录或未安装。");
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
            throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, "模型请求超时（120 秒）。");
        }
        catch (DomainRuleException ex) when (CanFallback(request.ModelId, ex) && !timeout.IsCancellationRequested)
        {
            if (!await _claude.IsLoggedInAsync(timeout.Token)) throw;
            try
            {
                return await _claude.CompleteWithUsageAsync(
                    request with { ModelId = "claude/sonnet-5.5", ModelProvider = nameof(ModelProvider.ClaudeNative) }, timeout.Token);
            }
            catch (DomainRuleException claudeError) when (IsClaudeQuota(claudeError))
            {
                throw new DomainRuleException(DomainErrorCode.MODEL_FAILED,
                    "Codex 与 Claude 原生订阅额度均已用完，请等待额度恢复或改选 Magpie 模型。");
            }
        }
    }

    public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
        MagpieCompletionRequest request,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(120));
        var model = request.ModelId;
        var route = Route(request);
        var fallbackUsed = false;
        while (true)
        {
            bool emitted = false;
            bool fallBackNow = false;
            await using (var reader = route.StreamAsync(request with { ModelId = model }, timeout.Token)
                .GetAsyncEnumerator(timeout.Token))
            {
                while (true)
                {
                    bool next;
                    try { next = await reader.MoveNextAsync(); }
                    catch (DomainRuleException ex) when (
                        ex.Code == DomainErrorCode.REQUEST_CANCELLED &&
                        timeout.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
                    {
                        throw new DomainRuleException(DomainErrorCode.MODEL_FAILED, "模型请求超时（120 秒）。");
                    }
                    catch (DomainRuleException ex) when (!emitted && !fallbackUsed &&
                        CanFallback(model, ex) && !timeout.IsCancellationRequested)
                    {
                        if (!await _claude.IsLoggedInAsync(timeout.Token)) throw;
                        fallBackNow = true;
                        break;
                    }
                    catch (DomainRuleException ex) when (fallbackUsed && IsClaudeQuota(ex))
                    {
                        throw new DomainRuleException(DomainErrorCode.MODEL_FAILED,
                            "Codex 与 Claude 原生订阅额度均已用完，请等待额度恢复或改选 Magpie 模型。");
                    }
                    if (!next) break;
                    var chunk = reader.Current;
                    if (!string.IsNullOrEmpty(chunk.Delta)) emitted = true;
                    yield return chunk;
                }
            }
            if (!fallBackNow) yield break;
            fallbackUsed = true;
            route = _claude;
            model = "claude/sonnet-5.5";
        }
    }

    private static bool CanFallback(string modelId, DomainRuleException exception)
    {
        if (exception.Code != DomainErrorCode.MODEL_FAILED) return false;
        if (ModelCatalog.ProviderFor(modelId) != ModelProvider.CodexNative) return false;
        var reason = exception.PublicReason;
        return reason.Contains("额度已用完", StringComparison.Ordinal) ||
               reason.Contains("HTTP 429", StringComparison.OrdinalIgnoreCase) ||
               reason.Contains("usage limit", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsClaudeQuota(DomainRuleException ex) =>
        ex.Code == DomainErrorCode.MODEL_FAILED &&
        ex.PublicReason.Contains("Claude 原生订阅额度已用完", StringComparison.Ordinal);

    public void Dispose()
    {
        _codex.Dispose();
        (_magpie as IDisposable)?.Dispose();
    }
}
