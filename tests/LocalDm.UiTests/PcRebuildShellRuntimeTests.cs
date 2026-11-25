using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;

namespace LocalDm.UiTests;

public sealed class PcRebuildShellRuntimeTests
{
    [Fact]
    public Task SessionActionsUseExistingViewModelAndAuthoritativeRevision() =>
        UiScaleVisualTests.WithHostWindowAsync(async (_, shell) =>
        {
            var router = new PcShellCommandRouter(shell);
            var before = router.Snapshot();
            Assert.True(before.Session.HasSession);
            Assert.Equal(shell.Host.Session.Revision, before.Session.Revision);
            Assert.Equal(shell.Host.Session.Hint, before.Session.Guidance);
            Assert.True(shell.Host.Session.CanPauseResume);
            var request = new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 0, PcCommand.SessionPauseResume, null);
            Assert.IsType<PcCommandReceipt>(router.Dispatch(request));
            var deadline = DateTime.UtcNow.AddSeconds(10);
            while (shell.Host.Session.Revision == before.Session.Revision && DateTime.UtcNow < deadline) await Task.Delay(30);
            Assert.True(shell.Host.Session.Revision > before.Session.Revision);
            var after = router.Snapshot();
            Assert.Equal(shell.Host.Session.SessionStateText, after.Session.State);
            Assert.Equal(shell.Host.Session.Revision, after.Session.Revision);
            Assert.Null(router.Dispatch(request with { Command = PcCommand.SessionStart }));
        });
}
