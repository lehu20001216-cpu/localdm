using System;
using Xunit;
using static LocalDm.UiTests.PcRebuildBaselineContractTests;

namespace LocalDm.UiTests;

public sealed class PcRebuildScopeContractTests
{
    private const string MergedIntoMainPoint = "1751f3a32c8fa1f793bcb938d83627d59c61c284";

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
        // 放映厅生产阶段到合并点为止仍按批准路径检查；合并点之后（用户 11-28 同意合入）不再限制路径
        var productionDiff = Git("diff", "--name-status", "--no-renames",
            PcRebuildApprovalContractTests.ApprovedPrototypeHead, MergedIntoMainPoint);
        foreach (var line in productionDiff.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var fields = line.TrimEnd('\r').Split('\t');
            Assert.Equal(2, fields.Length);
            var path = fields[1];
            Assert.DoesNotMatch(@"(?i)(^|/)(stories|\.appdata|\.local)(/|$)", path);
            Assert.Matches(@"^(apps/pc-ui/|src/LocalDm\.App/|src/LocalDm\.Infrastructure/(Voice/|NativeCli/|LocalDm\.Infrastructure\.csproj$|packages\.lock\.json$)|src/LocalDm\.Core/(Ports/(ExternalPorts|IDictationService)\.cs$|Hosting/(HostDirector|StreamingSentenceSplitter)\.cs$|LocalDm\.Core\.csproj$|packages\.lock\.json$)|tests/|Directory\.Packages\.props$|scripts/(check|dev-deploy|Publish|test-pc-ui-scope|pc-ui-visual|ui-shot)\.ps1$|scripts/visual/|packaging/windows/THIRD-PARTY-NOTICES\.txt$)", path);
            Assert.DoesNotMatch(@"(^|/)(node_modules|dist|playwright-report|test-results|coverage)(/|$)", path);
            if (path.StartsWith("tests/", StringComparison.Ordinal)) Assert.NotEqual("D", fields[0]);
        }
        // 合并点之后不再限制路径，只守着三条：不碰剧本/数据目录、不碰构建产物、不删测试。
        // 开启改名识别（-M）：纯改名出 `R<相似度> 旧路径 新路径` 三列，文件本身还在，
        // 不该被当成「删测试」（2026-11-30 TabletBlazorSpikeTests 改名为 TabletShellTests 就被误报过）。
        var laterDiff = Git("diff", "--name-status", "-M", MergedIntoMainPoint, "HEAD");
        foreach (var line in laterDiff.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var fields = line.TrimEnd('\r').Split('\t');
            var renamed = fields.Length == 3 && fields[0].StartsWith("R", StringComparison.Ordinal);
            Assert.True(fields.Length == 2 || renamed, $"看不懂的改动行：{line}");
            var status = fields[0];
            var path = renamed ? fields[2] : fields[1];
            Assert.DoesNotMatch(@"(?i)(^|/)(stories|\.appdata|\.local)(/|$)", path);
            Assert.DoesNotMatch(@"(^|/)(node_modules|dist|playwright-report|test-results|coverage)(/|$)", path);
            // 历史审计文档（.md）清理不属于「删测试」，所有测试代码与项目文件仍严禁删除。
            if (path.StartsWith("tests/", StringComparison.Ordinal)
                && !path.EndsWith(".md", StringComparison.OrdinalIgnoreCase)) Assert.NotEqual("D", status);
        }
    }
}
