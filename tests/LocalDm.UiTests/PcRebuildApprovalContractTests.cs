using System;
using System.Text.Json;
using Xunit;
using static LocalDm.UiTests.PcRebuildBaselineContractTests;

namespace LocalDm.UiTests;

public sealed class PcRebuildApprovalContractTests
{
    internal const string ApprovedPrototypeHead = "03189ee2e6a1f460c5ab61061a946f125dab3fae";

    [Fact]
    public void I02_ProductionIntegrationRequiresExplicitApprovalOfExactPrototypeHead()
    {
        // 原型阶段的原始隔离断言仍然针对准确获批版本执行。
        Assert.Empty(Git("diff", "--name-only", AcceptedBaseline, ApprovedPrototypeHead, "--", "src", "apps/tablet", "tools", "scripts/check.ps1", "scripts/dev-deploy.ps1", "scripts/Publish.ps1").Trim());
        Assert.Equal(ApprovedPrototypeHead, Git("merge-base", ApprovedPrototypeHead, "HEAD").Trim());
        using var evidence = JsonDocument.Parse(ModernSource.Read("apps/pc-ui/production-approval.json"));
        Assert.Equal(ApprovedPrototypeHead, evidence.RootElement.GetProperty("prototypeHead").GetString());
        Assert.Equal("req-20261125-162534-011", evidence.RootElement.GetProperty("requestId").GetString());
        Assert.True(evidence.RootElement.GetProperty("approved").GetBoolean());
    }
}
