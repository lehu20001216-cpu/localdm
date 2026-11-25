import { useEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { X } from 'lucide-react'
export const cn=(...values:ClassValue[])=>twMerge(clsx(values))
// shadcn/ui Button 的 Slot + CVA 组合模式；视觉值采用本项目统一的语义 Token。
const buttonVariants=cva('ui-button inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors', {
  variants:{variant:{default:'button-primary',outline:'button-outline',ghost:'button-ghost',secondary:'button-secondary'},size:{default:'button-size-default',sm:'button-size-sm',icon:'button-size-icon',lg:'button-size-lg'}},
  defaultVariants:{variant:'default',size:'default'}
})
type ButtonProps=ButtonHTMLAttributes<HTMLButtonElement>&VariantProps<typeof buttonVariants>&{asChild?:boolean}
export function Button({className,variant,size,asChild=false,type='button',...props}:ButtonProps){
  const Comp=asChild?Slot:'button'
  return <Comp type={type} className={cn(buttonVariants({variant,size}),className)} {...props}/>
}
export function Status({tone='neutral',children}:{tone?:'neutral'|'success'|'warning'|'error';children:ReactNode}){
  return <span className={cn('status',tone)}><span className="status-dot"/>{children}</span>
}
export function Sheet({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal();return()=>{if(dialog?.open)dialog.close()}},[])
  return <dialog ref={ref} aria-label={title} className="sheet" onCancel={onClose}>
    <header className="sheet-header"><h2>{title}</h2><Button variant="ghost" size="icon" aria-label="关闭面板" onClick={onClose}><X/></Button></header>
    <div className="sheet-content">{children}</div>
  </dialog>
}
export function SettingRow({id,title,description,children}:{id:string;title:string;description:string;children:ReactNode}){
  return <div className="setting-row" data-testid="setting-row">
    <div className="setting-label" data-testid="setting-label"><label htmlFor={id}>{title}</label><p>{description}</p></div>
    <div className="setting-control" data-testid="setting-control">{children}</div>
  </div>
}
