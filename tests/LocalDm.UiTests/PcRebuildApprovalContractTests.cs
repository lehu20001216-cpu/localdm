using Xunit;
using static LocalDm.UiTests.PcRebuildBaselineContractTests;

namespace LocalDm.UiTests;

public sealed class PcRebuildApprovalContractTests
{
    [Fact]
    public void I02_ProductionIntegrationRequiresExplicitApprovalOfExactPrototypeHead()
    {
        // 当前为原型审批之前：不存在已批准的生产版本，不允许生产代码变化。
        // 后续获批阶段必须建立精确原型 SHA 的审批证据，不能直接移除本保护。
        Assert.Empty(Git("diff", "--name-only", AcceptedBaseline, "HEAD", "--", "src", "apps/tablet", "tools", "scripts/check.ps1", "scripts/dev-deploy.ps1", "scripts/Publish.ps1").Trim());
    }
}
