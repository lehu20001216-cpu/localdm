using System.IO;
using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Diagnostics;

namespace LocalDm.Tests;

[CollectionDefinition("RunLog folder", DisableParallelization = true)]
public sealed class RunLogFolderCollection;

[Collection("RunLog folder")]
public sealed class PcIpcRejectionLogTests
{
    [Fact]
    public void Stale_command_is_logged_with_reason_and_both_revisions_but_not_payload()
    {
        var folder = Path.Combine(Path.GetTempPath(), "localdm-ipc-log-" + Guid.NewGuid().ToString("N"));
        var old = RunLog.Folder;
        RunLog.Folder = folder;
        try
        {
            var epoch = Guid.NewGuid();
            var endpoint = new PcLibraryEndpoint(epoch, () => Array.Empty<LibraryPackageRow>());
            var json = JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid(), epoch,
                revision = 3, command = "library.list", payload = new { text = "玩家私密发言" } });

            Assert.Null(endpoint.Handle(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 4, json));

            var log = File.ReadAllText(Directory.GetFiles(folder).Single());
            Assert.Contains("PcIpc: 拒绝 stale-context 命令=library.list 前端版本=3 宿主版本=4", log);
            Assert.DoesNotContain("玩家私密发言", log);
        }
        finally
        {
            RunLog.Folder = old;
            if (Directory.Exists(folder)) Directory.Delete(folder, recursive: true);
        }
    }
}
