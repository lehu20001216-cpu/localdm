using System.IO;
using System.Text.RegularExpressions;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0114（S2-19）：平板并发压测不得在 CI 环境下用无条件的 100ms 墙钟延迟断言导致偶发误红，
// 同时必须保留零失败（Assert.Empty(failures)）与 Bulkhead 并发上限校验。
public sealed class Req0114StressTestLatencyGuardTests
{
    private static string FindRepoRoot([System.Runtime.CompilerServices.CallerFilePath] string sourceFile = "")
    {
        var dir = new DirectoryInfo(Path.GetDirectoryName(sourceFile)!);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx")))
        {
            dir = dir.Parent;
        }
        return dir?.FullName ?? throw new DirectoryNotFoundException("找不到仓库根目录 LocalDm.slnx");
    }

    [Fact]
    public void REQ0114_StressTest_DoesNotHardcodeUnconditional100msWallClockAsserts()
    {
        var root = FindRepoRoot();
        var filePath = Path.Combine(root, "tests", "LocalDm.Core.Tests", "TabletConcurrencyStressTests.cs");
        var source = File.ReadAllText(filePath);

        // 核心非脆弱断言必须仍在
        Assert.Contains("Assert.Empty(failures);", source, StringComparison.Ordinal);
        Assert.Contains("scaler.MaxObservedConcurrency <= expectedBulkheadLimit", source, StringComparison.Ordinal);

        // 检查是否存在无条件的 pingP99 < 100.0 或 uiP99 < 100.0 断言
        var lines = source.Split('\n');
        var unconditional100ms = new List<string>();
        for (var i = 0; i < lines.Length; i++)
        {
            var line = lines[i];
            if (Regex.IsMatch(line, @"Assert\.True\s*\(\s*(pingP99|uiP99)\s*<\s*100(\.0)?\s*,"))
            {
                // 向上 8 行内必须存在 CI 环境判断分支，否则视为无条件硬编码墙钟断言
                var contextStart = Math.Max(0, i - 8);
                var context = string.Join('\n', lines[contextStart..(i + 1)]);
                if (!Regex.IsMatch(context, @"\b(isCi|CI|IsContinuousIntegration)\b", RegexOptions.IgnoreCase))
                {
                    unconditional100ms.Add($"L{i + 1}: {line.Trim()}");
                }
            }
        }

        Assert.True(
            unconditional100ms.Count == 0,
            $"TabletConcurrencyStressTests.cs 仍包含无条件的 100ms 墙钟延迟断言：\n{string.Join('\n', unconditional100ms)}");
    }
}
