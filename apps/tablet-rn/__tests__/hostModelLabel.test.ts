import { parsePublicMessage } from '../src/data/models';

const reply = { author: 'Host', kind: 'HostReply' };
test.each([
  ['claude-3-5-sonnet', 'Claude 3.5 Sonnet'],
  ['deepseek-v3-2', 'DeepSeek V3.2'],
  ['deepseek-ai/deepseek-v3-2', 'DeepSeek V3.2'],
  ['openai/gpt-7.3-pro', 'GPT 7.3 Pro'],
  ['anthropic/claude-sonnet-4-5', 'Claude Sonnet 4.5'],
  ['publishers/google/models/gemini-3.1-pro', 'Gemini 3.1 Pro'],
  ['deepseek/deepseek-v3.2', 'DeepSeek V3.2'],
  ['models/qwen3-32b', 'Qwen3 32B'],
  ['mistral-large-2411', 'Mistral Large 2411'],
])('T5 公开回复归一为 %s', (raw, expected) => {
  expect(parsePublicMessage({ ...reply, hostModelLabel: raw }).hostModelLabel).toBe(expected);
  expect(parsePublicMessage({ ...reply, hostModelLabel: expected }).hostModelLabel).toBe(expected);
});

test('T5 缺字段、非模型消息和非展示文本都不挂型号', () => {
  for (const raw of [undefined, [], 'file://local', 'C:\\work\\model', 'openai/sk-test-fake', 'private-provider/custom-id',
    'models/credentials.json', 'openai/id_rsa.pem', 'models/github_pat_00abc', 'models/glpat-db',
    'models/id_rsa', 'models/credentials', 'models/test.key', 'models/keyring.yml', 'models/secrets',
    'models/config.ini', 'models/github_pat_iri', 'models/passwd', 'models/127.0.0.1', 'models/account.host.net']) {
    expect(parsePublicMessage({ ...reply, hostModelLabel: raw }).hostModelLabel).toBeUndefined();
  }
  for (const item of [{ author: 'Player' }, { author: 'System' }, { kind: 'FlowEvent' }]) {
    expect(parsePublicMessage({ ...reply, ...item, hostModelLabel: 'Gemini 3 Pro' }).hostModelLabel).toBeUndefined();
  }
});
