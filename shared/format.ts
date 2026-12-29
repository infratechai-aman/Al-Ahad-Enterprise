import type { DateStr, Unit } from './types.ts';

const IST = 'Asia/Kolkata';
const isoDate = new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' });

export const todayIST = (now: Date = new Date()): DateStr => isoDate.format(now);

export function addDays(date: DateStr, days: number): DateStr {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** April to March: '2026-12-29' -> '26-27'. */
export function financialYear(date: DateStr): string {
  const year = Number(date.slice(0, 4));
  const start = Number(date.slice(5, 7)) >= 4 ? year : year - 1;
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** ₹1,24,500 or ₹1,24,500.50. Paise appear only when there are any. */
export function inr(paise: number, options: { paise?: 'auto' | 'always'; symbol?: boolean } = {}): string {
  const digits = options.paise === 'always' || paise % 100 !== 0 ? 2 : 0;
  const text = (Math.abs(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${paise < 0 ? '-' : ''}${options.symbol === false ? '' : '₹'}${text}`;
}

const UNIT_LABEL: Record<Unit, [string, string]> = {
  kg: ['kg', 'kg'], box: ['box', 'boxes'], packet: ['packet', 'packets'], piece: ['piece', 'pieces'],
};
export function qtyText(qty: number, unit?: Unit): string {
  const value = (qty / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 });
  return unit ? `${value} ${UNIT_LABEL[unit][Math.abs(qty) === 1000 ? 0 : 1]}` : value;
}

export const dateText = (date: DateStr): string =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

export const rateText = (basisPoints: number): string => `${basisPoints / 100}%`;

/** Digits for wa.me. Ten-digit Indian mobiles get the 91 prefix; '' when it cannot be a phone number. */
export function whatsappNumber(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) return `91${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : '';
}
