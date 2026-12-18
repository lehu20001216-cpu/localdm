using System.Net;
using System.Net.NetworkInformation;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class LanAddressMonitorTests
{
    private sealed class FakeNetworkAddressChangeSource : INetworkAddressChangeSource
    {
        public int SubscriberCount { get; private set; }
        private NetworkAddressChangedEventHandler? _handlers;

        public event NetworkAddressChangedEventHandler? NetworkAddressChanged
        {
            add
            {
                _handlers += value;
                SubscriberCount++;
            }
            remove
            {
                _handlers -= value;
                SubscriberCount = Math.Max(0, SubscriberCount - 1);
            }
        }

        public void Raise() => _handlers?.Invoke(this, EventArgs.Empty);
    }

    [Fact]
    public void Debounces_rapid_network_changes_and_unsubscribes_on_stop_and_dispose()
    {
        var source = new FakeNetworkAddressChangeSource();
        var clock = new ManualTimeProvider(DateTimeOffset.UtcNow);
        var refreshCount = 0;

        using var monitor = new LanAddressMonitor(
            () => Interlocked.Increment(ref refreshCount),
            source,
            debounceDelay: TimeSpan.FromMilliseconds(300),
            timeProvider: clock);

        Assert.Equal(0, source.SubscriberCount);
        monitor.Start();
        Assert.Equal(1, source.SubscriberCount);

        // Rapid NIC flaps within the debounce window coalesce into a single refresh.
        source.Raise();
        clock.Advance(TimeSpan.FromMilliseconds(150));
        source.Raise();
        clock.Advance(TimeSpan.FromMilliseconds(150));
        Assert.Equal(0, refreshCount);

        clock.Advance(TimeSpan.FromMilliseconds(160));
        Assert.Equal(1, refreshCount);

        // Stop unsubscribes cleanly and suppresses further events.
        monitor.Stop();
        Assert.Equal(0, source.SubscriberCount);
        source.Raise();
        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, refreshCount);

        // Restart then Dispose also unsubscribes cleanly.
        monitor.Start();
        Assert.Equal(1, source.SubscriberCount);
        monitor.Dispose();
        Assert.Equal(0, source.SubscriberCount);
    }

    [Fact]
    public void Reconcile_upgrades_from_loopback_fallback_when_real_wifi_nic_comes_up()
    {
        const string loopback = "http://127.0.0.1:5188/";
        var initial = LanAddressSelectionHelper.Reconcile([], null, [], loopback);
        Assert.Equal(loopback, initial.SelectedUrl);
        Assert.Single(initial.Candidates);

        var wifi = LanAddressClassifier.BuildCandidates(
        [
            new LanAddressSample(IPAddress.Parse("192.168.1.42"), NetworkInterfaceType.Wireless80211, "WLAN", "Intel Wi-Fi 6", true),
        ], 5188);

        var updated = LanAddressSelectionHelper.Reconcile(initial.Candidates, initial.SelectedUrl, wifi, loopback);
        Assert.True(updated.ListChanged);
        Assert.True(updated.SelectionChanged);
        Assert.Equal("http://192.168.1.42:5188/", updated.SelectedUrl);
    }

    [Fact]
    public void Reconcile_preserves_valid_user_selection_and_falls_back_when_selected_nic_drops()
    {
        const string loopback = "http://127.0.0.1:5188/";
        var initialCandidates = LanAddressClassifier.BuildCandidates(
        [
            new LanAddressSample(IPAddress.Parse("192.168.1.42"), NetworkInterfaceType.Wireless80211, "WLAN", "Intel Wi-Fi 6", true),
            new LanAddressSample(IPAddress.Parse("10.0.0.12"), NetworkInterfaceType.Ethernet, "Ethernet", "Realtek PCIe", true),
        ], 5188);

        // User explicitly picked Ethernet.
        var userSelected = "http://10.0.0.12:5188/";
        var kept = LanAddressSelectionHelper.Reconcile(initialCandidates, userSelected, initialCandidates, loopback);
        Assert.False(kept.ListChanged);
        Assert.False(kept.SelectionChanged);
        Assert.Equal(userSelected, kept.SelectedUrl);

        // Ethernet disconnects; only Wi-Fi remains -> auto-switches to Wi-Fi.
        var wifiOnly = initialCandidates.Where(c => c.Url != userSelected).ToArray();
        var switched = LanAddressSelectionHelper.Reconcile(initialCandidates, userSelected, wifiOnly, loopback);
        Assert.True(switched.ListChanged);
        Assert.True(switched.SelectionChanged);
        Assert.Equal("http://192.168.1.42:5188/", switched.SelectedUrl);
    }
}
