using System.IO;
using System.Text.RegularExpressions;

namespace LocalDm.Tests;

/// <summary>
/// 扫描 tests/ 目录下所有 C# 测试文件，拦截“使用默认编码序列化后再做防泄密不含断言”的假绿盲区。
/// 同时供 <c>RepoGovernanceContractTests</c> 与跨平台 <c>AntiLeakJsonTests</c> 调用。
/// </summary>
internal static partial class AntiLeakGuardScanner
{
    private static readonly HashSet<string> SelfFiles = new(StringComparer.OrdinalIgnoreCase)
    {
        "RepoGovernanceContractTests.cs",
        "AntiLeakJson.cs",
        "AntiLeakGuardScanner.cs",
        "AntiLeakJsonTests.cs",
    };

    public static IReadOnlyList<string> ScanTestsDirectory(string repoRoot)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(repoRoot);

        var testsRoot = Path.Combine(repoRoot, "tests");
        var violations = new List<string>();

        foreach (var file in Directory.EnumerateFiles(testsRoot, "*.cs", SearchOption.AllDirectories)
            .OrderBy(static path => path, StringComparer.OrdinalIgnoreCase))
        {
            var normalized = file.Replace('\\', '/');
            if (normalized.Contains("/obj/", StringComparison.Ordinal) ||
                normalized.Contains("/bin/", StringComparison.Ordinal))
            {
                continue;
            }

            var fileName = Path.GetFileName(file);
            if (SelfFiles.Contains(fileName))
            {
                continue;
            }

            var relativePath = Path.GetRelativePath(repoRoot, file).Replace('\\', '/');
            var text = File.ReadAllText(file);
            violations.AddRange(ScanSource(relativePath, text));
        }

        return violations;
    }

    public static IReadOnlyList<string> ScanSource(string relativePath, string text)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(relativePath);
        ArgumentNullException.ThrowIfNull(text);

        if (!SerializeCallRegex().IsMatch(text))
        {
            return [];
        }

        var violations = new List<string>();
        var fileName = Path.GetFileName(relativePath);
        var fileHasRelaxed = HasRelaxedReference(text);

        // 1. 保留对 *Secret*Tests.cs / *Projection*Tests.cs / *Leak*Tests.cs 的文件级红线检查。
        if (IsLegacyAntiLeakFileName(fileName) && !fileHasRelaxed)
        {
            violations.Add(
                $"{relativePath}: 防泄密/投影测试调用 JsonSerializer.Serialize 时必须使用 AntiLeakJson 或 JavaScriptEncoder.UnsafeRelaxedJsonEscaping");
            return violations;
        }

        // 2. 按内容扫描所有测试文件：找出类内封装了未放宽编码 JsonSerializer.Serialize 的辅助方法。
        var unrelaxedHelpers = FindUnrelaxedSerializeHelpers(text, fileHasRelaxed);

        // 3. 逐个测试方法检查：若未放宽编码的序列化结果流入 Assert.DoesNotContain，且属于防泄密/非纯 ASCII 字段名检查，则直接拦截。
        foreach (Match methodMatch in TestMethodHeaderRegex().Matches(text))
        {
            var methodName = methodMatch.Groups[1].Value;
            var openBraceIndex = methodMatch.Index + methodMatch.Length - 1;
            var body = ExtractBraceBlock(text, openBraceIndex);
            if (!body.Contains("Assert.DoesNotContain(", StringComparison.Ordinal))
            {
                continue;
            }

            var unrelaxedVars = FindUnrelaxedSerializedVariables(body, unrelaxedHelpers, fileHasRelaxed);

            foreach (Match assertMatch in DoesNotContainCallRegex().Matches(body))
            {
                var arg1 = assertMatch.Groups[1].Value.Trim();
                var arg2 = assertMatch.Groups[2].Value.Trim();

                var targetsUnrelaxedJson =
                    unrelaxedVars.Contains(arg2) ||
                    IsUnrelaxedSerializeExpression(arg2, unrelaxedHelpers, fileHasRelaxed);

                if (!targetsUnrelaxedJson)
                {
                    continue;
                }

                var isPureAsciiPropertyLiteral = AsciiPropertyLiteralRegex().IsMatch(arg1);
                var isAntiLeakCheck =
                    !isPureAsciiPropertyLiteral ||
                    AntiLeakKeywordRegex().IsMatch(methodName) ||
                    AntiLeakKeywordRegex().IsMatch(arg1);

                if (isAntiLeakCheck)
                {
                    violations.Add(
                        $"{relativePath} ({methodName}): 对序列化 JSON 做防泄密不含断言时必须使用 AntiLeakJson 或 JavaScriptEncoder.UnsafeRelaxedJsonEscaping");
                    break;
                }
            }
        }

        return violations;
    }

    private static bool IsLegacyAntiLeakFileName(string fileName) =>
        fileName.EndsWith("Tests.cs", StringComparison.OrdinalIgnoreCase) &&
        (fileName.Contains("Secret", StringComparison.OrdinalIgnoreCase) ||
         fileName.Contains("Projection", StringComparison.OrdinalIgnoreCase) ||
         fileName.Contains("Leak", StringComparison.OrdinalIgnoreCase));

    private static bool HasRelaxedReference(string text) =>
        text.Contains("UnsafeRelaxedJsonEscaping", StringComparison.Ordinal) ||
        text.Contains("AntiLeakJson.", StringComparison.Ordinal);

    private static HashSet<string> FindUnrelaxedSerializeHelpers(string text, bool fileHasRelaxed)
    {
        var helpers = new HashSet<string>(StringComparer.Ordinal);
        foreach (Match match in StringHelperHeaderRegex().Matches(text))
        {
            var helperName = match.Groups[1].Value;
            var bodyStart = match.Index + match.Length - 1;
            string body;
            if (text[bodyStart] == '{')
            {
                body = ExtractBraceBlock(text, bodyStart);
            }
            else
            {
                var semicolon = text.IndexOf(';', bodyStart);
                body = semicolon >= 0 ? text[bodyStart..(semicolon + 1)] : text[bodyStart..];
            }

            if (IsUnrelaxedSerializeExpression(body, [], fileHasRelaxed))
            {
                helpers.Add(helperName);
            }
        }

        return helpers;
    }

    private static HashSet<string> FindUnrelaxedSerializedVariables(
        string methodBody,
        HashSet<string> unrelaxedHelpers,
        bool fileHasRelaxed)
    {
        var vars = new HashSet<string>(StringComparer.Ordinal);
        foreach (Match match in LocalVarAssignmentRegex().Matches(methodBody))
        {
            var varName = match.Groups[1].Value;
            var expr = match.Groups[2].Value;
            if (IsUnrelaxedSerializeExpression(expr, unrelaxedHelpers, fileHasRelaxed))
            {
                vars.Add(varName);
            }
        }

        return vars;
    }

    private static bool IsUnrelaxedSerializeExpression(
        string expr,
        HashSet<string> unrelaxedHelpers,
        bool fileHasRelaxed)
    {
        if (HasRelaxedReference(expr) ||
            expr.Contains("ChatMessageBlockJson.Options", StringComparison.Ordinal))
        {
            return false;
        }

        foreach (Match call in SerializeCallRegex().Matches(expr))
        {
            var openParen = call.Index + call.Length - 1;
            var argsText = ExtractParenContent(expr, openParen);
            if (!ContainsTopLevelComma(argsText))
            {
                // 单参数 JsonSerializer.Serialize(value) 永远使用默认转义，无论文件其余位置是否配置过选项。
                return true;
            }

            if (!fileHasRelaxed)
            {
                return true;
            }
        }

        foreach (var helper in unrelaxedHelpers)
        {
            if (Regex.IsMatch(expr, $@"\b{Regex.Escape(helper)}\s*\("))
            {
                return true;
            }
        }

        return false;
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

    private static string ExtractParenContent(string text, int openParenIndex)
    {
        var depth = 0;
        for (var i = openParenIndex; i < text.Length; i++)
        {
            if (text[i] == '(') depth++;
            else if (text[i] == ')')
            {
                depth--;
                if (depth == 0)
                {
                    return text[(openParenIndex + 1)..i];
                }
            }
        }

        return text[(openParenIndex + 1)..];
    }

    private static bool ContainsTopLevelComma(string argsText)
    {
        var parenDepth = 0;
        var bracketDepth = 0;
        var braceDepth = 0;
        var inString = false;
        var escaped = false;

        for (var i = 0; i < argsText.Length; i++)
        {
            var c = argsText[i];
            if (inString)
            {
                if (escaped)
                {
                    escaped = false;
                }
                else if (c == '\\')
                {
                    escaped = true;
                }
                else if (c == '"')
                {
                    inString = false;
                }

                continue;
            }

            switch (c)
            {
                case '"': inString = true; break;
                case '(': parenDepth++; break;
                case ')': parenDepth--; break;
                case '[': bracketDepth++; break;
                case ']': bracketDepth--; break;
                case '{': braceDepth++; break;
                case '}': braceDepth--; break;
                case ',' when parenDepth == 0 && bracketDepth == 0 && braceDepth == 0:
                    return true;
            }
        }

        return false;
    }

    [GeneratedRegex(@"JsonSerializer\.Serialize(?:ToUtf8Bytes)?\s*\(")]
    private static partial Regex SerializeCallRegex();

    [GeneratedRegex(@"\[(?:Fact|Theory)[^\]]*\]\s*(?:\[[^\]]*\]\s*)*public\s+(?:async\s+)?(?:Task|void)\s+(\w+)\s*\([^)]*\)\s*\{", RegexOptions.Singleline)]
    private static partial Regex TestMethodHeaderRegex();

    [GeneratedRegex(@"(?:private|internal|public)\s+(?:static\s+)?string\s+(\w+)\s*\([^)]*\)\s*(?:=>|\{)", RegexOptions.Singleline)]
    private static partial Regex StringHelperHeaderRegex();

    [GeneratedRegex(@"\b(?:var|string)\s+(\w+)\s*=\s*([^;]+);", RegexOptions.Singleline)]
    private static partial Regex LocalVarAssignmentRegex();

    [GeneratedRegex(@"Assert\.DoesNotContain\s*\(([^,]+),\s*([^,)]+)")]
    private static partial Regex DoesNotContainCallRegex();

    [GeneratedRegex(@"^""(?:\\"")?[A-Za-z_][A-Za-z0-9_]*?(?:\\"")?""$")]
    private static partial Regex AsciiPropertyLiteralRegex();

    [GeneratedRegex(@"(?i)(secret|leak|truth|private|memo|hide|spoiler|projection|whisper|answer|canonical|anti_?leak)")]
    private static partial Regex AntiLeakKeywordRegex();
}
