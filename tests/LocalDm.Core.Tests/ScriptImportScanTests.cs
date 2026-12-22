using System.IO;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

/// <summary>
/// 扫描与猜类别：只在临时目录里造文件夹结构，放几张 1×1 的图片。
/// 不读 stories/、.appdata/、.local/ 下的任何文件，也不跑识别。
/// </summary>
public sealed class ScriptImportScanTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-scan-" + Guid.NewGuid().ToString("N"));

    public ScriptImportScanTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
            // 清理失败不影响断言结论
        }
    }

    private ScriptImportService NewService() =>
        new(new ScriptImportOptions { DataRoot = _root });

    [Fact]
    public void Folders_with_images_become_groups_and_get_guessed_by_name_and_path()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "剧本")).FullName;
        WritePage(story, "角色本装订/组织/1.jpg");
        WritePage(story, "角色本装订/组织/2.jpg");
        WritePage(story, "角色本装订/张三/1.jpg");
        WritePage(story, "线索卡牌/书房/1.jpg");

        var scan = NewService().Scan(story);

        Assert.Equal(3, scan.Groups.Count);
        var organizer = Assert.Single(scan.Groups, g => g.Kind == ScriptGroupKind.Organizer);
        Assert.Equal("组织", organizer.Name);
        Assert.Contains("组织", organizer.GuessReason, StringComparison.Ordinal);
        Assert.Equal("角色本装订/组织", organizer.RelativePath);

        var role = Assert.Single(scan.Groups, g => g.Kind == ScriptGroupKind.Role);
        Assert.Equal("张三", role.Name);

        // 「书房」自己没线索关键词，但父路径有：依据必须写出来，导入的人才知道软件为什么这么猜。
        var material = Assert.Single(scan.Groups, g => g.Kind == ScriptGroupKind.Material);
        Assert.Equal("书房", material.Name);
        Assert.Contains("路径含“线索”", material.GuessReason, StringComparison.Ordinal);

        Assert.False(scan.NeedsOrganizerChoice);
        Assert.Empty(scan.Issues);
    }

    [Fact]
    public void Each_pdf_is_its_own_group()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "剧本")).FullName;
        WritePdf(story, "主持人手册.pdf");
        WritePdf(story, "角色/A.pdf");
        WritePdf(story, "角色/B.pdf");
        WritePage(story, "搜证卡/1.jpg");

        var scan = NewService().Scan(story);

        Assert.Equal(4, scan.Groups.Count);
        Assert.Equal("主持人手册", Assert.Single(scan.Groups, g => g.Kind == ScriptGroupKind.Organizer).Name);
        Assert.Equal(
            new[] { "A", "B" },
            scan.Groups.Where(g => g.Kind == ScriptGroupKind.Role).Select(g => g.Name).OrderBy(n => n, StringComparer.Ordinal));
        var material = Assert.Single(scan.Groups, g => g.Kind == ScriptGroupKind.Material);
        Assert.Equal("搜证卡", material.Name);
        Assert.Equal("pdf", Assert.Single(scan.Groups, g => g.Name == "A").FileTypeLabel);
    }

    [Fact]
    public void Groups_without_a_known_word_wait_for_a_choice_instead_of_becoming_role_books()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "剧本")).FullName;
        WritePage(story, "人物剧本/甲/1.jpg");
        WritePage(story, "道具/1.jpg");
        WritePage(story, "杂项/1.jpg");

        var scan = NewService().Scan(story);

        Assert.Equal(ScriptGroupKind.Role, Assert.Single(scan.Groups, g => g.Name == "甲").Kind);
        Assert.Equal(ScriptGroupKind.Material, Assert.Single(scan.Groups, g => g.Name == "道具").Kind);
        Assert.Equal(ScriptGroupKind.Unconfirmed, Assert.Single(scan.Groups, g => g.Name == "杂项").Kind);
    }

    [Fact]
    public void Duplicate_leaf_names_use_relative_paths_so_they_stay_unique()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "剧本")).FullName;
        WritePage(story, "线索卡牌/一楼/1.jpg");
        WritePage(story, "房间卡/一楼/1.jpg");

        var scan = NewService().Scan(story);

        Assert.Equal(2, scan.Groups.Count);
        Assert.Equal(2, scan.Groups.Select(g => g.Name).Distinct(StringComparer.Ordinal).Count());
        Assert.Contains("线索卡牌/一楼", scan.Groups.Select(g => g.Name));
        Assert.Contains("房间卡/一楼", scan.Groups.Select(g => g.Name));
    }

    [Fact]
    public void Scan_says_when_no_group_looks_like_the_organizer_manual()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "剧本")).FullName;
        WritePage(story, "张三/1.jpg");
        WritePage(story, "李四/1.jpg");

        var scan = NewService().Scan(story);

        Assert.False(scan.NeedsOrganizerChoice);
        Assert.Empty(scan.OrganizerGroupNames);
        Assert.Null(scan.OrganizerGroupName);
    }

    [Fact]
    public void Two_organizer_candidates_are_reported()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "剧本")).FullName;
        WritePage(story, "组织/1.jpg");
        WritePage(story, "主持人手册/1.jpg");

        var scan = NewService().Scan(story);

        Assert.False(scan.HasMultipleOrganizerCandidates);
        Assert.Equal(["主持人手册", "组织"], scan.OrganizerGroupNames);
    }

    [Fact]
    public void Intermediate_folders_with_only_subfolders_are_not_groups()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "剧本")).FullName;
        WritePage(story, "角色本装订/组织/1.jpg");

        var scan = NewService().Scan(story);

        var group = Assert.Single(scan.Groups);
        Assert.Equal("组织", group.Name);
        Assert.DoesNotContain(scan.Groups, g => g.Name == "角色本装订");
    }

    [Fact]
    public void Junk_and_hidden_files_are_skipped()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "剧本")).FullName;
        WritePage(story, "组织/1.jpg");
        var junk = Path.Combine(story, "组织", "Thumbs.db");
        File.WriteAllBytes(junk, [0]);
        var desktop = Path.Combine(story, "组织", ".DS_Store");
        File.WriteAllBytes(desktop, [0]);
        if (OperatingSystem.IsWindows())
        {
            var hidden = WritePage(story, "组织/2.jpg");
            File.SetAttributes(hidden, FileAttributes.Hidden);
        }
        else
        {
            WritePage(story, "组织/.2.jpg");
        }

        var scan = NewService().Scan(story);

        var group = Assert.Single(scan.Groups);
        Assert.Single(group.Files);
        Assert.EndsWith("1.jpg", group.Files[0], StringComparison.Ordinal);
    }

    [Fact]
    public void Page_order_puts_card_backs_right_after_their_front()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "剧本")).FullName;
        WritePage(story, "线索/1.jpg");
        WritePage(story, "线索/10.jpg");
        WritePage(story, "线索/2卡背.jpg");
        WritePage(story, "线索/2.jpg");

        var scan = NewService().Scan(story);

        var group = Assert.Single(scan.Groups);
        Assert.Equal(
            new[] { "1", "2", "2卡背", "10" },
            group.Files.Select(f => Path.GetFileNameWithoutExtension(f)));
    }

    [Fact]
    public void Dm_handbook_overview_classifies_as_organizer_while_character_script_classifies_as_role()
    {
        var story = Directory.CreateDirectory(Path.Combine(_root, "剧本")).FullName;
        WritePdf(story, "剧本总览.pdf");
        WritePdf(story, "开本流程.pdf");
        WritePdf(story, "裁判指南.pdf");
        WritePdf(story, "人物剧本_张三.pdf");
        WritePdf(story, "角色本_李四.pdf");
        WritePdf(story, "角色剧本_王五.pdf");
        WritePdf(story, "剧本大纲.pdf");
        WritePdf(story, "剧本/船长.pdf");

        var scan = NewService().Scan(story);

        Assert.Equal(ScriptGroupKind.Organizer, Assert.Single(scan.Groups, g => g.Name == "剧本总览").Kind);
        Assert.Equal(ScriptGroupKind.Organizer, Assert.Single(scan.Groups, g => g.Name == "开本流程").Kind);
        Assert.Equal(ScriptGroupKind.Organizer, Assert.Single(scan.Groups, g => g.Name == "裁判指南").Kind);

        Assert.Equal(ScriptGroupKind.Role, Assert.Single(scan.Groups, g => g.Name == "人物剧本_张三").Kind);
        Assert.Equal(ScriptGroupKind.Role, Assert.Single(scan.Groups, g => g.Name == "角色本_李四").Kind);
        Assert.Equal(ScriptGroupKind.Role, Assert.Single(scan.Groups, g => g.Name == "角色剧本_王五").Kind);

        // 放在「剧本」文件夹里的就是各人的本子
        Assert.Equal(ScriptGroupKind.Role, Assert.Single(scan.Groups, g => g.Name == "船长").Kind);

        // 裸“剧本”不再误判为角色本，避免未知资料混进玩家角色列表。
        Assert.Equal(ScriptGroupKind.Unconfirmed, Assert.Single(scan.Groups, g => g.Name == "剧本大纲").Kind);
    }

    /// <summary>造一页 1×1 的 PNG（扩展名随意），内容对扫描没有意义。</summary>
    private string WritePage(string storyRoot, string relative)
    {
        var path = Path.Combine(storyRoot, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllBytes(path, OnePixelPng);
        return path;
    }

    private string WritePdf(string storyRoot, string relative)
    {
        var path = Path.Combine(storyRoot, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllBytes(path, "%PDF-1.4\n% 测试用空文件，不含任何剧本内容\n"u8.ToArray());
        return path;
    }

    private static readonly byte[] OnePixelPng = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
}
