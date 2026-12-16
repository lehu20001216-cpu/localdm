import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { encodeQrMatrix, QrCodeSvg } from './QrCodeSvg'

describe('QrCodeSvg 动态二维码编码器', () => {
  it('空字符串不生成假二维码', () => {
    expect(encodeQrMatrix('')).toBeNull()
    expect(encodeQrMatrix('   ')).toBeNull()
    const { container } = render(<QrCodeSvg value="" />)
    expect(container.firstChild).toBeNull()
  })

  it('按真实局域网连接地址动态生成不同矩阵，并包含标准定位符与时序线', () => {
    const first = encodeQrMatrix('http://192.168.1.101:5188/')
    const second = encodeQrMatrix('http://192.168.1.202:5188/')
    expect(first).not.toBeNull()
    expect(second).not.toBeNull()
    expect(first!.size).toBe(25) // Version 2 (27 bytes in Byte mode ECC-M)
    expect(second!.size).toBe(25)
    expect(Array.from(first!.modules)).not.toEqual(Array.from(second!.modules))

    // Verify all 3 finder patterns (7x7 outer ring + 3x3 center)
    const at = (r: number, c: number) => first!.modules[r * first!.size + c]
    for (const [top, left] of [[0, 0], [0, first!.size - 7], [first!.size - 7, 0]]) {
      for (let dr = 0; dr < 7; dr++) {
        for (let dc = 0; dc < 7; dc++) {
          const expected = (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)) ? 1 : 0
          expect(at(top + dr, left + dc)).toBe(expected)
        }
      }
    }
    // Verify timing patterns on row 6 and col 6
    for (let i = 8; i < first!.size - 8; i++) {
      expect(at(6, i)).toBe(i % 2 === 0 ? 1 : 0)
      expect(at(i, 6)).toBe(i % 2 === 0 ? 1 : 0)
    }
  })

  it('长连接 URL 自动升版并输出完整 SVG 路径', () => {
    const longUrl = 'http://192.168.100.254:5188/?session=0123456789abcdef0123456789abcdef&host=localdm'
    const { getByTestId } = render(<QrCodeSvg value={longUrl} />)
    const svg = getByTestId('dynamic-qr-svg')
    expect(Number(svg.getAttribute('data-qr-size'))).toBeGreaterThanOrEqual(33)
    const path = svg.querySelector('path')
    expect(path?.getAttribute('d')?.length).toBeGreaterThan(200)
  })
})
