using LocalDm.Core.Domain;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class NativeCliModelIdTests
{
    [Theory]
    [InlineData("claude/sonnet-5.5", "claude-sonnet-5-5")]
    [InlineData("claude/opus-5.5", "claude-opus-5-5")]
    [InlineData("claude/sonnet", "claude-sonnet-5-5")]
    [InlineData("claude-cli/opus", "claude-opus-5-5")]
    [InlineData("codex/gpt-6.2-sol", "gpt-6.2-sol")]
    [InlineData("codex-cli/gpt-6.1-sol", "gpt-6.1-sol")]
    [InlineData("codex/gpt-6-luna", "gpt-6-luna")]
    public void I009_NativeCliUsesExactOfficialModelArgumentsAndRejectsInvalidIds(
        string id, string expected)
    {
        Assert.Equal(expected, ModelCatalog.ToCliArgument(id));
    }

    [Theory]
    [InlineData("codex/")]
    [InlineData("claude/")]
    [InlineData("claude/sonnet;whoami")]
    [InlineData("codex/../../secret")]
    [InlineData("claude/claude/opus")]
    public void InvalidCliIdIsRejected(string id)
    {
        Assert.Throws<DomainRuleException>(() => ModelCatalog.ToCliArgument(id));
    }

    [Theory]
    [InlineData("claude/sonnet-5.5", "claude-sonnet-5-5")]
    [InlineData("claude/opus-5.5", "claude-opus-5-5")]
    [InlineData("codex/gpt-6.2-sol", "gpt-6.2-sol")]
    [InlineData("codex/gpt-6.1-sol", "gpt-6.1-sol")]
    [InlineData("codex/gpt-6-luna", "gpt-6-luna")]
    public async Task I009_RealCliInvocationUsesMappedArguments(string model, string expected)
    {
        var runner = new FakeCliRunner();
        if (model.StartsWith("claude/", StringComparison.Ordinal))
        {
            runner.Enqueue(CliFixtures.ClaudeResult(), CliFixtures.Exit());
            await new ClaudeCliGateway(runner, CliFixtures.Resolver)
                .CompleteAsync(CliFixtures.Request(model), CancellationToken.None);
        }
        else
        {
            runner.Enqueue(CliFixtures.CodexResult(),
                new CliProcessEvent(StdoutLine: "{\\"type\\":\\"turn.completed\\"}"),
                CliFixtures.Exit());
            await new CodexCliGateway(runner, CliFixtures.Resolver)
                .CompleteAsync(CliFixtures.Request(model), CancellationToken.None);
        }
        var invocation = Assert.Single(runner.Requests);
        Assert.Contains(expected, invocation.Arguments);
        Assert.DoesNotContain(model, invocation.Arguments);
    }

    [Fact]
    public void I008_CanonicalAndLegacyPrefixesRouteWithSafeSettingsMigration()
    {
        Assert.Equal("codex/gpt-6-luna", ModelCatalog.Canonicalize("codex-cli/gpt-6-luna"));
        Assert.Equal("claude/sonnet-5.5", ModelCatalog.Canonicalize("claude-cli/sonnet"));
        Assert.Equal("magpie/example", ModelCatalog.Canonicalize("magpie/example"));
    }
}
