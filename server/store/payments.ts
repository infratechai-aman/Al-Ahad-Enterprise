import type { Id, Payment, PaymentInput, PayMode } from '../../shared/types.ts';
import type { Tx } from '../context.ts';
import { HttpError } from '../context.ts';
import { found, invalid } from '../validate.ts';
import { existing, nextNumber } from './numbers.ts';

interface Filter { id?: Id; customerId?: Id; invoiceId?: Id; from?: string; to?: string; mode?: PayMode }
export function listPayments(tx: Tx, f: Filter): Promise<Payment[]> {
  return tx.query(`SELECT p.id,p.receipt_no "receiptNo",p.created_at "at",p.date,p.direction,p.mode,p.amount,
    p.reference,p.note,p.customer_id "customerId",p.customer_name "customerName",p.voided_at IS NOT NULL voided,
    coalesce(json_agg(json_build_object('invoiceId',a.invoice_id,'invoiceNumber',i.number,'amount',a.amount)
      ORDER BY a.id) FILTER (WHERE a.id IS NOT NULL),'[]') allocations
    FROM payments p LEFT JOIN payment_allocations a ON a.payment_id=p.id LEFT JOIN invoices i ON i.id=a.invoice_id
    WHERE ($1::uuid IS NULL OR p.id=$1) AND ($2::uuid IS NULL OR p.customer_id=$2)
    AND ($3::uuid IS NULL OR p.id IN (SELECT payment_id FROM payment_allocations WHERE invoice_id=$3))
    AND ($4::date IS NULL OR p.date >= $4) AND ($5::date IS NULL OR p.date <= $5)
    AND ($6::text IS NULL OR p.mode=$6) GROUP BY p.id ORDER BY p.date DESC,p.created_at DESC,p.receipt_no DESC`,
    [f.id ?? null,f.customerId ?? null,f.invoiceId ?? null,f.from ?? null,f.to ?? null,f.mode ?? null]);
}
export async function getPayment(tx: Tx, id: Id) {
  return found((await listPayments(tx,{ id }))[0], 'Payment');
}

export async function openingPaid(tx: Tx, id: Id) {
  const [sum] = await tx.query<{ paid: number }>(`SELECT coalesce(sum(a.amount),0)::bigint paid
    FROM payments p JOIN payment_allocations a ON p.id=a.payment_id WHERE p.customer_id=$1 AND a.invoice_id IS NULL
    AND p.voided_at IS NULL AND p.direction='in'`,[id]);
  return sum!.paid;
}

type Entry = Pick<Payment,'date'|'mode'|'amount'|'reference'|'note'|'customerId'|'customerName'|'direction'>;
type Allocation = { invoiceId: Id | null; amount: number };
export async function recordPayment(tx: Tx, entry: Entry, allocations: Allocation[], userId: Id, key: string | null = null) {
  const number = await nextNumber(tx,'receipt',entry.date,'RCP');
  const [row] = await tx.query<{ id: Id }>(`INSERT INTO payments(receipt_no,idempotency_key,date,direction,
    mode,amount,reference,note,customer_id,customer_name,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [number,key,entry.date,entry.direction,entry.mode,entry.amount,entry.reference,entry.note,
      entry.customerId,entry.customerName,userId]);
  await tx.query(`WITH saved AS (
    INSERT INTO payment_allocations(payment_id,invoice_id,amount)
    SELECT $1,"invoiceId",amount FROM json_to_recordset($2::json) AS a("invoiceId" uuid,amount bigint)
    RETURNING invoice_id,amount
  ) UPDATE invoices i SET paid=paid+saved.amount*$3::integer FROM saved WHERE i.id=saved.invoice_id`,
    [row!.id,JSON.stringify(allocations),entry.direction === 'in' ? 1 : -1]);
  return row!.id;
}

export async function collect(tx: Tx, input: PaymentInput, userId: Id) {
  const prior = await existing(tx,'payments',input.idempotencyKey);
  if (prior) return prior;
  const customer = found((await tx.query<{ name: string; opening_balance: number }>(
    'SELECT name,opening_balance FROM customers WHERE id=$1 FOR UPDATE',[input.customerId]))[0], 'Customer');
  const allocations: Allocation[] = [];
  let remaining = input.amount;
  function allocate(invoiceId: Id | null, due: number) {
    const amount = Math.min(remaining,due);
    if (amount > 0) {
      allocations.push({ invoiceId,amount });
      remaining -= amount;
    }
  }
  if (!input.invoiceId) allocate(null,customer.opening_balance - await openingPaid(tx,input.customerId));
  if (remaining) {
    const invoices = await tx.query<{ id: Id; due: number }>(`SELECT id,total-paid due FROM invoices
      WHERE customer_id=$1 AND cancelled_at IS NULL AND total>paid AND ($2::uuid IS NULL OR id=$2)
      ORDER BY date,created_at,id FOR UPDATE`, [input.customerId,input.invoiceId]);
    for (const invoice of invoices) {
      allocate(invoice.id,invoice.due);
      if (!remaining) break;
    }
  }
  if (remaining) invalid('This payment exceeds the amount due. Check the customer and amount.', 'amount');
  return recordPayment(tx,{ ...input, direction: 'in', customerName: customer.name },allocations,userId,input.idempotencyKey);
}

export async function voidPayment(tx: Tx, id: Id) {
  const payment = found((await tx.query<{ customer_id: Id | null; direction: string; voided_at: string | null }>(
    'SELECT customer_id,direction,voided_at FROM payments WHERE id=$1 FOR UPDATE',[id]))[0], 'Payment');
  if (payment.voided_at) throw new HttpError(409,'already_void','This payment was already voided.');
  if (payment.direction === 'out') invalid('A cancellation refund cannot be voided.');
  if (payment.customer_id) await tx.query('SELECT id FROM customers WHERE id=$1 FOR UPDATE',[payment.customer_id]);
  const invoices = await tx.query<{ cancelled_at: string | null }>(`SELECT i.cancelled_at FROM invoices i
    JOIN payment_allocations a ON a.invoice_id=i.id WHERE a.payment_id=$1 ORDER BY i.id FOR UPDATE OF i`,[id]);
  if (invoices.some(i => i.cancelled_at)) throw new HttpError(409,'refunded','This payment has already been refunded.');
  await tx.query('UPDATE payments SET voided_at=now() WHERE id=$1',[id]);
  await tx.query(`UPDATE invoices i SET paid=i.paid-a.amount FROM payment_allocations a
    WHERE a.payment_id=$1 AND i.id=a.invoice_id`,[id]);
  return getPayment(tx,id);
}
