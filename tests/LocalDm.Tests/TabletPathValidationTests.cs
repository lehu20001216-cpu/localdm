using System.IO;
using System.IO.Compression;
using System.Text;
using LocalDm.Core;
using LocalDm.Core.Tablet;

namespace LocalDm.Tests;

public sealed class TabletPathValidationTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-path-validation-" + Guid.NewGuid().ToString("N"));

    public TabletPathValidationTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    [Theory]
    [InlineData("valid-pkg_1.0")]
    [InlineData("pkg123")]
    [InlineData("剧本-01")]
    public void Valid_package_ids_are_accepted(string packageId)
    {
        Assert.Equal(packageId, TabletPathValidation.ValidatePackageId(packageId));
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData(".")]
    [InlineData("..")]
    [InlineData("../outside")]
    [InlineData("a/b")]
    [InlineData(@"a\b")]
    [InlineData("pkg:1")]
    [InlineData("C:\\evil")]
    public void Malicious_package_ids_are_rejected(string packageId)
    {
        Assert.Throws<ArgumentException>(() => TabletPathValidation.ValidatePackageId(packageId));
        Assert.Throws<ArgumentException>(() => TabletPathValidation.ResolveSidecarPath(_root, packageId));
    }

    [Fact]
    public void Asset_root_fingerprint_requires_64_lowercase_hex_chars()
    {
        var valid = new string('a', 64);
        Assert.Equal(valid, TabletPathValidation.ValidateAssetRootFingerprint(valid));

        Assert.Throws<ArgumentException>(() => TabletPathValidation.ValidateAssetRootFingerprint(""));
        Assert.Throws<ArgumentException>(() => TabletPathValidation.ValidateAssetRootFingerprint(new string('A', 64)));
        Assert.Throws<ArgumentException>(() => TabletPathValidation.ValidateAssetRootFingerprint(new string('a', 63)));
        Assert.Throws<ArgumentException>(() => TabletPathValidation.ValidateAssetRootFingerprint("../" + new string('a', 61)));
        Assert.Throws<ArgumentException>(() => TabletPathValidation.ResolveAssetRoot(_root, "pkg", "../escape"));
    }

    [Theory]
    [InlineData("../outside.png")]
    [InlineData(@"..\outside.png")]
    [InlineData("cards/../../outside.png")]
    [InlineData("/etc/passwd")]
    [InlineData(@"C:\Windows\win.ini")]
    [InlineData("")]
    [InlineData("   ")]
    public void ResolveContainedPath_rejects_traversal_and_rooted_paths(string relativePath)
    {
        Assert.Throws<ArgumentException>(() => TabletPathValidation.ResolveContainedPath(_root, relativePath));
    }

    [Fact]
    public void ResolveContainedPath_rejects_sibling_prefix_bypass()
    {
        var baseDir = Path.Combine(_root, "pkg");
        var siblingDir = Path.Combine(_root, "pkg-evil");
        Directory.CreateDirectory(baseDir);
        Directory.CreateDirectory(siblingDir);

        Assert.Throws<ArgumentException>(() => TabletPathValidation.ResolveContainedPath(baseDir, "../pkg-evil/secret.png"));
        var valid = TabletPathValidation.ResolveContainedPath(baseDir, "cards/card-1.png");
        Assert.StartsWith(Path.GetFullPath(baseDir) + Path.DirectorySeparatorChar, valid, StringComparison.Ordinal);
    }

    [Fact]
    public void RgbPngEncoder_produces_valid_zlib_framed_png()
    {
        var rgb = new byte[2 * 2 * 3];
        rgb[0] = 255; rgb[1] = 0; rgb[2] = 0;
        rgb[3] = 0; rgb[4] = 255; rgb[5] = 0;
        rgb[6] = 0; rgb[7] = 0; rgb[8] = 255;
        rgb[9] = 255; rgb[10] = 255; rgb[11] = 255;

        var png = RgbPngEncoder.Encode(rgb, 2, 2);

        Assert.True(png.Length > 33);
        Assert.Equal(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }, png[..8]);
        // Find IDAT chunk and verify zlib header (0x78) and round-trip decompression
        var idatIndex = FindChunk(png, "IDAT");
        Assert.True(idatIndex > 8);
        var idatLen = (png[idatIndex - 4] << 24) | (png[idatIndex - 3] << 16) | (png[idatIndex - 2] << 8) | png[idatIndex - 1];
        var idatData = png.AsSpan(idatIndex + 4, idatLen).ToArray();
        Assert.Equal(0x78, idatData[0]);

        using var input = new MemoryStream(idatData);
        using var zlib = new ZLibStream(input, CompressionMode.Decompress);
        using var raw = new MemoryStream();
        zlib.CopyTo(raw);
        var scanlines = raw.ToArray();
        Assert.Equal(2 * (1 + 2 * 3), scanlines.Length);
        Assert.Equal(0, scanlines[0]);
        Assert.Equal(rgb[..6], scanlines[1..7]);
        Assert.Equal(0, scanlines[7]);
        Assert.Equal(rgb[6..12], scanlines[8..14]);
    }

    private static int FindChunk(byte[] png, string type)
    {
        var needle = Encoding.ASCII.GetBytes(type);
        for (int i = 8; i <= png.Length - 4; i++)
        {
            if (png[i] == needle[0] && png[i + 1] == needle[1] && png[i + 2] == needle[2] && png[i + 3] == needle[3])
            {
                return i;
            }
        }
        return -1;
    }
}
