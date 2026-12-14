// UI-only display contract shared by PC and tablet; never feed this name back to model selection.
const familyNames: Record<string, string> = {
  gpt: 'GPT', chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek',
  qwen: 'Qwen', glm: 'GLM', llama: 'Llama', kimi: 'Kimi', mistral: 'Mistral', grok: 'Grok',
  hf: 'HF', ai: 'AI', vl: 'VL', api: 'API', it: 'IT', moe: 'MoE',
};

function modelWord(word: string) {
  if (Object.prototype.hasOwnProperty.call(familyNames, word)) return familyNames[word];
  if (/^(?:[orv]\d+(?:\.\d+)?|\d+(?:\.\d+)?[bkm])$/.test(word)) return word.toUpperCase();
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export function publicHostModelLabel(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 128 || /[\u0000-\u001f\u007f]/.test(raw)) return;
  const text = raw.trim().replace(/（(?:当前选择，|上次发现，)?未验证）$/, '').trim().toLowerCase();
  if (!text || text === 'none' || text.includes('..') || !/^[a-z0-9][a-z0-9 /._-]*$/.test(text)) return;
  // Only strip recognized registry namespaces, not paths or URLs.
  const slug = text.replace(/^(?:(?:codex(?:-cli)?|claude(?:-cli)?|anthropic|openai|openrouter|google|google-ai|azure|deepseek(?:-ai)?|vertex|models|publishers\/google|mistralai|qwen|dashscope|ollama|meta-llama)\/)+/, '');
  if (!/^[a-z0-9][a-z0-9 ._-]{0,62}$/.test(slug) || !/[a-z]/.test(slug)) return;
  if (/\.(?:pem|pfx|p12|crt|cer|ppk|json|jsonl|ya?ml|env|ini|config|toml|txt|xml|db|sqlite|log|csv|conf|ssh|com|net|org|io|cn|dev|local|ai)$|^localhost\b|(?:^|[ _.-])(?:sk|pk|api[ _-]?key|keys?|tokens?|secrets?|bearer|passwords?|passwd|credentials?|private|internal|access[ _-]?key|github[ _-]pat|glpat|id[ _-](?:rsa|dsa|ecdsa|ed25519)|oauth|auth)(?:$|[ _.-])|[a-f0-9]{16}|[a-z0-9]{24}|^(?:akia|asia|ghp|aiza|eyj|xox[baprs])/i.test(slug)) return;
  let name = slug.replace(/[-_ ]+/g, ' ').trim().replace(/^(opus|sonnet|haiku)\b/, 'claude $1');
  name = name.replace(/^(gpt|gemini|claude|deepseek)(?=\d)/, '$1 ')
    .replace(/^(claude(?: (?:opus|sonnet|haiku))?|gemini|gpt) (\d{1,2}) (\d{1,2})\b/, '$1 $2.$3')
    .replace(/^deepseek ([vr]\d{1,2}) (\d{1,2})\b/, 'deepseek $1.$2');
  return name.split(' ').map(modelWord).join(' ');
}
