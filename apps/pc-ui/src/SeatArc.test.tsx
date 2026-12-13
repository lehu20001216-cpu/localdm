import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { SeatArc,seatImages } from './SeatArc'

afterEach(cleanup)
const seats=Array.from({length:13},(_,i)=>({roleId:'id'+i,name:'人物'+i,device:null,online:false,admin:false,
  holding:false,joined:false,image:i.toString(16).repeat(64)}))

it('入座取景框必须齐全，否则整桌回退为名字底板、没有图片元素',()=>{
  const photos=seatImages(seats)
  expect(photos.every(x=>x?.startsWith('/seat-image/'))).toBe(true)
  const fallbackSeats=seats.map((s,i)=>i===4?{...s,image:null}:s)
  const fallback=seatImages(fallbackSeats)
  expect(fallback).toEqual(seatImages(seats,true))
  expect(fallback.some(x=>x?.startsWith('/seat-image/'))).toBe(false)
  expect(fallback.every(x=>x===undefined)).toBe(true)
  const {container}=render(<SeatArc active={true} reducedMotion={false} seats={fallbackSeats}/>)
  expect(container.querySelectorAll('img')).toHaveLength(0)
  expect(container.querySelectorAll('.arrival-rim span')).toHaveLength(fallbackSeats.length)
})

it('人齐只亮一次，刷新和切回不重播，离开只熄灭本人；减弱动效不闪光',()=>{
  const view=(n:number,active=true,reducedMotion=false)=><SeatArc active={active} reducedMotion={reducedMotion}
    seats={seats.slice(0,12).map((s,i)=>({...s,joined:i<n}))}/>
  const {container,rerender,unmount}=render(view(11))
  expect(container.querySelectorAll('.arrival-row')).toHaveLength(2)
  rerender(view(12))
  expect(container.querySelector('.gleam')).not.toBeNull()
  rerender(view(12,false));rerender(view(12))
  expect(container.querySelector('.gleam')).toBeNull()
  rerender(view(11))
  expect(container.querySelectorAll('[data-state=lit]')).toHaveLength(11)
  rerender(view(12,true,true))
  expect(container.querySelector('.gleam')).toBeNull()
  unmount()
  expect(render(view(12)).container.querySelector('.gleam')).toBeNull()
})

it('光带只在入座亮度过渡到顶时回落，不响应子节点或其他属性', () => {
  const view = (n: number) => <SeatArc active reducedMotion={false}
    seats={seats.slice(0, 4).map((s, i) => ({...s, joined: i < n}))}/>
  const {container, rerender} = render(view(3))
  rerender(view(4))
  const track = container.querySelector('.arrival-track')!
  const finish = (target: Element, propertyName: string) =>
    fireEvent(target, Object.assign(new Event('transitionend', { bubbles: true }), { propertyName }))
  finish(track.firstElementChild!, 'filter')
  finish(track, 'opacity')
  expect(container.querySelector('.gleam')).not.toBeNull()
  finish(track, 'filter')
  expect(container.querySelector('.gleam')).toBeNull()
  rerender(view(4))
  expect(container.querySelector('.gleam')).toBeNull()
})
