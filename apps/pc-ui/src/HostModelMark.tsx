import { Cpu, Feather, MessageSquare, Moon, Sparkles, Sun, Waves } from 'lucide-react'
import { publicHostModelLabel } from '../../hostModelName'
import './styles/host-model-mark.css'

// 只改展示，原始选择值仍由发送层持有。
export function displayHostModel(label: string): string {
  const clean = label.trim()
  if (!clean || clean === 'none' || clean === '未选模型') return '未选模型'
  return publicHostModelLabel(label) ?? '当前模型'
}

function modelIcon(name: string) {
  if (name.endsWith(' Sol')) return Sun
  if (name.endsWith(' Luna')) return Moon
  if (name.startsWith('Claude')) return Feather
  if (name.startsWith('DeepSeek')) return Waves
  if (name.startsWith('Gemini')) return Sparkles
  if (name.startsWith('GPT')) return MessageSquare
  return Cpu
}

export function HostModelMark({ label, decorative = false }: { label: string; decorative?: boolean }) {
  const name = displayHostModel(label)
  const Icon = modelIcon(name)
  return <span className="host-model-mark" title={name}>
    {decorative ? <Icon size={15} aria-hidden="true" /> : <Icon size={15} role="img" aria-label="模型图标" />}
    <span>{name}</span>
  </span>
}
