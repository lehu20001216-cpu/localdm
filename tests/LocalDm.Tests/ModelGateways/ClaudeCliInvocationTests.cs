using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class ClaudeCliInvocationTests
{
    [Fact]
    public async Task I007_ClaudeLargeSystemUsesPromptFileAndSafeArguments()
    {
        var r=new FakeCliRunner();
        r.Enqueue(CliFixtures.ClaudeResult(),CliFixtures.Exit());
        var large=new string('甲',65000);
        var request=CliFixtures.Request() with { Messages=[new MagpieMessage{Role="system",Content=large},new MagpieMessage{Role="user",Content="测试"}] };
        await new ClaudeCliGateway(r,CliFixtures.Resolver).CompleteAsync(request,CancellationToken.None);
        var spec=Assert.Single(r.Requests);
        Assert.Contains("--system-prompt-file",spec.Arguments);
        Assert.DoesNotContain("--bare",spec.Arguments);
        Assert.True(string.Join(" ",spec.Arguments).Length<2048);
        Assert.DoesNotContain(large,spec.StandardInput??"");
        Assert.DoesNotContain("--effort", spec.Arguments);
    }

    [Fact]
    public async Task LowReasoningEffortPassesClaudeEffortFlag()
    {
        var r = new FakeCliRunner();
        r.Enqueue(CliFixtures.ClaudeResult(), CliFixtures.Exit());
        var req = CliFixtures.Request() with { ReasoningEffort = ModelReasoningEffort.Low };
        await new ClaudeCliGateway(r, CliFixtures.Resolver).CompleteAsync(req, CancellationToken.None);
        var spec = Assert.Single(r.Requests);
        Assert.Contains("--effort", spec.Arguments);
        Assert.Contains("low", spec.Arguments);
    }
}
