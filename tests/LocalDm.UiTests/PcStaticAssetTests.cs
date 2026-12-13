using System.IO;
using LocalDm.App.PcUi;

namespace LocalDm.UiTests;

/// <summary>电脑页面由程序自己提供，只能读到打包目录里的文件。</summary>
public sealed class PcStaticAssetTests : IDisposable
{
    private readonly string _base = Directory.CreateTempSubdirectory("localdm-asset-").FullName;
    private readonly string _root;

    public PcStaticAssetTests()
    {
        _root = Path.Combine(_base, "pc-ui");
        Directory.CreateDirectory(Path.Combine(_root, "assets"));
        File.WriteAllText(Path.Combine(_root, "index.html"), "x");
        File.WriteAllText(Path.Combine(_root, "other.js"), "x");
        File.WriteAllText(Path.Combine(_root, "assets", "app.js"), "x");
        File.WriteAllText(Path.Combine(_root, "assets", "notes.txt"), "x");
        File.WriteAllText(Path.Combine(_base, "secret.js"), "x");
    }

    public void Dispose() => Directory.Delete(_base, recursive: true);

    [Theory]
    [InlineData("/index.html", "text/html; charset=utf-8")]
    [InlineData("/assets/app.js", "text/javascript; charset=utf-8")]
    public void Packaged_files_are_served_with_their_type(string path, string contentType) =>
        Assert.Equal(contentType, PcStaticAsset.Resolve(_root, path)?.ContentType);

    [Theory]
    [InlineData("/assets/missing.js")]
    [InlineData("/assets/notes.txt")]
    [InlineData("/other.js")]
    [InlineData("/assets/../other.js")]
    [InlineData("/assets/..%2Fother.js")]
    [InlineData("/assets/..%5C..%5Csecret.js")]
    [InlineData("/assets/%2e%2e/%2e%2e/secret.js")]
    [InlineData("/seat-image/abc")]
    public void Anything_else_is_not_served(string path) => Assert.Null(PcStaticAsset.Resolve(_root, path));
}
