using System.Text;
using LocalDm.Core.Storage;

namespace LocalDm.Tests;

public sealed class AtomicFileWriterTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-atomic-writer-" + Guid.NewGuid().ToString("N"));

    public AtomicFileWriterTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_root))
            {
                Directory.Delete(_root, recursive: true);
            }
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public void WriteAllText_creates_missing_parent_directories_and_writes_content()
    {
        var nestedDir = Path.Combine(_root, "fresh", "nested", "dir");
        var target = Path.Combine(nestedDir, "state.json");

        AtomicFileWriter.WriteAllText(target, """{"ok":true}""");

        Assert.True(File.Exists(target));
        Assert.Equal("""{"ok":true}""", File.ReadAllText(target));
        Assert.Empty(Directory.GetFiles(nestedDir, "*.tmp"));
    }

    [Fact]
    public void WriteAllText_atomically_overwrites_existing_file_without_leaving_temp_files()
    {
        var target = Path.Combine(_root, "settings.json");
        AtomicFileWriter.WriteAllText(target, "first-version");
        AtomicFileWriter.WriteAllText(target, "second-version", Encoding.UTF8);

        Assert.Equal("second-version", File.ReadAllText(target));
        Assert.Empty(Directory.GetFiles(_root, "*.tmp"));
    }

    [Fact]
    public void WriteAllBytes_creates_missing_parent_directories_and_writes_exact_bytes()
    {
        var nestedDir = Path.Combine(_root, "secrets", "deep");
        var target = Path.Combine(nestedDir, "payload.bin");
        byte[] expected = [0x00, 0x01, 0x7F, 0x80, 0xFE, 0xFF];

        AtomicFileWriter.WriteAllBytes(target, expected);

        Assert.True(File.Exists(target));
        Assert.Equal(expected, File.ReadAllBytes(target));
        Assert.Empty(Directory.GetFiles(nestedDir, "*.tmp"));
    }

    [Fact]
    public void WriteWith_cleans_up_temp_file_on_write_failure_and_preserves_existing_file()
    {
        var target = Path.Combine(_root, "live.json");
        File.WriteAllText(target, "original-content");
        string? observedTempPath = null;

        var ex = Assert.Throws<IOException>(() =>
            AtomicFileWriter.WriteWith(target, tempPath =>
            {
                observedTempPath = tempPath;
                File.WriteAllText(tempPath, "partial-corrupt-data");
                throw new IOException("simulated disk full");
            }));

        Assert.Equal("simulated disk full", ex.Message);
        Assert.NotNull(observedTempPath);
        Assert.False(File.Exists(observedTempPath));
        Assert.Equal("original-content", File.ReadAllText(target));
        Assert.Empty(Directory.GetFiles(_root, "*.tmp"));
    }

    [Fact]
    public void WriteWith_cleans_up_temp_file_when_move_fails_because_target_is_a_directory()
    {
        var targetDir = Path.Combine(_root, "target-is-dir");
        Directory.CreateDirectory(targetDir);
        string? observedTempPath = null;

        Assert.ThrowsAny<Exception>(() =>
            AtomicFileWriter.WriteWith(targetDir, tempPath =>
            {
                observedTempPath = tempPath;
                File.WriteAllText(tempPath, "written-before-move-failure");
            }));

        Assert.NotNull(observedTempPath);
        Assert.False(File.Exists(observedTempPath));
        Assert.Empty(Directory.GetFiles(_root, "*.tmp"));
    }

    [Fact]
    public void WriteAllText_handles_relative_filename_without_directory_component()
    {
        var relativeName = $"localdm-atomic-rel-{Guid.NewGuid():N}.txt";
        try
        {
            AtomicFileWriter.WriteAllText(relativeName, "relative-ok");
            Assert.Equal("relative-ok", File.ReadAllText(relativeName));
            Assert.Empty(Directory.GetFiles(".", $".{relativeName}.*.tmp"));
        }
        finally
        {
            try
            {
                if (File.Exists(relativeName))
                {
                    File.Delete(relativeName);
                }
            }
            catch (IOException)
            {
            }
        }
    }
}
