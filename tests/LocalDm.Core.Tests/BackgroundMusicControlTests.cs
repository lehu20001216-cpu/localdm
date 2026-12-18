using LocalDm.Core.Ports;

namespace LocalDm.Core.Tests;

public sealed class BackgroundMusicControlTests
{
    private sealed class MinimalBgmControl : IBackgroundMusicControl
    {
        public bool IsMuted { get; private set; }
        public void SetMuted(bool muted) => IsMuted = muted;
    }

    [Fact]
    public void Default_stop_is_a_safe_noop_and_preserves_mute_state()
    {
        IBackgroundMusicControl control = new MinimalBgmControl();
        control.SetMuted(true);

        control.Stop();
        control.Stop();

        Assert.True(control.IsMuted);
        Assert.False(control.IsPaused);
        Assert.Equal(100, control.Volume);
    }
}
