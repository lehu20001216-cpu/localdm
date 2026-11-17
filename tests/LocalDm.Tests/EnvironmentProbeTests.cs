using System.Globalization;
using System.Runtime.InteropServices;
using LocalDm.Infrastructure.Diagnostics;

namespace LocalDm.Tests;

/// <summary>
/// 建立「测试能发现并通过」与目标平台前提的实证基线；不是产品行为测试。
/// </summary>
public sealed class EnvironmentProbeTests
{
    [Fact]
    public void RunsOnTargetWindows64Bit()
    {
        Assert.True(OperatingSystem.IsWindows(), "目标平台为 Windows。");
        Assert.Equal(Architecture.X64, RuntimeInformation.ProcessArchitecture);
    }

    [Fact]
    public void RedactionRemovesKeyLikeValues()
    {
        var redacted = RedactedLog.Redact("请求头 Authorization: Bearer sk-abcdef123456 失败");

        Assert.DoesNotContain("sk-abcdef123456", redacted, StringComparison.Ordinal);
        Assert.Contains("失败", redacted, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("access_token=ya29.abcdef 失败", "ya29.abcdef")]
    [InlineData("client_secret: GOCSPX-xyz123 失败", "GOCSPX-xyz123")]
    [InlineData("refresh_token=1//0gAbc 失败", "1//0gAbc")]
    public void RedactionCoversCompoundKeyNames(string line, string secret)
    {
        var redacted = RedactedLog.Redact(line);

        Assert.DoesNotContain(secret, redacted, StringComparison.Ordinal);
        Assert.Contains("失败", redacted, StringComparison.Ordinal);
    }

    [Fact]
    public void ChineseCultureIsAvailableForUi()
    {
        Assert.False(string.IsNullOrWhiteSpace(CultureInfo.GetCultureInfo("zh-CN").DisplayName));
    }
}
