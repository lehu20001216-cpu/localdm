using System.IO;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

/// <summary>一个线索文件夹里按文件名分了几轮，导入时拆成几组；不拆的话几轮搜证会挂同一组。</summary>
public sealed class ImportClueRoundSplitTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "clue-split-" + Guid.NewGuid().ToString("N"));

    public ImportClueRoundSplitTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
    }

    private IReadOnlyList<ScriptGroup> Scan(params string[] files)
    {
        foreach (var file in files.Append("组织者手册/01.jpg"))
        {
            var path = Path.Combine(_root, file);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, file);
        }
        var service = new ScriptImportService(new ScriptImportOptions { DataRoot = _root });
        return service.Scan(_root).Groups.Where(g => g.Kind != ScriptGroupKind.Organizer).ToArray();
    }

    private static string[] Names(ScriptGroup group) => group.Files.Select(f => Path.GetFileNameWithoutExtension(f)!).ToArray();

    [Fact]
    public void 按名字前缀拆成几组_都还是线索()
    {
        var groups = Scan(
            "线索/甲轮1-10.jpg", "线索/甲轮1-10背面.jpg", "线索/甲轮11-20.jpg", "线索/甲轮11-20背面.jpg",
            "线索/乙轮21-30.jpg", "线索/乙轮21-30背面.jpg",
            "线索/真相碎片31-40.jpg", "线索/真相碎片31-40背面.jpg");

        // 名字里带「真相」也跟着文件夹走，仍是线索
        Assert.All(groups, g => Assert.Equal(ScriptGroupKind.Material, g.Kind));
        Assert.Equal(["乙轮", "甲轮", "真相碎片"], groups.Select(g => g.Name).Order(StringComparer.Ordinal));
        Assert.Equal(8, groups.Sum(g => g.Files.Count));
        Assert.Equal(3, groups.Select(g => g.RelativePath).Distinct().Count());
        Assert.All(groups, g => Assert.StartsWith("线索/", g.RelativePath));
    }

    [Fact]
    public void 组里按数字排_背面紧跟正面()
    {
        var groups = Scan(
            "线索/甲轮11-20背面.jpg", "线索/甲轮2-10.jpg", "线索/甲轮11-20.jpg", "线索/甲轮2-10背面.jpg",
            "线索/乙轮1反.jpg", "线索/乙轮1正.jpg", "线索/乙轮2正.jpg", "线索/乙轮2反.jpg");

        Assert.Equal(["甲轮2-10", "甲轮2-10背面", "甲轮11-20", "甲轮11-20背面"], Names(groups.Single(g => g.Name == "甲轮")));
        Assert.Equal(["乙轮1正", "乙轮1反", "乙轮2正", "乙轮2反"], Names(groups.Single(g => g.Name == "乙轮")));
    }

    [Theory]
    [InlineData("线索/01.jpg", "线索/01卡背.jpg", "线索/02.jpg", "线索/02卡背.jpg")] // 只有编号
    [InlineData("线索/张三.jpg", "线索/李四.jpg", "线索/王五.jpg")] // 一人一张
    [InlineData("线索/日志1.jpg", "线索/日志1卡背.jpg", "线索/日志2.jpg", "线索/日志2卡背.jpg")] // 只有一种前缀
    [InlineData("线索/甲轮1.jpg", "线索/甲轮2.jpg", "线索/地图.jpg")] // 有一种只有一张
    [InlineData("线索/甲轮1.jpg", "线索/甲轮2.jpg", "线索/乙轮1.jpg", "线索/乙轮2.jpg", "线索/03.jpg")] // 有的没有前缀
    public void 分不清就不拆(params string[] files)
    {
        var group = Assert.Single(Scan(files));
        Assert.Equal("线索", group.Name);
        Assert.Equal(files.Length, group.Files.Count);
    }

    [Fact]
    public void 角色本不拆()
    {
        var group = Assert.Single(Scan("角色本/甲篇1.jpg", "角色本/甲篇2.jpg", "角色本/乙篇1.jpg", "角色本/乙篇2.jpg"));
        Assert.Equal(ScriptGroupKind.Role, group.Kind);
        Assert.Equal(4, group.Files.Count);
    }

    [Fact]
    public void 两个文件夹里前缀重名时名字不撞()
    {
        var groups = Scan(
            "线索上/甲轮1.jpg", "线索上/甲轮2.jpg", "线索上/乙轮1.jpg", "线索上/乙轮2.jpg",
            "线索下/甲轮3.jpg", "线索下/甲轮4.jpg", "线索下/丙轮1.jpg", "线索下/丙轮2.jpg");
        Assert.Equal(4, groups.Count);
        Assert.Equal(4, groups.Select(g => g.Name).Distinct().Count());
        Assert.All(groups, g => Assert.Equal(ScriptGroupKind.Material, g.Kind));
    }
}
