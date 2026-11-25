using LocalDm.Infrastructure.NativeCli;
using LocalDm.Core.Domain;

namespace LocalDm.Tests.ModelGateways;

public sealed class ModelMigrationContractTests
{
    [Fact]
    public async Task ModelMigration_RemovesProductionMagpieTransportConfigurationDiscoveryAndDependencyInjection()
    {
        Assert.Null(typeof(CompositeModelGateway).Assembly.GetType("LocalDm.Infrastructure.Magpie.MagpieGateway"));
        Assert.Null(typeof(LocalDm.App.AppComposition).GetProperty("Magpie"));
        Assert.Null(typeof(LocalDm.App.ViewModels.SetupViewModel).GetProperty("MagpieBaseUri"));
        var gateway = CompositeModelGateway.CreateDefault();
        var error = await Assert.ThrowsAsync<DomainRuleException>(() => gateway.CompleteAsync(
            CliFixtures.Request("claude/sonnet-5.5") with { ModelProvider = "Magpie" }, CancellationToken.None));
        Assert.Equal(DomainErrorCode.INVALID_INPUT, error.Code);
        Assert.Contains("重新选择", error.PublicReason);
    }
}
