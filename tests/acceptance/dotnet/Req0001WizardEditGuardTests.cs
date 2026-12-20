using System.Text.Json;
using LocalDm.App.PcUi;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0001（Stitch S2-02）：导入向导里海报指派、两份 BGM 识别文本、BGM 音轨绑定这 4 项编辑，
// 前端契约（apps/pc-ui/src/pc-shell-contract.ts）允许发送，宿主通信守卫必须放行，
// 且识别文本的长度上限要和宿主路由（16384 字符）一致，否则请求被丢弃、界面等到超时。
public sealed class Req0001WizardEditGuardTests
{
    private static bool Accept(PcIpcGuard guard, Guid epoch, string operation, string value) =>
        guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 3,
            JsonSerializer.Serialize(new
            {
                version = 1,
                requestId = Guid.NewGuid(),
                epoch,
                revision = 3,
                command = "wizard.edit",
                payload = new { operation, row = 0, column = 0, cell = 0, value },
            }),
            out _, out _);

    [Theory]
    [InlineData("role-poster")]
    [InlineData("bgm-tracklist-ocr")]
    [InlineData("bgm-usage-ocr")]
    [InlineData("bgm-track-audio")]
    public void REQ0001_ContractWizardEdits_AreAcceptedByGuard(string operation)
    {
        var epoch = Guid.NewGuid();
        Assert.True(Accept(new PcIpcGuard(epoch), epoch, operation, "x"),
            $"通信守卫丢弃了前端契约允许的向导编辑：{operation}");
    }

    [Theory]
    [InlineData("bgm-tracklist-ocr")]
    [InlineData("bgm-usage-ocr")]
    public void REQ0001_OcrText_UpToRouterLimit_IsAccepted(string operation)
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        Assert.True(Accept(guard, epoch, operation, new string('字', 16384)), "16384 字的识别文本应放行（与宿主路由上限一致）");
        Assert.False(Accept(guard, epoch, operation, new string('字', 16385)), "超过 16384 字仍应拒绝");
    }

    [Fact]
    public void REQ0001_OtherEdits_KeepTheirOriginalLimit()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        Assert.True(Accept(guard, epoch, "flow-hint", new string('字', 8192)));
        Assert.False(Accept(guard, epoch, "flow-hint", new string('字', 8193)), "其他编辑项的 8192 上限不应被放宽");
        Assert.False(Accept(guard, epoch, "arbitrary-method", "x"));
    }
}
