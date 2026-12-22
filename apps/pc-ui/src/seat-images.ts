import type { PcSeat } from './pc-shell-contract'

/** 有一个座位缺图就整桌都不用图，免得有的有脸有的没有 */
export function seatImages(seats: readonly PcSeat[], failed = false): (string | undefined)[] {
  const framed = !failed && seats.length > 0 && seats.every(s => s.image && /^[0-9a-f]{64}$/.test(s.image))
  return seats.map(s => framed ? '/seat-image/' + s.image : undefined)
}
