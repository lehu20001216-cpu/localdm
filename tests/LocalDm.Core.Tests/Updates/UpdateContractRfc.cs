using System.IO;
namespace LocalDm.Tests.Updates;

internal static class UpdateContractRfc
{
    public static string Load()
    {
        var file = Path.Combine(FixturePath.RepositoryRoot(), "docs", "rfcs", "windows-android-auto-update.md");
        if (File.Exists(file)) return File.ReadAllText(file);
        throw new FileNotFoundException("Windows/Android update RFC not found", file);
    }
}
