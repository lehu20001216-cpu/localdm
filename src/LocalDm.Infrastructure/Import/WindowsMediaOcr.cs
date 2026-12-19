using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Documents;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 使用 Windows 自带 <see cref="OcrEngine"/>（WinRT）在本机离线识别图片文字。
/// 不依赖 Python 或任何外部服务；按已安装的中 / 日 / 英识别器依次尝试并按行坐标合并结果。
/// </summary>
public sealed class WindowsMediaOcr : IFallbackOcr
{
    public string Name => "windows-media-ocr";

    /// <summary>最近一次识别使用的语言列表描述。</summary>
    public string? LastEngine { get; private set; }

    /// <summary>最近一次识别失败或无结果的原因；成功时为 null。</summary>
    public string? LastError { get; private set; }

    public async Task<IReadOnlyList<ExtractionBatch>> TryReadAsync(
        string imagePath,
        CancellationToken cancellationToken)
    {
        LastEngine = Name;
        LastError = null;

        if (string.IsNullOrWhiteSpace(imagePath) || !File.Exists(imagePath))
        {
            LastError = $"找不到待识别图片：{imagePath}";
            return [];
        }

        cancellationToken.ThrowIfCancellationRequested();

        var languages = SelectPreferredLanguages();
        if (languages.Count == 0)
        {
            LastError = "Windows 未安装可用的 OCR 语言包（需要中文、日文或英文至少一种）";
            return [];
        }

        SoftwareBitmap bitmap;
        try
        {
            var fullPath = Path.GetFullPath(imagePath);
            var file = await StorageFile.GetFileFromPathAsync(fullPath).AsTask(cancellationToken).ConfigureAwait(false);
            using var stream = await file.OpenAsync(FileAccessMode.Read).AsTask(cancellationToken).ConfigureAwait(false);
            var decoder = await BitmapDecoder.CreateAsync(stream).AsTask(cancellationToken).ConfigureAwait(false);

            var maxDim = OcrEngine.MaxImageDimension;
            if (decoder.PixelWidth > maxDim || decoder.PixelHeight > maxDim)
            {
                var scale = Math.Min((double)maxDim / decoder.PixelWidth, (double)maxDim / decoder.PixelHeight);
                var transform = new BitmapTransform
                {
                    ScaledWidth = Math.Max(1u, (uint)Math.Floor(decoder.PixelWidth * scale)),
                    ScaledHeight = Math.Max(1u, (uint)Math.Floor(decoder.PixelHeight * scale)),
                };
                bitmap = await decoder.GetSoftwareBitmapAsync(
                    BitmapPixelFormat.Bgra8,
                    BitmapAlphaMode.Premultiplied,
                    transform,
                    ExifOrientationMode.RespectExifOrientation,
                    ColorManagementMode.DoNotColorManage).AsTask(cancellationToken).ConfigureAwait(false);
            }
            else
            {
                bitmap = await decoder.GetSoftwareBitmapAsync(
                    BitmapPixelFormat.Bgra8,
                    BitmapAlphaMode.Premultiplied).AsTask(cancellationToken).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            LastError = $"Windows OCR 解码图片失败（{ex.GetType().Name}）：{ex.Message}";
            return [];
        }

        using (bitmap)
        {
            var usedTags = new List<string>();
            var engineErrors = new List<string>();
            var resultsByLang = new List<(string Tag, List<PositionedLine> Lines)>();

            foreach (var lang in languages)
            {
                cancellationToken.ThrowIfCancellationRequested();
                try
                {
                    var engine = OcrEngine.TryCreateFromLanguage(lang);
                    if (engine is null)
                    {
                        engineErrors.Add($"{lang.LanguageTag}：无法创建识别器");
                        continue;
                    }

                    var ocrResult = await engine.RecognizeAsync(bitmap).AsTask(cancellationToken).ConfigureAwait(false);
                    var lines = ExtractPositionedLines(ocrResult, IsCjkLanguage(lang.LanguageTag));
                    usedTags.Add(lang.LanguageTag);
                    if (lines.Count > 0)
                    {
                        resultsByLang.Add((lang.LanguageTag, lines));
                    }
                }
                catch (OperationCanceledException)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    engineErrors.Add($"{lang.LanguageTag}：{ex.Message}");
                }
            }

            if (usedTags.Count > 0)
            {
                LastEngine = $"{Name}({string.Join(",", usedTags)})";
            }

            var mergedText = MergeResults(resultsByLang);
            if (string.IsNullOrWhiteSpace(mergedText))
            {
                LastError = engineErrors.Count > 0
                    ? $"Windows OCR 未识别出文字（{string.Join("；", engineErrors)}）"
                    : "Windows OCR 未识别出文字";
                return [];
            }

            return
            [
                new ExtractionBatch
                {
                    Locator = "doc:fallback/tier:windows-ocr/page:1/block:0",
                    Text = mergedText,
                    StartOffset = 0,
                    EndOffset = mergedText.Length,
                    PageRange = "1",
                    StartLocator = "doc:fallback/tier:windows-ocr/page:1",
                    EndLocator = null,
                },
            ];
        }
    }

    private static List<Language> SelectPreferredLanguages()
    {
        var available = OcrEngine.AvailableRecognizerLanguages;
        var selected = new List<Language>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        // 优先级：中文 > 日文 > 英文
        string[] prefixes = ["zh", "ja", "en"];
        foreach (var prefix in prefixes)
        {
            foreach (var lang in available)
            {
                if (lang.LanguageTag.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                    && seen.Add(lang.LanguageTag))
                {
                    selected.Add(lang);
                }
            }
        }

        if (selected.Count == 0 && OcrEngine.TryCreateFromUserProfileLanguages() is { } fallbackEngine)
        {
            selected.Add(fallbackEngine.RecognizerLanguage);
        }

        return selected;
    }

    private static List<PositionedLine> ExtractPositionedLines(OcrResult result, bool isCjk)
    {
        var lines = new List<PositionedLine>(result.Lines.Count);
        foreach (var line in result.Lines)
        {
            var raw = line.Text?.Trim();
            if (string.IsNullOrWhiteSpace(raw) || line.Words.Count == 0)
            {
                continue;
            }

            var minX = line.Words.Min(w => w.BoundingRect.X);
            var minY = line.Words.Min(w => w.BoundingRect.Y);
            var maxY = line.Words.Max(w => w.BoundingRect.Y + w.BoundingRect.Height);
            var centerY = (minY + maxY) * 0.5;
            var height = Math.Max(1.0, maxY - minY);

            var cleaned = isCjk ? CollapseCjkSpaces(raw) : raw;
            if (!string.IsNullOrWhiteSpace(cleaned))
            {
                lines.Add(new PositionedLine(cleaned, minX, centerY, height));
            }
        }

        return lines;
    }

    private static string MergeResults(List<(string Tag, List<PositionedLine> Lines)> resultsByLang)
    {
        if (resultsByLang.Count == 0)
        {
            return string.Empty;
        }

        // 以最高优先级语言（通常 zh）作为主行序
        var primary = resultsByLang[0];
        var primaryRows = GroupIntoRows(primary.Lines);
        var sb = new StringBuilder();
        foreach (var row in primaryRows)
        {
            sb.AppendLine(string.Join(" ", row.OrderBy(item => item.X).Select(item => item.Text)));
        }

        // 附加辅助语言（例如 en-US）里包含清晰拉丁单词的行，辅助曲目与歌手匹配
        foreach (var (tag, lines) in resultsByLang.Skip(1))
        {
            var extraRows = GroupIntoRows(lines);
            var supplementary = new List<string>();
            foreach (var row in extraRows)
            {
                var text = string.Join(" ", row.OrderBy(item => item.X).Select(item => item.Text)).Trim();
                if (HasMeaningfulLatinPhrase(text) && !ContainsNormalizedLine(sb.ToString(), text))
                {
                    supplementary.Add(text);
                }
            }

            if (supplementary.Count > 0 && !IsCjkLanguage(tag))
            {
                sb.AppendLine();
                sb.AppendLine($"# [{tag}]");
                foreach (var s in supplementary)
                {
                    sb.AppendLine(s);
                }
            }
        }

        return sb.ToString().Trim();
    }

    private static List<List<PositionedLine>> GroupIntoRows(List<PositionedLine> lines)
    {
        var sorted = lines.OrderBy(l => l.CenterY).ThenBy(l => l.X).ToList();
        var rows = new List<List<PositionedLine>>();
        foreach (var line in sorted)
        {
            List<PositionedLine>? targetRow = null;
            foreach (var row in rows)
            {
                var rowCenterY = row.Average(r => r.CenterY);
                var tolerance = Math.Max(row.Average(r => r.Height), line.Height) * 0.6;
                if (Math.Abs(line.CenterY - rowCenterY) <= tolerance)
                {
                    targetRow = row;
                    break;
                }
            }

            if (targetRow is null)
            {
                rows.Add([line]);
            }
            else
            {
                targetRow.Add(line);
            }
        }

        return rows;
    }

    private static bool IsCjkLanguage(string tag) =>
        tag.StartsWith("zh", StringComparison.OrdinalIgnoreCase)
        || tag.StartsWith("ja", StringComparison.OrdinalIgnoreCase);

    internal static string CollapseCjkSpaces(string input)
    {
        if (string.IsNullOrEmpty(input))
        {
            return string.Empty;
        }

        var sb = new StringBuilder(input.Length);
        for (var i = 0; i < input.Length; i++)
        {
            var ch = input[i];
            if (char.IsWhiteSpace(ch) && i > 0 && i + 1 < input.Length)
            {
                var prev = sb.Length > 0 ? sb[^1] : '\0';
                var next = input[i + 1];
                if (IsCjkOrFullwidth(prev) && IsCjkOrFullwidth(next))
                {
                    continue;
                }
            }

            sb.Append(ch);
        }

        return sb.ToString().Trim();
    }

    private static bool IsCjkOrFullwidth(char ch) =>
        (ch >= 0x2E80 && ch <= 0x9FFF)
        || (ch >= 0xF900 && ch <= 0xFAFF)
        || (ch >= 0xFF00 && ch <= 0xFFEF)
        || ch is '（' or '）' or '《' or '》' or '·' or '—' or '－';

    private static bool HasMeaningfulLatinPhrase(string text)
    {
        var latinCount = text.Count(char.IsAsciiLetter);
        return latinCount >= 4;
    }

    private static bool ContainsNormalizedLine(string haystack, string needle)
    {
        var normNeedle = needle.ToLowerInvariant().Replace(" ", string.Empty, StringComparison.Ordinal);
        if (normNeedle.Length < 4)
        {
            return true;
        }

        return haystack.ToLowerInvariant().Replace(" ", string.Empty, StringComparison.Ordinal).Contains(normNeedle, StringComparison.Ordinal);
    }

    private sealed record PositionedLine(string Text, double X, double CenterY, double Height);
}
