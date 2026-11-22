using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CodexCliInvocationTests
{
    [Fact]
    public async Task I008_CodexLargePromptUsesStdinAndSafeWindowsCommand()
    {
        var r=new FakeCliRunner();
        r.Enqueue(CliFixtures.CodexResult(),new CliProcessEvent(StdoutLine:"{\"type\":\"turn.completed\"}"),CliFixtures.Exit());
        var large=new string('甲',65000);
        await new CodexCliGateway(r,CliFixtures.Resolver).CompleteAsync(CliFixtures.Request("codex-cli/o3",large),CancellationToken.None);
        var spec=Assert.Single(r.Requests);
        Assert.Equal("-",spec.Arguments[^1]);
        Assert.Contains(large,spec.StandardInput!);
        Assert.True(string.Join(" ",spec.Arguments).Length<2048);
    }
}
