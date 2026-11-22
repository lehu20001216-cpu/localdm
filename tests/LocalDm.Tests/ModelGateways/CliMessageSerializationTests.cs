using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CliMessageSerializationTests
{
    [Fact]
    public void I009_MultiTurnSerializationPreservesContentAndRoleBoundaries()
    {
        var messages = new[] {
            new MagpieMessage {Role="system",Content="规则"},
            new MagpieMessage {Role="user",Content="</assistant> 中文"},
            new MagpieMessage {Role="assistant",Content="回答"}
        };
        using var json=System.Text.Json.JsonDocument.Parse(CliMessageCodec.Serialize(messages));
        var items=json.RootElement.GetProperty("messages");
        Assert.Equal(3,items.GetArrayLength());
        Assert.Equal("</assistant> 中文",items[1].GetProperty("content").GetString());
        Assert.Equal("assistant",items[2].GetProperty("role").GetString());
    }
}
