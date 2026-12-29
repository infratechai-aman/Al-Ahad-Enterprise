import { strict as assert } from 'node:assert'
import { test } from 'vitest'
import type { Business, Customer, Product } from '../../shared/types.ts'
import { blankBill, prepare } from '../src/billing.ts'
import { range, scaled } from '../src/values.ts'

test('rupee entry keeps paise exact with either grouping style', () => {
  assert.equal(scaled('₹1,250.50', 2), 125050)
  assert.equal(scaled('1,24,500.05', 2), 12450005)
  assert.equal(scaled('123,456.7', 2), 12345670)
  assert.equal(scaled('.01', 2), 1)
  assert.equal(scaled('0.29', 2), 29)
  for (const text of ['-1', '2e3', '1,2', '.012', '1.2.3', 'Infinity', '9007199254740992']) {
    assert.equal(scaled(text, 2), null, text)
  }
})
test('only kilograms accept fractional quantities', () => {
  assert.equal(scaled('1.5', 3), 1500)
  assert.equal(scaled('0.001', 3), 1)
  assert.equal(scaled('0.0011', 3), null)
  assert.equal(scaled('1.5', 3, true), null)
  assert.equal(scaled('12', 3, true), 12000)
})
test('periods are inclusive over month and year boundaries', () => {
  assert.equal(range('week', '2026-01-02').from, '2025-12-27')
  assert.equal(range('month', '2024-03-01').from, '2024-02-01')
  assert.equal(range('year', '2026-12-29').from, '2026-04-01')
  assert.equal(range('year', '2027-03-31').from, '2026-04-01')
  assert.equal(range('year', '2027-04-01').from, '2027-04-01')
})

const business = { stateCode: '19', gstin: 'registered', pricesIncludeGst: false, roundToRupee: false } as Business
const product = { gstRate: 500 } as Product
const products = new Map([['a', product]])
const customer = { id: 'b', stateCode: '18' } as Customer

function bill() {
  const draft = blankBill()
  draft.lines.push({ key: 'render-id', productId: 'a', qty: 1500, price: 10000, discount: { kind: 'percent', value: 1000 }, batchId: null })
  draft.discount = { kind: 'amount', value: 500 }
  return draft
}
test('preview drives full settlement and excludes display-only fields', () => {
  const draft = bill()
  const { input, preview, errors } = prepare(draft, products, business)
  assert.deepEqual(errors, {})
  assert.deepEqual(preview.totals, { gross: 15000, discount: 2000, taxable: 13000, cgst: 325, sgst: 325, igst: 0, roundOff: 0, total: 13650 })
  assert.deepEqual(input.payments, [{ mode: 'cash', amount: 13650, reference: '' }])
  assert.equal('key' in input.lines[0]!, false)
  assert.equal('entries' in input, false)
  assert.equal(prepare(draft, products, business).input.idempotencyKey, input.idempotencyKey)
  assert.notEqual(bill().idempotencyKey, input.idempotencyKey)
})
test('split payments use only collected amounts, enforce credit and apply inter-state GST', () => {
  const draft = bill()
  draft.settlement = 'split'
  draft.entries.cash.amount = 2500
  draft.entries.upi = { amount: 5000, reference: 'paid' }
  assert.ok(prepare(draft, products, business).errors.customerId)
  draft.customerId = customer.id
  draft.dueOn = draft.date
  const { preview, balance, errors, input } = prepare(draft, products, business, customer)
  assert.deepEqual(errors, {})
  assert.equal(preview.totals.igst, 650)
  assert.equal(preview.totals.cgst, 0)
  assert.equal(balance, 6150)
  assert.equal(input.dueOn, draft.date)
  assert.deepEqual(input.payments, [{ mode: 'cash', amount: 2500, reference: '' }, { mode: 'upi', amount: 5000, reference: 'paid' }])
  draft.entries.bank.amount = 7000
  assert.ok(prepare(draft, products, business, customer).errors.payments)
  draft.settlement = 'credit'
  assert.deepEqual(prepare(draft, products, business, customer).input.payments, [])
})
test('unregistered businesses have no tax and rupee rounding adjusts payment', () => {
  const draft = bill()
  draft.discount = { kind: 'amount', value: 450 }
  const { preview, input } = prepare(draft, products, { ...business, gstin: '', roundToRupee: true })
  assert.equal(preview.totals.cgst, 0)
  assert.equal(preview.totals.roundOff, 50)
  assert.equal(input.payments[0]?.amount, 13100)
})
test('invalid discounts and unavailable products are reported by field', () => {
  const draft = bill()
  draft.discount = { kind: 'amount', value: 13501 }
  assert.ok(prepare(draft, products, business).errors.discount)
  draft.lines[0]!.discount = { kind: 'percent', value: 10001 }
  draft.lines[0]!.qty = 0
  const { errors } = prepare(draft, new Map(), business)
  assert.ok(errors['lines.0.discount'])
  assert.ok(errors['lines.0.productId'])
  assert.ok(errors['lines.0.qty'])
})
