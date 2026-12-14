import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactElement, RefObject } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { X } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './primitives/select'
import { Switch } from './primitives/switch'
import { Checkbox } from './primitives/checkbox'
import { Sheet as SheetRoot, SheetContent, SheetTitle, SheetDescription, SheetClose } from './primitives/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from './primitives/tooltip'
import { playUiSound } from '../ui-sound'
export const cn=(...values:ClassValue[])=>twMerge(clsx(values))
const focusVisibleClass='focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brass)]'
function normalizeAriaLabel(value?:string){
  const trimmed=value?.trim()
  return trimmed?trimmed:undefined
}
// shadcn/ui Button 的 Slot + CVA 组合模式；视觉值采用本项目统一的语义 Token。
const buttonVariants=cva(`ui-button inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors outline-none ${focusVisibleClass}`, {
  variants:{variant:{default:'button-primary',outline:'button-outline',ghost:'button-ghost',secondary:'button-secondary'},size:{default:'button-size-default',sm:'button-size-sm',icon:'button-size-icon',lg:'button-size-lg'}},
  defaultVariants:{variant:'default',size:'default'}
})
type ButtonProps=ButtonHTMLAttributes<HTMLButtonElement>&VariantProps<typeof buttonVariants>&{asChild?:boolean}
export function Button({className,variant,size,asChild=false,type='button','aria-label':ariaLabel,...props}:ButtonProps){
  const Comp=asChild?Slot:'button'
  return <Comp {...(asChild?{}:{type})} aria-label={normalizeAriaLabel(ariaLabel)} className={cn(buttonVariants({variant,size}),className)} {...props}/>
}
type SegmentedOption<Value extends string>={value:Value;label:string;disabled?:boolean}
export function SegmentedControl<Value extends string>({label,value,options,onChange,testIds}: {
  label:string
  value:Value
  options:readonly SegmentedOption<Value>[]
  onChange:(value:Value)=>void
  testIds?:Partial<Record<Value,string>>
}){
  const root=useRef<HTMLDivElement>(null)
  const [indicator,setIndicator]=useState({left:0,width:0})
  useLayoutEffect(()=>{
    const element=root.current
    if(!element)return
    const update=()=>{
      const active=element.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      if(!active)return
      const bounds=element.getBoundingClientRect()
      const selected=active.getBoundingClientRect()
      setIndicator(current=>{
        const left=selected.left-bounds.left
        return current.left===left&&current.width===selected.width?current:{left,width:selected.width}
      })
    }
    update()
    const observer=new ResizeObserver(update)
    observer.observe(element)
    window.addEventListener('resize',update)
    return()=>{observer.disconnect();window.removeEventListener('resize',update)}
  },[value,options])
  return <div ref={root} className="fy-seg" role="group" aria-label={label}>
    <i className="fy-seg-indicator" aria-hidden="true" style={{left:`${indicator.left}px`,width:`${indicator.width}px`}}/>
    {options.map(option=><button key={option.value} type="button" data-testid={testIds?.[option.value]} aria-pressed={option.value===value} disabled={option.disabled} onClick={()=>onChange(option.value)}>{option.label}</button>)}
  </div>
}
type HoldButtonProps=Omit<ButtonHTMLAttributes<HTMLButtonElement>,'onClick'|'onPointerDown'|'onPointerUp'|'onPointerLeave'|'onPointerCancel'|'onKeyDown'|'onKeyUp'> & {
  durationMs:number
  onHoldComplete:()=>void
  tone?:'brass'|'warning'
} & VariantProps<typeof buttonVariants>
export function HoldButton({durationMs,onHoldComplete,tone='brass',variant='default',size='default',className,disabled,style,children,...props}:HoldButtonProps){
  const [progress,setProgress]=useState(0)
  const [holding,setHolding]=useState(false)
  const [done,setDone]=useState(false)
  const timer=useRef<number|null>(null)
  const raf=useRef<number|null>(null)
  useEffect(()=>()=>{
    if(timer.current!==null)window.clearTimeout(timer.current)
    if(raf.current!==null)window.cancelAnimationFrame(raf.current)
  },[])
  function start(){
    if(disabled||done||timer.current!==null)return
    setHolding(true)
    const startedAt=performance.now()
    const tick=()=>{
      const next=Math.min(1,(performance.now()-startedAt)/durationMs)
      setProgress(next)
      if(next<1&&timer.current!==null)raf.current=window.requestAnimationFrame(tick)
    }
    raf.current=window.requestAnimationFrame(tick)
    playUiSound('down')
    timer.current=window.setTimeout(()=>{
      timer.current=null
      if(raf.current!==null){window.cancelAnimationFrame(raf.current);raf.current=null}
      setProgress(1)
      setHolding(false)
      setDone(true)
      playUiSound('done')
      onHoldComplete()
    },durationMs)
  }
  const stop=useCallback(()=>{
    if(timer.current===null)return
    window.clearTimeout(timer.current)
    timer.current=null
    if(raf.current!==null){window.cancelAnimationFrame(raf.current);raf.current=null}
    setHolding(false)
    setProgress(0)
  },[])
  // A native disabled transition can consume the pending pointer-up.
  useEffect(()=>{ if(disabled)stop() },[disabled,stop])
  function onPointerDown(event:PointerEvent<HTMLButtonElement>){
    if(event.button!==0)return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    start()
  }
  function onKeyDown(event:KeyboardEvent<HTMLButtonElement>){
    if((event.key===' '||event.key==='Enter')&&!event.repeat){event.preventDefault();start()}
  }
  function onKeyUp(event:KeyboardEvent<HTMLButtonElement>){
    if(event.key===' '||event.key==='Enter'){event.preventDefault();stop()}
  }
  const holdStyle={...style,'--hold-progress':progress,'--hold-duration':`${durationMs}ms`} as CSSProperties
  return <button {...props} type="button" disabled={disabled} aria-description={`按住 ${(durationMs/1000).toFixed(durationMs%1000===0?0:1)} 秒确认`} data-hold-tone={tone} className={cn(buttonVariants({variant,size}),'fy-hold',holding&&'is-holding',done&&'is-done',className)} style={holdStyle}
    onPointerDown={onPointerDown} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
    onLostPointerCapture={event=>{stop();props.onLostPointerCapture?.(event)}}
    onBlur={event=>{stop();props.onBlur?.(event)}}
    onKeyDown={onKeyDown} onKeyUp={onKeyUp} onClick={event=>event.preventDefault()}>
    <span className="fy-hold-fill" aria-hidden="true"/><span className="fy-hold-label">{children}</span>
  </button>
}
export function Status({tone='neutral',children}:{tone?:'neutral'|'success'|'warning'|'error';children:ReactNode}){
  return <span className={cn('status',tone)}><span className="status-dot" aria-hidden="true"/>{children}</span>
}
export function Choice({id,label,value,onChange,options,'aria-labelledby':ariaLabelledBy}:{id?:string;label:string;value:string;onChange:(value:string)=>void;options:readonly (string|{value:string;label:string;disabled?:boolean})[];'aria-labelledby'?:string}){
  return <Select value={value} onValueChange={onChange}><SelectTrigger id={id} aria-label={normalizeAriaLabel(label)} aria-labelledby={ariaLabelledBy} className={cn('choice-trigger',focusVisibleClass)}><SelectValue/></SelectTrigger><SelectContent position="popper" className="choice-content">{options.map(option=>{const item=typeof option==='string'?{value:option,label:option}:option;return <SelectItem key={item.value} value={item.value} disabled={'disabled' in item&&item.disabled===true}>{item.label}</SelectItem>})}</SelectContent></Select>
}
export function Toggle({id,label,checked,onChange,kind='switch',className,'aria-label':ariaLabel,'aria-labelledby':ariaLabelledBy}:{id?:string;label:string;checked:boolean;onChange:(value:boolean)=>void;kind?:'switch'|'checkbox';className?:string;'aria-label'?:string;'aria-labelledby'?:string}){
  const visibleLabel=label.trim()
  const accessibleLabel=normalizeAriaLabel(ariaLabel)??(visibleLabel?visibleLabel:undefined)
  return <label className={className??'check-control'}>{kind==='switch'?<Switch id={id} aria-label={accessibleLabel} aria-labelledby={ariaLabelledBy} className={focusVisibleClass} checked={checked} onCheckedChange={onChange}/>:<Checkbox id={id} aria-label={accessibleLabel} aria-labelledby={ariaLabelledBy} className={focusVisibleClass} checked={checked} onCheckedChange={value=>onChange(value===true)}/>}{visibleLabel?<span>{label}</span>:null}</label>
}
export function Hint({label,children}:{label:string;children:ReactElement}){
  if(!label.trim()) return children
  return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger><TooltipContent>{label}</TooltipContent></Tooltip>
}
export function Sheet({title,onClose,children,returnFocus}:{title:string;onClose:()=>void;children:ReactNode;returnFocus:RefObject<HTMLElement|null>}){
  return <SheetRoot open onOpenChange={open=>{if(!open)onClose()}}><SheetContent className="sheet" showCloseButton={false} onCloseAutoFocus={event=>{event.preventDefault();returnFocus.current?.focus()}}>
    <header className="sheet-header"><SheetTitle>{title}</SheetTitle><SheetClose asChild><Button variant="ghost" size="icon" aria-label="关闭面板"><X/></Button></SheetClose></header>
    <SheetDescription className="sr-only">工作状态面板</SheetDescription>
    <div className="sheet-content">{children}</div>
  </SheetContent></SheetRoot>
}
export function SettingRow({id,title,description,children}:{id:string;title:string;description:string;children:ReactNode}){
  return <div className="setting-row" data-testid="setting-row">
    <div className="setting-label" data-testid="setting-label"><label htmlFor={id}>{title}</label><p>{description}</p></div>
    <div className="setting-control" data-testid="setting-control">{children}</div>
  </div>
}
