import type { Discount, InvoiceTotals } from './types.ts';

/** Half-up division for integers, safe for large paise values. */
export function divRound(numerator: number, denominator: number): number {
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  const sign = n < 0n ? -1n : 1n;
  return Number(sign * ((sign * n * 2n + d) / (d * 2n)));
}

function mulDiv(a: number, b: number, d: number): number {
  const n = BigInt(a) * BigInt(b);
  const den = BigInt(d);
  const sign = n < 0n ? -1n : 1n;
  return Number(sign * ((sign * n * 2n + den) / (den * 2n)));
}

/** qty is in thousandths of a unit, price in paise per unit. */
export const lineAmount = (qty: number, price: number): number => mulDiv(qty, price, 1000);

export function discountAmount(discount: Discount, base: number): number {
  if (!discount || base <= 0) return 0;
  const raw = discount.kind === 'percent' ? mulDiv(base, discount.value, 10_000) : discount.value;
  return Math.min(Math.max(raw, 0), base);
}

/** Splits `amount` in proportion to `weights`; the parts always add up to `amount` and never exceed their weight. */
export function allocate(amount: number, weights: number[]): number[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (amount <= 0 || total <= 0) return weights.map(() => 0);
  const parts = weights.map((w) => {
    const n = BigInt(amount) * BigInt(w);
    return { share: Number(n / BigInt(total)), rest: Number(n % BigInt(total)) };
  });
  let left = amount - parts.reduce((sum, p) => sum + p.share, 0);
  const order = parts.map((_, i) => i).sort((a, b) => parts[b]!.rest - parts[a]!.rest || a - b);
  for (const i of order) {
    if (left === 0) break;
    parts[i]!.share += 1;
    left -= 1;
  }
  return parts.map((p) => p.share);
}

export interface CalcLine { qty: number; price: number; discount: Discount; gstRate: number }
export interface CalcOptions { gstRegistered: boolean; pricesIncludeGst: boolean; interState: boolean; roundToRupee: boolean }
export interface CalcLineResult {
  gross: number; discount: number; taxable: number; cgst: number; sgst: number; igst: number; total: number;
}

export function calcInvoice(lines: CalcLine[], billDiscount: Discount, options: CalcOptions): { lines: CalcLineResult[]; totals: InvoiceTotals } {
  const base = lines.map((line) => {
    const gross = lineAmount(line.qty, line.price);
    const own = discountAmount(line.discount, gross);
    return { gross, own, net: gross - own };
  });
  const netTotal = base.reduce((sum, b) => sum + b.net, 0);
  const shares = allocate(discountAmount(billDiscount, netTotal), base.map((b) => b.net));

  const results = lines.map((line, i): CalcLineResult => {
    const { gross, own, net } = base[i]!;
    const value = net - shares[i]!;
    const rate = options.gstRegistered ? line.gstRate : 0;
    let taxable = options.pricesIncludeGst ? mulDiv(value, 10_000, 10_000 + rate) : value;
    let tax = options.pricesIncludeGst ? value - taxable : mulDiv(value, rate, 10_000);
    if (!options.interState) {
      // CGST and SGST must be equal, so an odd paisa of tax goes back to the value (or is halved away).
      tax = options.pricesIncludeGst ? tax - (tax % 2) : mulDiv(value, rate, 20_000) * 2;
      if (options.pricesIncludeGst) taxable = value - tax;
    }
    const half = options.interState ? 0 : tax / 2;
    return {
      gross, discount: own + shares[i]!, taxable, cgst: half, sgst: half,
      igst: options.interState ? tax : 0,
      total: taxable + tax,
    };
  });

  const sum = (key: keyof CalcLineResult) => results.reduce((acc, r) => acc + r[key], 0);
  const exact = sum('total');
  const total = options.roundToRupee ? divRound(exact, 100) * 100 : exact;
  return {
    lines: results,
    totals: {
      gross: sum('gross'), discount: sum('discount'), taxable: sum('taxable'),
      cgst: sum('cgst'), sgst: sum('sgst'), igst: sum('igst'), roundOff: total - exact, total,
    },
  };
}

export const isInterState = (businessState: string, customerState: string): boolean =>
  businessState !== '' && customerState !== '' && businessState !== customerState;
