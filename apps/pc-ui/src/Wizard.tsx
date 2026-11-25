import { useState } from 'react'
import { ArrowLeft, ArrowRight, Check, CircleAlert, FolderOpen, ListChecks } from 'lucide-react'
import { Button, Status } from './components/ui'
const steps=['选择目录','识别资料','检查结构','确认配置','完成导入']
const descriptions=['选择一个合成目录作为原型输入。不会访问本机文件。','核对模拟识别出的文件数量及类型。','检查合成结构与流程字段是否完整。','确认模拟公开范围与必要配置。','检查结果已完成，可选择额外材料并导入。']
export function Wizard({onCancel,onFinish}:{onCancel:()=>void;onFinish:()=>void}){
  const [step,setStep]=useState(1)
  const [folder,setFolder]=useState(false)
  const [confirmed,setConfirmed]=useState<Record<number,boolean>>({})
  const [error,setError]=useState(false)
  const [optional,setOptional]=useState(false)
  const ready=folder&&!!confirmed[step]&&!error
  const next=()=>{if(ready&&step<5){setStep(step+1);setError(false)}}
  return <div className="wizard-page">
    <header className="wizard-header"><div className="page-heading"><span className="eyebrow">项目工作区 / 导入</span><h1>导入向导</h1><p>合成数据预览 · 五个业务步骤，额外区域不增加业务状态。</p></div><Button variant="ghost" onClick={onCancel}>取消导入</Button></header>
    <div className="wizard-layout"><nav className="wizard-steps" aria-label="导入步骤">{steps.map((s,i)=><div className={'wizard-step '+(i+1===step?'active':'')} key={s} aria-current={i+1===step?'step':undefined}><span>{i+1<step?<Check size={15}/>:String(i+1).padStart(2,'0')}</span><div>{s}</div></div>)}</nav>
      <section className="wizard-main"><div className="wizard-area" data-testid={'wizard-area-'+step}><div className="stage-symbol"><ListChecks size={26}/></div><p className="eyebrow">第 {step} / 5 步</p><h2>{steps[step-1]}</h2><p>{descriptions[step-1]}</p>
        {step===1?<div className="folder-select"><FolderOpen size={26}/><div><strong>{folder?'合成目录已选择':'尚未选择目录'}</strong><p>仅使用内存中的合成目录描述。</p></div><Button variant="outline" onClick={()=>setFolder(true)}>选择合成目录</Button></div>:<div className="wizard-checks"><Status tone={error?'error':'success'}>{error?'检查未通过':'合成检查结果就绪'}</Status><p>模拟检查项目 {step} / 5</p></div>}
        {step<5&&<label className="check-line"><input type="checkbox" checked={!!confirmed[step]} onChange={e=>setConfirmed({...confirmed,[step]:e.target.checked})}/>确认本步检查</label>}
        {step<5&&<label className="check-line"><input type="checkbox" checked={error} onChange={e=>setError(e.target.checked)}/>模拟校验失败</label>}
        {error&&<p role="alert" className="error-text inline-flex items-center gap-2"><CircleAlert size={16}/>存在模拟校验错误；修复后才能继续。</p>}
      </div>
      {step===5&&<section data-testid="wizard-area-6" className="wizard-area optional-area"><h3>额外材料（可选）</h3><label className="check-line"><input type="checkbox" checked={optional} onChange={e=>setOptional(e.target.checked)}/>包含合成附加材料清单</label><p>{optional?'已选择合成附加材料':'不添加额外材料'}</p></section>}
      </section>
    </div>
    <footer className="wizard-footer"><span className="muted">步骤 {step} / 5</span><Button variant="outline" disabled={step===1} onClick={()=>{setStep(step-1);setError(false)}}><ArrowLeft size={16}/>上一步</Button>{step<5?<Button disabled={!ready} onClick={next}>下一步<ArrowRight size={16}/></Button>:<Button onClick={onFinish}>完成导入<Check size={16}/></Button>}</footer>
  </div>
}
