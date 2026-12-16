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
    public void Static_options_are_read_only_and_cannot_be_mutated()
    {
        Assert.True(AntiLeakJson.Options.IsReadOnly);
        Assert.True(AntiLeakJson.WebOptions.IsReadOnly);

        Assert.Throws<InvalidOperationException>(() =>
            AntiLeakJson.Options.Encoder = System.Text.Encodings.Web.JavaScriptEncoder.Default);
        Assert.Throws<InvalidOperationException>(() =>
            AntiLeakJson.WebOptions.Encoder = System.Text.Encodings.Web.JavaScriptEncoder.Default);
    }

    [Fact]
    public void Guard_scanner_catches_unrelaxed_two_arg_serialize_even_when_file_has_relaxed_elsewhere_or_in_comments()
    {
        const string mixedSource = """
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class MixedTwoArgTests
            {
                // UnsafeRelaxedJsonEscaping 和 AntiLeakJson.Serialize 出现在注释中不能豁免未放宽调用。
                [Fact]
                public void Test_A_uses_anti_leak_json()
                {
                    var ok = AntiLeakJson.Serialize(new { Body = "公开内容" });
                    Assert.DoesNotContain("中文秘密", ok, StringComparison.Ordinal);
                }

                [Fact]
                public void Test_B_uses_unrelaxed_web_options()
                {
                    var view = new { Body = "公开内容" };
                    var bad = JsonSerializer.Serialize(view, new JsonSerializerOptions(JsonSerializerDefaults.Web));
                    Assert.DoesNotContain("中文秘密", bad, StringComparison.Ordinal);
                }
            }
            """;

        var violations = AntiLeakGuardScanner.ScanSource("tests/LocalDm.Core.Tests/MixedTwoArgTests.cs", mixedSource);
        var violation = Assert.Single(violations);
        Assert.Contains("Test_B_uses_unrelaxed_web_options", violation, StringComparison.Ordinal);
    }

    [Fact]
    public void Guard_scanner_catches_serialize_to_element_get_raw_text()
    {
        const string badSource = """
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class ElementSerializeTests
            {
                [Fact]
                public void Checks_raw_text_from_unrelaxed_element()
                {
                    var view = new { Body = "公开内容" };
                    Assert.DoesNotContain("中文秘密", JsonSerializer.SerializeToElement(view).GetRawText(), StringComparison.Ordinal);
                }
            }
            """;

        var violations = AntiLeakGuardScanner.ScanSource("tests/LocalDm.Core.Tests/ElementSerializeTests.cs", badSource);
        var violation = Assert.Single(violations);
        Assert.Contains("Checks_raw_text_from_unrelaxed_element", violation, StringComparison.Ordinal);
    }

    [Fact]
    public void Guard_scanner_propagates_taint_for_utf8_bytes_and_json_document_parse()
    {
        const string utf8Source = """
            using System.Text;
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class Utf8TaintTests
            {
                [Fact]
                public void Checks_utf8_bytes_decoded_to_string()
                {
                    var bytes = JsonSerializer.SerializeToUtf8Bytes(new { Body = "公开内容" });
                    var json = Encoding.UTF8.GetString(bytes);
                    Assert.DoesNotContain("中文秘密", json, StringComparison.Ordinal);
                }
            }
            """;

        var utf8Violations = AntiLeakGuardScanner.ScanSource("tests/LocalDm.Core.Tests/Utf8TaintTests.cs", utf8Source);
        var utf8Violation = Assert.Single(utf8Violations);
        Assert.Contains("Checks_utf8_bytes_decoded_to_string", utf8Violation, StringComparison.Ordinal);

        const string docSource = """
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class JsonDocumentTaintTests
            {
                [Fact]
                public void Checks_parsed_document_root_raw_text()
                {
                    using var doc = JsonDocument.Parse(JsonSerializer.Serialize(new { Body = "公开内容" }));
                    var root = doc.RootElement;
                    Assert.DoesNotContain("中文秘密", root.GetRawText(), StringComparison.Ordinal);
                }
            }
            """;

        var docViolations = AntiLeakGuardScanner.ScanSource("tests/LocalDm.Core.Tests/JsonDocumentTaintTests.cs", docSource);
        var docViolation = Assert.Single(docViolations);
        Assert.Contains("Checks_parsed_document_root_raw_text", docViolation, StringComparison.Ordinal);
    }

    [Fact]
    public void Guard_scanner_handles_nested_commas_literals_and_private_helper_methods()
    {
        const string helperSource = """
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class PrivateHelperAndParserTests
            {
                private static string GetSecret(string a, string b) => a + b;

                private static void AssertNoLeakHelper(object view)
                {
                    var marker = '}';
                    var text = "a } b // not a comment";
                    var raw = '''
                        { "k": "v" }
                        ''';
                    var json = JsonSerializer.Serialize(view);
                    Assert.DoesNotContain(GetSecret("中文", "秘密"), json, StringComparison.Ordinal);
                    _ = marker;
                    _ = text;
                    _ = raw;
                }
            }
            """;

        var normalizedSource = helperSource.Replace("'''", "\"\"\"", StringComparison.Ordinal);
        var violations = AntiLeakGuardScanner.ScanSource("tests/LocalDm.Core.Tests/PrivateHelperAndParserTests.cs", normalizedSource);
        var violation = Assert.Single(violations);
        Assert.Contains("AssertNoLeakHelper", violation, StringComparison.Ordinal);
    }

    [Fact]
    public void Guard_scanner_catches_generic_serialize_calls_without_relaxed_escaping()
    {
        const string genericSource = """
            using System.Collections.Generic;
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class GenericSerializeTests
            {
                [Fact]
                public void Generic_serialize_without_relaxed_escaping_is_caught()
                {
                    var view = new { Body = "公开内容" };
                    var json = JsonSerializer.Serialize<object>(view);
                    Assert.DoesNotContain("中文秘密", json, StringComparison.Ordinal);
                }

                [Fact]
                public void Nested_generic_serialize_to_element_without_relaxed_escaping_is_caught()
                {
                    var map = new Dictionary<string, List<string>>();
                    var raw = JsonSerializer.SerializeToElement<Dictionary<string, List<string>>>(map).GetRawText();
                    Assert.DoesNotContain("中文秘密", raw, StringComparison.Ordinal);
                }

                [Fact]
                public void Generic_serialize_with_relaxed_options_is_allowed()
                {
                    var view = new { Body = "公开内容" };
                    var json = JsonSerializer.Serialize<object>(view, AntiLeakJson.Options);
                    Assert.DoesNotContain("中文秘密", json, StringComparison.Ordinal);
                }
            }
            """;

        var violations = AntiLeakGuardScanner.ScanSource("tests/LocalDm.Core.Tests/GenericSerializeTests.cs", genericSource);
        Assert.Equal(2, violations.Count);
        Assert.Contains(violations, v => v.Contains("Generic_serialize_without_relaxed_escaping_is_caught", StringComparison.Ordinal));
        Assert.Contains(violations, v => v.Contains("Nested_generic_serialize_to_element_without_relaxed_escaping_is_caught", StringComparison.Ordinal));
    }

    [Fact]
    public void Guard_scanner_respects_source_order_between_assignments_and_encoder_mutations()
    {
        // 反例 1（漏报回归）：在 Serialize 之后才给 SharedOpts.Encoder 赋值放宽编码，之前的 Serialize 仍必须被拦截。
        const string mutateAfterSerializeSource = """
            using System.Text.Encodings.Web;
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class MutateAfterSerializeTests
            {
                private static readonly JsonSerializerOptions SharedOpts = new();

                [Fact]
                public void Mutating_encoder_after_serialize_is_still_caught()
                {
                    var view = new { Body = "公开内容" };
                    var json = JsonSerializer.Serialize(view, SharedOpts);
                    SharedOpts.Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping;
                    Assert.DoesNotContain("中文秘密", json, StringComparison.Ordinal);
                }
            }
            """;

        var badViolations = AntiLeakGuardScanner.ScanSource(
            "tests/LocalDm.Core.Tests/MutateAfterSerializeTests.cs",
            mutateAfterSerializeSource);
        var badViolation = Assert.Single(badViolations);
        Assert.Contains("Mutating_encoder_after_serialize_is_still_caught", badViolation, StringComparison.Ordinal);

        // 反例 2（误报回归）：先创建 JsonSerializerOptions，再赋值放宽 Encoder，再序列化，必须 0 违规通过。
        const string mutateBeforeSerializeSource = """
            using System.Text.Encodings.Web;
            using System.Text.Json;
            namespace LocalDm.Tests;
            public sealed class MutateBeforeSerializeTests
            {
                [Fact]
                public void Configuring_encoder_before_serialize_passes()
                {
                    var view = new { Body = "公开内容" };
                    var opts = new JsonSerializerOptions();
                    opts.Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping;
                    var json = JsonSerializer.Serialize(view, opts);
                    Assert.DoesNotContain("中文秘密", json, StringComparison.Ordinal);
                }
            }
            """;

        var safeViolations = AntiLeakGuardScanner.ScanSource(
            "tests/LocalDm.Core.Tests/MutateBeforeSerializeTests.cs",
            mutateBeforeSerializeSource);
        Assert.Empty(safeViolations);
    }

    [Fact]
    public void All_tests_under_repo_pass_anti_leak_json_escaping_guard()
    {
        var violations = AntiLeakGuardScanner.ScanTestsDirectory(FindRepoRoot());
        Assert.True(violations.Count == 0, string.Join(Environment.NewLine, violations));
    }
}
