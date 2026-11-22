using System.IO;
namespace LocalDm.Tests.Updates;

internal static class UpdateContractRfc
{
    public static string Load()
    {
        var folder = new DirectoryInfo(AppContext.BaseDirectory);
        while (folder is not null)
        {
            var file = Path.Combine(folder.FullName, "docs", "rfcs", "windows-android-auto-update.md");
            if (File.Exists(file)) return File.ReadAllText(file);
            folder = folder.Parent;
        }
        throw new FileNotFoundException("Windows/Android update RFC not found");
    }
}
