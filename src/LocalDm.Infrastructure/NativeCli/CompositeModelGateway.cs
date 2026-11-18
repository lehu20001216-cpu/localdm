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
public sealed class CompositeModelGateway : IMagpieGateway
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

    /// <summary>供设置页更新 loopback URI 和 caller key，保留原始 MagpieGateway。</summary>
    public MagpieGateway? Magpie => _magpie as MagpieGateway;

    private IMagpieGateway Route(string modelId)
    {
        if (string.IsNullOrWhiteSpace(modelId))
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "必须选择模型 ID。");
        if (modelId.StartsWith("claude-cli/", StringComparison.Ordinal)) return _claude;
        if (modelId.StartsWith("codex-cli/", StringComparison.Ordinal)) return _codex;
        return _magpie;
    }

    public async Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken)
    {
        async Task<IReadOnlyList<string>> TryListAsync(IMagpieGateway gateway)
        {
            try { return await gateway.ListModelsAsync(cancellationToken); }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
            catch (Exception) { return []; }
        }
        var tasks = new[]
        {
            TryListAsync(_magpie), TryListAsync(_claude), TryListAsync(_codex)
        };
        await Task.WhenAll(tasks);
        var result = tasks.SelectMany(t => t.Result).Distinct(StringComparer.Ordinal)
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
        var route = Route(request.ModelId);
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
                    request with { ModelId = "claude-cli/sonnet" }, timeout.Token);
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
        var route = Route(model);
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
            model = "claude-cli/sonnet";
        }
    }

    private static bool CanFallback(string modelId, DomainRuleException exception)
    {
        if (exception.Code != DomainErrorCode.MODEL_FAILED) return false;
        if (!(modelId.StartsWith("codex-cli/", StringComparison.Ordinal) ||
              modelId.StartsWith("codex/", StringComparison.Ordinal))) return false;
        var reason = exception.PublicReason;
        return reason.Contains("额度已用完", StringComparison.Ordinal) ||
               reason.Contains("HTTP 429", StringComparison.OrdinalIgnoreCase) ||
               reason.Contains("usage limit", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsClaudeQuota(DomainRuleException ex) =>
        ex.Code == DomainErrorCode.MODEL_FAILED &&
        ex.PublicReason.Contains("Claude 原生订阅额度已用完", StringComparison.Ordinal);
}
