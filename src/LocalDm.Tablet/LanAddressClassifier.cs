using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text.RegularExpressions;

namespace LocalDm.Tablet;

/// <summary>Structured metadata for a candidate LAN URL advertised to player tablets.</summary>
public sealed record LanAddressInfo(
    string Url,
    string Kind,
    string AdapterName,
    bool HasGateway,
    int Rank,
    bool Recommended);

/// <summary>Raw network interface sample used for deterministic classification and ranking.</summary>
public sealed record LanAddressSample(
    IPAddress Address,
    NetworkInterfaceType InterfaceType,
    string Name,
    string Description,
    bool HasIpv4Gateway);

/// <summary>Classifies and ranks host network interfaces so physical gateway-backed LAN adapters outrank virtual/tunnel interfaces.</summary>
public static partial class LanAddressClassifier
{
    private static readonly string[] VirtualSubstrings =
    [
        "virtualbox",
        "vmware",
        "hyper-v",
        "vethernet",
        "host-only",
        "virtual",
        "loopback",
        "docker",
        "podman",
        "tailscale",
        "zerotier",
        "wireguard",
        "openvpn",
        "wintun",
        "tap-windows",
        "clash",
        "mihomo",
        "sing-box",
        "hamachi",
        "radmin",
        "teredo",
        "isatap",
        "npcap",
        "bluetooth",
        "pseudo",
        "tunnel",
        "vpn",
        "softether",
        "sangfor",
        "easyconnect",
    ];

    [GeneratedRegex(@"\b(wsl|vbox|vmnet|tap|tun|utun|veth|wg\d*)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex VirtualTokenRegex();

    public static string ClassifyKind(NetworkInterfaceType interfaceType, string? name, string? description)
    {
        if (interfaceType is NetworkInterfaceType.Tunnel or NetworkInterfaceType.Loopback or NetworkInterfaceType.Ppp)
        {
            return "virtual";
        }

        if (IsVirtualAdapterText(name) || IsVirtualAdapterText(description))
        {
            return "virtual";
        }

        return interfaceType switch
        {
            NetworkInterfaceType.Wireless80211 => "wifi",
            NetworkInterfaceType.Ethernet or NetworkInterfaceType.GigabitEthernet or NetworkInterfaceType.FastEthernetT or NetworkInterfaceType.FastEthernetFx => "ethernet",
            _ => "other",
        };
    }

    public static bool IsVirtualAdapterText(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return false;
        }

        foreach (var pattern in VirtualSubstrings)
        {
            if (value.Contains(pattern, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return VirtualTokenRegex().IsMatch(value);
    }

    public static IReadOnlyList<LanAddressInfo> BuildCandidates(IEnumerable<LanAddressSample> samples, int port)
    {
        ArgumentNullException.ThrowIfNull(samples);

        var candidates = new List<(string Url, string Kind, string AdapterName, bool HasGateway, int Tier, bool IsPrivate, string IpText)>();
        foreach (var sample in samples)
        {
            if (sample.Address.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(sample.Address))
            {
                continue;
            }

            var ipText = sample.Address.ToString();
            if (ipText.StartsWith("169.254.", StringComparison.Ordinal))
            {
                continue;
            }

            var kind = ClassifyKind(sample.InterfaceType, sample.Name, sample.Description);
            var adapterName = ResolveAdapterName(sample.Name, sample.Description);
            var tier = ComputePriorityTier(kind, sample.HasIpv4Gateway);
            var isPrivate = IsPrivateIpv4(sample.Address);
            var url = $"http://{ipText}:{port}/";
            candidates.Add((url, kind, adapterName, sample.HasIpv4Gateway, tier, isPrivate, ipText));
        }

        var ordered = candidates
            .OrderBy(c => c.Tier)
            .ThenByDescending(c => c.IsPrivate)
            .ThenBy(c => c.IpText, StringComparer.Ordinal)
            .GroupBy(c => c.Url, StringComparer.Ordinal)
            .Select(g => g.First())
            .ToList();

        var result = new List<LanAddressInfo>(ordered.Count);
        for (var i = 0; i < ordered.Count; i++)
        {
            var item = ordered[i];
            var recommended = i == 0 && !string.Equals(item.Kind, "virtual", StringComparison.Ordinal);
            result.Add(new LanAddressInfo(item.Url, item.Kind, item.AdapterName, item.HasGateway, i, recommended));
        }

        return result;
    }

    public static LanAddressInfo CreateLoopbackFallback(string localUrl) =>
        new(localUrl, "other", "本机回环", HasGateway: false, Rank: 0, Recommended: false);

    private static string ResolveAdapterName(string? name, string? description)
    {
        var desc = description?.Trim();
        if (!string.IsNullOrEmpty(desc))
        {
            return desc;
        }

        var trimmedName = name?.Trim();
        return string.IsNullOrEmpty(trimmedName) ? "本机网卡" : trimmedName;
    }

    private static int ComputePriorityTier(string kind, bool hasGateway) => (kind, hasGateway) switch
    {
        ("wifi", true) => 0,
        ("ethernet", true) => 1,
        ("other", true) => 2,
        ("wifi", false) => 3,
        ("ethernet", false) => 4,
        ("other", false) => 5,
        ("virtual", true) => 6,
        _ => 7,
    };

    private static bool IsPrivateIpv4(IPAddress address)
    {
        var bytes = address.GetAddressBytes();
        if (bytes.Length != 4)
        {
            return false;
        }

        return bytes[0] == 10
            || (bytes[0] == 172 && bytes[1] is >= 16 and <= 31)
            || (bytes[0] == 192 && bytes[1] == 168);
    }
}
