import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, HTMLAttributes, KeyboardEvent, PointerEvent, ReactElement, RefObject } from 'react'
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
type ButtonProps=ButtonHTMLAttributes<HTMLButtonElement>&VariantProps<typeof buttonVariants>&{asChild?:boolean;srSuffix?:string}
export function Button({className,variant,size,asChild=false,type='button','aria-label':ariaLabel,srSuffix,children,...props}:ButtonProps){
  const Comp=asChild?Slot:'button'
  if(asChild){
    return <Comp aria-label={normalizeAriaLabel(ariaLabel)} className={cn(buttonVariants({variant,size}),className)} {...props}>{children}</Comp>
  }
  return <Comp type={type} aria-label={normalizeAriaLabel(ariaLabel)} className={cn(buttonVariants({variant,size}),className)} {...props}>
    {children}
    {srSuffix?<span className="sr-only"> {srSuffix}</span>:null}
  </Comp>
}
export function SkipLink({href='#main-content',label='跳到主要内容'}:{href?:string;label?:string}){
  return <a
    href={href}
    className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[9999] focus:px-4 focus:py-2 focus:rounded-md focus:bg-[var(--panel)] focus:text-[var(--ink)] focus:outline-2 focus:outline-[var(--acc,var(--brass))]"
    onClick={event=>{
      const target=document.getElementById(href.replace(/^#/,''))
      if(target){
        event.preventDefault()
        target.focus()
      }
    }}
  >{label}</a>
}
export function PageHeading({level=1,srOnly=false,className,children,...props}:HTMLAttributes<HTMLHeadingElement>&{level?:1|2|3;srOnly?:boolean}){
  const Tag=`h${level}` as 'h1'|'h2'|'h3'
  return <Tag className={cn(srOnly&&'sr-only',className)} {...props}>{children}</Tag>
}
export function useDocumentTitle(title:string){
  useEffect(()=>{
    if(title)document.title=title
  },[title])
}
export function StatusIndicator({label,role='status',className,children,...props}:HTMLAttributes<HTMLSpanElement>&{label:string;role?:'status'|'img'}){
  return <span role={role} aria-label={label} className={className} {...props}>{children}</span>
}
export function SeatDots({count,label,className,...props}:HTMLAttributes<HTMLSpanElement>&{count:number;label:string}){
  return <span role="img" aria-label={label} className={className} {...props}>
    {Array.from({length:count},(_,index)=><i key={index} aria-hidden="true"/>)}
  </span>
}
export function TopNavItem({active=false,className,children,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{active?:boolean}){
  return <button type="button" aria-current={active?'page':undefined} className={cn(active&&'on',className)} {...props}>{children}</button>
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
  onHoldComplete:()=>void|boolean|Promise<void|boolean>
  tone?:'brass'|'warning'
  srSuffix?:string
  armedLabel?:string
} & VariantProps<typeof buttonVariants>
export function HoldButton({durationMs,onHoldComplete,tone='brass',variant='default',size='default',className,disabled,style,srSuffix,armedLabel,children,'aria-busy':ariaBusy,'aria-describedby':ariaDescribedBy,'aria-label':ariaLabel,...props}:HoldButtonProps){
  const [progress,setProgress]=useState(0)
  const [holding,setHolding]=useState(false)
  const [armed,setArmed]=useState(false)
  const [done,setDone]=useState(false)
  const [pending,setPending]=useState(false)
  const timer=useRef<number|null>(null)
  const raf=useRef<number|null>(null)
  const holdCompletedRef=useRef(false)
  const pendingRef=useRef(false)
  const mountedRef=useRef(true)
  const hintId=useId()
  useEffect(()=>{
    mountedRef.current=true
    return ()=>{
      mountedRef.current=false
      if(timer.current!==null)window.clearTimeout(timer.current)
      if(raf.current!==null)window.cancelAnimationFrame(raf.current)
    }
  },[])
  const resetAfterSettlement=useCallback(()=>{
    if(!mountedRef.current)return
    setPending(false)
    setDone(false)
    setProgress(0)
    setArmed(false)
  },[])
  const complete=useCallback(()=>{
    if(pendingRef.current)return
    if(timer.current!==null){window.clearTimeout(timer.current);timer.current=null}
    if(raf.current!==null){window.cancelAnimationFrame(raf.current);raf.current=null}
    setProgress(1)
    setHolding(false)
    setArmed(false)
    setDone(true)
    playUiSound('done')
    let result:void|boolean|Promise<void|boolean>
    try{
      result=onHoldComplete()
    }catch{
      resetAfterSettlement()
      return
    }
    if(result&&typeof (result as Promise<void|boolean>).then==='function'){
      pendingRef.current=true
      setPending(true)
      void (result as Promise<void|boolean>).then(
        ()=>{
          pendingRef.current=false
          resetAfterSettlement()
        },
        ()=>{
          pendingRef.current=false
          resetAfterSettlement()
        },
      )
      return
    }
    if(result===false){
      resetAfterSettlement()
      return
    }
    resetAfterSettlement()
  },[onHoldComplete,resetAfterSettlement])
  function start(){
    if(disabled||done||pending||pendingRef.current||timer.current!==null)return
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
      holdCompletedRef.current=true
      complete()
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
  useEffect(()=>{ if(disabled){stop();setArmed(false)} },[disabled,stop])
  function onPointerDown(event:PointerEvent<HTMLButtonElement>){
    if(event.button!==0)return
    if(disabled||done||pending||pendingRef.current)return
    holdCompletedRef.current=false
    event.currentTarget.setPointerCapture?.(event.pointerId)
    start()
  }
  function onClick(){
    if(holdCompletedRef.current){
      holdCompletedRef.current=false
      return
    }
    if(disabled||done||pending||pendingRef.current)return
    if(!armed){
      setArmed(true)
      playUiSound('down')
      return
    }
    complete()
  }
  function onKeyDown(event:KeyboardEvent<HTMLButtonElement>){
    if(event.key==='Escape'&&armed){
      event.preventDefault()
      event.stopPropagation()
      setArmed(false)
      stop()
    }
  }
  const holdStyle={...style,'--hold-progress':progress,'--hold-duration':`${durationMs}ms`} as CSSProperties
  const seconds=(durationMs/1000).toFixed(durationMs%1000===0?0:1)
  const describedBy=[ariaDescribedBy,hintId].filter(Boolean).join(' ')
  const normalizedLabel=normalizeAriaLabel(ariaLabel)
  const effectiveAriaLabel=normalizedLabel?(armed?`${normalizedLabel}，再次确认`:normalizedLabel):undefined
  return <>
    <button {...props} type="button" disabled={disabled} aria-busy={pending||ariaBusy||undefined} aria-label={effectiveAriaLabel} aria-describedby={describedBy} data-hold-tone={tone} data-armed={armed?'true':undefined} className={cn(buttonVariants({variant,size}),'fy-hold',holding&&'is-holding',armed&&'is-armed',done&&'is-done',className)} style={holdStyle}
      onPointerDown={onPointerDown} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onLostPointerCapture={event=>{stop();props.onLostPointerCapture?.(event)}}
      onBlur={event=>{stop();setArmed(false);props.onBlur?.(event)}}
      onKeyDown={onKeyDown} onClick={onClick}>
      <span className="fy-hold-fill" aria-hidden="true"/>
      <span className="fy-hold-label">
        {armed?(armedLabel??<>{children} · 再次确认</>):children}
        {srSuffix?<span className="sr-only"> {srSuffix}</span>:null}
      </span>
    </button>
    <span id={hintId} className="sr-only">{`点击两次或按住 ${seconds} 秒确认`}</span>
    <span className="sr-only" aria-live="polite">{armed?'已进入确认状态，再次激活执行，按 Escape 取消':''}</span>
  </>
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
