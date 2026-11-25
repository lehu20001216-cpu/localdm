using System;
using System.Collections.Generic;
using System.Linq;
using Xunit;

namespace LocalDm.UiTests;

public sealed class ContinuationFullGateTests
{
    // 这里只测试验收证据拒绝逻辑，不在运行中的测试项目内伪造本轮门禁已通过。
    internal sealed record Gate(string Name, string Sha, string Command, int? ExitCode,
        int? TestCount = null, int? Failures = null, int? Skipped = null);

    internal static readonly IReadOnlyDictionary<string, string> Commands = new Dictionary<string, string>
    {
        ["build"] = "dotnet build LocalDm.slnx --nologo -v q",
        ["core-tests"] = "dotnet test tests/LocalDm.Tests --no-build",
        ["ui-tests"] = "dotnet test tests/LocalDm.UiTests --no-build",
        ["analyze"] = "pwsh -NoProfile -File apps/tablet/tool/flutter.ps1 analyze",
        ["tablet-tests"] = "pwsh -NoProfile -File apps/tablet/tool/flutter.ps1 test",
        ["web-build"] = "pwsh -NoProfile -File apps/tablet/tool/flutter.ps1 build web --base-href=/app/",
        ["scope"] = "scripts/test-pc-ui-scope.ps1",
        ["wpf-physical"] = "I10_Host_1280x720At200PercentKeeps140DipVisibleChatScrollAndEssentialActions",
        ["web-restart"] = "python tool/run_offline_persistence.py web",
        ["native-restart"] = "python tool/run_offline_persistence.py android --android-serial emulator-5554 --disposable-emulator",
    };

    internal static bool Validate(string candidate, IEnumerable<Gate> records)
    {
        if (candidate.Length != 40 || candidate.Any(c => !Uri.IsHexDigit(c))) return false;
        var groups = records.GroupBy(r => r.Name).ToDictionary(g => g.Key, g => g.ToArray());
        if (groups.Count != Commands.Count) return false;
        foreach (var (name, command) in Commands)
        {
            if (!groups.TryGetValue(name, out var entries) || entries.Length != 1) return false;
            var gate = entries[0];
            var commandMatches = name == "native-restart"
                ? System.Text.RegularExpressions.Regex.IsMatch(gate.Command, @"^python tool/run_offline_persistence\.py android --android-serial emulator-[0-9]+ --disposable-emulator$")
                : gate.Command == command;
            if (gate.Sha != candidate || !commandMatches || gate.ExitCode != 0) return false;
            if (name is "core-tests" or "ui-tests" or "tablet-tests")
            {
                if (gate.TestCount is not > 0 || gate.Failures != 0 || gate.Skipped != 0) return false;
            }
        }
        return true;
    }

    [Fact]
    public void I17_FullGateRunnerRejectsMissingFailedFilteredOrStaleGateAndPlatformEvidence()
    {
        var sha = new string('a', 40);
        var all = Commands.Select(pair => new Gate(pair.Key, sha, pair.Value, 0,
            TestCount: 1, Failures: 0, Skipped: 0)).ToArray();
        Assert.True(Validate(sha, all));
        Assert.False(Validate(sha, all.Skip(1)));
        Assert.False(Validate(sha, all.Where(g => g.Name != "web-restart")));
        Assert.False(Validate(sha, all.Where(g => g.Name != "native-restart")));
        Assert.False(Validate(sha, all.Select(g => g.Name == "ui-tests" ? g with { Sha = new string('b', 40) } : g)));
        Assert.False(Validate(sha, all.Select(g => g.Name == "build" ? g with { ExitCode = null } : g)));
        Assert.False(Validate(sha, all.Select(g => g.Name == "build" ? g with { ExitCode = 1 } : g)));
        Assert.False(Validate(sha, all.Select(g => g.Name == "ui-tests" ? g with { Command = g.Command + " --filter I10" } : g)));
        Assert.False(Validate(sha, all.Select(g => g.Name == "tablet-tests" ? g with { Skipped = 1 } : g)));
        Assert.False(Validate(sha, all.Select(g => g.Name == "core-tests" ? g with { TestCount = 0 } : g)));
    }
}
