using System;
using Xunit;
using static LocalDm.UiTests.PcRebuildBaselineContractTests;

namespace LocalDm.UiTests;

public sealed class PcRebuildScopeContractTests
{
    [Fact]
    public void I04_OnlyApprovedPathsChangeAndProtectedBusinessAndDataContractsRemainIntact()
    {
        var diff = Git("diff", "--name-status", "--no-renames", AcceptedBaseline, PcRebuildApprovalContractTests.ApprovedPrototypeHead);
        foreach (var line in diff.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var fields = line.TrimEnd('\r').Split('\t');
            Assert.Equal(2, fields.Length);
            var path = fields[1];
            Assert.DoesNotMatch(@"(?i)(^|/)(stories|\.appdata|\.local)(/|$)", path);
            Assert.Matches(@"^(apps/pc-ui/|tests/LocalDm\.UiTests/PcRebuild[^/]+\.cs$|scripts/test-pc-ui-scope\.ps1$)", path);
            if (path.StartsWith("tests/", StringComparison.Ordinal)) Assert.Equal("A", fields[0]);
            Assert.DoesNotMatch(@"(^|/)(node_modules|dist|playwright-report|test-results|coverage)(/|$)", path);
        }
        var productionDiff = Git("diff", "--name-status", "--no-renames",
            PcRebuildApprovalContractTests.ApprovedPrototypeHead, "HEAD");
        foreach (var line in productionDiff.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var fields = line.TrimEnd('\r').Split('\t');
            Assert.Equal(2, fields.Length);
            var path = fields[1];
            Assert.DoesNotMatch(@"(?i)(^|/)(stories|\.appdata|\.local)(/|$)", path);
            Assert.Matches(@"^(apps/pc-ui/|src/LocalDm\.App/|src/LocalDm\.Infrastructure/(Voice/|NativeCli/|LocalDm\.Infrastructure\.csproj$|packages\.lock\.json$)|src/LocalDm\.Core/(Ports/(ExternalPorts|IDictationService)\.cs$|Hosting/(HostDirector|StreamingSentenceSplitter)\.cs$|LocalDm\.Core\.csproj$|packages\.lock\.json$)|tests/|Directory\.Packages\.props$|scripts/(check|dev-deploy|Publish|test-pc-ui-scope)\.ps1$)", path);
            Assert.DoesNotMatch(@"(^|/)(node_modules|dist|playwright-report|test-results|coverage)(/|$)", path);
            if (path.StartsWith("tests/", StringComparison.Ordinal)) Assert.NotEqual("D", fields[0]);
        }
    }
}
