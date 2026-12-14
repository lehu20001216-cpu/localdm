import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { HostModelMark } from './HostModelMark'

afterEach(cleanup)

it('T5 凭据、文件名、地址和短令牌不显示原文', () => {
  for (const raw of [
    'models/credentials.json', 'openai/id_rsa.pem', 'models/github_pat_00abc', 'models/glpat-db',
    'models/id_rsa', 'models/credentials', 'models/test.key', 'models/keyring.yml', 'models/secrets',
    'models/config.ini', 'models/github_pat_iri', 'models/passwd', 'models/127.0.0.1', 'models/account.host.net',
  ]) {
    const view = render(<HostModelMark label={raw} />)
    expect(view.container.textContent).toBe('当前模型')
    view.unmount()
  }
})

it.each([
  ['claude-3-5-sonnet', 'Claude 3.5 Sonnet'],
  ['deepseek-v3-2', 'DeepSeek V3.2'],
  ['deepseek-ai/deepseek-v3-2', 'DeepSeek V3.2'],
  ['openai/gpt-7.3-pro', 'GPT 7.3 Pro'],
  ['anthropic/claude-sonnet-4-5', 'Claude Sonnet 4.5'],
  ['publishers/google/models/gemini-3.1-pro', 'Gemini 3.1 Pro'],
  ['deepseek/deepseek-v3.2', 'DeepSeek V3.2'],
  ['models/qwen3-32b', 'Qwen3 32B'],
  ['mistral-large-2411', 'Mistral Large 2411'],
  ['https://invalid.test/models/gpt-7', '当前模型'],
  ['C:\\private\\gpt-7', '当前模型'],
  ['openai/sk-test-fake', '当前模型'],
  ['private-provider/custom-id', '当前模型'],
  ['codex/gpt-6.2-sol', 'GPT 6.2 Sol'],
  ['codex-cli/gpt-6.1-sol（上次发现，未验证）', 'GPT 6.1 Sol'],
  ['GPT-6 Luna', 'GPT 6 Luna'],
  ['claude-cli/sonnet-5.5', 'Claude Sonnet 5.5'],
  ['claude/opus-5.5', 'Claude Opus 5.5'],
  ['Haiku 4.5', 'Claude Haiku 4.5'],
  ['local/private-value', '当前模型'],
])('T5 仅展示规整名字及图标：样本 %#', (label, expected) => {
  const view = render(<HostModelMark label={label} />)
  expect(screen.getByRole('img', { name: '模型图标' })).toBeVisible()
  expect(view.container.textContent).toBe(expected)
})
