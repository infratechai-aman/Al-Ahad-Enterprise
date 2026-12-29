import { addDays, todayIST } from '../../shared/format.ts'
import type { PayMode, Unit } from '../../shared/types.ts'

export const modeNames = { cash: 'Cash', upi: 'UPI', bank: 'Bank', credit: 'On credit' }
export const modes: [PayMode, string][] = [['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank']]
export const units: [Unit, string][] = [['kg', 'Kilogram'], ['box', 'Box'], ['packet', 'Packet'], ['piece', 'Piece']]
export const titleCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
export const timestamp = (value: string) => new Date(value).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
})

export function scaled(input: string, decimals: number, whole = false): number | null {
  const text = input.trim().replace(/^₹\s*/, '')
  if (!text) return 0
  const [integer = '', fraction = '', extra] = text.split('.')
  if (extra !== undefined || (!integer && !fraction) || (whole && text.includes('.'))) return null
  if (!/^(?:\d*|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})$/.test(integer)) return null
  if (!/^\d*$/.test(fraction) || fraction.length > decimals) return null
  const value = Number(integer.replaceAll(',', '') + fraction.padEnd(decimals, '0'))
  return Number.isSafeInteger(value) ? value : null
}

export type Period = 'today' | 'week' | 'month' | 'year' | 'custom'
export function range(period: Exclude<Period, 'custom'>, to = todayIST()) {
  // The Indian financial year starts on 1 April.
  const from = period === 'year' ? (Number(to.slice(0, 4)) - (to.slice(5) < '04-01' ? 1 : 0)) + '-04-01' :
    addDays(to, period === 'week' ? -6 : period === 'month' ? -29 : 0)
  return { from, to }
}

export function uuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 15) | 64
  bytes[8] = (bytes[8]! & 63) | 128
  return Array.from(bytes, (byte, i) =>
    ([4, 6, 8, 10].includes(i) ? '-' : '') + byte.toString(16).padStart(2, '0')).join('')
}
