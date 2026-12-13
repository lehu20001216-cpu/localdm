using System.IO;
using System.Text.RegularExpressions;

namespace LocalDm.Tests;

/// <summary>
/// 仓库治理与工程红线守卫：把原本靠文字约定（CLAUDE.md / CODING_STANDARDS.md / LESSONS.md / 并发检查表）维持的约束转为可执行的自动检查。
/// </summary>
public sealed partial class RepoGovernanceContractTests
{
    private static string FindRepoRoot([System.Runtime.CompilerServices.CallerFilePath] string sourceFile = "")
    {
        var dir = new FileInfo(sourceFile).Directory;
        while (dir is not null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx")))
            {
                return dir.FullName;
            }
            dir = dir.Parent;
        }
        throw new InvalidOperationException("找不到仓库根目录 LocalDm.slnx");
    }

    [Fact]
    public void No_skipped_tests_outside_explicit_allowlist()
    {
        var root = FindRepoRoot();
        var violations = new List<string>();

        foreach (var file in Directory.EnumerateFiles(Path.Combine(root, "tests"), "*.cs", SearchOption.AllDirectories))
        {
            if (file.Replace('\\', '/').Contains("/obj/") || file.Replace('\\', '/').Contains("/bin/"))
                continue;
            var name = Path.GetFileName(file);
            if (name == "EdgeTtsTests.cs" || name == "RepoGovernanceContractTests.cs")
                continue;

            var text = File.ReadAllText(file);
            if (CSharpSkipRegex().IsMatch(text))
            {
                violations.Add(Path.GetRelativePath(root, file));
            }
        }

        var rnTests = Path.Combine(root, "apps", "tablet-rn", "__tests__");
        if (Directory.Exists(rnTests))
        {
            foreach (var file in Directory.EnumerateFiles(rnTests, "*.*", SearchOption.AllDirectories)
                .Where(f => f.EndsWith(".ts", StringComparison.Ordinal) || f.EndsWith(".tsx", StringComparison.Ordinal)))
            {
                var text = File.ReadAllText(file);
                if (JsSkipRegex().IsMatch(text))
                {
                    violations.Add(Path.GetRelativePath(root, file));
                }
            }
        }

        Assert.Empty(violations);
    }

    [Fact]
    public void Source_contains_no_hardcoded_story_titles()
    {
        var root = FindRepoRoot();
        var forbiddenTitles = new[] { "孽岛疑云", "津门" };
        var violations = new List<string>();

        foreach (var file in Directory.EnumerateFiles(Path.Combine(root, "src"), "*.cs", SearchOption.AllDirectories))
        {
            var normalized = file.Replace('\\', '/');
            if (normalized.Contains("/obj/") || normalized.Contains("/bin/"))
                continue;

            var text = File.ReadAllText(file);
            foreach (var title in forbiddenTitles)
            {
                if (text.Contains(title, StringComparison.Ordinal))
                {
                    violations.Add($"{Path.GetRelativePath(root, file)} 包含 {title}");
                }
            }
        }

        Assert.Empty(violations);
    }

    [Fact]
    public void ClaimGate_locks_do_not_perform_blocking_io_or_commit()
    {
        var root = FindRepoRoot();
        var tabletDir = Path.Combine(root, "src", "LocalDm.Tablet");
        var forbiddenCalls = new[] { ".Commit(", "File.ReadAllBytes", "File.WriteAllBytes", "SHA256." };
        var violations = new List<string>();

        foreach (var file in Directory.EnumerateFiles(tabletDir, "*.cs", SearchOption.AllDirectories))
        {
            var normalized = file.Replace('\\', '/');
            if (normalized.Contains("/obj/") || normalized.Contains("/bin/"))
                continue;

            var text = File.ReadAllText(file);
            foreach (Match m in ClaimGateLockRegex().Matches(text))
            {
                var block = ExtractBraceBlock(text, m.Index + m.Length - 1);
                foreach (var call in forbiddenCalls)
                {
                    if (block.Contains(call, StringComparison.Ordinal))
                    {
                        violations.Add($"{Path.GetRelativePath(root, file)} @pos {m.Index}: lock(_claimGate) 内包含 {call}");
                    }
                }
            }
        }

        Assert.Empty(violations);
    }

    [Fact]
    public void Server_recording_lease_exceeds_client_whisper_timeout()
    {
        var root = FindRepoRoot();
        var serverSource = File.ReadAllText(Path.Combine(root, "src", "LocalDm.Tablet", "TabletRecordingGate.cs"));
        var clientSource = File.ReadAllText(Path.Combine(root, "apps", "tablet-rn", "src", "data", "api.ts"));

        var serverMatch = ServerLeaseSecondsRegex().Match(serverSource);
        var clientMatch = ClientWhisperTimeoutMsRegex().Match(clientSource);

        Assert.True(serverMatch.Success, "未找到 TabletRecordingGate.RecordingLease");
        Assert.True(clientMatch.Success, "未找到 api.ts /tablet/whisper timeoutMs");

        var serverMs = int.Parse(serverMatch.Groups[1].Value) * 1000;
        var clientMs = int.Parse(clientMatch.Groups[1].Value);
        Assert.True(serverMs > clientMs, $"服务端录音租期 ({serverMs}ms) 必须严格大于客户端上限 ({clientMs}ms)");
    }

    [Fact]
    public void Wpf_xaml_contains_no_icon_or_tag_trigger_antipatterns()
    {
        var root = FindRepoRoot();
        var appDir = Path.Combine(root, "src", "LocalDm.App");
        var violations = new List<string>();

        foreach (var file in Directory.EnumerateFiles(appDir, "*.xaml", SearchOption.AllDirectories))
        {
            var normalized = file.Replace('\\', '/');
            if (normalized.Contains("/obj/") || normalized.Contains("/bin/"))
                continue;

            var text = File.ReadAllText(file);
            if (text.Contains("FontFamily=\"Segoe MDL2 Assets\"", StringComparison.Ordinal))
                violations.Add($"{Path.GetRelativePath(root, file)}: 直接使用 FontFamily=\"Segoe MDL2 Assets\"，应改用 StaticResource Icon");
            if (TagBoolTriggerRegex().IsMatch(text))
                violations.Add($"{Path.GetRelativePath(root, file)}: <Trigger Property=\"Tag\" Value=\"True\"> 必须用 sys:Boolean");
        }

        Assert.Empty(violations);
    }

    [Fact]
    public void App_icon_uses_32bit_rgba_entries()
    {
        var root = FindRepoRoot();
        var icoPath = Path.Combine(root, "src", "LocalDm.App", "Assets", "app.ico");
        Assert.True(File.Exists(icoPath), "缺少 app.ico");

        var bytes = File.ReadAllBytes(icoPath);
        Assert.True(bytes.Length >= 6, "app.ico 头部不完整");
        var count = BitConverter.ToUInt16(bytes, 4);
        Assert.True(count > 0, "app.ico 未包含图标条目");

        for (var i = 0; i < count; i++)
        {
            var entryOffset = 6 + i * 16;
            Assert.True(bytes.Length >= entryOffset + 16);
            var bitCount = BitConverter.ToUInt16(bytes, entryOffset + 6);
            Assert.True(bitCount == 32, $"app.ico 条目 {i} 位深为 {bitCount}，WPF 要求 32 位 RGBA");
        }
    }

    [Fact]
    public void Python_scripts_contain_no_bell_control_character()
    {
        var root = FindRepoRoot();
        var violations = new List<string>();

        foreach (var file in Directory.EnumerateFiles(Path.Combine(root, "scripts"), "*.py", SearchOption.AllDirectories))
        {
            var text = File.ReadAllText(file);
            if (text.Contains('\a'))
            {
                violations.Add(Path.GetRelativePath(root, file));
            }
        }

        Assert.Empty(violations);
    }

    [Fact]
    public void AntiLeak_and_secret_tests_use_unsafe_relaxed_json_escaping()
    {
        var root = FindRepoRoot();
        var violations = new List<string>();

        foreach (var file in Directory.EnumerateFiles(Path.Combine(root, "tests"), "*Secret*Tests.cs", SearchOption.AllDirectories)
            .Concat(Directory.EnumerateFiles(Path.Combine(root, "tests"), "*Projection*Tests.cs", SearchOption.AllDirectories))
            .Concat(Directory.EnumerateFiles(Path.Combine(root, "tests"), "*Leak*Tests.cs", SearchOption.AllDirectories))
            .Distinct())
        {
            var normalized = file.Replace('\\', '/');
            if (normalized.Contains("/obj/") || normalized.Contains("/bin/"))
                continue;

            var text = File.ReadAllText(file);
            if (text.Contains("JsonSerializer.Serialize(", StringComparison.Ordinal) &&
                !text.Contains("UnsafeRelaxedJsonEscaping", StringComparison.Ordinal))
            {
                violations.Add($"{Path.GetRelativePath(root, file)}: 调用 JsonSerializer.Serialize 时必须使用 JavaScriptEncoder.UnsafeRelaxedJsonEscaping");
            }
        }

        Assert.Empty(violations);
    }

    private static string ExtractBraceBlock(string text, int openBraceIndex)
    {
        var depth = 0;
        for (var i = openBraceIndex; i < text.Length; i++)
        {
            if (text[i] == '{') depth++;
            else if (text[i] == '}')
            {
                depth--;
                if (depth == 0)
                {
                    return text[openBraceIndex..(i + 1)];
                }
            }
        }
        return text[openBraceIndex..];
    }

    [GeneratedRegex(@"\[(?:Fact|Theory)\s*\([^\]]*\bSkip\s*=", RegexOptions.Singleline)]
    private static partial Regex CSharpSkipRegex();

    [GeneratedRegex(@"\b(?:it|test|describe)\.skip\s*\(|\b(?:xit|xdescribe)\s*\(")]
    private static partial Regex JsSkipRegex();

    [GeneratedRegex(@"lock\s*\(\s*_claimGate\s*\)\s*\{")]
    private static partial Regex ClaimGateLockRegex();

    [GeneratedRegex(@"RecordingLease\s*=\s*TimeSpan\.FromSeconds\((\d+)\)")]
    private static partial Regex ServerLeaseSecondsRegex();

    [GeneratedRegex(@"'/tablet/whisper'\s*\?\s*(\d+)")]
    private static partial Regex ClientWhisperTimeoutMsRegex();

    [GeneratedRegex(@"<Trigger\b[^>]*Property=""Tag""[^>]*Value=""True""")]
    private static partial Regex TagBoolTriggerRegex();
}
