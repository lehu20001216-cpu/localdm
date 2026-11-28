using System.Diagnostics;
using System.IO;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class ProcessJobTrackerTests
{
    [Fact]
    public void WindowsJobTracker_kills_attached_child_process_when_disposed()
    {
        if (!OperatingSystem.IsWindows())
        {
            return;
        }

        using var proc = Process.Start(new ProcessStartInfo
        {
            FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "cmd.exe"),
            Arguments = "/c ping -n 30 127.0.0.1 >nul",
            CreateNoWindow = true,
            UseShellExecute = false,
        });
        Assert.NotNull(proc);

        try
        {
            using (var tracker = new WindowsProcessJobTracker())
            {
                Assert.True(tracker.Attach(proc!));
                Assert.False(proc.HasExited);
            }

            // Job 句柄关闭后，系统内核应立即终止关联的子进程（KILL_ON_JOB_CLOSE）。
            Assert.True(proc!.WaitForExit(3000));
        }
        finally
        {
            if (!proc!.HasExited)
            {
                try { proc.Kill(entireProcessTree: true); } catch { }
            }
        }
    }
}
