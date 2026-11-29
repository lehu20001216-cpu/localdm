using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;

namespace LocalDm.Tests;

public sealed class PcRebuildLibraryEndpointTests
{
    [Fact]
    public void EndpointReturnsOnlyProjectedReadOnlyDataAndNeverCallsCatalogForRejectedOrigin()
    {
        var epoch = Guid.NewGuid();
        var calls = 0;
        var endpoint = new PcLibraryEndpoint(epoch, () => { calls++; return Array.Empty<LibraryPackageRow>(); });
        var id = Guid.NewGuid();
        var json = JsonSerializer.Serialize(new { version = 1, requestId = id, epoch,
            revision = 0, command = "library.list", payload = new Dictionary<string, object>() });
        Assert.Null(endpoint.Handle("https://invalid.example/", PcIpcGuard.DocumentUri, 0, json));
        Assert.Equal(0, calls);
        var response = endpoint.Handle(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 0, json);
        Assert.NotNull(response);
        using var result = JsonDocument.Parse(response!);
        Assert.True(result.RootElement.GetProperty("ok").GetBoolean());
        Assert.Equal(id, result.RootElement.GetProperty("requestId").GetGuid());
        Assert.Equal(0, result.RootElement.GetProperty("data").GetArrayLength());
        Assert.Equal(1, calls);
        Assert.Null(endpoint.Handle(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 0, json));
        Assert.Equal(1, calls);
    }

    [Fact]
    public void GuardAcceptsLibrarySelectCommand()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        var json = JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = 3,
            command = "library.select",
            payload = new { packageId = "pkg-1", packageVersion = "1", identity = "hash-1" }
        });

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 3, json, out var req, out _));
        Assert.Equal(PcCommand.LibrarySelect, req!.Command);
        Assert.Equal("pkg-1", req.Package!.PackageId);
    }
}
