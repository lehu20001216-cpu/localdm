using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace LocalDm.Core.Domain;

public sealed record RuntimePalette(string Bg, string Deep, string Panel, string High,
    string Ink, string Ink2, string Ink3, string Brass, string OnBrass, string Paper, string PaperInk,
    string Title, string Line)
{
    internal static double Contrast(string foreground, string background)
    {
        static double Y(string hex)
        {
            static double Linear(double c) => c <= 0.04045 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
            var n = Convert.ToInt32(hex[1..], 16);
            return Linear((n >> 16) / 255d) * .2126 + Linear(((n >> 8) & 255) / 255d) * .7152
                + Linear((n & 255) / 255d) * .0722;
        }
        var a = Y(foreground);
        var b = Y(background);
        return (Math.Max(a, b) + .05) / (Math.Min(a, b) + .05);
    }

    public bool Accessible()
    {
        string[] fields = [Bg, Deep, Panel, High, Ink, Ink2, Ink3, Brass, OnBrass, Paper, PaperInk, Title, Line];
        if (fields.Any(x => x is null || !Regex.IsMatch(x, @"\A#[0-9a-fA-F]{6}\z"))) return false;
        string[] surfaces = [Bg, Deep, Panel, High];
        return surfaces.All(surface =>
            Contrast(Ink, surface) >= 4.5 && Contrast(Ink2, surface) >= 4.5 &&
            Contrast(Ink3, surface) >= 4.5 && Contrast(Brass, surface) >= 4.5 && Contrast(Title, surface) >= 3)
            && Contrast(OnBrass, Brass) >= 4.5 && Contrast(PaperInk, Paper) >= 4.5;
    }
}

public sealed record ThemeSlots(RuntimePalette Dark, RuntimePalette Light, string Font, string Motion);
public sealed record HostPersona(string Tone, string Detail, float Speed)
{
    public string Guidance()
    {
        var tone = Tone switch { "calm" => "沉稳克制", "warm" => "亲切自然", _ => "平实清楚" };
        var detail = Detail switch { "brief" => "优先短句", "detailed" => "适当分层解释", _ => "详略适中" };
        return $"表达风格：{tone}，{detail}。不改变原有的事实边界、流程约束与安全规则。";
    }
}
public sealed record TableSound(int Volume, bool MentionOnly, bool Feedback);
public sealed record ExperiencePack(string Name, ThemeSlots Themes, HostPersona Personas, TableSound Soundscapes)
{
    private static readonly JsonSerializerOptions Strict = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true, RespectRequiredConstructorParameters = true,
        MaxDepth = 5,
    };

    // Null always means the original palette; never partially apply a broken pack.
    public static ExperiencePack? Read(string? data)
    {
        if (data is not { Length: > 0 and <= 8192 }) return null;
        try
        {
            var pack = JsonSerializer.Deserialize<ExperiencePack>(data, Strict);
            if (pack is not
                {
                    Themes: { Font: "song" or "sans", Motion: "normal" or "quiet" },
                    Personas: { Tone: "plain" or "warm" or "calm", Detail: "standard" or "brief" or "detailed",
                        Speed: >= 0.8f and <= 1.5f },
                    Soundscapes.Volume: >= 0 and <= 100,
                } || string.IsNullOrWhiteSpace(pack.Name) || !Regex.IsMatch(pack.Name, @"\A[\u4e00-\u9fffA-Za-z0-9 ]{1,16}\z")
                || !pack.Themes.Dark.Accessible() || !pack.Themes.Light.Accessible()) return null;
            return pack;
        }
        catch (JsonException) { return null; }
    }

    public string Export() => JsonSerializer.Serialize(this, Strict);

    public static IReadOnlyList<ExperiencePack> Presets { get; } = LoadPresets();

    private static IReadOnlyList<ExperiencePack> LoadPresets()
    {
        using var resource = typeof(ExperiencePack).Assembly.GetManifestResourceStream("LocalDm.ExperiencePresets");
        if (resource is null) return [];
        using var doc = JsonDocument.Parse(resource);
        return doc.RootElement.EnumerateArray().Select(item => Read(item.GetRawText())).OfType<ExperiencePack>().ToArray();
    }
}
