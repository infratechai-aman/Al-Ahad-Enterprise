import type { Business, Id, Invoice, InvoiceSummary, InvoiceTotals, Role } from '../../shared/types.ts';
import type { Tx } from '../context.ts';
import { found } from '../validate.ts';
import { listPayments } from './payments.ts';

const status = `CASE WHEN i.cancelled_at IS NOT NULL THEN 'cancelled'
  WHEN i.paid=i.total THEN 'paid' WHEN i.paid=0 THEN 'unpaid' ELSE 'partial' END`;
const summary = `i.id,i.number,i.date,i.customer_id "customerId",i.customer_name "customerName",
  i.customer_phone "customerPhone",i.total,i.paid,
  CASE WHEN i.cancelled_at IS NULL THEN i.total-i.paid ELSE 0 END balance,
  CASE WHEN i.paid=i.total THEN 'paid' WHEN i.paid=0 THEN 'unpaid' ELSE 'partial' END "paymentStatus",
  i.cancelled_at IS NOT NULL cancelled,i.due_on "dueOn",
  (SELECT count(*) FROM invoice_lines WHERE invoice_id=i.id) "itemCount",
  (SELECT coalesce(json_agg(DISTINCT p.mode ORDER BY p.mode),'[]') FROM payment_allocations a
    JOIN payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id AND p.direction='in' AND p.voided_at IS NULL) modes`;

interface Filter {
  from?: string; to?: string; status?: string; q?: string; limit?: number; offset?: number; customerId?: Id;
}
export async function listInvoices(tx: Tx, f: Filter) {
  const where = `FROM invoices i WHERE ($1::date IS NULL OR i.date >= $1) AND ($2::date IS NULL OR i.date <= $2)
    AND ($3::text='all' OR ${status}=$3) AND ($4::uuid IS NULL OR i.customer_id=$4)
    AND ($5::text='' OR strpos(lower(concat_ws(' ',i.number,i.customer_name,i.customer_phone)),lower($5))>0)`;
  const params = [f.from ?? null,f.to ?? null,f.status ?? 'all',f.customerId ?? null,f.q ?? ''];
  const [count] = await tx.query<{ total: number }>(`SELECT count(*) total ${where}`,params);
  const items = await tx.query<InvoiceSummary>(`SELECT ${summary} ${where}
    ORDER BY i.date DESC,i.created_at DESC,i.number DESC LIMIT $6 OFFSET $7`,[...params,f.limit ?? null,f.offset ?? 0]);
  return { items,total: count!.total };
}

export async function getSeller(tx: Tx, invoiceId: Id): Promise<Business> {
  return found((await tx.query<{ seller: Business }>('SELECT seller FROM invoices WHERE id=$1',[invoiceId]))[0],'Invoice').seller;
}

export async function getInvoiceByToken(tx: Tx, token: string): Promise<Invoice> {
  const row = found((await tx.query<{ id: Id }>('SELECT id FROM invoices WHERE share_token=$1',[token]))[0],'Invoice');
  return getInvoice(tx,row.id,'staff');
}

type Header = Omit<Invoice,'lines'|'payments'|'totals'|'profit'> & Omit<InvoiceTotals,'total'> & { cogs: number };
export async function getInvoice(tx: Tx, id: Id, role: Role): Promise<Invoice> {
  const [row] = await tx.query<Header>(`SELECT ${summary},i.created_at "createdAt",u.name "createdBy",
    i.customer_gstin "customerGstin",i.customer_address "customerAddress",i.place_of_supply "placeOfSupply",
    i.inter_state "interState",i.notes,i.cancel_reason "cancelReason",i.cancelled_at "cancelledAt",
    i.gross,i.discount,i.taxable,i.cgst,i.sgst,i.igst,i.round_off "roundOff",
    (SELECT sum(cogs)::bigint FROM invoice_lines WHERE invoice_id=i.id) cogs
    FROM invoices i JOIN users u ON u.id=i.created_by WHERE i.id=$1`,[id]);
  const { gross,discount,taxable,cgst,sgst,igst,roundOff,cogs,...header } = found(row,'Invoice');
  return {
    ...header, totals: { gross,discount,taxable,cgst,sgst,igst,roundOff,total: header.total },
    profit: role === 'owner' ? taxable - cogs : null,
    lines: await tx.query(`SELECT l.id,l.product_id "productId",l.name,l.hsn,l.unit,l.qty,l.price,l.discount,
      l.gst_rate "gstRate",l.taxable,l.cgst,l.sgst,l.igst,l.total,
      json_agg(json_build_object('batchNo',b.batch_no,'qty',a.qty,'expiryOn',b.expiry_on)
        ORDER BY b.expiry_on NULLS LAST,b.received_on,b.id) batches
      FROM invoice_lines l JOIN invoice_line_batches a ON l.id=a.line_id JOIN batches b ON b.id=a.batch_id
      WHERE l.invoice_id=$1 GROUP BY l.id ORDER BY l.position`,[id]),
    payments: await listPayments(tx,{ invoiceId: id }),
  };
}
