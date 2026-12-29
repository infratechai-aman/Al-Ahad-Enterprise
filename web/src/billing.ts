import type { Business, Customer, Discount, InvoiceInput, InvoiceLineInput, PayMode, Product } from '../../shared/types.ts'
import { calcInvoice, discountAmount, isInterState, lineAmount } from '../../shared/calc.ts'
import { todayIST } from '../../shared/format.ts'
import { uuid } from './values.ts'

export interface Draft extends Omit<InvoiceInput, 'lines' | 'payments'> {
  lines: (InvoiceLineInput & { key: string })[]
  settlement: 'full' | 'split' | 'credit'
  mode: PayMode
  entries: Record<PayMode, { amount: number; reference: string }>
}
export function blankBill(): Draft {
  return {
    idempotencyKey: uuid(), date: todayIST(), customerId: null, walkInName: '', walkInPhone: '',
    lines: [], discount: null, dueOn: null, notes: '', settlement: 'full', mode: 'cash',
    entries: { cash: { amount: 0, reference: '' }, upi: { amount: 0, reference: '' }, bank: { amount: 0, reference: '' } },
  }
}

export function prepare(draft: Draft, products: Map<string, Product>, business: Business, customer?: Customer) {
  const errors: Record<string, string> = {}
  function validate(discount: Discount, base: number, key: string) {
    if (discount && discount.value > (discount.kind === 'percent' ? 10000 : base)) {
      errors[key] = discount.kind === 'percent' ? 'Enter up to 100%.' : 'The discount is higher than the amount.'
    }
  }
  let net = 0
  const { settlement, mode, entries, lines, ...fields } = draft
  const inputLines = lines.map(({ productId, qty, price, discount, batchId }, i) => {
    if (!products.get(productId)) errors['lines.' + i + '.productId'] = 'Remove this unavailable item.'
    if (!qty) errors['lines.' + i + '.qty'] = 'Enter a quantity above zero.'
    const amount = lineAmount(qty, price)
    validate(discount, amount, 'lines.' + i + '.discount')
    net += amount - discountAmount(discount, amount)
    return { productId, qty, price, discount, batchId }
  })
  validate(draft.discount, net, 'discount')
  const preview = calcInvoice(inputLines.map(line => ({ ...line, gstRate: products.get(line.productId)?.gstRate ?? 0 })),
    draft.discount, {
      gstRegistered: !!business.gstin, pricesIncludeGst: business.pricesIncludeGst, roundToRupee: business.roundToRupee,
      interState: isInterState(business.stateCode, customer?.stateCode ?? ''),
    })
  const total = preview.totals.total
  const payments = settlement === 'full' && total > 0 ? [{ mode, amount: total, reference: entries[mode].reference }] :
    settlement === 'split' ? (Object.keys(entries) as PayMode[]).filter(key => entries[key].amount > 0)
      .map(key => ({ mode: key, ...entries[key] })) : []
  const balance = total - payments.reduce((sum, payment) => sum + payment.amount, 0)
  if (balance < 0) errors.payments = 'Payments exceed the bill. Reduce the amount paid.'
  if (balance > 0 && !customer) errors.customerId = 'Choose or add a customer for credit.'
  if (draft.customerId && !customer) errors.customerId = 'Choose an active customer.'
  const input: InvoiceInput = { ...fields, lines: inputLines, payments, dueOn: balance > 0 ? draft.dueOn : null,
    walkInName: customer ? '' : fields.walkInName, walkInPhone: customer ? '' : fields.walkInPhone }
  return { preview, balance, input, errors }
}
