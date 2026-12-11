import { describe, expect, it } from 'vitest'
import { computeShelfLayout } from './shelf-layout'

const COUNTS = [5, 8, 16, 30] as const
const VIEWPORTS = [
  { name: '1200x800', width: 1200, height: 800 },
  { name: '1920x1032', width: 1920, height: 1032 },
  { name: '900x640', width: 900, height: 640 }
] as const

describe('computeShelfLayout', () => {
  for (const vp of VIEWPORTS) {
    for (const count of COUNTS) {
      it(`${count} 本 @ ${vp.name}：层数/模式正确、每本书不重叠、不越出容器、书顶留够抬起空间`, () => {
        const L = computeShelfLayout(vp.width, vp.height, count)
        expect(L.rows).toBeGreaterThanOrEqual(1)
        expect(L.vis).toBeGreaterThanOrEqual(1)
        expect(L.vis).toBeLessThanOrEqual(L.rows)
        expect(L.per * L.rows).toBeGreaterThanOrEqual(count)

        if (L.mode === 'cover') {
          expect(L.cw).toBeGreaterThanOrEqual(140)
          expect(L.rows).toBeLessThanOrEqual(3)
          expect(L.vis).toBe(L.rows)
        } else {
          expect(L.sw).toBeGreaterThanOrEqual(46)
          expect(L.cw).toBeGreaterThan(0)
        }

        // 检查每一层的每本书：不重叠、不越出容器水平/垂直边界、书顶留够抬起与放大空间
        for (let r = 0; r < L.rows; r += 1) {
          const openIndex = r * L.per
          const rowStart = r * L.per
          const rowEnd = Math.min(count, (r + 1) * L.per)
          let prevRight = -Infinity

          for (let i = rowStart; i < rowEnd; i += 1) {
            const c = i - rowStart
            const isOpen = i === openIndex
            const h = L.mode === 'cover'
              ? L.h
              : L.h * (1 - [0, 0.05, 0.02, 0.07, 0.03][i % 5])
            const w = L.mode === 'cover' ? L.cw : (isOpen ? L.cw + 16 : L.sw)
            const x = L.mode === 'cover'
              ? L.left + c * (L.cw + L.gap)
              : L.left + c * (L.sw + L.gap) + (i > openIndex ? L.cw + 16 - L.sw : 0)

            // 水平不越界、同层不重叠
            expect(x).toBeGreaterThanOrEqual(-0.5)
            expect(x + w).toBeLessThanOrEqual(vp.width + 0.5)
            expect(x).toBeGreaterThan(prevRight - 0.5)
            prevRight = x + w

            // 垂直不越界且书顶留够抬起+放大空间（相对该层顶部 r * L.pitch）
            const y = (r + 1) * L.pitch - L.PLANK - h
            const rowTop = r * L.pitch
            const lift = L.mode === 'cover' ? Math.min(24, L.h * 0.07) : Math.min(20, L.h * 0.06)
            const grow = L.mode === 'cover' ? 1.1 : 1.06
            const raisedTop = y - lift - (grow - 1) * h
            expect(raisedTop).toBeGreaterThanOrEqual(rowTop + 5)
            expect(y + h + L.PLANK).toBeLessThanOrEqual((r + 1) * L.pitch + 0.5)
          }
        }
      })
    }
  }
})
