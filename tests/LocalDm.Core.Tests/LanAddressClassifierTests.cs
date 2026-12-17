using System.Net;
using System.Net.NetworkInformation;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class LanAddressClassifierTests
{
    [Fact]
    public void Virtual_192_168_56_adapter_is_classified_as_virtual_and_never_outranks_physical_gateway_lan()
    {
        var samples = new[]
        {
            new LanAddressSample(
                IPAddress.Parse("192.168.56.1"),
                NetworkInterfaceType.Ethernet,
                "Ethernet 2",
                "VirtualBox Host-Only Ethernet Adapter",
                HasIpv4Gateway: false),
            new LanAddressSample(
                IPAddress.Parse("10.0.12.8"),
                NetworkInterfaceType.Wireless80211,
                "WLAN",
                "Intel(R) Wi-Fi 6E AX211",
                HasIpv4Gateway: true),
            new LanAddressSample(
                IPAddress.Parse("172.16.4.22"),
                NetworkInterfaceType.Ethernet,
                "以太网",
                "Realtek PCIe GbE Family Controller",
                HasIpv4Gateway: true),
        };

        var items = LanAddressClassifier.BuildCandidates(samples, 5189);

        Assert.Equal(3, items.Count);

        Assert.Equal("http://10.0.12.8:5189/", items[0].Url);
        Assert.Equal("wifi", items[0].Kind);
        Assert.Equal("Intel(R) Wi-Fi 6E AX211", items[0].AdapterName);
        Assert.True(items[0].HasGateway);
        Assert.Equal(0, items[0].Rank);
        Assert.True(items[0].Recommended);

        Assert.Equal("http://172.16.4.22:5189/", items[1].Url);
        Assert.Equal("ethernet", items[1].Kind);
        Assert.Equal("Realtek PCIe GbE Family Controller", items[1].AdapterName);
        Assert.True(items[1].HasGateway);
        Assert.Equal(1, items[1].Rank);
        Assert.False(items[1].Recommended);

        Assert.Equal("http://192.168.56.1:5189/", items[2].Url);
        Assert.Equal("virtual", items[2].Kind);
        Assert.Equal("VirtualBox Host-Only Ethernet Adapter", items[2].AdapterName);
        Assert.False(items[2].HasGateway);
        Assert.Equal(2, items[2].Rank);
        Assert.False(items[2].Recommended);
    }

    [Theory]
    [InlineData(NetworkInterfaceType.Ethernet, "vEthernet (WSL)", "Hyper-V Virtual Ethernet Adapter", "virtual")]
    [InlineData(NetworkInterfaceType.Ethernet, "VMware Network Adapter VMnet8", "VMware Virtual Ethernet Adapter", "virtual")]
    [InlineData(NetworkInterfaceType.Ethernet, "TAP-Windows Adapter V9", "OpenVPN TAP", "virtual")]
    [InlineData(NetworkInterfaceType.Tunnel, "utun4", "WireGuard Tunnel", "virtual")]
    [InlineData(NetworkInterfaceType.Ethernet, "tun0", "Clash Meta TUN", "virtual")]
    [InlineData(NetworkInterfaceType.Wireless80211, "WLAN", "Intel(R) Wi-Fi 6E AX211", "wifi")]
    [InlineData(NetworkInterfaceType.Ethernet, "以太网", "Realtek PCIe GbE", "ethernet")]
    public void Classifies_virtual_and_physical_adapters_accurately(
        NetworkInterfaceType interfaceType,
        string name,
        string description,
        string expectedKind)
    {
        Assert.Equal(expectedKind, LanAddressClassifier.ClassifyKind(interfaceType, name, description));
    }

    [Fact]
    public void Virtual_adapter_with_gateway_still_ranks_below_physical_adapter_and_is_not_recommended_when_alone()
    {
        var onlyVirtual = LanAddressClassifier.BuildCandidates(
        [
            new LanAddressSample(
                IPAddress.Parse("198.18.0.1"),
                NetworkInterfaceType.Ethernet,
                "Meta",
                "Clash TUN Virtual Adapter",
                HasIpv4Gateway: true),
        ], 5188);

        var single = Assert.Single(onlyVirtual);
        Assert.Equal("virtual", single.Kind);
        Assert.False(single.Recommended);

        var mixed = LanAddressClassifier.BuildCandidates(
        [
            new LanAddressSample(
                IPAddress.Parse("198.18.0.1"),
                NetworkInterfaceType.Ethernet,
                "Meta",
                "Clash TUN Virtual Adapter",
                HasIpv4Gateway: true),
            new LanAddressSample(
                IPAddress.Parse("172.16.0.12"),
                NetworkInterfaceType.Ethernet,
                "以太网",
                "Intel I225-V",
                HasIpv4Gateway: false),
        ], 5188);

        Assert.Equal("http://172.16.0.12:5188/", mixed[0].Url);
        Assert.Equal("ethernet", mixed[0].Kind);
        Assert.True(mixed[0].Recommended);
        Assert.Equal("virtual", mixed[1].Kind);
        Assert.False(mixed[1].Recommended);
    }

    [Fact]
    public void Filters_loopback_and_link_local_and_deduplicates_urls()
    {
        var items = LanAddressClassifier.BuildCandidates(
        [
            new LanAddressSample(IPAddress.Loopback, NetworkInterfaceType.Loopback, "lo", "Loopback", false),
            new LanAddressSample(IPAddress.Parse("169.254.10.2"), NetworkInterfaceType.Ethernet, "eth0", "Link-local", false),
            new LanAddressSample(IPAddress.Parse("10.0.0.5"), NetworkInterfaceType.Ethernet, "eth1", "Realtek PCIe", true),
            new LanAddressSample(IPAddress.Parse("10.0.0.5"), NetworkInterfaceType.Ethernet, "eth1", "Realtek PCIe", false),
        ], 5188);

        var item = Assert.Single(items);
        Assert.Equal("http://10.0.0.5:5188/", item.Url);
        Assert.True(item.HasGateway);
        Assert.True(item.Recommended);
    }

    [Fact]
    public void Loopback_fallback_has_safe_other_kind_and_is_not_recommended()
    {
        var fallback = LanAddressClassifier.CreateLoopbackFallback("http://127.0.0.1:5188/");
        Assert.Equal("http://127.0.0.1:5188/", fallback.Url);
        Assert.Equal("other", fallback.Kind);
        Assert.False(fallback.HasGateway);
        Assert.False(fallback.Recommended);
        Assert.Equal(0, fallback.Rank);
    }
}
