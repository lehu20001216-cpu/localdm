using LocalDm.Core.Hosting;

namespace LocalDm.Infrastructure.Voice;

public static class SpeechChunks
{
    public const int MaxChars = 160;

    // Live replies share the same first-phrase rule with the director. Replays
    // have all their text up front; don't make them wait for a long paragraph.
    public static IReadOnlyList<string> Split(string text, int maxChars = MaxChars)
    {
        if (maxChars < 2) throw new ArgumentOutOfRangeException(nameof(maxChars));
        var chunks = new List<string>();
        var rest = text.Trim();
        while (rest.Length > 0)
        {
            var limit = Math.Min(maxChars, rest.Length);
            var cut = limit;
            if (chunks.Count == 0)
            {
                var visible = 0;
                for (var i = 0; i < limit; i++)
                {
                    var enough = visible >= StreamingSentenceSplitter.SpokenFirstPhraseMinChars;
                    if (!char.IsWhiteSpace(rest[i])) visible++;
                    if (!enough) continue;
                    if ("，,。！？!?；;\n".Contains(rest[i]) &&
                        !(rest[i] == ',' && char.IsDigit(rest[i - 1]) && i + 1 < rest.Length && char.IsDigit(rest[i + 1])))
                    {
                        cut = i + 1;
                        break;
                    }
                }
            }
            if (cut == maxChars && rest.Length > cut)
            {
                var boundary = rest.LastIndexOfAny(['。','！','？','；','，','\n'], cut - 1, cut);
                if (boundary > maxChars / 2) cut = boundary + 1;
                if (char.IsHighSurrogate(rest[cut - 1])) cut--;
            }
            chunks.Add(rest[..cut]);
            rest = rest[cut..];
        }
        return chunks;
    }
}
