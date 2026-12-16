using System.Security.Cryptography;

namespace LocalDm.Infrastructure.Voice.Dictation;

public sealed class DictationModelStore
{
    public const string ModelName = "qwen3-asr-0.6b-int8";
    public const string VadModelFileName = "silero_vad.onnx";
    private const string DefaultVadDownloadUrl = "https://github.com/k2fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx";

    public const string PrepareFailedMessage = "语音模型准备失败，请确认磁盘剩余空间大于 1 GB 后重试。";

    private static readonly string[] RequiredFiles =
    [
        "conv_frontend.onnx",
        "encoder.int8.onnx",
        "decoder.int8.onnx"
    ];

    private readonly string _sourceDirectory;
    private readonly Func<string, CancellationToken, Task<bool>>? _vadDownloader;

    public string DataRoot { get; }

    public string Destination { get; }

    public string VadModelPath { get; }

    public DictationModelStore(
        string dataRoot,
        string? sourceDirectory = null,
        Func<string, CancellationToken, Task<bool>>? vadDownloader = null)
    {
        DataRoot = dataRoot;
        Destination = Path.Combine(dataRoot, "models", ModelName);
        VadModelPath = Path.Combine(dataRoot, "models", VadModelFileName);
        _vadDownloader = vadDownloader;
        _sourceDirectory = sourceDirectory ?? DefaultModelSourceDirectory(AppContext.BaseDirectory);
    }

    public static string DefaultModelSourceDirectory(string appBaseDirectory) =>
        Path.Combine(appBaseDirectory, "models", ModelName);

    public bool IsVadReady =>
        File.Exists(VadModelPath) && new FileInfo(VadModelPath).Length > 0;

    public async Task<bool> EnsureVadAsync(CancellationToken cancellationToken)
    {
        if (IsVadReady)
        {
            return true;
        }

        string?[] candidates =
        [
            Path.Combine(_sourceDirectory, VadModelFileName),
            Path.GetDirectoryName(_sourceDirectory) is { } p ? Path.Combine(p, VadModelFileName) : null,
            Path.Combine(AppContext.BaseDirectory, VadModelFileName),
            Path.Combine(AppContext.BaseDirectory, "models", VadModelFileName),
        ];

        var destDir = Path.GetDirectoryName(VadModelPath);
        if (!string.IsNullOrEmpty(destDir))
        {
            Directory.CreateDirectory(destDir);
        }

        foreach (var candidate in candidates)
        {
            if (string.IsNullOrEmpty(candidate) || !File.Exists(candidate))
            {
                continue;
            }

            try
            {
                var part = VadModelPath + ".part";
                File.Copy(candidate, part, overwrite: true);
                File.Move(part, VadModelPath, overwrite: true);
                return IsVadReady;
            }
            catch
            {
            }
        }

        if (_vadDownloader is not null)
        {
            try
            {
                return await _vadDownloader(VadModelPath, cancellationToken) && IsVadReady;
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch
            {
                return false;
            }
        }

        return await DownloadVadAsync(VadModelPath, cancellationToken);
    }

    private static async Task<bool> DownloadVadAsync(string destinationPath, CancellationToken cancellationToken)
    {
        var partPath = destinationPath + ".part";
        try
        {
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
            using var response = await client.GetAsync(DefaultVadDownloadUrl, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return false;
            }

            await using (var netStream = await response.Content.ReadAsStreamAsync(cancellationToken))
            await using (var fileStream = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                await netStream.CopyToAsync(fileStream, cancellationToken);
            }

            if (new FileInfo(partPath).Length <= 0)
            {
                File.Delete(partPath);
                return false;
            }

            File.Move(partPath, destinationPath, overwrite: true);
            return true;
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch
        {
            try
            {
                if (File.Exists(partPath)) File.Delete(partPath);
            }
            catch
            {
            }
            return false;
        }
    }

    public sealed record DictationDiagnosticReport(
        bool Ready,
        string Destination,
        bool HasVadModel,
        bool HasAsrModel,
        IReadOnlyList<string> MissingItems,
        string Summary);

    /// <summary>只读检查本机语音识别所需的 VAD 与 Qwen3-ASR 模型文件状态，不执行任何下载或写盘。</summary>
    public DictationDiagnosticReport InspectDiagnostics()
    {
        var missing = new List<string>();
        var hasVad = IsVadReady;
        if (!hasVad)
        {
            missing.Add(VadModelFileName);
        }

        var asrMissing = new List<string>();
        if (!Directory.Exists(Destination))
        {
            asrMissing.Add($"{ModelName}/");
        }
        else
        {
            foreach (var file in RequiredFiles)
            {
                if (!File.Exists(Path.Combine(Destination, file)))
                {
                    asrMissing.Add(file);
                }
            }
            var tokenizerDir = Path.Combine(Destination, "tokenizer");
            if (!Directory.Exists(tokenizerDir) || !Directory.EnumerateFileSystemEntries(tokenizerDir).Any())
            {
                asrMissing.Add("tokenizer/");
            }
        }

        var hasAsr = asrMissing.Count == 0 && File.Exists(Path.Combine(Destination, "ready.txt"));
        if (!hasAsr)
        {
            if (asrMissing.Count > 0)
            {
                missing.AddRange(asrMissing);
            }
            else
            {
                missing.Add("ready.txt");
            }
        }

        var ready = hasVad && hasAsr;
        var summary = ready
            ? "本机语音识别模型完整（VAD + Qwen3-ASR 0.6B Int8）"
            : !hasAsr && !hasVad
                ? "缺少本机语音模型与 VAD 文件"
                : !hasAsr
                    ? "缺少 Qwen3-ASR 0.6B Int8 语音模型文件"
                    : "缺少 silero_vad.onnx 端点检测模型";

        return new DictationDiagnosticReport(ready, Destination, hasVad, hasAsr, missing, summary);
    }

    public bool IsReady
    {
        get
        {
            if (!Directory.Exists(Destination))
            {
                return false;
            }

            if (!File.Exists(Path.Combine(Destination, "ready.txt")))
            {
                return false;
            }

            foreach (var file in RequiredFiles)
            {
                if (!File.Exists(Path.Combine(Destination, file)))
                {
                    return false;
                }
            }

            var tokenizerDir = Path.Combine(Destination, "tokenizer");
            return Directory.Exists(tokenizerDir) && Directory.EnumerateFileSystemEntries(tokenizerDir).Any();
        }
    }

    public async Task<string?> EnsureAsync(IProgress<string>? progress, CancellationToken cancellationToken)
    {
        if (IsReady)
        {
            return null;
        }

        if (!Directory.Exists(_sourceDirectory))
        {
            return $"没有找到 LocalDm 本机语音模型。请将 Qwen3 ASR 0.6B Int8 模型放到：{Destination}";
        }

        foreach (var file in RequiredFiles)
        {
            if (!File.Exists(Path.Combine(_sourceDirectory, file)))
            {
                return $"没有找到 LocalDm 本机语音模型。请将 Qwen3 ASR 0.6B Int8 模型放到：{Destination}";
            }
        }

        var sourceTokenizerDir = Path.Combine(_sourceDirectory, "tokenizer");
        if (!Directory.Exists(sourceTokenizerDir) || !Directory.EnumerateFileSystemEntries(sourceTokenizerDir).Any())
        {
            return $"没有找到 LocalDm 本机语音模型。请将 Qwen3 ASR 0.6B Int8 模型放到：{Destination}";
        }

        var partDir = Destination + ".part";

        try
        {
            if (Directory.Exists(partDir))
            {
                Directory.Delete(partDir, recursive: true);
            }

            Directory.CreateDirectory(partDir);
            var partTokenizerDir = Path.Combine(partDir, "tokenizer");
            Directory.CreateDirectory(partTokenizerDir);

            // 收集所有需要复制的文件（相对路径与绝对路径）
            var filesToCopy = new List<(string relativePath, string sourcePath, string destPath, long size)>();

            foreach (var file in RequiredFiles)
            {
                var src = Path.Combine(_sourceDirectory, file);
                var dst = Path.Combine(partDir, file);
                var fi = new FileInfo(src);
                filesToCopy.Add((file, src, dst, fi.Length));
            }

            foreach (var srcFile in Directory.EnumerateFiles(sourceTokenizerDir, "*", SearchOption.AllDirectories))
            {
                var rel = Path.GetRelativePath(_sourceDirectory, srcFile);
                var dst = Path.Combine(partDir, rel);
                var fi = new FileInfo(srcFile);
                filesToCopy.Add((rel, srcFile, dst, fi.Length));
            }

            long totalBytes = filesToCopy.Sum(f => f.size);
            long copiedBytes = 0;
            int lastPercentage = -1;

            byte[] buffer = new byte[80 * 1024];

            foreach (var item in filesToCopy)
            {
                cancellationToken.ThrowIfCancellationRequested();

                var targetDir = Path.GetDirectoryName(item.destPath);
                if (!string.IsNullOrEmpty(targetDir) && !Directory.Exists(targetDir))
                {
                    Directory.CreateDirectory(targetDir);
                }

                await using (var inStream = new FileStream(item.sourcePath, FileMode.Open, FileAccess.Read, FileShare.Read))
                await using (var outStream = new FileStream(item.destPath, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    int read;
                    while ((read = await inStream.ReadAsync(buffer.AsMemory(0, buffer.Length), cancellationToken)) > 0)
                    {
                        await outStream.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                        copiedBytes += read;

                        int percentage = totalBytes > 0 ? (int)(copiedBytes * 100 / totalBytes) : 100;
                        if (percentage != lastPercentage)
                        {
                            lastPercentage = percentage;
                            progress?.Report($"正在准备语音模型（一次性，约 0.9 GB）：{percentage}%");
                        }
                    }
                }

                // 校验 SHA-256
                await using (var srcStream = File.OpenRead(item.sourcePath))
                await using (var dstStream = File.OpenRead(item.destPath))
                {
                    var srcHash = await SHA256.HashDataAsync(srcStream, cancellationToken);
                    var dstHash = await SHA256.HashDataAsync(dstStream, cancellationToken);

                    if (!srcHash.SequenceEqual(dstHash))
                    {
                        throw new IOException($"SHA-256 mismatch for {item.relativePath}");
                    }
                }
            }

            await File.WriteAllTextAsync(Path.Combine(partDir, "ready.txt"), "ok", cancellationToken);

            if (Directory.Exists(Destination))
            {
                Directory.Delete(Destination, recursive: true);
            }

            var destParent = Path.GetDirectoryName(Destination);
            if (!string.IsNullOrEmpty(destParent) && !Directory.Exists(destParent))
            {
                Directory.CreateDirectory(destParent);
            }

            Directory.Move(partDir, Destination);
            return null;
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return PrepareFailedMessage;
        }
    }
}
