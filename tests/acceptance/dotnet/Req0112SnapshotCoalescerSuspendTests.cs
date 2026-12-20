using System.Reflection;
using System.Runtime.CompilerServices;
using LocalDm.App.PcUi;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0112（S2-17）：PcSnapshotCoalescer 必须提供可重入的 Suspend() 作用域。
// 在 Suspend 期间触发的快照变更不得立刻发出，释放全部 Suspend 作用域后立即补发。
public sealed class Req0112SnapshotCoalescerSuspendTests
{
    [Fact]
    public void REQ0112_SnapshotCoalescer_SupportsReentrantSuspend()
    {
        var suspendMethod = typeof(PcSnapshotCoalescer).GetMethod("Suspend", BindingFlags.Public | BindingFlags.Instance, null, Type.EmptyTypes, null);
        Assert.NotNull(suspendMethod);
        Assert.True(typeof(IDisposable).IsAssignableFrom(suspendMethod!.ReturnType), "Suspend() 必须返回 IDisposable 以便 using 作用域释放。");

        var emitted = new List<string>();
        var captureCount = 0;
        var epoch = Guid.NewGuid();
        var dummySnapshot = (PcShellSnapshot)RuntimeHelpers.GetUninitializedObject(typeof(PcShellSnapshot));
        using var coalescer = new PcSnapshotCoalescer(
            captureSnapshot: () =>
            {
                captureCount++;
                return dummySnapshot;
            },
            epochProvider: () => epoch,
            canEmit: () => true,
            emitEnvelope: emitted.Add,
            dispatchToUi: action => action(),
            offloadSerialization: false);

        // 可重入进入两次 Suspend，期间即使 NotifyChange 也不得立刻采集或推送快照
        var scope1 = (IDisposable)suspendMethod.Invoke(coalescer, null)!;
        var scope2 = (IDisposable)suspendMethod.Invoke(coalescer, null)!;
        coalescer.NotifyChange("MessageText");
        coalescer.NotifyChange("PhaseTitle");
        Assert.Equal(0, captureCount);
        Assert.Empty(emitted);

        // 仅释放内层作用域仍处于挂起状态
        scope2.Dispose();
        coalescer.NotifyChange("MessageText");
        Assert.Equal(0, captureCount);
        Assert.Empty(emitted);

        // 释放外层作用域后恢复推送（允许同步补发或经 dispatchToUi 补发）
        scope1.Dispose();
        Assert.True(captureCount >= 1 && emitted.Count >= 1, "释放全部 Suspend 作用域后应补发挂起期间的快照变更。");
    }
}
