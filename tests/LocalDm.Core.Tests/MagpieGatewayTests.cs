using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Tests.ModelGateways;

namespace LocalDm.Tests;

// T015：旧 HTTP 专属断言迁移到原生 CLI 契约，保留通用错误、用量和取消测试。
public sealed class MagpieGatewayTests
{
    private static CodexCliGateway Codex(FakeCliRunner runner) => new(runner, CliFixtures.Resolver);
    private static MagpieCompletionRequest Request() => CliFixtures.Request("codex/gpt-6.2-sol");
    private static CliProcessEvent Done() => new(StdoutLine: """{"type":"turn.completed"}""");

    [Fact]
    public async Task Lists_model_ids_from_authenticated_cli()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(CliFixtures.CodexAuth(), CliFixtures.Exit());
        var models = await Codex(runner).ListModelsAsync(CancellationToken.None);
        Assert.Equal(ModelCatalog.CodexModels, models);
        Assert.Single(runner.Requests);
    }

    [Fact]
    public async Task Authentication_failure_is_reported()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(new CliProcessEvent(StdoutLine: "not logged in"), CliFixtures.Exit(1));
        var error = await Assert.ThrowsAsync<DomainRuleException>(() => Codex(runner).ListModelsAsync(CancellationToken.None));
        Assert.Equal(DomainErrorCode.MODEL_FAILED, error.Code);
    }

    [Fact]
    public async Task Unknown_model_returns_public_failure_not_silent_success()
    {
        var runner = new FakeCliRunner();
        var error = await Assert.ThrowsAsync<DomainRuleException>(() => Codex(runner).CompleteAsync(Request() with { ModelId = "codex/invalid" }, CancellationToken.None));
        Assert.Equal(DomainErrorCode.INVALID_INPUT, error.Code);
        Assert.Empty(runner.Requests);
    }

    [Fact]
    public async Task Empty_content_is_rejected_not_spoken()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(CliFixtures.CodexResult("   "), Done(), CliFixtures.Exit());
        var error = await Assert.ThrowsAsync<DomainRuleException>(() => Codex(runner).CompleteAsync(Request(), CancellationToken.None));
        Assert.Equal(DomainErrorCode.MODEL_FAILED, error.Code);
    }

    [Fact]
    public async Task Invalid_json_is_rejected()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(new CliProcessEvent(StdoutLine: "{invalid"), CliFixtures.Exit());
        var error = await Assert.ThrowsAsync<DomainRuleException>(() => Codex(runner).CompleteAsync(Request(), CancellationToken.None));
        Assert.Equal(DomainErrorCode.MODEL_FAILED, error.Code);
    }

    [Fact]
    public void Non_loopback_legacy_uri_is_refused_and_transport_is_retired()
    {
        Assert.Throws<DomainRuleException>(() => (ToolSettings.Default with { MagpieBaseUri = new Uri("http://example.com/") }).Validate());
        Assert.Null(typeof(CodexCliGateway).Assembly.GetType("LocalDm.Infrastructure.Magpie.MagpieGateway"));
    }

    [Fact]
    public async Task Cancellation_surfaces_as_cancelled_request()
    {
        var runner = new FakeCliRunner { Block = true };
        using var cts = new CancellationTokenSource();
        var task = Codex(runner).CompleteAsync(Request(), cts.Token);
        await cts.CancelAsync();
        var error = await Assert.ThrowsAsync<DomainRuleException>(() => task);
        Assert.Equal(DomainErrorCode.REQUEST_CANCELLED, error.Code);
        Assert.Equal(1, runner.Completed);
    }

    [Fact]
    public async Task Request_uses_cli_arguments_without_caller_key()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(CliFixtures.CodexResult("连接成功"), Done(), CliFixtures.Exit());
        Assert.Equal("连接成功", await Codex(runner).CompleteAsync(Request(), CancellationToken.None));
        var invocation = Assert.Single(runner.Requests);
        Assert.Contains("gpt-6.2-sol", invocation.Arguments);
        Assert.DoesNotContain("Bearer", string.Join(" ", invocation.Arguments), StringComparison.Ordinal);
        Assert.DoesNotContain("caller", string.Join(" ", invocation.Arguments), StringComparison.OrdinalIgnoreCase);
        Assert.Null(invocation.EnvironmentOverrides!["OPENAI_API_KEY"]);
    }

    [Fact]
    public async Task Usage_is_parsed_from_the_completion_payload()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(CliFixtures.CodexResult("好"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed","usage":{"input_tokens":1234,"output_tokens":56,"cached_input_tokens":1000}}"""), CliFixtures.Exit());
        var completion = await Codex(runner).CompleteWithUsageAsync(Request(), CancellationToken.None);
        Assert.Equal("好", completion.Content);
        Assert.NotNull(completion.Usage);
        Assert.Equal(1234, completion.Usage!.PromptTokens);
        Assert.Equal(56, completion.Usage.CompletionTokens);
        Assert.Equal(1000, completion.Usage.CacheHitTokens);
    }

    [Fact]
    public async Task Stream_eof_without_done_and_failed_turn_are_rejected()
    {
        foreach (var terminal in new[] { CliFixtures.Exit(), new CliProcessEvent(StdoutLine: """{"type":"turn.failed","error":{"message":"length limit"}}""") })
        {
            var runner = new FakeCliRunner();
            runner.Enqueue(CliFixtures.CodexResult("半句"), terminal);
            await Assert.ThrowsAsync<DomainRuleException>(async () =>
            {
                await foreach (var _ in Codex(runner).StreamAsync(Request(), CancellationToken.None)) { }
            });
        }
    }

    [Fact]
    public async Task Missing_usage_is_not_an_error()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(CliFixtures.CodexResult("好"), Done(), CliFixtures.Exit());
        var completion = await Codex(runner).CompleteWithUsageAsync(Request(), CancellationToken.None);
        Assert.Equal("好", completion.Content);
        Assert.Null(completion.Usage);
    }

    [Fact]
    public async Task Complete_async_keeps_returning_only_the_text()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(CliFixtures.CodexResult("连接成功"), new CliProcessEvent(StdoutLine: """{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":2}}"""), CliFixtures.Exit());
        Assert.Equal("连接成功", await Codex(runner).CompleteAsync(Request(), CancellationToken.None));
    }
}
