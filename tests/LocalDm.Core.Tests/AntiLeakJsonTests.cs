using System.IO;
using System.Text.Json;
using Xunit.Sdk;

namespace LocalDm.Tests;

/// <summary>
/// 防泄密序列化工具与仓库守卫扫描器的正向对照测试：
/// 证明工具本身保留中文原文、能稳定抓出中文泄密哨兵，且守卫规则能跨任意文件名拦截默认编码误用。
/// </summary>
public sealed class AntiLeakJsonTests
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
    public void Serialize_preserves_unescaped_chinese_and_catches_canary_leak()
    {
        var leakedPayload = new
        {
            Truth = SyntheticPackage.PublicTruth,
            Secret = "合成角色的秘密",
            Memo = "这是给模型看的备忘",
        };

        // 对照：默认 JsonSerializer.Serialize 会把中文转义成 \uXXXX，导致直接 DoesNotContain 假绿。
        var defaultEscaped = JsonSerializer.Serialize(leakedPayload);
        Assert.DoesNotContain("合成角色的秘密", defaultEscaped, StringComparison.Ordinal);

        // 统一防泄密工具必须保留中文原文，使泄漏哨兵无处遁形。
        var relaxed = AntiLeakJson.Serialize(leakedPayload);
        Assert.Contains(SyntheticPackage.PublicTruth, relaxed, StringComparison.Ordinal);
        Assert.Contains("合成角色的秘密", relaxed, StringComparison.Ordinal);
        Assert.Contains("这是给模型看的备忘", relaxed, StringComparison.Ordinal);

        var webRelaxed = AntiLeakJson.Serialize(leakedPayload, AntiLeakJson.WebOptions);
        Assert.Contains("合成角色的秘密", webRelaxed, StringComparison.Ordinal);

        Assert.Throws<DoesNotContainException>(() =>
            AntiLeakJson.AssertDoesNotContainSecrets(leakedPayload, ["合成角色的秘密"]));
    }

    [Fact]
    public void Serialize_rejects_custom_options_without_unsafe_relaxed_json_escaping()
    {
        var unsafeOptions = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

        Assert.Throws<InvalidOperationException>(() =>
            AntiLeakJson.Serialize(new { Text = "中文秘密" }, unsafeOptions));
    }

    [Fact]
    public void Guard_scanner_catches_default_serialization_in_arbitrarily_named_test_file()
    {
        const string badSource = """
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class ArbitraryModuleTests
            {
                [Fact]
                public void Public_view_hides_memo()
                {
                    var serialized = JsonSerializer.Serialize(new { Body = "公开内容" });
                    Assert.DoesNotContain("中文秘密", serialized, StringComparison.Ordinal);
                }
            }
            """;

        var violations = AntiLeakGuardScanner.ScanSource("tests/LocalDm.Core.Tests/ArbitraryModuleTests.cs", badSource);
        Assert.Single(violations);
    }

    [Fact]
    public void Guard_scanner_catches_unrelaxed_single_arg_serialize_even_when_file_has_relaxed_elsewhere()
    {
        const string mixedSource = """
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class MixedModuleTests
            {
                [Fact]
                public void Good_test()
                {
                    var ok = AntiLeakJson.Serialize(new { Body = "公开内容" });
                    Assert.DoesNotContain("中文秘密", ok, StringComparison.Ordinal);
                }

                [Fact]
                public void Forgotten_test()
                {
                    var bad = JsonSerializer.Serialize(new { Body = "公开内容" });
                    Assert.DoesNotContain("中文秘密", bad, StringComparison.Ordinal);
                }
            }
            """;

        var violations = AntiLeakGuardScanner.ScanSource("tests/LocalDm.Core.Tests/MixedModuleTests.cs", mixedSource);
        var violation = Assert.Single(violations);
        Assert.Contains("Forgotten_test", violation, StringComparison.Ordinal);
    }

    [Fact]
    public void Guard_scanner_allows_anti_leak_helper_and_non_anti_leak_serialization()
    {
        const string safeSource = """
            using System.IO;
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class OrdinaryFeatureTests
            {
                [Fact]
                public void Writes_fixture_and_checks_log()
                {
                    File.WriteAllText("fixture.json", JsonSerializer.Serialize(new { Id = 1 }));
                    var log = "ok";
                    Assert.DoesNotContain("中文秘密", log, StringComparison.Ordinal);
                }

                [Fact]
                public void Omits_optional_ascii_property()
                {
                    var json = JsonSerializer.Serialize(new { Name = "x" });
                    Assert.DoesNotContain("OptionalField", json, StringComparison.Ordinal);
                }

                [Fact]
                public void Uses_anti_leak_helper_for_chinese_secret_check()
                {
                    var json = AntiLeakJson.Serialize(new { Body = "公开" });
                    Assert.DoesNotContain("中文秘密", json, StringComparison.Ordinal);
                }
            }
            """;

        var violations = AntiLeakGuardScanner.ScanSource("tests/LocalDm.Core.Tests/OrdinaryFeatureTests.cs", safeSource);
        Assert.Empty(violations);
    }

    [Fact]
    public void All_tests_under_repo_pass_anti_leak_json_escaping_guard()
    {
        var violations = AntiLeakGuardScanner.ScanTestsDirectory(FindRepoRoot());
        Assert.Empty(violations);
    }
}
