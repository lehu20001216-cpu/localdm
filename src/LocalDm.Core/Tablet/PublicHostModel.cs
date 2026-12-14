using System.Text.RegularExpressions;

namespace LocalDm.Core.Tablet;

/// <summary>仅用于展示；不改变模型发现、选择、调用与鉴权。</summary>
public static class PublicHostModel
{
    // 只允许识别出的模型注册表路径，不把文件路径或 URL 的末段当成型号。
    private const string Registry = @"^(?:(?:codex(?:-cli)?|claude(?:-cli)?|anthropic|openai|openrouter|google|google-ai|azure|deepseek(?:-ai)?|vertex|models|publishers/google|mistralai|qwen|dashscope|ollama|meta-llama)/)+";
    private const string Secret = @"\.(?:pem|pfx|p12|crt|cer|ppk|json|jsonl|ya?ml|env|ini|config|toml|txt|xml|db|sqlite|log|csv|conf|ssh|com|net|org|io|cn|dev|local|ai)$|^localhost\b|(?:^|[ _.-])(?:sk|pk|api[ _-]?key|keys?|tokens?|secrets?|bearer|passwords?|passwd|credentials?|private|internal|access[ _-]?key|github[ _-]pat|glpat|id[ _-](?:rsa|dsa|ecdsa|ed25519)|oauth|auth)(?:$|[ _.-])|[a-f0-9]{16}|[a-z0-9]{24}|^(?:akia|asia|ghp|aiza|eyj|xox[baprs])";

    public static string? Format(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw) || raw.Length > 128 || raw.Any(char.IsControl)) return null;
        var text = Regex.Replace(raw.Trim(), @"（(?:当前选择，|上次发现，)?未验证）$", "").Trim().ToLowerInvariant();
        if (text == "none" || text.Contains("..", StringComparison.Ordinal)
            || !Regex.IsMatch(text, @"^[a-z0-9][a-z0-9 /._-]*$")) return null;

        var slug = Regex.Replace(text, Registry, "");
        if (!Regex.IsMatch(slug, @"^[a-z0-9][a-z0-9 ._-]{0,62}$")
            || !Regex.IsMatch(slug, "[a-z]") || Regex.IsMatch(slug, Secret)) return null;

        var name = Regex.Replace(slug, "[-_ ]+", " ").Trim();
        name = Regex.Replace(name, @"^(opus|sonnet|haiku)\b", "claude $1");
        name = Regex.Replace(name, @"^(gpt|gemini|claude|deepseek)(?=\d)", "$1 ");
        name = Regex.Replace(name, @"^(claude(?: (?:opus|sonnet|haiku))?|gemini|gpt) (\d{1,2}) (\d{1,2})\b", "$1 $2.$3");
        name = Regex.Replace(name, @"^deepseek ([vr]\d{1,2}) (\d{1,2})\b", "deepseek $1.$2");
        return string.Join(" ", name.Split(' ').Select(Word));
    }

    private static string Word(string word) => word switch
    {
        "gpt" or "glm" or "hf" or "ai" or "vl" or "api" or "it" => word.ToUpperInvariant(),
        "chatgpt" => "ChatGPT",
        "deepseek" => "DeepSeek",
        "moe" => "MoE",
        _ when Regex.IsMatch(word, @"^(?:[orv]\d+(?:\.\d+)?|\d+(?:\.\d+)?[bkm])$") => word.ToUpperInvariant(),
        _ => char.ToUpperInvariant(word[0]) + word[1..],
    };
}
