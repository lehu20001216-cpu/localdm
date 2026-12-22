import { expect, it } from 'vitest'
import { seatImages } from './seat-images'

const seats = Array.from({ length: 13 }, (_, i) => ({
  roleId: 'id' + i, name: '人物' + i, device: null, online: false, admin: false,
  holding: false, joined: false, image: i.toString(16).repeat(64),
}))

it('座位图必须齐全，缺一张就整桌都不用图', () => {
  expect(seatImages(seats)).toEqual(seats.map(s => '/seat-image/' + s.image))
  const none = seats.map(() => undefined)
  expect(seatImages(seats.map((s, i) => i === 4 ? { ...s, image: null } : s))).toEqual(none)
  expect(seatImages(seats, true)).toEqual(none)
})
