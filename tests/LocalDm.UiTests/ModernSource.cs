using System;
using System.IO;

namespace LocalDm.UiTests;

// 测试只读取仓库中的通用 WPF 源文件，不触碰剧本包和本地私有数据。
internal static class ModernSource
{
    public static string Read(string relative, [System.Runtime.CompilerServices.CallerFilePath] string sourceFile = "")
    {
        var cursor = new FileInfo(sourceFile).Directory;
        while (cursor is not null)
        {
            var path = Path.Combine(cursor.FullName, relative.Replace('/', Path.DirectorySeparatorChar));
            if (File.Exists(path))
                return File.ReadAllText(path);
            cursor = cursor.Parent;
        }
        throw new FileNotFoundException("找不到用于界面契约检查的源文件", relative);
    }
}
