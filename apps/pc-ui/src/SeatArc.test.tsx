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

it('离线管理员座位仍允许长按撤销管理员权限，离线普通座位不显示授权入口', async () => {
  const calls: Array<{ roleId: string; desired: boolean }> = []
  const mixed = [
    { roleId: 'r-off-admin', name: '离线管理', device: '平板 1', online: false, admin: true, holding: false, joined: true, image: null },
    { roleId: 'r-off-plain', name: '离线玩家', device: '平板 2', online: false, admin: false, holding: false, joined: true, image: null },
  ]
  const { getByRole, queryByRole } = render(
    <SeatArc
      active
      reducedMotion={false}
      seats={mixed}
      onAdmin={async (seat, desired) => {
        calls.push({ roleId: seat.roleId, desired })
        return true
      }}
    />,
  )
  // Offline admin seat has revoke button; offline plain seat has no grant button
  const revokeBtn = getByRole('button', { name: /按住撤销.*离线管理|离线管理.*撤销|撤销/ })
  expect(revokeBtn).toBeTruthy()
  expect(queryByRole('button', { name: /离线玩家.*管理员|授权.*离线玩家/ })).toBeNull()
})