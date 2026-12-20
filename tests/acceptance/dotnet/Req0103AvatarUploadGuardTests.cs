using System.Text.Json;
using LocalDm.App.PcUi;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0103（B7）：PC 换头像时超过约 48KB 的图片会被 PcIpcGuard 的 65536 整包上限拒掉。
// 合法的 library.replace-role-avatar 消息（含 49KB+ 图片 Base64）必须放行，同时超限非头像命令仍被拒。
public sealed class Req0103AvatarUploadGuardTests
{
    private static string BuildAvatarEnvelope(Guid epoch, int rawImageBytes)
    {
        var base64 = Convert.ToBase64String(new byte[rawImageBytes]);
        var dataUrl = $"data:image/jpeg;base64,{base64}";
        return JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = 1,
            command = "library.replace-role-avatar",
            payload = new
            {
                package = new
                {
                    packageId = "pkg-test",
                    packageVersion = "1.0.0",
                    identity = "id-test",
                },
                roleId = "role-01",
                dataUrl,
            },
        });
    }

    [Fact]
    public void REQ0103_AvatarUpload_Over48KB_IsAccepted()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        var json = BuildAvatarEnvelope(epoch, 49 * 1024);
        Assert.True(json.Length > 65536, "构造的测试消息长度应大于 65536 以复现 B7。");

        var accepted = guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, json, out var request, out var error);
        Assert.True(accepted, $"合法的 49KB 头像上传被通信守卫拒绝：{error} (length={json.Length})");
        Assert.Equal(PcCommand.LibraryReplaceRoleAvatar, request!.Command);
    }

    [Fact]
    public void REQ0103_NonAvatarCommand_Over65536_StillRejected()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        var json = JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = 1,
            command = "library.list",
            payload = new { padding = new string('x', 70000) },
        });
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, json, out _, out _));
    }
}
