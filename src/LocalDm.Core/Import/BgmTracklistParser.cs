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

    // 匹配独立序号行：如 "1"、"02."、"3、"
    [GeneratedRegex(@"^\s*(?<idx>\d{1,3})\s*[\.、，,：:\)\）]?\s*$", RegexOptions.CultureInvariant)]
    private static partial Regex StandaloneIndexRegex();

    // 匹配播放器「播放全部（10）」里的总曲数
    [GeneratedRegex(@"播放全部\s*[\(（]\s*(?<count>\d{1,3})\s*[\)）]", RegexOptions.CultureInvariant)]
    private static partial Regex ExpectedCountRegex();

    // 匹配手机状态栏电量/时间行：如 "76% 12:08"、"76 ％《 12 ： 08"
    [GeneratedRegex(@"^\s*\d{1,3}\s*[%％]", RegexOptions.CultureInvariant)]
    private static partial Regex StatusBarLineRegex();

    // 去掉音乐播放器截图中的音质/会员角标前缀
    [GeneratedRegex(@"^(?:\s*(?:〔[^〕]{0,8}〕|\[[^\]]{0,8}\]|\([^)]{0,6}\)|SQ|HQ|HR|Hi-Res|VIP|独家|无损))+\s*", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BadgePrefixRegex();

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
        var hasNumberedTrack = false;
        int? expectedCount = null;
        int? pendingIndex = null;
        string? pendingTitleAboveIndex = null;
        var lastTrackHasArtistLine = false;

        for (var lineIdx = 0; lineIdx < lines.Length; lineIdx++)
        {
            var line = lines[lineIdx].Trim();
            if (string.IsNullOrWhiteSpace(line))
            {
                continue;
            }

            // 辅助语言识别块（如 "# [en-US]"）不作为新曲目重复解析
            if (line.StartsWith("# [", StringComparison.Ordinal) && line.EndsWith(']'))
            {
                break;
            }

            var countMatch = ExpectedCountRegex().Match(line);
            if (countMatch.Success && int.TryParse(countMatch.Groups["count"].Value, out var parsedCount) && parsedCount > 0)
            {
                expectedCount = parsedCount;
                pendingTitleAboveIndex = null;
                continue;
            }

            if (IsHeaderNoise(line) || StatusBarLineRegex().IsMatch(line))
            {
                pendingTitleAboveIndex = null;
                continue;
            }

            var standaloneIdx = StandaloneIndexRegex().Match(line);
            if (standaloneIdx.Success && int.TryParse(standaloneIdx.Groups["idx"].Value, out var soloIdx) && soloIdx > 0 && soloIdx <= 200)
            {
                var nextLine = lineIdx + 1 < lines.Length ? lines[lineIdx + 1].Trim() : string.Empty;
                var nextLooksLikeArtist = !string.IsNullOrWhiteSpace(nextLine)
                    && !StandaloneIndexRegex().IsMatch(nextLine)
                    && !NumberedLineRegex().IsMatch(nextLine)
                    && LooksLikeArtistAlbumLine(nextLine);

                if (!string.IsNullOrWhiteSpace(pendingTitleAboveIndex) && nextLooksLikeArtist)
                {
                    var idxToUse = seenIndices.Add(soloIdx) ? soloIdx : ++fallbackIndex;
                    seenIndices.Add(idxToUse);
                    fallbackIndex = Math.Max(fallbackIndex, idxToUse);
                    result.Add(new BgmTrackEntry
                    {
                        Index = idxToUse,
                        Title = pendingTitleAboveIndex.Trim(),
                        Artist = CleanArtistLine(nextLine),
                    });
                    hasNumberedTrack = true;
                    pendingTitleAboveIndex = null;
                    pendingIndex = null;
                    lastTrackHasArtistLine = true;
                    lineIdx++; // 已消费紧跟的歌手/专辑行
                    continue;
                }

                pendingTitleAboveIndex = null;
                pendingIndex = soloIdx;
                continue;
            }

            int index;
            string body;
            var match = NumberedLineRegex().Match(line);
            if (pendingIndex is { } pIdx && !match.Success)
            {
                index = pIdx;
                pendingIndex = null;
                body = line;
                fallbackIndex = Math.Max(fallbackIndex, index);
            }
            else if (match.Success && int.TryParse(match.Groups["idx"].Value, out var parsedIdx) && parsedIdx > 0)
            {
                pendingIndex = null;
                pendingTitleAboveIndex = null;
                index = parsedIdx;
                body = match.Groups["rest"].Value.Trim();
                fallbackIndex = Math.Max(fallbackIndex, index);
            }
            else if (result.Count > 0 && !lastTrackHasArtistLine && LooksLikeStandaloneArtistLine(line))
            {
                // 常见歌单截图：第一行「1. Cruel night」，第二行写歌手/专辑「SQ MANYO - 专辑名」
                var existing = result[^1];
                var artistLine = CleanArtistLine(line);
                // 若上一行是「曲名（中文副标题）」这种括号形式，则保留完整标题，把当前行作为真正的歌手行
                if (!string.IsNullOrEmpty(existing.Artist) && existing.Title.Length > 0 && LooksLikeArtistAlbumLine(line))
                {
                    result[^1] = existing with { Artist = artistLine };
                }
                else if (string.IsNullOrEmpty(existing.Artist))
                {
                    result[^1] = existing with { Artist = artistLine };
                }
                else
                {
                    result[^1] = existing with { Artist = existing.Artist + " " + artistLine };
                }

                lastTrackHasArtistLine = true;
                pendingTitleAboveIndex = null;
                continue;
            }
            else if (!hasNumberedTrack
                     && (expectedCount is null || result.Count < expectedCount.Value)
                     && TrySplitTitleArtist(line, out var unnumberedTitle, out var unnumberedArtist)
                     && !string.IsNullOrWhiteSpace(unnumberedArtist))
            {
                pendingTitleAboveIndex = null;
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
                    lastTrackHasArtistLine = true;
                }

                continue;
            }
            else
            {
                // 暂存可能是「标题在独立序号上方」的歌单行
                if (LooksLikeCandidateTitleAboveIndex(line))
                {
                    pendingTitleAboveIndex = line;
                }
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
            hasNumberedTrack = true;
            lastTrackHasArtistLine = false;
        }

        // 按歌单自身序号升序（绝不按文件名排序）
        return [.. result.OrderBy(t => t.Index)];
    }

    /// <summary>
    /// 按曲名和歌手将歌单曲目模糊匹配到音频清单条目（一对一按分数降序分配）。
    /// 命中形如「作者 - 曲名.ext」的音频文件时，以音频文件名为准回填作者与曲名，顺序仍严格以 OCR 序号为准。
    /// </summary>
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
                var (fileArtist, fileTitle) = ParseArtistTitleFromAudioStem(stem);
                return new AudioCandidate(
                    e,
                    stem,
                    Normalize(stem),
                    Tokenize(stem),
                    fileArtist,
                    fileTitle,
                    Normalize(fileArtist),
                    Normalize(fileTitle),
                    Tokenize(fileArtist),
                    Tokenize(fileTitle));
            })
            .ToArray();

        var byRelPath = candidates.ToDictionary(c => c.Entry.RelativePath, StringComparer.OrdinalIgnoreCase);
        var assigned = new AudioCandidate?[tracks.Count];
        var isManual = new bool[tracks.Count];
        var usedCandidates = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        // 第一轮：先锁定手动指定
        for (var i = 0; i < tracks.Count; i++)
        {
            var track = tracks[i];
            if (manualMatches is not null
                && manualMatches.TryGetValue(track.Index, out var manualPath)
                && !string.IsNullOrWhiteSpace(manualPath)
                && byRelPath.TryGetValue(manualPath.Trim(), out var manualCandidate))
            {
                assigned[i] = manualCandidate;
                isManual[i] = true;
                usedCandidates.Add(manualCandidate.Entry.RelativePath);
            }
        }

        // 第二轮：自动一对一匹配（按得分从高到低分配，避免高噪声条目抢走高置信度音频）
        var scoredPairs = new List<(int TrackIdx, AudioCandidate Candidate, int Score)>();
        for (var i = 0; i < tracks.Count; i++)
        {
            if (assigned[i] is not null)
            {
                continue;
            }

            var track = tracks[i];
            var normTitle = Normalize(track.Title);
            var cleanArtist = ExtractArtistFromOcrLine(track.Artist);
            var normArtist = Normalize(cleanArtist);
            var titleTokens = Tokenize(track.Title);
            var artistTokens = Tokenize(cleanArtist);
            var allOcrTokens = new HashSet<string>(titleTokens, StringComparer.Ordinal);
            allOcrTokens.UnionWith(artistTokens);

            foreach (var candidate in candidates)
            {
                if (usedCandidates.Contains(candidate.Entry.RelativePath))
                {
                    continue;
                }

                var score = ScoreCandidate(normTitle, normArtist, titleTokens, artistTokens, allOcrTokens, candidate);
                if (score >= 40)
                {
                    scoredPairs.Add((i, candidate, score));
                }
            }
        }

        foreach (var (trackIdx, candidate, _) in scoredPairs
                     .OrderByDescending(p => p.Score)
                     .ThenBy(p => p.TrackIdx))
        {
            if (assigned[trackIdx] is not null || !usedCandidates.Add(candidate.Entry.RelativePath))
            {
                continue;
            }

            assigned[trackIdx] = candidate;
        }

        var updated = new List<BgmTrackEntry>(tracks.Count);
        for (var i = 0; i < tracks.Count; i++)
        {
            var track = tracks[i];
            var matched = assigned[i];
            if (matched is not null)
            {
                // OCR 文本质量差时，以音频文件名为准；顺序仍保留 OCR 序号
                var finalTitle = !string.IsNullOrWhiteSpace(matched.FileTitle) ? matched.FileTitle : track.Title;
                var finalArtist = !string.IsNullOrWhiteSpace(matched.FileArtist) ? matched.FileArtist : CleanArtistLine(track.Artist);
                updated.Add(track with
                {
                    Title = finalTitle,
                    Artist = finalArtist,
                    MatchedAudioRelativePath = matched.Entry.RelativePath,
                    MatchedAudioSha256 = matched.Entry.Sha256,
                    IsManualMatch = isManual[i],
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

    private static int ScoreCandidate(
        string normTitle,
        string normArtist,
        HashSet<string> titleTokens,
        HashSet<string> artistTokens,
        HashSet<string> allOcrTokens,
        AudioCandidate candidate)
    {
        var stem = candidate.NormalizedStem;
        if (string.IsNullOrEmpty(stem))
        {
            return 0;
        }

        var hasTitle = !string.IsNullOrEmpty(normTitle) && stem.Contains(normTitle, StringComparison.Ordinal);
        var hasArtist = !string.IsNullOrEmpty(normArtist)
            && (stem.Contains(normArtist, StringComparison.Ordinal)
                || (!string.IsNullOrEmpty(candidate.NormalizedArtist)
                    && normArtist.Contains(candidate.NormalizedArtist, StringComparison.Ordinal)));

        if (hasTitle && hasArtist)
        {
            return 200 + Math.Min(20, normTitle.Length);
        }

        if (hasTitle)
        {
            return 140 + Math.Min(20, normTitle.Length);
        }

        var score = 0;

        // 1. 曲名字符/词元重叠（允许 OCR 少量错字如 CrueI -> Cruel、笑顔 -> 笑顔）
        if (!string.IsNullOrEmpty(normTitle) && !string.IsNullOrEmpty(candidate.NormalizedTitle))
        {
            var titleSim = ComputeSimilarity(normTitle, candidate.NormalizedTitle);
            if (titleSim >= 0.75)
            {
                score = Math.Max(score, (int)(120 * titleSim));
            }
        }

        if (titleTokens.Count > 0 && candidate.TitleTokens.Count > 0)
        {
            var overlap = titleTokens.Count(t => candidate.TitleTokens.Contains(t));
            var ratio = (double)overlap / Math.Max(titleTokens.Count, candidate.TitleTokens.Count);
            if (overlap > 0 && ratio >= 0.5)
            {
                score = Math.Max(score, (int)(90 * ratio));
            }
        }

        // 2. 歌手匹配加成（OCR 严重错认日文曲名时，靠歌手 + 少量共同字符锁定）
        if (hasArtist)
        {
            score += 65;
        }
        else if (artistTokens.Count > 0 && candidate.ArtistTokens.Count > 0)
        {
            var artistOverlap = artistTokens.Count(t => candidate.ArtistTokens.Contains(t));
            if (artistOverlap > 0)
            {
                var artistRatio = (double)artistOverlap / candidate.ArtistTokens.Count;
                if (artistRatio >= 0.5)
                {
                    score += (int)(55 * artistRatio);
                }
            }
        }

        // 3. 整体词元重叠兜底（如 CJK 单字混排被 OCR 拆开）
        if (score < 40 && allOcrTokens.Count > 0 && candidate.Tokens.Count > 0)
        {
            var totalOverlap = candidate.Tokens.Count(allOcrTokens.Contains);
            var totalRatio = (double)totalOverlap / candidate.Tokens.Count;
            if (totalOverlap >= 2 && totalRatio >= 0.4)
            {
                score = Math.Max(score, (int)(80 * totalRatio));
            }
        }
        else if (hasArtist && candidate.TitleTokens.Count > 0)
        {
            var extraTitleHits = candidate.TitleTokens.Count(t => titleTokens.Contains(t));
            score += extraTitleHits * 15;
        }

        return score;
    }

    private static (string Artist, string Title) ParseArtistTitleFromAudioStem(string stem)
    {
        string[] separators = [" - ", " — ", " – ", "－"];
        foreach (var sep in separators)
        {
            var idx = stem.IndexOf(sep, StringComparison.Ordinal);
            if (idx > 0 && idx + sep.Length < stem.Length)
            {
                var artist = stem[..idx].Trim();
                var title = stem[(idx + sep.Length)..].Trim();
                if (!string.IsNullOrWhiteSpace(artist) && !string.IsNullOrWhiteSpace(title))
                {
                    return (artist, title);
                }
            }
        }

        return (string.Empty, stem.Trim());
    }

    private static string ExtractArtistFromOcrLine(string rawArtist)
    {
        var cleaned = CleanArtistLine(rawArtist);
        string[] separators = [" - ", " — ", " – ", "－", " -", "- "];
        foreach (var sep in separators)
        {
            var idx = cleaned.IndexOf(sep, StringComparison.Ordinal);
            if (idx > 0)
            {
                return cleaned[..idx].Trim();
            }
        }

        return cleaned;
    }

    private static bool LooksLikeArtistAlbumLine(string line) =>
        line.Contains(" - ", StringComparison.Ordinal)
        || line.Contains(" -", StringComparison.Ordinal)
        || line.Contains("- ", StringComparison.Ordinal)
        || line.Contains('〔')
        || line.StartsWith("SQ ", StringComparison.OrdinalIgnoreCase)
        || line.StartsWith("HQ ", StringComparison.OrdinalIgnoreCase);

    private static bool LooksLikeCandidateTitleAboveIndex(string line) =>
        line.Length is >= 2 and <= 60
        && !LooksLikeArtistAlbumLine(line)
        && !line.Contains("播放全部", StringComparison.Ordinal)
        && !line.Contains("歌单", StringComparison.Ordinal)
        && !line.StartsWith("（", StringComparison.Ordinal);

    private static string CleanArtistLine(string raw)
    {
        var cleaned = BadgePrefixRegex().Replace(raw.Trim(), string.Empty);
        return CleanArtist(cleaned);
    }

    private static double ComputeSimilarity(string a, string b)
    {
        if (string.IsNullOrEmpty(a) || string.IsNullOrEmpty(b))
        {
            return 0;
        }

        if (string.Equals(a, b, StringComparison.Ordinal))
        {
            return 1.0;
        }

        var maxLen = Math.Max(a.Length, b.Length);
        var dist = LevenshteinDistance(a, b);
        return Math.Max(0.0, 1.0 - (double)dist / maxLen);
    }

    private static int LevenshteinDistance(string a, string b)
    {
        var prev = new int[b.Length + 1];
        var curr = new int[b.Length + 1];
        for (var j = 0; j <= b.Length; j++)
        {
            prev[j] = j;
        }

        for (var i = 1; i <= a.Length; i++)
        {
            curr[0] = i;
            for (var j = 1; j <= b.Length; j++)
            {
                var cost = a[i - 1] == b[j - 1] ? 0 : 1;
                curr[j] = Math.Min(
                    Math.Min(curr[j - 1] + 1, prev[j] + 1),
                    prev[j - 1] + cost);
            }

            (prev, curr) = (curr, prev);
        }

        return prev[b.Length];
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
        line.Length is >= 2 and <= 80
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
        HashSet<string> Tokens,
        string FileArtist,
        string FileTitle,
        string NormalizedArtist,
        string NormalizedTitle,
        HashSet<string> ArtistTokens,
        HashSet<string> TitleTokens);
}
