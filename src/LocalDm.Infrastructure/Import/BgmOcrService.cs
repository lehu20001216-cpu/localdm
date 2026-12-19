using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Documents;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 组合本机 OCR：优先使用不依赖 Python 的 Windows 自带 <c>Windows.Media.Ocr</c>，
/// 失败或未识别出文字时回退到可选的 <see cref="RapidOcrFallback"/>，并保留失败原因供清单展示。
/// 绝不调用任何外部云服务。
/// </summary>
public sealed class LocalBgmOcrChain : IFallbackOcr
{
    private readonly IFallbackOcr[] _engines;

    public LocalBgmOcrChain(params IFallbackOcr[] engines)
    {
        _engines = engines;
    }

    public string Name => _engines.Length > 0 ? _engines[0].Name : "none";

    /// <summary>实际产生结果的引擎标识；全部失败时为最后尝试的引擎列表。</summary>
    public string? LastEngine { get; private set; }

    /// <summary>所有失败或空结果引擎的原因拼接；任一引擎成功时为 null。</summary>
    public string? LastError { get; private set; }

    public async Task<IReadOnlyList<ExtractionBatch>> TryReadAsync(
        string imagePath,
        CancellationToken cancellationToken)
    {
        LastEngine = null;
        LastError = null;

        if (_engines.Length == 0)
        {
            LastEngine = "none";
            LastError = "未配置任何本机 OCR 引擎";
            return [];
        }

        var errors = new List<string>();
        var triedEngines = new List<string>();

        foreach (var engine in _engines)
        {
            triedEngines.Add(engine.Name);
            var batches = await engine.TryReadAsync(imagePath, cancellationToken).ConfigureAwait(false);
            var hasText = batches.Any(b => !string.IsNullOrWhiteSpace(b.Text));
            if (hasText)
            {
                LastEngine = DescribeEngine(engine);
                LastError = null;
                return batches;
            }

            var err = ReadLastError(engine);
            errors.Add(string.IsNullOrWhiteSpace(err)
                ? $"{engine.Name}：未识别出文字"
                : $"{engine.Name}：{err}");
        }

        LastEngine = string.Join(" -> ", triedEngines);
        LastError = string.Join("；", errors);
        return [];
    }

    internal static string DescribeEngine(IFallbackOcr engine) =>
        engine switch
        {
            LocalBgmOcrChain chain when !string.IsNullOrWhiteSpace(chain.LastEngine) => chain.LastEngine!,
#if LOCALDM_WINDOWS
            WindowsMediaOcr win when !string.IsNullOrWhiteSpace(win.LastEngine) => win.LastEngine!,
#endif
            _ => engine.Name,
        };

    internal static string? ReadLastError(IFallbackOcr engine) =>
        engine switch
        {
            LocalBgmOcrChain chain => chain.LastError,
            RapidOcrFallback rapid => rapid.LastError,
#if LOCALDM_WINDOWS
            WindowsMediaOcr win => win.LastError,
#endif
            _ => null,
        };
}

/// <summary>
/// BGM 歌单截图与用法备忘录截图的本机 OCR 入口。
/// Windows 上默认优先使用 <c>Windows.Media.Ocr</c>，<see cref="RapidOcrFallback"/> 作为可选后备。
/// </summary>
public static class BgmOcrService
{
    public static IFallbackOcr CreateDefaultLocalOcr()
    {
        var scriptPath = RapidOcrFallback.DefaultScriptPath();
        var rapidFallback = new RapidOcrFallback("python", scriptPath);
#if LOCALDM_WINDOWS
        return new LocalBgmOcrChain(new WindowsMediaOcr(), rapidFallback);
#else
        return rapidFallback;
#endif
    }

    public static async Task<BgmOcrArtifact> RecognizeAsync(
        string imagePath,
        ImportInventoryEntry entry,
        IFallbackOcr? ocr,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(entry);

        var recognizedText = string.Empty;
        string? ocrEngine = null;
        string? ocrError = null;

        if (ocr is null)
        {
            ocrError = "未配置本机 OCR 引擎";
        }
        else if (string.IsNullOrWhiteSpace(imagePath) || !File.Exists(imagePath))
        {
            ocrEngine = ocr.Name;
            ocrError = $"找不到待识别图片：{imagePath}";
        }
        else
        {
            try
            {
                var batches = await ocr.TryReadAsync(imagePath, cancellationToken).ConfigureAwait(false);
                ocrEngine = LocalBgmOcrChain.DescribeEngine(ocr);
                if (batches.Count > 0)
                {
                    recognizedText = string.Join(
                        "\n",
                        batches
                            .Select(b => b.Text?.Trim())
                            .Where(t => !string.IsNullOrWhiteSpace(t)));
                }

                if (string.IsNullOrWhiteSpace(recognizedText))
                {
                    ocrError = LocalBgmOcrChain.ReadLastError(ocr) ?? "本机 OCR 未识别出文字";
                }
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception ex)
            {
                ocrEngine = ocr.Name;
                ocrError = $"本机 OCR 执行异常（{ex.GetType().Name}）：{ex.Message}";
            }
        }

        return new BgmOcrArtifact
        {
            SourceRelativePath = entry.RelativePath,
            Sha256 = entry.Sha256,
            PreservedRelativePath = entry.PreservedRelativePath,
            RawOcrText = recognizedText,
            OcrEngine = ocrEngine,
            OcrError = string.IsNullOrWhiteSpace(recognizedText) ? ocrError : null,
        };
    }
}
