import { useMemo } from 'react'

// Self-contained ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, Versions 1..10).
// Generates real scannable QR codes dynamically from a live join URL with zero external dependencies.

type VersionSpec = {
  version: number
  totalCodewords: number
  ecPerBlock: number
  blocks: [number, number][] // [count, dataCodewordsPerBlock]
  alignment: number[]
}

const SPECS_M: readonly VersionSpec[] = [
  { version: 1, totalCodewords: 26, ecPerBlock: 10, blocks: [[1, 16]], alignment: [] },
  { version: 2, totalCodewords: 44, ecPerBlock: 16, blocks: [[1, 28]], alignment: [6, 18] },
  { version: 3, totalCodewords: 70, ecPerBlock: 26, blocks: [[1, 44]], alignment: [6, 22] },
  { version: 4, totalCodewords: 100, ecPerBlock: 18, blocks: [[2, 32]], alignment: [6, 26] },
  { version: 5, totalCodewords: 134, ecPerBlock: 24, blocks: [[2, 43]], alignment: [6, 30] },
  { version: 6, totalCodewords: 172, ecPerBlock: 16, blocks: [[4, 27]], alignment: [6, 34] },
  { version: 7, totalCodewords: 196, ecPerBlock: 18, blocks: [[4, 31]], alignment: [6, 22, 38] },
  { version: 8, totalCodewords: 242, ecPerBlock: 22, blocks: [[2, 38], [2, 39]], alignment: [6, 24, 42] },
  { version: 9, totalCodewords: 292, ecPerBlock: 22, blocks: [[3, 36], [2, 37]], alignment: [6, 26, 46] },
  { version: 10, totalCodewords: 346, ecPerBlock: 26, blocks: [[4, 43], [1, 44]], alignment: [6, 28, 50] },
]

// GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
}

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1)
    const factor = GF_EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], factor)
    }
    poly = next
  }
  return poly
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount)
  const rem = new Uint8Array(ecCount)
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0]
    rem.copyWithin(0, 1)
    rem[ecCount - 1] = 0
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor)
      }
    }
  }
  return rem
}

function totalDataCodewords(spec: VersionSpec): number {
  return spec.blocks.reduce((sum, [count, size]) => sum + count * size, 0)
}

function selectSpec(byteLength: number): VersionSpec | null {
  for (const spec of SPECS_M) {
    const countBits = spec.version <= 9 ? 8 : 16
    const capacityBits = totalDataCodewords(spec) * 8
    if (4 + countBits + byteLength * 8 <= capacityBits) return spec
  }
  return null
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataCapacity = totalDataCodewords(spec)
  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1)
  }

  // Byte mode indicator (0100) + character count + payload
  pushBits(0b0100, 4)
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16)
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8)

  // Terminator (up to 4 zero bits) and byte alignment
  const maxBits = dataCapacity * 8
  const termLen = Math.min(4, maxBits - bits.length)
  for (let i = 0; i < termLen; i++) bits.push(0)
  while (bits.length % 8 !== 0) bits.push(0)

  const data = new Uint8Array(dataCapacity)
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]
    data[i >> 3] = b
  }
  let padIndex = bits.length >> 3
  for (let toggle = 0; padIndex < dataCapacity; padIndex++, toggle ^= 1) {
    data[padIndex] = toggle === 0 ? 0xec : 0x11
  }

  // Split into RS blocks & interleave data + EC codewords
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0
  for (const [count, size] of spec.blocks) {
    for (let i = 0; i < count; i++) {
      const slice = data.slice(offset, offset + size)
      offset += size
      dataBlocks.push(slice)
      ecBlocks.push(rsRemainder(slice, spec.ecPerBlock))
    }
  }

  const out = new Uint8Array(spec.totalCodewords)
  let pos = 0
  const maxDataLen = Math.max(...dataBlocks.map(b => b.length))
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) out[pos++] = block[i]
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const block of ecBlocks) {
      out[pos++] = block[i]
    }
  }
  return out
}

function bchFormatBits(ecIndicator: number, mask: number): number {
  const data = (ecIndicator << 3) | mask
  let rem = data << 10
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10)
  }
  return ((data << 10) | rem) ^ 0x5412
}

function bchVersionBits(version: number): number {
  let rem = version << 12
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12)
  }
  return (version << 12) | rem
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0
    case 1: return r % 2 === 0
    case 2: return c % 3 === 0
    case 3: return (r + c) % 3 === 0
    case 4: return ((r >> 1) + Math.floor(c / 3)) % 2 === 0
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
  }
}

function penaltyScore(grid: Uint8Array, size: number): number {
  let penalty = 0
  const at = (r: number, c: number) => grid[r * size + c]
  // Rule 1: 5+ consecutive same-color modules in rows/cols
  for (let r = 0; r < size; r++) {
    let run = 1
    for (let c = 1; c < size; c++) {
      if (at(r, c) === at(r, c - 1)) {
        run++
        if (run === 5) penalty += 3
        else if (run > 5) penalty += 1
      } else run = 1
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1
    for (let r = 1; r < size; r++) {
      if (at(r, c) === at(r - 1, c)) {
        run++
        if (run === 5) penalty += 3
        else if (run > 5) penalty += 1
      } else run = 1
    }
  }
  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = at(r, c)
      if (v === at(r, c + 1) && v === at(r + 1, c) && v === at(r + 1, c + 1)) penalty += 3
    }
  }
  // Rule 4: dark module balance
  let dark = 0
  for (let i = 0; i < grid.length; i++) dark += grid[i]
  const k = Math.floor(Math.abs((dark * 100) / grid.length - 50) / 5)
  penalty += k * 10
  return penalty
}

export type QrMatrix = {
  size: number
  modules: Uint8Array
}

export function encodeQrMatrix(text: string): QrMatrix | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const bytes = new TextEncoder().encode(trimmed)
  const spec = selectSpec(bytes.length)
  if (!spec) return null

  const size = 21 + (spec.version - 1) * 4
  const base = new Uint8Array(size * size)
  const isFunction = new Uint8Array(size * size)

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return
    base[r * size + c] = dark ? 1 : 0
    isFunction[r * size + c] = 1
  }

  // Finder patterns + separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const dark =
          dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4))
        setFunc(top + dr, left + dc, dark)
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0)
    setFunc(i, 6, i % 2 === 0)
  }

  // Alignment patterns
  const centers = spec.alignment
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === centers.length - 1) || (i === centers.length - 1 && j === 0)) continue
      const cr = centers[i]
      const cc = centers[j]
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1)
        }
      }
    }
  }

  // Reserve format info areas & dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false)
      setFunc(i, 8, false)
    }
  }
  for (let i = size - 8; i < size; i++) {
    setFunc(8, i, false)
    setFunc(i, 8, false)
  }
  setFunc(size - 8, 8, true)

  // Version information (version >= 7)
  if (spec.version >= 7) {
    const vBits = bchVersionBits(spec.version)
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1
      const a = Math.floor(i / 3)
      const b = size - 11 + (i % 3)
      setFunc(a, b, bit)
      setFunc(b, a, bit)
    }
  }

  // Place data bits in upward/downward 2-column zigzag
  const codewords = buildCodewords(bytes, spec)
  const totalBits = codewords.length * 8
  let bitIdx = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = ((size - 1 - right) >> 1) % 2 === 0
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step
      for (let colOffset = 0; colOffset < 2; colOffset++) {
        const c = right - colOffset
        if (isFunction[r * size + c]) continue
        const bit = bitIdx < totalBits ? (codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1 : 0
        bitIdx++
        base[r * size + c] = bit
      }
    }
  }

  // Try all 8 masks and pick the lowest penalty
  let bestGrid: Uint8Array | null = null
  let bestPenalty = Infinity

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.slice()
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunction[r * size + c] && maskBit(mask, r, c)) {
          candidate[r * size + c] ^= 1
        }
      }
    }
    // Format info for ECC Level M (indicator 0b00) per ISO/IEC 18004 Figure 25
    const fmt = bchFormatBits(0b00, mask)
    const writeFmt = (r: number, c: number, i: number) => {
      candidate[r * size + c] = (fmt >>> i) & 1
    }
    // Copy 1 (around top-left finder pattern)
    for (let i = 0; i <= 5; i++) writeFmt(i, 8, i)
    writeFmt(7, 8, 6)
    writeFmt(8, 8, 7)
    writeFmt(8, 7, 8)
    for (let i = 9; i < 15; i++) writeFmt(8, 14 - i, i)
    // Copy 2 (around top-right and bottom-left finder patterns; preserves dark module at (size - 8, 8))
    for (let i = 0; i < 8; i++) writeFmt(8, size - 1 - i, i)
    for (let i = 8; i < 15; i++) writeFmt(size - 15 + i, 8, i)

    const score = penaltyScore(candidate, size)
    if (score < bestPenalty) {
      bestPenalty = score
      bestGrid = candidate
    }
  }

  return bestGrid ? { size, modules: bestGrid } : null
}

const DEFAULT_QUIET_ZONE = 4

export function QrCodeSvg({
  value,
  className,
  quietZone = DEFAULT_QUIET_ZONE,
}: {
  value: string
  className?: string
  quietZone?: number
}) {
  const safeQuietZone = Math.max(0, Math.floor(quietZone))
  const qr = useMemo(() => {
    const matrix = encodeQrMatrix(value)
    if (!matrix) return null
    const parts: string[] = []
    const { size, modules } = matrix
    for (let r = 0; r < size; r++) {
      let c = 0
      while (c < size) {
        if (!modules[r * size + c]) {
          c++
          continue
        }
        const start = c
        while (c < size && modules[r * size + c]) c++
        parts.push(`M${start + safeQuietZone} ${r + safeQuietZone}h${c - start}v1h-${c - start}z`)
      }
    }
    return { size, viewSize: size + safeQuietZone * 2, path: parts.join('') }
  }, [value, safeQuietZone])

  if (!qr) return null
  return (
    <svg
      className={className}
      viewBox={`0 0 ${qr.viewSize} ${qr.viewSize}`}
      fill="currentColor"
      shapeRendering="crispEdges"
      aria-hidden="true"
      data-testid="dynamic-qr-svg"
      data-qr-size={qr.size}
      data-qr-quiet-zone={safeQuietZone}
    >
      <path d={qr.path} />
    </svg>
  )
}
