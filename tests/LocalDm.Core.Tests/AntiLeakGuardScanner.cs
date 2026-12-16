using System.IO;
using System.Text;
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

    private static readonly HashSet<string> DisallowedMethodNames = new(StringComparer.Ordinal)
    {
        "if", "else", "for", "foreach", "while", "do", "switch", "using", "lock",
        "catch", "fixed", "when", "return", "throw", "await", "new", "typeof",
        "nameof", "sizeof", "default", "delegate", "class", "struct", "record",
        "interface", "enum", "namespace", "where", "try", "finally",
    };

    private static readonly HashSet<string> DisallowedReturnTypeHeadTokens = new(StringComparer.Ordinal)
    {
        "public", "private", "protected", "internal", "static", "async",
        "virtual", "override", "sealed", "partial", "extern", "unsafe",
        "return", "throw", "await", "new", "else", "case", "yield", "var",
        "if", "for", "foreach", "while", "do", "switch", "using", "lock",
        "catch", "fixed", "in", "out", "ref", "is", "as", "and", "or", "not",
        "class", "struct", "record", "interface", "enum", "namespace", "delegate",
        "where", "try", "finally", "goto", "break", "continue",
    };

    private sealed record MethodInfo(string Name, string ReturnType, string Body, string MaskedBody);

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

        // 先剥离注释，再生成等长字符串掩码副本，确保注释与字符串字面量不会伪造或破坏解析。
        var code = StripComments(text);
        var masked = MaskStringAndCharLiterals(code);

        if (!SerializeCallRegex().IsMatch(masked))
        {
            return [];
        }

        var violations = new List<string>();
        var fileName = Path.GetFileName(relativePath);

        // 1. 保留对 *Secret*Tests.cs / *Projection*Tests.cs / *Leak*Tests.cs 的文件级红线检查（已剥离注释和字符串）。
        if (IsLegacyAntiLeakFileName(fileName) && !HasRelaxedReference(masked))
        {
            violations.Add(
                $"{relativePath}: 防泄密/投影测试调用 JsonSerializer.Serialize 时必须使用 AntiLeakJson 或 JavaScriptEncoder.UnsafeRelaxedJsonEscaping");
            return violations;
        }

        var methods = EnumerateMethods(code, masked);

        // 2. 收集文件级配置了 UnsafeRelaxedJsonEscaping / AntiLeakJson 的选项工厂方法与字段/属性。
        var relaxedOptionsFactories = FindRelaxedOptionsFactoryMethods(methods);
        var fileRelaxedOptions = FindFileRelaxedOptionsIdentifiers(masked, relaxedOptionsFactories);

        // 3. 找出类内封装了未放宽编码 JsonSerializer.Serialize* 的辅助方法。
        var unrelaxedHelpers = FindUnrelaxedSerializeHelpers(methods, relaxedOptionsFactories, fileRelaxedOptions);

        // 4. 扫描文件中所有包含 Assert.DoesNotContain( 的方法体（包括 private 辅助方法，不只限 [Fact]/[Theory]）。
        foreach (var method in methods)
        {
            if (!DoesNotContainPrefixRegex().IsMatch(method.MaskedBody))
            {
                continue;
            }

            if (HasUnrelaxedAntiLeakAssertion(
                method.Name,
                method.Body,
                method.MaskedBody,
                unrelaxedHelpers,
                relaxedOptionsFactories,
                fileRelaxedOptions))
            {
                violations.Add(
                    $"{relativePath} ({method.Name}): 对序列化 JSON 做防泄密不含断言时必须使用 AntiLeakJson 或 JavaScriptEncoder.UnsafeRelaxedJsonEscaping");
            }
        }

        return violations;
    }

    private static bool IsLegacyAntiLeakFileName(string fileName) =>
        fileName.EndsWith("Tests.cs", StringComparison.OrdinalIgnoreCase) &&
        (fileName.Contains("Secret", StringComparison.OrdinalIgnoreCase) ||
         fileName.Contains("Projection", StringComparison.OrdinalIgnoreCase) ||
         fileName.Contains("Leak", StringComparison.OrdinalIgnoreCase));

    private static bool HasRelaxedReference(string maskedCode) =>
        maskedCode.Contains("UnsafeRelaxedJsonEscaping", StringComparison.Ordinal) ||
        maskedCode.Contains("AntiLeakJson.", StringComparison.Ordinal);

    private static HashSet<string> FindRelaxedOptionsFactoryMethods(List<MethodInfo> methods)
    {
        var factories = new HashSet<string>(StringComparer.Ordinal);
        foreach (var method in methods)
        {
            if (!method.ReturnType.Contains("JsonSerializerOptions", StringComparison.Ordinal))
            {
                continue;
            }

            if (method.MaskedBody.Contains("UnsafeRelaxedJsonEscaping", StringComparison.Ordinal) ||
                method.MaskedBody.Contains("AntiLeakJson.CreateOptions", StringComparison.Ordinal) ||
                method.MaskedBody.Contains("AntiLeakJson.Options", StringComparison.Ordinal) ||
                method.MaskedBody.Contains("AntiLeakJson.WebOptions", StringComparison.Ordinal) ||
                method.MaskedBody.Contains("ChatMessageBlockJson.Options", StringComparison.Ordinal))
            {
                factories.Add(method.Name);
            }
        }

        return factories;
    }

    private static HashSet<string> FindFileRelaxedOptionsIdentifiers(
        string maskedCode,
        HashSet<string> relaxedOptionsFactories)
    {
        var relaxed = new HashSet<string>(StringComparer.Ordinal);

        foreach (Match match in FieldOrPropertyOptionsDeclRegex().Matches(maskedCode))
        {
            var name = match.Groups[1].Value;
            var initStart = match.Index + match.Length;
            var initExpr = ExtractStatementOrExprUntilTerminator(maskedCode, initStart, stopAtCloseParen: false, out _);
            if (IsRelaxedOptionsExpression(initExpr, relaxedOptionsFactories, relaxed))
            {
                relaxed.Add(name);
            }
        }

        return relaxed;
    }

    private static HashSet<string> FindUnrelaxedSerializeHelpers(
        List<MethodInfo> methods,
        HashSet<string> relaxedOptionsFactories,
        HashSet<string> fileRelaxedOptions)
    {
        var helpers = new HashSet<string>(StringComparer.Ordinal);
        foreach (var method in methods)
        {
            if (!IsSerializeHelperReturnType(method.ReturnType))
            {
                continue;
            }

            // 表达式体 helper：直接检查整个表达式体。
            if (!method.MaskedBody.StartsWith('{'))
            {
                if (IsUnrelaxedSerializeExpression(
                    method.MaskedBody,
                    [],
                    relaxedOptionsFactories,
                    fileRelaxedOptions))
                {
                    helpers.Add(method.Name);
                }

                continue;
            }

            // 块体 helper：按源码顺序推进选项状态与变量污染，仅当 return 表达式本身返回未放宽序列化结果
            // （或由其直接转换来的局部变量）时才视为序列化 helper，避免把 IPC 请求构造辅助方法误判。
            var relaxedOptions = new HashSet<string>(fileRelaxedOptions, StringComparer.Ordinal);
            var encoderAssignments = EnumerateEncoderAssignments(method.MaskedBody);
            var assignments = EnumerateAssignments(method.MaskedBody);
            var unrelaxedVars = new HashSet<string>(StringComparer.Ordinal);
            var assignIdx = 0;
            var encoderIdx = 0;

            foreach (Match returnMatch in ReturnStatementRegex().Matches(method.MaskedBody))
            {
                AdvanceMethodStateBeforePosition(
                    returnMatch.Index,
                    assignments,
                    ref assignIdx,
                    encoderAssignments,
                    ref encoderIdx,
                    [],
                    relaxedOptionsFactories,
                    relaxedOptions,
                    unrelaxedVars,
                    ignoreIpcDispatchTaint: true);

                var returnExpr = ExtractStatementOrExprUntilTerminator(
                    method.MaskedBody,
                    returnMatch.Index + returnMatch.Length,
                    stopAtCloseParen: false,
                    out _);
                if (IsUnrelaxedSerializeExpression(returnExpr, [], relaxedOptionsFactories, relaxedOptions) ||
                    ReferencesAnyIdentifier(returnExpr, unrelaxedVars))
                {
                    helpers.Add(method.Name);
                    break;
                }
            }
        }

        return helpers;
    }

    private static bool IsSerializeHelperReturnType(string returnType) =>
        returnType.Contains("string", StringComparison.Ordinal) ||
        returnType.Contains("byte[]", StringComparison.Ordinal) ||
        returnType.Contains("JsonElement", StringComparison.Ordinal) ||
        returnType.Contains("JsonDocument", StringComparison.Ordinal) ||
        returnType.Contains("JsonNode", StringComparison.Ordinal);

    private static List<(int Position, string VarName)> EnumerateEncoderAssignments(string maskedBody) =>
        EncoderAssignmentRegex().Matches(maskedBody)
            .Select(m => (Position: m.Index, VarName: m.Groups[1].Value))
            .ToList();

    private static void AdvanceMethodStateBeforePosition(
        int targetPosition,
        List<(int Position, string VarName, string Rhs)> assignments,
        ref int assignIdx,
        List<(int Position, string VarName)> encoderAssignments,
        ref int encoderIdx,
        HashSet<string> unrelaxedHelpers,
        HashSet<string> relaxedOptionsFactories,
        HashSet<string> relaxedOptions,
        HashSet<string> unrelaxedVars,
        bool ignoreIpcDispatchTaint)
    {
        while (true)
        {
            var hasAssign = assignIdx < assignments.Count && assignments[assignIdx].Position < targetPosition;
            var hasEncoder = encoderIdx < encoderAssignments.Count && encoderAssignments[encoderIdx].Position < targetPosition;

            if (!hasAssign && !hasEncoder)
            {
                break;
            }

            if (hasEncoder && (!hasAssign || encoderAssignments[encoderIdx].Position < assignments[assignIdx].Position))
            {
                relaxedOptions.Add(encoderAssignments[encoderIdx].VarName);
                encoderIdx++;
            }
            else
            {
                var (_, varName, rhs) = assignments[assignIdx];
                assignIdx++;

                if (IsRelaxedOptionsExpression(rhs, relaxedOptionsFactories, relaxedOptions))
                {
                    relaxedOptions.Add(varName);
                }
                else if (rhs.Contains("JsonSerializerOptions", StringComparison.Ordinal))
                {
                    // 同名局部变量显式创建了未放宽选项，覆盖外层同名字段或之前的放宽状态。
                    relaxedOptions.Remove(varName);
                }

                var referencesTainted = ReferencesAnyIdentifier(rhs, unrelaxedVars) &&
                    (!ignoreIpcDispatchTaint || !IpcDispatchCallRegex().IsMatch(rhs));
                var isTainted =
                    IsUnrelaxedSerializeExpression(rhs, unrelaxedHelpers, relaxedOptionsFactories, relaxedOptions) ||
                    referencesTainted;

                if (isTainted)
                {
                    unrelaxedVars.Add(varName);
                }
                else
                {
                    unrelaxedVars.Remove(varName);
                }
            }
        }
    }

    private static bool HasUnrelaxedAntiLeakAssertion(
        string methodName,
        string body,
        string maskedBody,
        HashSet<string> unrelaxedHelpers,
        HashSet<string> relaxedOptionsFactories,
        HashSet<string> fileRelaxedOptions)
    {
        var relaxedOptions = new HashSet<string>(fileRelaxedOptions, StringComparer.Ordinal);
        var encoderAssignments = EnumerateEncoderAssignments(maskedBody);
        var assignments = EnumerateAssignments(maskedBody);
        var assertCalls = DoesNotContainPrefixRegex().Matches(maskedBody)
            .Select(m => (Position: m.Index, OpenParenIndex: m.Index + m.Length - 1))
            .ToList();

        // 按源码出现顺序推进：跟踪选项变量、局部变量污染传播以及 Assert.DoesNotContain 调用。
        var unrelaxedVars = new HashSet<string>(StringComparer.Ordinal);
        var assignIdx = 0;
        var encoderIdx = 0;

        foreach (var assertCall in assertCalls)
        {
            AdvanceMethodStateBeforePosition(
                assertCall.Position,
                assignments,
                ref assignIdx,
                encoderAssignments,
                ref encoderIdx,
                unrelaxedHelpers,
                relaxedOptionsFactories,
                relaxedOptions,
                unrelaxedVars,
                ignoreIpcDispatchTaint: false);

            var rawArgsText = ExtractParenContent(body, assertCall.OpenParenIndex);
            var maskedArgsText = ExtractParenContent(maskedBody, assertCall.OpenParenIndex);
            var rawArgs = SplitTopLevelArguments(rawArgsText);
            var maskedArgs = SplitTopLevelArguments(maskedArgsText);
            if (rawArgs.Count < 2 || maskedArgs.Count < 2)
            {
                continue;
            }

            var arg1Raw = rawArgs[0].Trim();
            var arg2Masked = maskedArgs[1].Trim();

            var targetsUnrelaxedJson =
                ReferencesAnyIdentifier(arg2Masked, unrelaxedVars) ||
                IsUnrelaxedSerializeExpression(arg2Masked, unrelaxedHelpers, relaxedOptionsFactories, relaxedOptions);

            if (!targetsUnrelaxedJson)
            {
                continue;
            }

            var isPureAsciiPropertyLiteral = AsciiPropertyLiteralRegex().IsMatch(arg1Raw);
            var isAntiLeakCheck =
                !isPureAsciiPropertyLiteral ||
                AntiLeakKeywordRegex().IsMatch(methodName) ||
                AntiLeakKeywordRegex().IsMatch(arg1Raw);

            if (isAntiLeakCheck)
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsUnrelaxedSerializeExpression(
        string maskedExpr,
        HashSet<string> unrelaxedHelpers,
        HashSet<string> relaxedOptionsFactories,
        HashSet<string> relaxedOptionsVars)
    {
        foreach (Match call in SerializeCallRegex().Matches(maskedExpr))
        {
            var openParen = call.Index + call.Length - 1;
            var argsText = ExtractParenContent(maskedExpr, openParen);
            var args = SplitTopLevelArguments(argsText);
            if (args.Count < 2)
            {
                // 单参数 JsonSerializer.Serialize*(value) 永远使用默认转义。
                return true;
            }

            // 2-arg: Serialize*(value, options)；3-arg: Serialize*(value, inputType, options) 或具名 options:。
            var optionsArg = args.FirstOrDefault(a => NamedOptionsArgPrefixRegex().IsMatch(a.TrimStart()))
                ?? args[^1];
            optionsArg = NamedOptionsArgPrefixRegex().Replace(optionsArg.Trim(), string.Empty).Trim();

            if (!IsRelaxedOptionsExpression(optionsArg, relaxedOptionsFactories, relaxedOptionsVars))
            {
                return true;
            }
        }

        foreach (var helper in unrelaxedHelpers)
        {
            if (Regex.IsMatch(maskedExpr, $@"\b{Regex.Escape(helper)}\s*\("))
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsRelaxedOptionsExpression(
        string maskedExpr,
        HashSet<string> relaxedOptionsFactories,
        HashSet<string> relaxedOptionsVars)
    {
        if (string.IsNullOrWhiteSpace(maskedExpr))
        {
            return false;
        }

        if (maskedExpr.Contains("UnsafeRelaxedJsonEscaping", StringComparison.Ordinal) ||
            maskedExpr.Contains("AntiLeakJson.", StringComparison.Ordinal) ||
            maskedExpr.Contains("ChatMessageBlockJson.Options", StringComparison.Ordinal))
        {
            return true;
        }

        foreach (var factory in relaxedOptionsFactories)
        {
            if (Regex.IsMatch(maskedExpr, $@"\b{Regex.Escape(factory)}\s*\("))
            {
                return true;
            }
        }

        var trimmed = maskedExpr.Trim();
        if (trimmed.StartsWith("this.", StringComparison.Ordinal))
        {
            trimmed = trimmed[5..];
        }

        if (SimpleIdentifierRegex().IsMatch(trimmed) && relaxedOptionsVars.Contains(trimmed))
        {
            return true;
        }

        return false;
    }

    private static bool ReferencesAnyIdentifier(string maskedExpr, HashSet<string> identifiers)
    {
        if (identifiers.Count == 0 || string.IsNullOrWhiteSpace(maskedExpr))
        {
            return false;
        }

        foreach (var identifier in identifiers)
        {
            if (Regex.IsMatch(maskedExpr, $@"\b{Regex.Escape(identifier)}\b"))
            {
                return true;
            }
        }

        return false;
    }

    private static List<MethodInfo> EnumerateMethods(string code, string masked)
    {
        var methods = new List<MethodInfo>();
        var pos = 0;

        while (pos < masked.Length)
        {
            var match = MethodHeaderCandidateRegex().Match(masked, pos);
            if (!match.Success)
            {
                break;
            }

            var returnType = match.Groups[1].Value.Trim();
            var methodName = match.Groups[2].Value;
            var openParenIndex = match.Index + match.Length - 1;

            if (!IsValidMethodHeader(returnType, methodName))
            {
                pos = match.Index + 1;
                continue;
            }

            var closeParenIndex = FindMatchingCloseParen(masked, openParenIndex);
            if (closeParenIndex < 0)
            {
                pos = openParenIndex + 1;
                continue;
            }

            // 跳过参数后的空白及可选泛型约束 where T : ...
            var scan = SkipWhitespace(masked, closeParenIndex + 1);
            while (scan < masked.Length && StartsWithKeyword(masked, scan, "where"))
            {
                scan = AdvancePastGenericConstraint(masked, scan);
                scan = SkipWhitespace(masked, scan);
            }

            if (scan < masked.Length && masked[scan] == '{')
            {
                var closeBrace = FindMatchingCloseBrace(masked, scan);
                var endIndex = closeBrace >= 0 ? closeBrace + 1 : masked.Length;
                methods.Add(new MethodInfo(
                    methodName,
                    returnType,
                    code[scan..endIndex],
                    masked[scan..endIndex]));
                pos = endIndex;
                continue;
            }

            if (scan + 1 < masked.Length && masked[scan] == '=' && masked[scan + 1] == '>')
            {
                var exprStart = scan + 2;
                _ = ExtractStatementOrExprUntilTerminator(masked, exprStart, stopAtCloseParen: false, out var endIndex);
                methods.Add(new MethodInfo(
                    methodName,
                    returnType,
                    code[exprStart..endIndex],
                    masked[exprStart..endIndex]));
                pos = endIndex;
                continue;
            }

            pos = openParenIndex + 1;
        }

        return methods;
    }

    private static bool IsValidMethodHeader(string returnType, string methodName)
    {
        if (DisallowedMethodNames.Contains(methodName))
        {
            return false;
        }

        if (string.IsNullOrWhiteSpace(returnType))
        {
            return false;
        }

        var firstTokenEnd = 0;
        while (firstTokenEnd < returnType.Length &&
               (char.IsLetterOrDigit(returnType[firstTokenEnd]) || returnType[firstTokenEnd] == '_'))
        {
            firstTokenEnd++;
        }

        if (firstTokenEnd > 0)
        {
            var headToken = returnType[..firstTokenEnd];
            if (DisallowedReturnTypeHeadTokens.Contains(headToken))
            {
                return false;
            }
        }

        return true;
    }

    private static List<(int Position, string VarName, string Rhs)> EnumerateAssignments(string maskedBody)
    {
        var results = new List<(int Position, string VarName, string Rhs)>();
        var pos = 0;

        while (pos < maskedBody.Length)
        {
            var match = AssignmentHeaderRegex().Match(maskedBody, pos);
            if (!match.Success)
            {
                break;
            }

            var varName = match.Groups[2].Value;
            var isUsingParen = match.Groups[1].Success;
            var rhsStart = match.Index + match.Length;

            if (DisallowedMethodNames.Contains(varName))
            {
                pos = rhsStart;
                continue;
            }

            var rhs = ExtractStatementOrExprUntilTerminator(
                maskedBody,
                rhsStart,
                stopAtCloseParen: isUsingParen,
                out var nextPos);

            results.Add((match.Index, varName, rhs.Trim()));
            pos = nextPos;
        }

        return results;
    }

    private static string ExtractStatementOrExprUntilTerminator(
        string text,
        int startIndex,
        bool stopAtCloseParen,
        out int nextIndex)
    {
        var parenDepth = 0;
        var bracketDepth = 0;
        var braceDepth = 0;
        var i = startIndex;

        while (i < text.Length)
        {
            if (TrySkipCommentOrLiteral(text, i, out var skipped))
            {
                i = skipped;
                continue;
            }

            var c = text[i];
            switch (c)
            {
                case '(':
                    parenDepth++;
                    break;
                case ')':
                    if (stopAtCloseParen && parenDepth == 0 && bracketDepth == 0 && braceDepth == 0)
                    {
                        nextIndex = i + 1;
                        return text[startIndex..i];
                    }

                    if (parenDepth > 0) parenDepth--;
                    break;
                case '[':
                    bracketDepth++;
                    break;
                case ']':
                    if (bracketDepth > 0) bracketDepth--;
                    break;
                case '{':
                    braceDepth++;
                    break;
                case '}':
                    if (braceDepth == 0)
                    {
                        nextIndex = i;
                        return text[startIndex..i];
                    }

                    braceDepth--;
                    break;
                case ';' when parenDepth == 0 && bracketDepth == 0 && braceDepth == 0:
                    nextIndex = i + 1;
                    return text[startIndex..i];
            }

            i++;
        }

        nextIndex = text.Length;
        return text[startIndex..];
    }

    private static string ExtractParenContent(string text, int openParenIndex)
    {
        var closeParen = FindMatchingCloseParen(text, openParenIndex);
        return closeParen >= 0
            ? text[(openParenIndex + 1)..closeParen]
            : text[(openParenIndex + 1)..];
    }

    private static int FindMatchingCloseParen(string text, int openParenIndex)
    {
        var depth = 0;
        var i = openParenIndex;

        while (i < text.Length)
        {
            if (TrySkipCommentOrLiteral(text, i, out var skipped))
            {
                i = skipped;
                continue;
            }

            if (text[i] == '(')
            {
                depth++;
            }
            else if (text[i] == ')')
            {
                depth--;
                if (depth == 0)
                {
                    return i;
                }
            }

            i++;
        }

        return -1;
    }

    private static int FindMatchingCloseBrace(string text, int openBraceIndex)
    {
        var depth = 0;
        var i = openBraceIndex;

        while (i < text.Length)
        {
            if (TrySkipCommentOrLiteral(text, i, out var skipped))
            {
                i = skipped;
                continue;
            }

            if (text[i] == '{')
            {
                depth++;
            }
            else if (text[i] == '}')
            {
                depth--;
                if (depth == 0)
                {
                    return i;
                }
            }

            i++;
        }

        return -1;
    }

    private static List<string> SplitTopLevelArguments(string argsText)
    {
        var args = new List<string>();
        var parenDepth = 0;
        var bracketDepth = 0;
        var braceDepth = 0;
        var segmentStart = 0;
        var i = 0;

        while (i < argsText.Length)
        {
            if (TrySkipCommentOrLiteral(argsText, i, out var skipped))
            {
                i = skipped;
                continue;
            }

            switch (argsText[i])
            {
                case '(':
                    parenDepth++;
                    break;
                case ')':
                    if (parenDepth > 0) parenDepth--;
                    break;
                case '[':
                    bracketDepth++;
                    break;
                case ']':
                    if (bracketDepth > 0) bracketDepth--;
                    break;
                case '{':
                    braceDepth++;
                    break;
                case '}':
                    if (braceDepth > 0) braceDepth--;
                    break;
                case ',' when parenDepth == 0 && bracketDepth == 0 && braceDepth == 0:
                    args.Add(argsText[segmentStart..i]);
                    segmentStart = i + 1;
                    break;
            }

            i++;
        }

        var tail = argsText[segmentStart..];
        if (!string.IsNullOrWhiteSpace(tail) || args.Count > 0)
        {
            args.Add(tail);
        }

        return args;
    }

    private static string StripComments(string text)
    {
        var sb = new StringBuilder(text.Length);
        var i = 0;

        while (i < text.Length)
        {
            if (i + 1 < text.Length && text[i] == '/' && text[i + 1] == '/')
            {
                sb.Append("  ");
                i += 2;
                while (i < text.Length && text[i] is not ('\r' or '\n'))
                {
                    sb.Append(' ');
                    i++;
                }

                continue;
            }

            if (i + 1 < text.Length && text[i] == '/' && text[i + 1] == '*')
            {
                sb.Append("  ");
                i += 2;
                while (i < text.Length)
                {
                    if (i + 1 < text.Length && text[i] == '*' && text[i + 1] == '/')
                    {
                        sb.Append("  ");
                        i += 2;
                        break;
                    }

                    sb.Append(text[i] is '\r' or '\n' ? text[i] : ' ');
                    i++;
                }

                continue;
            }

            if (TrySkipStringOrCharLiteral(text, i, out var next))
            {
                sb.Append(text, i, next - i);
                i = next;
                continue;
            }

            sb.Append(text[i]);
            i++;
        }

        return sb.ToString();
    }

    private static string MaskStringAndCharLiterals(string code)
    {
        var chars = code.ToCharArray();
        var i = 0;

        while (i < code.Length)
        {
            if (TrySkipStringOrCharLiteral(code, i, out var next))
            {
                // 统一把整个字符串/字符字面量替换成等长的空字面量（保留成对的定界符），
                // 避免 @"..." / $"..." / """...""" 掩码后出现不成对的引号吃掉后续代码。
                var delimiter = code[i] == '\'' ? '\'' : '"';
                if (next - i >= 2)
                {
                    chars[i] = delimiter;
                    for (var j = i + 1; j < next - 1; j++)
                    {
                        if (chars[j] is not ('\r' or '\n'))
                        {
                            chars[j] = ' ';
                        }
                    }

                    chars[next - 1] = delimiter;
                }

                i = next;
                continue;
            }

            i++;
        }

        return new string(chars);
    }

    private static bool TrySkipCommentOrLiteral(string text, int index, out int nextIndex)
    {
        if (index + 1 < text.Length && text[index] == '/' && text[index + 1] == '/')
        {
            var i = index + 2;
            while (i < text.Length && text[i] is not ('\r' or '\n'))
            {
                i++;
            }

            nextIndex = i;
            return true;
        }

        if (index + 1 < text.Length && text[index] == '/' && text[index + 1] == '*')
        {
            var i = index + 2;
            while (i + 1 < text.Length && !(text[i] == '*' && text[i + 1] == '/'))
            {
                i++;
            }

            nextIndex = i + 1 < text.Length ? i + 2 : text.Length;
            return true;
        }

        return TrySkipStringOrCharLiteral(text, index, out nextIndex);
    }

    private static bool TrySkipStringOrCharLiteral(string text, int index, out int nextIndex)
    {
        var c = text[index];

        // 1. 字符字面量 'x' / '\'' / '}'
        if (c == '\'')
        {
            var i = index + 1;
            while (i < text.Length)
            {
                if (text[i] == '\\')
                {
                    i += 2;
                    continue;
                }

                if (text[i] == '\'')
                {
                    nextIndex = i + 1;
                    return true;
                }

                i++;
            }

            nextIndex = text.Length;
            return true;
        }

        // 2. 原始字符串字面量 """...""" / $"""...""" / $$"""..."""
        var dollarCount = 0;
        var scan = index;
        while (scan < text.Length && text[scan] == '$')
        {
            dollarCount++;
            scan++;
        }

        if (scan + 2 < text.Length && text[scan] == '"' && text[scan + 1] == '"' && text[scan + 2] == '"')
        {
            var quoteCount = 0;
            while (scan < text.Length && text[scan] == '"')
            {
                quoteCount++;
                scan++;
            }

            while (scan < text.Length)
            {
                if (text[scan] == '"')
                {
                    var run = 0;
                    while (scan + run < text.Length && text[scan + run] == '"')
                    {
                        run++;
                    }

                    if (run >= quoteCount)
                    {
                        nextIndex = scan + quoteCount;
                        return true;
                    }

                    scan += run;
                    continue;
                }

                scan++;
            }

            nextIndex = text.Length;
            return true;
        }

        // 3. 逐字字符串 @"..." / $@"..." / @$"..."
        if ((c == '@' && index + 1 < text.Length && text[index + 1] == '"') ||
            (c == '$' && index + 2 < text.Length && text[index + 1] == '@' && text[index + 2] == '"') ||
            (c == '@' && index + 2 < text.Length && text[index + 1] == '$' && text[index + 2] == '"'))
        {
            var isInterpolated = c == '$' || (index + 1 < text.Length && text[index + 1] == '$');
            var i = text.IndexOf('"', index) + 1;
            while (i < text.Length)
            {
                if (isInterpolated && text[i] == '{')
                {
                    if (i + 1 < text.Length && text[i + 1] == '{')
                    {
                        i += 2;
                        continue;
                    }

                    var closeBrace = FindMatchingCloseBrace(text, i);
                    i = closeBrace >= 0 ? closeBrace + 1 : text.Length;
                    continue;
                }

                if (text[i] == '"')
                {
                    if (i + 1 < text.Length && text[i + 1] == '"')
                    {
                        i += 2;
                        continue;
                    }

                    nextIndex = i + 1;
                    return true;
                }

                i++;
            }

            nextIndex = text.Length;
            return true;
        }

        // 4. 普通或插值字符串 "..." / $"..."
        if (c == '"' || (dollarCount == 1 && index + 1 < text.Length && text[index + 1] == '"'))
        {
            var isInterpolated = c == '$';
            var i = isInterpolated ? index + 2 : index + 1;
            while (i < text.Length)
            {
                if (text[i] == '\\')
                {
                    i += 2;
                    continue;
                }

                if (isInterpolated && text[i] == '{')
                {
                    if (i + 1 < text.Length && text[i + 1] == '{')
                    {
                        i += 2;
                        continue;
                    }

                    var closeBrace = FindMatchingCloseBrace(text, i);
                    i = closeBrace >= 0 ? closeBrace + 1 : text.Length;
                    continue;
                }

                if (text[i] == '"')
                {
                    nextIndex = i + 1;
                    return true;
                }

                i++;
            }

            nextIndex = text.Length;
            return true;
        }

        nextIndex = index;
        return false;
    }

    private static int SkipWhitespace(string text, int index)
    {
        while (index < text.Length && char.IsWhiteSpace(text[index]))
        {
            index++;
        }

        return index;
    }

    private static bool StartsWithKeyword(string text, int index, string keyword)
    {
        if (index + keyword.Length > text.Length)
        {
            return false;
        }

        if (!text.AsSpan(index, keyword.Length).SequenceEqual(keyword.AsSpan()))
        {
            return false;
        }

        var after = index + keyword.Length;
        return after == text.Length || (!char.IsLetterOrDigit(text[after]) && text[after] != '_');
    }

    private static int AdvancePastGenericConstraint(string text, int index)
    {
        var i = index + "where".Length;
        while (i < text.Length)
        {
            if (text[i] is '{' or ';' || (text[i] == '=' && i + 1 < text.Length && text[i + 1] == '>'))
            {
                return i;
            }

            if (StartsWithKeyword(text, i, "where") && i > index + 5)
            {
                return i;
            }

            i++;
        }

        return text.Length;
    }

    [GeneratedRegex(@"JsonSerializer\.Serialize(?:ToUtf8Bytes|ToElement|ToDocument|ToNode)?(?:\s*<(?:[^<>;{}]|(?<open><)|(?<-open>>))+(?(open)(?!))>)?\s*\(")]
    private static partial Regex SerializeCallRegex();

    [GeneratedRegex(@"(?<=^|[\r\n;{}])\s*(?:\[[^\]]*\]\s*)*(?:(?:public|private|protected|internal|static|async|virtual|override|sealed|new|partial|extern|unsafe)\s+)*([A-Za-z_][\w\.<>,\s\?\(\)]*(?:\[\s*\])?\??)\s+([A-Za-z_]\w*)(?:\s*<[^>]+>)?\s*\(", RegexOptions.Singleline)]
    private static partial Regex MethodHeaderCandidateRegex();

    [GeneratedRegex(@"\bJsonSerializerOptions\??\s+([A-Za-z_]\w*)\s*(?:=|=>)\s*")]
    private static partial Regex FieldOrPropertyOptionsDeclRegex();

    [GeneratedRegex(@"\b([A-Za-z_]\w*)\.Encoder\s*=\s*[^;]*UnsafeRelaxedJsonEscaping")]
    private static partial Regex EncoderAssignmentRegex();

    [GeneratedRegex(@"(?<=^|[;{}\r\n])\s*(?:(using\s*\(\s*)|(?:using\s+))?(?:(?:var|[A-Za-z_][\w\.<>,\[\]\?\s]*?)\s+)?([A-Za-z_]\w*)\s*=(?![=>])")]
    private static partial Regex AssignmentHeaderRegex();

    [GeneratedRegex(@"\breturn\s+")]
    private static partial Regex ReturnStatementRegex();

    [GeneratedRegex(@"\.(?:Handle|Dispatch|TryAccept|SendAsync|PostAsync)\s*\(")]
    private static partial Regex IpcDispatchCallRegex();

    [GeneratedRegex(@"Assert\.DoesNotContain\s*\(")]
    private static partial Regex DoesNotContainPrefixRegex();

    [GeneratedRegex(@"^options\s*:")]
    private static partial Regex NamedOptionsArgPrefixRegex();

    [GeneratedRegex(@"^[A-Za-z_]\w*$")]
    private static partial Regex SimpleIdentifierRegex();

    [GeneratedRegex(@"^""(?:\\"")?[A-Za-z_][A-Za-z0-9_]*?(?:\\"")?""$")]
    private static partial Regex AsciiPropertyLiteralRegex();

    [GeneratedRegex(@"(?i)(secret|leak|truth|private|memo|hide|spoiler|projection|whisper|answer|canonical|anti_?leak)")]
    private static partial Regex AntiLeakKeywordRegex();
}
