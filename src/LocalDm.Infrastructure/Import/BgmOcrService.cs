using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Documents;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 复用仓库现有本机 OCR（<see cref="IFallbackOcr"/> / <see cref="RapidOcrFallback"/>）识别 BGM 歌单截图与用法备忘录截图。
/// 绝不调用任何外部云服务。
/// </summary>
public static class BgmOcrService
{
    public static IFallbackOcr CreateDefaultLocalOcr()
    {
        var scriptPath = RapidOcrFallback.DefaultScriptPath();
        return new RapidOcrFallback("python", scriptPath);
    }

    public static async Task<BgmOcrArtifact> RecognizeAsync(
        string imagePath,
        ImportInventoryEntry entry,
        IFallbackOcr? ocr,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(entry);

        var recognizedText = string.Empty;
        if (ocr is not null && !string.IsNullOrWhiteSpace(imagePath) && File.Exists(imagePath))
        {
            var batches = await ocr.TryReadAsync(imagePath, cancellationToken).ConfigureAwait(false);
            if (batches.Count > 0)
            {
                recognizedText = string.Join(
                    "\n",
                    batches
                        .Select(b => b.Text?.Trim())
                        .Where(t => !string.IsNullOrWhiteSpace(t)));
            }
        }

        return new BgmOcrArtifact
        {
            SourceRelativePath = entry.RelativePath,
            Sha256 = entry.Sha256,
            PreservedRelativePath = entry.PreservedRelativePath,
            RawOcrText = recognizedText,
        };
    }
}
