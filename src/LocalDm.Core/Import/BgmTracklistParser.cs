using System.Text;
using System.Text.RegularExpressions;
using LocalDm.Core.Domain;

namespace LocalDm.Core.Import;

/// <summary>
/// 官方 BGM 歌单解析与本地音频文件名模糊匹配器。
/// 严格按歌单截图识别出的顺序编号（1..N），绝不按音频文件名排序冒充歌单顺序。
/// </summary>
public static partial class BgmTracklistParser
{
    // 匹配行首序号：如 "1. Cruel night - MANYO"、"02、曲名 / 歌手"、"3 曲名"、"① 曲名"
    [GeneratedRegex(@"^\s*(?:第\s*)?(?<idx>\d{1,3})\s*[\.、，,：:\)\）\-\s]+\s*(?<rest>.+?)\s*$", RegexOptions.CultureInvariant)]
    private static partial Regex NumberedLineRegex();

    // 匹配括号里的歌手：如 "Cruel night（MANYO）" 或 "Cruel night (MANYO)"
    [GeneratedRegex(@"^(?<title>.+?)\s*[\(（](?<artist>[^\)）]+)[\)）]\s*$", RegexOptions.CultureInvariant)]
    private static partial Regex ParenArtistRegex();

    /// <summary>
    /// 从歌单 OCR 文字中解析有序曲目表，并按曲名与歌手模糊匹配目录中的音频文件。
    /// </summary>
    public static IReadOnlyList<BgmTrackEntry> ParseAndMatch(
        string? ocrText,
        IReadOnlyList<ImportInventoryEntry> audioEntries,
        IReadOnlyDictionary<int, string>? manualMatches = null)
    {
        var parsed = Parse(ocrText);
        if (parsed.Count == 0)
        {
            return [];
        }

        return MatchAudioFiles(parsed, audioEntries, manualMatches);
    }

    /// <summary>仅解析歌单文字为有序曲目列表（不改变歌单原始顺序）。</summary>
    public static IReadOnlyList<BgmTrackEntry> Parse(string? ocrText)
    {
        if (string.IsNullOrWhiteSpace(ocrText))
        {
            return [];
        }

        var lines = ocrText
            .Replace("\r\n", "\n", StringComparison.Ordinal)
            .Replace('\r', '\n')
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        var result = new List<BgmTrackEntry>();
        var seenIndices = new HashSet<int>();
        var fallbackIndex = 0;

        foreach (var rawLine in lines)
        {
            var line = rawLine.Trim();
            if (string.IsNullOrWhiteSpace(line) || IsHeaderNoise(line))
            {
                continue;
            }

            int index;
            string body;
            var match = NumberedLineRegex().Match(line);
            if (match.Success && int.TryParse(match.Groups["idx"].Value, out var parsedIdx) && parsedIdx > 0)
            {
                index = parsedIdx;
                body = match.Groups["rest"].Value.Trim();
                fallbackIndex = Math.Max(fallbackIndex, index);
            }
            else if (result.Count > 0 && LooksLikeStandaloneArtistLine(line) && string.IsNullOrEmpty(result[^1].Artist))
            {
                // 常见歌单截图：第一行「1. Cruel night」，第二行缩进写歌手「MANYO」
                result[^1] = result[^1] with { Artist = CleanArtist(line) };
                continue;
            }
            else if (TrySplitTitleArtist(line, out var unnumberedTitle, out var unnumberedArtist)
                     && !string.IsNullOrWhiteSpace(unnumberedArtist))
            {
                index = ++fallbackIndex;
                body = line;
                if (seenIndices.Add(index))
                {
                    result.Add(new BgmTrackEntry
                    {
                        Index = index,
                        Title = unnumberedTitle,
                        Artist = unnumberedArtist,
                    });
                }

                continue;
            }
            else
            {
                continue;
            }

            if (string.IsNullOrWhiteSpace(body))
            {
                continue;
            }

            var (title, artist) = SplitTitleAndArtist(body);
            if (string.IsNullOrWhiteSpace(title))
            {
                continue;
            }

            if (!seenIndices.Add(index))
            {
                index = ++fallbackIndex;
                seenIndices.Add(index);
            }

            result.Add(new BgmTrackEntry
            {
                Index = index,
                Title = title,
                Artist = artist,
            });
        }

        // 按歌单自身序号升序（绝不按文件名排序）
        return [.. result.OrderBy(t => t.Index)];
    }

    /// <summary>按曲名和歌手将歌单曲目模糊匹配到音频清单条目。</summary>
    public static IReadOnlyList<BgmTrackEntry> MatchAudioFiles(
        IReadOnlyList<BgmTrackEntry> tracks,
        IReadOnlyList<ImportInventoryEntry> audioEntries,
        IReadOnlyDictionary<int, string>? manualMatches = null)
    {
        var candidates = audioEntries
            .Where(e => e.Disposition == ImportFileDisposition.Audio)
            .Select(e =>
            {
                var stem = Path.GetFileNameWithoutExtension(e.RelativePath);
                return new AudioCandidate(e, stem, Normalize(stem), Tokenize(stem));
            })
            .ToArray();

        var byRelPath = candidates.ToDictionary(c => c.Entry.RelativePath, StringComparer.OrdinalIgnoreCase);
        var updated = new List<BgmTrackEntry>(tracks.Count);

        foreach (var track in tracks)
        {
            if (manualMatches is not null
                && manualMatches.TryGetValue(track.Index, out var manualPath)
                && !string.IsNullOrWhiteSpace(manualPath)
                && byRelPath.TryGetValue(manualPath.Trim(), out var manualCandidate))
            {
                updated.Add(track with
                {
                    MatchedAudioRelativePath = manualCandidate.Entry.RelativePath,
                    MatchedAudioSha256 = manualCandidate.Entry.Sha256,
                    IsManualMatch = true,
                });
                continue;
            }

            var best = FindBestMatch(track, candidates);
            if (best is not null)
            {
                updated.Add(track with
                {
                    MatchedAudioRelativePath = best.Entry.RelativePath,
                    MatchedAudioSha256 = best.Entry.Sha256,
                    IsManualMatch = false,
                });
            }
            else
            {
                updated.Add(track with
                {
                    MatchedAudioRelativePath = null,
                    MatchedAudioSha256 = null,
                    IsManualMatch = false,
                });
            }
        }

        return updated;
    }

    private static AudioCandidate? FindBestMatch(BgmTrackEntry track, AudioCandidate[] candidates)
    {
        if (candidates.Length == 0)
        {
            return null;
        }

        var normTitle = Normalize(track.Title);
        var normArtist = Normalize(track.Artist);
        if (string.IsNullOrEmpty(normTitle))
        {
            return null;
        }

        var titleTokens = Tokenize(track.Title);
        var artistTokens = Tokenize(track.Artist);

        AudioCandidate? best = null;
        var bestScore = 0;
        var tieCount = 0;

        foreach (var candidate in candidates)
        {
            var score = ScoreCandidate(normTitle, normArtist, titleTokens, artistTokens, candidate);
            if (score <= 0)
            {
                continue;
            }

            if (score > bestScore)
            {
                bestScore = score;
                best = candidate;
                tieCount = 1;
            }
            else if (score == bestScore)
            {
                tieCount++;
            }
        }

        // 最低匹配门槛：至少命中曲名核心（>= 50），且无平分歧义
        return bestScore >= 50 && tieCount == 1 ? best : null;
    }

    private static int ScoreCandidate(
        string normTitle,
        string normArtist,
        HashSet<string> titleTokens,
        HashSet<string> artistTokens,
        AudioCandidate candidate)
    {
        var stem = candidate.NormalizedStem;
        if (string.IsNullOrEmpty(stem))
        {
            return 0;
        }

        var hasTitle = stem.Contains(normTitle, StringComparison.Ordinal);
        var hasArtist = !string.IsNullOrEmpty(normArtist) && stem.Contains(normArtist, StringComparison.Ordinal);

        if (hasTitle && hasArtist)
        {
            // 曲名和歌手都命中，如 "Cruel night / MANYO" 匹配 "MANYO - Cruel night.mp3"
            return 100 + Math.Min(20, normTitle.Length);
        }

        if (hasTitle)
        {
            // 仅曲名命中：若歌单有歌手但文件名里出现了完全不同的歌手且很长，略降权但仍可匹配
            return 70 + Math.Min(20, normTitle.Length);
        }

        // 容错：OCR 漏掉或错认少量字符时按词元重叠度匹配
        if (titleTokens.Count > 0)
        {
            var matchedTitleTokens = titleTokens.Count(t => candidate.Tokens.Contains(t));
            var titleRatio = (double)matchedTitleTokens / titleTokens.Count;
            if (titleRatio >= 0.75)
            {
                var artistBonus = hasArtist || (artistTokens.Count > 0 && artistTokens.Any(candidate.Tokens.Contains))
                    ? 25
                    : 0;
                return (int)(55 * titleRatio) + artistBonus;
            }
        }

        return 0;
    }

    private static (string Title, string Artist) SplitTitleAndArtist(string body)
    {
        if (TrySplitTitleArtist(body, out var title, out var artist))
        {
            return (title, artist);
        }

        var paren = ParenArtistRegex().Match(body);
        if (paren.Success)
        {
            return (paren.Groups["title"].Value.Trim(), CleanArtist(paren.Groups["artist"].Value));
        }

        return (body.Trim(), string.Empty);
    }

    private static bool TrySplitTitleArtist(string text, out string title, out string artist)
    {
        title = string.Empty;
        artist = string.Empty;

        string[] separators = [" / ", "／", "/", " - ", " — ", " – ", "－", " | ", "|"];
        foreach (var sep in separators)
        {
            var idx = text.IndexOf(sep, StringComparison.Ordinal);
            if (idx > 0 && idx + sep.Length < text.Length)
            {
                var left = text[..idx].Trim();
                var right = text[(idx + sep.Length)..].Trim();
                if (!string.IsNullOrWhiteSpace(left) && !string.IsNullOrWhiteSpace(right))
                {
                    title = left;
                    artist = CleanArtist(right);
                    return true;
                }
            }
        }

        return false;
    }

    private static string CleanArtist(string raw) =>
        raw.Trim().Trim('-', '—', '–', '/', '／', '·', ' ');

    private static bool IsHeaderNoise(string line)
    {
        var lower = line.ToLowerInvariant();
        return lower is "歌单" or "bgm" or "bgm歌单" or "bgm 歌单" or "配乐表" or "曲目表" or "网易云歌单" or "qq音乐歌单"
            || lower.StartsWith("歌单：", StringComparison.Ordinal)
            || lower.StartsWith("歌单:", StringComparison.Ordinal)
            || lower.StartsWith("http://", StringComparison.Ordinal)
            || lower.StartsWith("https://", StringComparison.Ordinal);
    }

    private static bool LooksLikeStandaloneArtistLine(string line) =>
        line.Length is >= 2 and <= 40
        && !line.Contains("循环", StringComparison.Ordinal)
        && !line.Contains("播放", StringComparison.Ordinal)
        && !line.Contains("环节", StringComparison.Ordinal);

    internal static string Normalize(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var form = text.Normalize(NormalizationForm.FormKC).ToLowerInvariant();
        var sb = new StringBuilder(form.Length);
        foreach (var ch in form)
        {
            if (char.IsLetterOrDigit(ch))
            {
                sb.Append(ch);
            }
        }

        return sb.ToString();
    }

    private static HashSet<string> Tokenize(string? text)
    {
        var set = new HashSet<string>(StringComparer.Ordinal);
        if (string.IsNullOrWhiteSpace(text))
        {
            return set;
        }

        var form = text.Normalize(NormalizationForm.FormKC).ToLowerInvariant();
        var current = new StringBuilder();
        foreach (var ch in form)
        {
            if (char.IsLetterOrDigit(ch))
            {
                if (ch >= 0x4E00 && ch <= 0x9FFF)
                {
                    if (current.Length > 0)
                    {
                        set.Add(current.ToString());
                        current.Clear();
                    }

                    set.Add(ch.ToString());
                }
                else
                {
                    current.Append(ch);
                }
            }
            else if (current.Length > 0)
            {
                set.Add(current.ToString());
                current.Clear();
            }
        }

        if (current.Length > 0)
        {
            set.Add(current.ToString());
        }

        return set;
    }

    private sealed record AudioCandidate(
        ImportInventoryEntry Entry,
        string Stem,
        string NormalizedStem,
        HashSet<string> Tokens);
}
