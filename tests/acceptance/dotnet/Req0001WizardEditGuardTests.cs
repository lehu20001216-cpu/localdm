using System.Text.Json;
using LocalDm.App.PcUi;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0001（Stitch S2-02）：导入向导里海报指派、两份 BGM 识别文本、BGM 音轨绑定这 4 项编辑，
// 前端契约（apps/pc-ui/src/pc-shell-contract.ts）允许发送，宿主通信守卫必须放行并原样交出，
// 且识别文本的长度上限要和宿主路由（16384 字符）一致，否则请求被丢弃、界面等到超时。
public sealed class Req0001WizardEditGuardTests
{
    private static bool Accept(PcIpcGuard guard, Guid epoch, string operation, int row, int column, int cell, string value, out PcRequest? request) =>
        guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 3,
            JsonSerializer.Serialize(new
            {
                version = 1,
                requestId = Guid.NewGuid(),
                epoch,
                revision = 3,
                command = "wizard.edit",
                payload = new { operation, row, column, cell, value },
            }),
            out request, out _);

    public static TheoryData<string, int, int, int, string> ContractEdits => new()
    {
        { "role-poster", 0, 0, 0, "" },
        { "role-poster", 7, 0, 0, "role-03" },
        { "role-poster", 41, 2, 5, "海报指派的角色编号" },
        { "bgm-tracklist-ocr", 0, 0, 0, "01 序曲\n02 夜行\t3:12\n" },
        { "bgm-tracklist-ocr", 3, 1, 9, "" },
        { "bgm-usage-ocr", 12, 0, 4, "第一幕：曲目 1\r\n第二幕：曲目 2" },
        { "bgm-track-audio", 0, 0, 0, "" },
        { "bgm-track-audio", 19, 3, 2, "audio/bgm/track-19.mp3" },
    };

    [Theory]
    [MemberData(nameof(ContractEdits))]
    public void REQ0001_ContractWizardEdits_AreAcceptedAndPassedThrough(string operation, int row, int column, int cell, string value)
    {
        var epoch = Guid.NewGuid();
        Assert.True(Accept(new PcIpcGuard(epoch), epoch, operation, row, column, cell, value, out var request),
            $"通信守卫丢弃了前端契约允许的向导编辑：{operation} row={row}");
        Assert.Equal(PcCommand.WizardEdit, request!.Command);
        Assert.Equal(new PcWizardEdit(operation, row, column, cell, value), request.Edit);
    }

    [Theory]
    [InlineData("bgm-tracklist-ocr")]
    [InlineData("bgm-usage-ocr")]
    public void REQ0001_OcrText_UpToRouterLimit_IsAccepted(string operation)
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        foreach (var length in new[] { 8193, 12000, 16384 })
        {
            Assert.True(Accept(guard, epoch, operation, 2, 0, 0, new string('字', length), out _),
                $"{length} 字的识别文本应放行（宿主路由上限 16384）");
        }
        Assert.False(Accept(guard, epoch, operation, 2, 0, 0, new string('字', 16385), out _), "超过 16384 字仍应拒绝");
        Assert.False(Accept(guard, epoch, operation, 2, 0, 0, "含控制字符\u0001", out _), "控制字符仍应拒绝");
    }

    [Theory]
    [InlineData("role-poster")]
    [InlineData("bgm-track-audio")]
    [InlineData("flow-hint")]
    public void REQ0001_NonOcrEdits_KeepTheir8192Limit(string operation)
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        Assert.False(Accept(guard, epoch, operation, 0, 0, 0, new string('字', 8193), out _), $"{operation} 的 8192 上限不应被放宽");
    }

    [Fact]
    public void REQ0001_ExistingEditsAndBounds_Unchanged()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        Assert.True(Accept(guard, epoch, "flow-hint", 5, 1, 0, new string('字', 8192), out _));
        Assert.False(Accept(guard, epoch, "arbitrary-method", 0, 0, 0, "x", out _));
        Assert.False(Accept(guard, epoch, "role-poster", -1, 0, 0, "x", out _));
        Assert.False(Accept(guard, epoch, "bgm-track-audio", 100001, 0, 0, "x", out _));
    }
}
