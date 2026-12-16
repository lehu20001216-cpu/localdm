import { useState, useSyncExternalStore } from 'react'
import { CheckCircle2, Monitor, Settings2, Volume2, Wifi } from 'lucide-react'
import { Button, SettingRow, Status, Choice, Toggle } from './components/ui'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './components/primitives/tabs'
import { Input } from './components/primitives/input'
import { defaultSelection, effortLabels, models, modelFor } from './model-capabilities'
import type { Effort } from './model-capabilities'
import type { Channel, PrototypeAdapter, Settings as Config } from './mock-adapter'
const groups = [
  { id: 'models', label: '模型与 CLI', Icon: Settings2 },
  { id: 'voice', label: '语音与主持', Icon: Volume2 },
  { id: 'appearance', label: '外观与显示', Icon: Monitor },
  { id: 'tablet', label: '平板连接', Icon: Wifi },
] as const
type Group = typeof groups[number]['id']
const small=()=>typeof window.matchMedia==='function'&&window.matchMedia('(max-width: 850px)').matches
function subscribe(listener:()=>void){if(typeof window.matchMedia!=='function')return()=>{};const query=window.matchMedia('(max-width: 850px)');query.addEventListener('change',listener);return()=>query.removeEventListener('change',listener)}
export function SettingsPage({initial,adapter}:{initial:Config;adapter:PrototypeAdapter}){
  const [group,setGroup]=useState<Group>('models')
  const narrow=useSyncExternalStore(subscribe,small,()=>false)
  const [value,setValue]=useState({...initial})
  const [saved,setSaved]=useState(false)
  const [result,setResult]=useState<'idle'|'ok'|'error'>('idle')
  const [fail,setFail]=useState(false)
  function update<K extends keyof Config>(key:K,v:Config[K]){setValue(old=>({...old,[key]:v}));setSaved(false)}
  const invalid=!Number.isFinite(value.timeout)||value.timeout<1||value.timeout>600
  return <Tabs className="settings-layout" orientation={narrow?"horizontal":"vertical"} value={group} onValueChange={v=>setGroup(v as Group)}>
    <aside className="settings-nav"><h2>设置</h2><TabsList aria-label="设置分类" className="settings-tab-list">{groups.map(({id,label,Icon})=><TabsTrigger key={id} value={id} className="settings-tab"><Icon size={16} aria-hidden="true"/>{label}</TabsTrigger>)}</TabsList></aside>
    <TabsContent value="models" className="settings-main"><div className="settings-body">
      <header className="page-heading"><span className="eyebrow">偏好设置</span><h1>模型与 CLI</h1><p>调整本机工作区的模拟配置。不会读取或保存真实设置。</p></header>
      <h3 className="section-heading">模型通道</h3>
      <SettingRow id="channel" title="模型通道" description="选择唯一的本机模型调用通道。"><Choice id="channel" label="模型通道" value={value.channel} onChange={v=>{update("channel",v as Channel);update("model","默认模型");update("effort","low");setResult("idle")}} options={["Claude CLI","Codex CLI"]}/></SettingRow>
      <SettingRow id="model" title="模型选择" description="使用当前通道提供的模型。"><Choice id="model" label="模型选择" value={value.model} onChange={v=>{update("model",v);update("effort","low")}} options={[{value:"默认模型",label:"默认模型"},...models.filter(m=>m.provider===value.channel&&m.available).map(m=>({value:m.id,label:m.name}))]}/></SettingRow>
      <SettingRow id="default-effort" title="默认思考强度" description="输入栏选择只覆盖下一次发送的偏好；这里保存模拟默认值。"><Choice id="default-effort" label="默认思考强度" value={defaultSelection(value.channel,value.model,value.effort).effort} onChange={v=>update("effort",v as Effort)} options={(modelFor(defaultSelection(value.channel,value.model,value.effort).modelId)?.efforts??['low'] as const).map(e=>({value:e,label:effortLabels[e]}))}/></SettingRow>
      <SettingRow id="timeout" title="请求超时（秒）" description="模拟请求等待时间，范围为 1 至 600 秒。"><Input id="timeout" type="number" min={1} max={600} value={Number.isFinite(value.timeout)?value.timeout:''} onChange={e=>update('timeout',e.target.valueAsNumber)}/></SettingRow>
      {invalid&&<p role="alert" className="error-text">请输入 1 至 600 秒的有效超时值。</p>}
      <h3 className="section-heading">运行诊断</h3>
      <SettingRow id="simulate-fail" title="模拟检测失败" description="用于验收错误提示；不执行本机 CLI。"><Toggle id="simulate-fail" label="模拟检测失败" checked={fail} onChange={v=>{setFail(v);setResult('idle')}}/></SettingRow>
      <SettingRow id="detect" title="CLI 可用性" description="查看所选通道的合成诊断结果。"><Button id="detect" variant="outline" onClick={()=>setResult(fail?'error':'ok')}>模拟检测</Button></SettingRow>
      {result!=='idle'&&<div role="status" className="diagnostic"><Status tone={result==='ok'?'success':'error'}>{result==='ok'?'模拟检测通过':'模拟检测失败：没有切换其他通道'}</Status></div>}
    </div></TabsContent>
    <TabsContent value="voice" className="settings-main"><div className="settings-body">
      <header className="page-heading"><span className="eyebrow">偏好设置</span><h1>语音与主持</h1><p>调整本机工作区的模拟配置。不会读取或保存真实设置。</p></header>
      <h3 className="section-heading">语音配置</h3>
      <SettingRow id="speech" title="主持朗读" description="控制合成回复是否自动进入模拟朗读，不访问音频设备。"><Toggle id="speech" label="主持朗读" checked={value.speech} onChange={v=>update('speech',v)}/></SettingRow>
    </div></TabsContent>
    <TabsContent value="appearance" className="settings-main"><div className="settings-body">
      <header className="page-heading"><span className="eyebrow">偏好设置</span><h1>外观与显示</h1><p>调整本机工作区的模拟配置。不会读取或保存真实设置。</p></header>
      <h3 className="section-heading">显示偏好</h3>
      <SettingRow id="scale" title="界面缩放" description="保存模拟偏好；真实 Windows 缩放需生产宿主验证。"><Choice id="scale" label="界面缩放" value={value.scale} onChange={v=>update("scale",v)} options={["100%","125%","150%","200%"]}/></SettingRow>
      <SettingRow id="motion" title="界面动画" description="是否允许非必要过渡效果。"><Toggle id="motion" label="界面动画" checked={value.motion} onChange={v=>update('motion',v)}/></SettingRow>
    </div></TabsContent>
    <TabsContent value="tablet" className="settings-main"><div className="settings-body">
      <header className="page-heading"><span className="eyebrow">偏好设置</span><h1>平板连接</h1><p>调整本机工作区的模拟配置。不会读取或保存真实设置。</p></header>
      <h3 className="section-heading">连接服务</h3>
      <SettingRow id="tablet" title="平板连接" description="仅修改合成配置，不监听端口。"><Toggle id="tablet" label="平板连接" checked={value.tablet} onChange={v=>update('tablet',v)}/></SettingRow>
      <div className="diagnostic"><Status tone={value.tablet?'success':'neutral'}>{value.tablet?'模拟服务开启':'模拟服务关闭'}</Status><p>没有连接真实平板。</p></div>
    </div></TabsContent>
    <footer className="settings-footer">{saved&&<span role="status" className="success-text inline-flex items-center gap-2"><CheckCircle2 size={16} aria-hidden="true"/>原型设置已保存</span>}<Button disabled={invalid} onClick={()=>{adapter.saveSettings(value);setSaved(true)}}>保存设置</Button></footer>
  </Tabs>
}
