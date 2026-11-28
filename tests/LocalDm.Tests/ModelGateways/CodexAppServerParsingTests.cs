using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CodexAppServerParsingTests
{
    [Fact]
    public void Parses_delta_usage_and_completion_notifications()
    {
        using var deltaDoc = JsonDocument.Parse("{\"method\":\"item/agentMessage/delta\",\"params\":{\"delta\":\"你好\"}}");
        var deltaStep = CodexAppServerClient.ParseTurnMessage(deltaDoc.RootElement, 1, emittedAnyDelta: false);
        Assert.Equal("你好", deltaStep.Delta);

        using var usageDoc = JsonDocument.Parse("{\"method\":\"thread/tokenUsage/updated\",\"params\":{\"tokenUsage\":{\"last\":{\"inputTokens\":100,\"outputTokens\":20,\"cachedInputTokens\":80}}}}");
        var usageStep = CodexAppServerClient.ParseTurnMessage(usageDoc.RootElement, 1, emittedAnyDelta: true);
        Assert.NotNull(usageStep.Usage);
        Assert.Equal(100, usageStep.Usage!.PromptTokens);
        Assert.Equal(20, usageStep.Usage.CompletionTokens);
        Assert.Equal(80, usageStep.Usage.CacheHitTokens);

        using var doneDoc = JsonDocument.Parse("{\"method\":\"turn/completed\",\"params\":{\"turn\":{\"id\":\"t1\",\"status\":\"completed\"}}}");
        var doneStep = CodexAppServerClient.ParseTurnMessage(doneDoc.RootElement, 1, emittedAnyDelta: true);
        Assert.True(doneStep.Completed);
    }

    [Fact]
    public void Rejects_unauthorized_tool_items_and_triggers_fallback_before_first_delta()
    {
        using var toolDoc = JsonDocument.Parse("{\"method\":\"item/started\",\"params\":{\"item\":{\"id\":\"x\",\"type\":\"commandExecution\"}}}");
        var toolStep = CodexAppServerClient.ParseTurnMessage(toolDoc.RootElement, 1, emittedAnyDelta: false);
        Assert.NotNull(toolStep.DomainError);
        Assert.True(toolStep.KillProcess);

        using var failBeforeDelta = JsonDocument.Parse("{\"method\":\"turn/completed\",\"params\":{\"turn\":{\"status\":\"failed\",\"error\":{\"message\":\"boom\"}}}}");
        var fbStep = CodexAppServerClient.ParseTurnMessage(failBeforeDelta.RootElement, 1, emittedAnyDelta: false);
        Assert.NotNull(fbStep.FallbackError);

        using var quotaAfterDelta = JsonDocument.Parse("{\"method\":\"turn/completed\",\"params\":{\"turn\":{\"status\":\"failed\",\"error\":{\"message\":\"rate limit exceeded\"}}}}");
        var qStep = CodexAppServerClient.ParseTurnMessage(quotaAfterDelta.RootElement, 1, emittedAnyDelta: true);
        Assert.Contains("额度已用完", qStep.DomainError);
    }
}
