using LocalDm.App.PcUi;

namespace LocalDm.Tests;

public sealed class PcPublicCoverTests
{
    private static PublicCover Sample(byte marker) =>
        new("fixture", "1", new string('a', 64), [marker], "", null, () => true);

    [Fact]
    public void P3_returns_only_the_current_approved_derivative_during_public_hosting()
    {
        var current = Sample(1);
        Assert.Same(current.Jpeg, PcShellCommandRouter.ResolveBackdrop("Playing", current, current.Hash));
        Assert.Same(current.Jpeg, PcShellCommandRouter.ResolveBackdrop("Paused", current, current.Hash));
        foreach (var phase in new[] { "Prepared", "Revealed", "Completed", "Unknown" })
            Assert.Null(PcShellCommandRouter.ResolveBackdrop(phase, current, current.Hash));
    }

    [Fact]
    public void P3_never_accepts_a_stale_hash_a_path_or_a_revoked_cover()
    {
        var current = Sample(2);
        var previous = Sample(1);
        foreach (var key in new[] { "", "../image", "file:///denied", previous.Hash, current.Hash.ToUpperInvariant(), current.Hash + "/extra" })
            Assert.Null(PcShellCommandRouter.ResolveBackdrop("Playing", current, key));
        Assert.Null(PcShellCommandRouter.ResolveBackdrop("Playing", null, current.Hash));
    }
}
