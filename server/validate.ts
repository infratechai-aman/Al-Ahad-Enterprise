import { z } from 'zod';
import type { Context } from 'hono';
import { stateName } from '../shared/states.ts';
import { ADJUST_REASONS, EXPENSE_CATEGORIES, PAY_MODES, UNITS } from '../shared/types.ts';
import { HttpError } from './context.ts';

export function invalid(message: string, field?: string): never {
  throw new HttpError(400, 'invalid_input', message, field ? { [field]: message } : undefined);
}
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.');
    fields[key] ??= issue.message;
  }
  throw new HttpError(400, 'invalid_input', 'Check the highlighted details and try again.', fields);
}
export async function body<T>(c: Context, schema: z.ZodType<T>) {
  let value: unknown;
  try { value = await c.req.json(); }
  catch { invalid('Send the details as valid JSON.'); }
  return parse(schema, value);
}

export function found<T>(row: T | undefined, item: string): T {
  if (!row) throw new HttpError(404, 'not_found', item + ' could not be found.');
  return row;
}

const text = (size = 200) => z.string().trim().max(size).refine(s => !s.includes('\0'), 'Remove invalid characters.');
const name = text().min(1, 'Enter a name.');
const phone = text(32);
const note = text(2000);
const username = text(64).toLowerCase().regex(/^[a-z0-9._@+-]+$/, 'Enter a valid username.');
const password = z.string().min(8, 'Use at least eight characters.').max(256);
const role = z.enum(['owner', 'staff']);
export const loginSchema = z.object({ username, password: z.string().min(1).max(256) });
export const setupSchema = z.object({ username, password, name, businessName: name, setupToken: z.string().max(1024).optional() });
export const passwordSchema = z.object({ current: z.string().min(1).max(256), next: password });
export const userSchema = z.object({ name, username, password, role });
export const patchSchema = z.object({ name, role, password, active: z.boolean() }).partial().strict()
  .refine(p => Object.keys(p).length > 0, 'Choose a change.');

const id = z.uuid().toLowerCase();
export const paramId = (c: Context) => parse(id, c.req.param('id'));
const date = z.iso.date().refine(s => !s.startsWith('0000'), 'Choose a valid date.');
const amount = z.int().nonnegative();
const positive = z.int().positive();
const mode = z.enum(PAY_MODES);
const category = z.enum(EXPENSE_CATEGORIES);
const rate = amount.max(10000);
const addressFields = {
  name, phone, address: note,
  gstin: text(15).toUpperCase().regex(/^(?:[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[A-Z0-9])?$/, 'Enter a valid GSTIN.'),
  stateCode: text(2).refine(s => !s || !!stateName(s), 'Choose a valid state.'),
};
const stateMatches = (v: { gstin: string; stateCode: string }) =>
  !v.gstin || v.gstin.slice(0, 2) === v.stateCode;
const mismatch = { message: 'Select the state that matches the GSTIN.', path: ['stateCode'] };
export const businessSchema = z.object({
  ...addressFields, email: z.union([z.email().max(254), z.literal('')]),
  upiId: text(128).regex(/^(?:[\w.+-]+@[\w.-]+)?$/, 'Enter a valid UPI ID.'),
  bankDetails: note, invoicePrefix: text(4).toUpperCase().regex(/^[A-Z0-9]{1,4}$/, 'Use one to four letters or digits.'),
  invoiceNote: note, pricesIncludeGst: z.boolean(), roundToRupee: z.boolean(),
  expiryAlertDays: amount.max(3650),
}).refine(stateMatches, mismatch);
export const customerSchema = z.object({ ...addressFields, notes: note, openingBalance: amount }).refine(stateMatches, mismatch);
export const productSchema = z.object({
  name, variety: text(), unit: z.enum(UNITS), hsn: text(8).regex(/^(?:\d{2,8})?$/, 'Enter a numeric HSN.'),
  gstRate: rate, price: amount, lowStockQty: amount, notes: note,
});
export const batchSchema = z.object({
  batchNo: text(80), receivedOn: date, expiryOn: date.nullable(), qty: positive, cost: amount, supplier: text(),
}).refine(v => !v.expiryOn || v.expiryOn >= v.receivedOn, { path: ['expiryOn'], message: 'Expiry cannot be before receipt.' });
export const adjustSchema = z.object({
  batchId: id, qtyDelta: z.int().refine(n => n !== 0, 'Enter a change in quantity.'), reason: z.enum(ADJUST_REASONS), note,
});
export const archiveSchema = z.object({ archived: z.boolean() });
export const searchSchema = z.object({
  q: text().default(''), archived: z.enum(['1', '0', 'true', 'false']).optional().transform(s => s === '1' || s === 'true'),
});
const discount = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('percent'), value: rate }), z.object({ kind: z.literal('amount'), value: amount }),
]).nullable();
const settlement = { mode, amount: positive, reference: text() };
export const invoiceSchema = z.object({
  idempotencyKey: id, date, customerId: id.nullable(), walkInName: text(), walkInPhone: phone,
  lines: z.array(z.object({ productId: id, qty: positive, price: amount, discount, batchId: id.nullable() })).min(1).max(500),
  discount, payments: z.array(z.object(settlement)).max(20), dueOn: date.nullable(), notes: note,
}).refine(v => !v.dueOn || v.dueOn >= v.date, { path: ['dueOn'], message: 'Choose a due date on or after the sale.' });
export const cancelSchema = z.object({ reason: note.min(1, 'Enter a cancellation reason.'), refundMode: mode.nullable() });
export const paymentSchema = z.object({ ...settlement, date, idempotencyKey: id, customerId: id, invoiceId: id.nullable(), note });
export const expenseSchema = z.object({ date, category, amount: positive, mode, paidTo: text(), note });
const period = { from: date.optional(), to: date.optional() };
const inOrder = (v: { from?: string; to?: string }) => !v.from || !v.to || v.from <= v.to;
const reversed = { message: 'Choose an end date after the start date.', path: ['to'] };
export const invoiceFilter = z.object({
  ...period, q: text().optional(), status: z.enum(['all', 'paid', 'partial', 'unpaid', 'cancelled']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50), offset: z.coerce.number().int().min(0).default(0),
}).refine(inOrder, reversed);
export const paymentFilter = z.object({ ...period, mode: mode.optional() }).refine(inOrder, reversed);
export const expenseFilter = z.object({ ...period, category: category.optional() }).refine(inOrder, reversed);

export function checkQty(unit: string, qty: number) {
  if (unit !== 'kg' && qty % 1000 !== 0) invalid('Enter a whole number for this unit.', 'qty');
}
export function safe(value: number): number {
  if (!Number.isSafeInteger(value)) invalid('This amount or quantity is too large.');
  return value;
}
