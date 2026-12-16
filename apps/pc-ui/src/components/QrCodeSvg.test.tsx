import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { encodeQrMatrix, QrCodeSvg, type QrMatrix } from './QrCodeSvg'

type DecodeSpec = {
  version: number
  ecPerBlock: number
  blocks: [number, number][]
  alignment: number[]
}

const DECODE_SPECS_M: readonly DecodeSpec[] = [
  { version: 1, ecPerBlock: 10, blocks: [[1, 16]], alignment: [] },
  { version: 2, ecPerBlock: 16, blocks: [[1, 28]], alignment: [6, 18] },
  { version: 3, ecPerBlock: 26, blocks: [[1, 44]], alignment: [6, 22] },
  { version: 4, ecPerBlock: 18, blocks: [[2, 32]], alignment: [6, 26] },
  { version: 5, ecPerBlock: 24, blocks: [[2, 43]], alignment: [6, 30] },
  { version: 6, ecPerBlock: 16, blocks: [[4, 27]], alignment: [6, 34] },
  { version: 7, ecPerBlock: 18, blocks: [[4, 31]], alignment: [6, 22, 38] },
  { version: 8, ecPerBlock: 22, blocks: [[2, 38], [2, 39]], alignment: [6, 24, 42] },
  { version: 9, ecPerBlock: 22, blocks: [[3, 36], [2, 37]], alignment: [6, 26, 46] },
  { version: 10, ecPerBlock: 26, blocks: [[4, 43], [1, 44]], alignment: [6, 28, 50] },
]

function expectedBchFormatBits(ecIndicator: number, mask: number): number {
  const data = (ecIndicator << 3) | mask
  let rem = data << 10
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10)
  }
  return ((data << 10) | rem) ^ 0x5412
}

function readFormatCopies(matrix: QrMatrix): { copy1: number; copy2: number } {
  const { size, modules } = matrix
  const at = (r: number, c: number) => modules[r * size + c] & 1

  // ISO/IEC 18004 Figure 25: Copy 1 (top-left)
  let copy1 = 0
  for (let i = 0; i <= 5; i++) copy1 |= at(i, 8) << i
  copy1 |= at(7, 8) << 6
  copy1 |= at(8, 8) << 7
  copy1 |= at(8, 7) << 8
  for (let i = 9; i < 15; i++) copy1 |= at(8, 14 - i) << i

  // ISO/IEC 18004 Figure 25: Copy 2 (top-right + bottom-left)
  let copy2 = 0
  for (let i = 0; i < 8; i++) copy2 |= at(8, size - 1 - i) << i
  for (let i = 8; i < 15; i++) copy2 |= at(size - 15 + i, 8) << i

  return { copy1, copy2 }
}

function maskBit(mask: number, r: number, c: number): number {
  switch (mask) {
    case 0: return (r + c) % 2 === 0 ? 1 : 0
    case 1: return r % 2 === 0 ? 1 : 0
    case 2: return c % 3 === 0 ? 1 : 0
    case 3: return (r + c) % 3 === 0 ? 1 : 0
    case 4: return ((r >> 1) + Math.floor(c / 3)) % 2 === 0 ? 1 : 0
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0 ? 1 : 0
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0 ? 1 : 0
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0 ? 1 : 0
  }
}

function gfMul(a: number, b: number): number {
  let res = 0
  let aa = a
  let bb = b
  while (bb > 0) {
    if (bb & 1) res ^= aa
    aa <<= 1
    if (aa & 0x100) aa ^= 0x11d
    bb >>>= 1
  }
  return res
}

function gfPowAlpha(exp: number): number {
  let x = 1
  for (let i = 0; i < exp; i++) {
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  return x
}

function verifyRsSyndromes(codewordBlock: Uint8Array, ecCount: number): boolean {
  for (let i = 0; i < ecCount; i++) {
    const root = gfPowAlpha(i)
    let evalVal = 0
    for (let j = 0; j < codewordBlock.length; j++) {
      evalVal = gfMul(evalVal, root) ^ codewordBlock[j]
    }
    if (evalVal !== 0) return false
  }
  return true
}

function decodeQrMatrix(matrix: QrMatrix): {
  version: number
  ecIndicator: number
  mask: number
  text: string
  rsValid: boolean
} {
  const { size, modules } = matrix
  const version = (size - 21) / 4 + 1
  const spec = DECODE_SPECS_M.find(s => s.version === version)
  if (!spec) throw new Error(`Unsupported version ${version}`)

  // 1. Verify dark module
  expect(modules[(size - 8) * size + 8]).toBe(1)

  // 2. Read & verify both format copies against BCH(15,5) + 0x5412 mask
  const { copy1, copy2 } = readFormatCopies(matrix)
  expect(copy1).toBe(copy2)
  const unmaskedFmt = copy1 ^ 0x5412
  const ecIndicator = (unmaskedFmt >>> 13) & 0b11
  const mask = (unmaskedFmt >>> 10) & 0b111
  expect(copy1).toBe(expectedBchFormatBits(ecIndicator, mask))

  // 3. Build function module map per ISO/IEC 18004
  const isFunc = new Uint8Array(size * size)
  const markFunc = (r: number, c: number) => {
    if (r >= 0 && r < size && c >= 0 && c < size) isFunc[r * size + c] = 1
  }
  for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) markFunc(top + dr, left + dc)
    }
  }
  for (let i = 8; i < size - 8; i++) {
    markFunc(6, i)
    markFunc(i, 6)
  }
  for (let i = 0; i < spec.alignment.length; i++) {
    for (let j = 0; j < spec.alignment.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === spec.alignment.length - 1) ||
        (i === spec.alignment.length - 1 && j === 0)
      ) {
        continue
      }
      const cr = spec.alignment[i]
      const cc = spec.alignment[j]
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) markFunc(cr + dr, cc + dc)
      }
    }
  }
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      markFunc(8, i)
      markFunc(i, 8)
    }
  }
  for (let i = size - 8; i < size; i++) {
    markFunc(8, i)
    markFunc(i, 8)
  }
  markFunc(size - 8, 8)
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = Math.floor(i / 3)
      const b = size - 11 + (i % 3)
      markFunc(a, b)
      markFunc(b, a)
    }
  }

  // 4. Read unmasked data bits in ISO/IEC 18004 zigzag order
  const rawBits: number[] = []
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = ((size - 1 - right) >> 1) % 2 === 0
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step
      for (let colOffset = 0; colOffset < 2; colOffset++) {
        const c = right - colOffset
        if (isFunc[r * size + c]) continue
        rawBits.push((modules[r * size + c] & 1) ^ maskBit(mask, r, c))
      }
    }
  }

  const totalCodewords = spec.blocks.reduce((sum, [count, dataLen]) => sum + count * (dataLen + spec.ecPerBlock), 0)
  const codewords = new Uint8Array(totalCodewords)
  for (let i = 0; i < totalCodewords; i++) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | rawBits[i * 8 + j]
    codewords[i] = b
  }

  // 5. De-interleave data & EC blocks and verify Reed-Solomon syndromes
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  for (const [count, dataLen] of spec.blocks) {
    for (let i = 0; i < count; i++) {
      dataBlocks.push(new Uint8Array(dataLen))
      ecBlocks.push(new Uint8Array(spec.ecPerBlock))
    }
  }
  let pos = 0
  const maxDataLen = Math.max(...dataBlocks.map(b => b.length))
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) block[i] = codewords[pos++]
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const block of ecBlocks) {
      block[i] = codewords[pos++]
    }
  }

  let rsValid = true
  for (let i = 0; i < dataBlocks.length; i++) {
    const combined = new Uint8Array(dataBlocks[i].length + ecBlocks[i].length)
    combined.set(dataBlocks[i], 0)
    combined.set(ecBlocks[i], dataBlocks[i].length)
    if (!verifyRsSyndromes(combined, spec.ecPerBlock)) rsValid = false
  }

  // 6. Decode Byte mode (0100) payload back to UTF-8 string
  const streamBits: number[] = []
  for (const block of dataBlocks) {
    for (let i = 0; i < block.length; i++) {
      for (let b = 7; b >= 0; b--) streamBits.push((block[i] >>> b) & 1)
    }
  }
  let cursor = 0
  const readBits = (n: number) => {
    let val = 0
    for (let i = 0; i < n; i++) val = (val << 1) | streamBits[cursor++]
    return val
  }
  const mode = readBits(4)
  expect(mode).toBe(0b0100)
  const countBits = version <= 9 ? 8 : 16
  const byteLen = readBits(countBits)
  const payload = new Uint8Array(byteLen)
  for (let i = 0; i < byteLen; i++) payload[i] = readBits(8)

  return {
    version,
    ecIndicator,
    mask,
    text: new TextDecoder().decode(payload),
    rsValid,
  }
}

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

  it('强制黑点 (size - 8, 8) 恒为 1，两份 15 位格式信息一致且符合 BCH(15,5)+0x5412，可完整解码还原原始 URL', () => {
    const urls = [
      'http://10.0.0.1/', // Version 1 (16 bytes -> V2; test short V1 below too)
      'http://1.2.3.4', // Version 1 (14 bytes)
      'http://192.168.1.108:5188/', // Version 2 (standard LAN URL)
      'http://192.168.1.108:5188/?room=8421&role=host', // Version 3/4 (multi-block RS)
      'http://192.168.100.254:5188/?session=0123456789abcdef0123456789abcdef&host=localdm', // Version 5
      'http://192.168.100.254:5188/?session=0123456789abcdef0123456789abcdef&token=zyxwvutsrqponmlkjihgfedcba0123456789&room=本地剧本杀', // Version 7+ with UTF-8
    ]

    for (const url of urls) {
      const matrix = encodeQrMatrix(url)
      expect(matrix).not.toBeNull()
      const decoded = decodeQrMatrix(matrix!)
      expect(decoded.ecIndicator).toBe(0b00) // ECC Level M
      expect(decoded.mask).toBeGreaterThanOrEqual(0)
      expect(decoded.mask).toBeLessThanOrEqual(7)
      expect(decoded.rsValid).toBe(true)
      expect(decoded.text).toBe(url)
    }
  })

  it('长连接 URL 自动升版并输出带标准 4 模块静区的完整 SVG 路径', () => {
    const longUrl = 'http://192.168.100.254:5188/?session=0123456789abcdef0123456789abcdef&host=localdm'
    const { getByTestId } = render(<QrCodeSvg value={longUrl} />)
    const svg = getByTestId('dynamic-qr-svg')
    const qrSize = Number(svg.getAttribute('data-qr-size'))
    expect(qrSize).toBeGreaterThanOrEqual(33)
    expect(svg.getAttribute('data-qr-quiet-zone')).toBe('4')
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${qrSize + 8} ${qrSize + 8}`)
    const path = svg.querySelector('path')
    const d = path?.getAttribute('d') ?? ''
    expect(d.length).toBeGreaterThan(200)
    // Top-left finder starts at (quietZone, quietZone) = (4, 4)
    expect(d.startsWith('M4 4h7v1h-7z')).toBe(true)
  })
})
