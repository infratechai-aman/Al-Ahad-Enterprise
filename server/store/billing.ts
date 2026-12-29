import { randomBytes, randomUUID } from 'node:crypto';
import { calcInvoice, discountAmount, isInterState, lineAmount } from '../../shared/calc.ts';
import { qtyText, todayIST } from '../../shared/format.ts';
import type { CancelInput, Id, InvoiceInput, Unit } from '../../shared/types.ts';
import type { Tx } from '../context.ts';
import { HttpError } from '../context.ts';
import { checkQty, found, invalid, safe } from '../validate.ts';
import { getBusiness } from './settings.ts';
import { existing, nextNumber } from './numbers.ts';
import { recordPayment } from './payments.ts';

interface Buyer { name: string; phone: string; gstin: string; address: string; state: string; archived: boolean }
interface Product { id: Id; name: string; unit: Unit; hsn: string; rate: number; archived: boolean }
interface Lot { id: Id; product: Id; remaining: number; cost: number }
interface Portion { line: Id; batch: Id; qty: number }

async function buyerFor(tx: Tx, input: InvoiceInput) {
  if (!input.customerId) return {
    name: input.walkInName || 'Walk-in', phone: input.walkInPhone, address: '', gstin: '', state: '',
  };
  const buyer = found((await tx.query<Buyer>(`SELECT name,phone,gstin,address,state_code state,archived
    FROM customers WHERE id=$1 FOR UPDATE`,[input.customerId]))[0],'Customer');
  if (buyer.archived) invalid('Restore the customer before billing them.', 'customerId');
  return buyer;
}

async function prepareLines(tx: Tx, input: InvoiceInput) {
  const ids = [...new Set(input.lines.map(line => line.productId))];
  const products = await tx.query<Product>(`SELECT id,name,unit,hsn,gst_rate rate,archived FROM products
    WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE`,[ids]);
  const byId = new Map(products.map(product => [product.id,product]));
  let net = 0;
  let gross = 0;
  const lines = input.lines.map((line,position) => {
    const product = found(byId.get(line.productId),'Product');
    if (product.archived) invalid('Restore ' + product.name + ' before billing it.');
    checkQty(product.unit,line.qty);
    const amount = safe(lineAmount(line.qty,line.price));
    if (line.discount?.kind === 'amount' && line.discount.value > amount)
      invalid('The discount exceeds the line amount.', 'lines.' + position + '.discount');
    gross = safe(gross + amount);
    net += amount - discountAmount(line.discount,amount);
    return { ...line,position,id: randomUUID(),name: product.name,unit: product.unit,
      hsn: product.hsn,gstRate: product.rate,cogs: 0 };
  });
  if (input.discount?.kind === 'amount' && input.discount.value > net)
    invalid('The bill discount exceeds the amount left after line discounts.', 'discount');

  const lots = await tx.query<Lot>(`SELECT id,product_id product,qty_remaining remaining,cost FROM batches
    WHERE product_id=ANY($1::uuid[]) AND qty_remaining>0 AND (expiry_on IS NULL OR expiry_on >= $2)
    ORDER BY product_id,expiry_on NULLS LAST,received_on,id FOR UPDATE`,[ids,input.date]);
  const portions: Portion[] = [];
  let cost = 0;
  // Reserve requested batches before letting automatic lines use the shared pool.
  for (const line of [...lines].sort((a,b) => Number(!!b.batchId)-Number(!!a.batchId))) {
    let need = line.qty;
    for (const lot of lots) {
      if (lot.product !== line.productId || !lot.remaining || (line.batchId && lot.id !== line.batchId)) continue;
      const qty = Math.min(lot.remaining,need);
      lot.remaining -= qty;
      need -= qty;
      line.cogs += lineAmount(qty,lot.cost);
      portions.push({ line: line.id,batch: lot.id,qty });
      if (!need) break;
    }
    if (need) throw new HttpError(409,'insufficient_stock',
      line.name + ' has ' + qtyText(line.qty - need,line.unit) + ' available for this line. Reduce the quantity or add stock.');
    cost = safe(cost + line.cogs);
  }
  return { lines,portions };
}

async function deduct(tx: Tx, invoiceId: Id, date: string, portions: Portion[], userId: Id) {
  await tx.query(`WITH portions AS (
    INSERT INTO invoice_line_batches(line_id,batch_id,qty)
    SELECT line,batch,qty FROM json_to_recordset($1::json) AS x(line uuid,batch uuid,qty bigint)
    RETURNING batch_id,qty
  ), taken AS (
    SELECT batch_id,sum(qty)::bigint qty FROM portions GROUP BY batch_id
  ), changed AS (
    UPDATE batches b SET qty_remaining=b.qty_remaining-t.qty FROM taken t WHERE b.id=t.batch_id
    RETURNING b.id,t.qty
  ) INSERT INTO stock_movements(on_date,batch_id,kind,qty_delta,reason,invoice_id,user_id)
    SELECT $2,id,'sale',-qty,'Sale',$3,$4 FROM changed`,[JSON.stringify(portions),date,invoiceId,userId]);
}

export async function sell(tx: Tx, input: InvoiceInput, userId: Id): Promise<Id> {
  const prior = await existing(tx,'invoices',input.idempotencyKey);
  if (prior) return prior;
  const seller = await getBusiness(tx);
  const buyer = await buyerFor(tx,input);
  const { lines,portions } = await prepareLines(tx,input);
  const interState = isInterState(seller.stateCode,buyer.state);
  const calc = calcInvoice(lines,input.discount,{ ...seller,interState,gstRegistered: !!seller.gstin });
  const t = calc.totals;
  for (const amount of Object.values(t)) safe(amount);
  const paid = safe(input.payments.reduce((sum,p) => sum+p.amount,0));
  if (paid > t.total) invalid('The payments exceed the bill total.', 'payments');
  if (!input.customerId && paid !== t.total) invalid('Pay in full or select a customer for credit.', 'customerId');
  const number = await nextNumber(tx,'invoice',input.date,seller.invoicePrefix);
  const [row] = await tx.query<{ id: Id }>(`INSERT INTO invoices(number,idempotency_key,share_token,date,due_on,
    customer_id,customer_name,customer_phone,customer_address,customer_gstin,place_of_supply,inter_state,seller,
    gross,discount,taxable,cgst,sgst,igst,round_off,total,notes,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING id`,
    [number,input.idempotencyKey,randomBytes(16).toString('hex'),input.date,input.dueOn,input.customerId,
      buyer.name,buyer.phone,buyer.address,buyer.gstin,buyer.state || seller.stateCode,interState,JSON.stringify(seller),
      t.gross,t.discount,t.taxable,t.cgst,t.sgst,t.igst,t.roundOff,t.total,input.notes,userId]);
  const invoiceId = row!.id;
  const snapshots = lines.map((line,i) => ({ ...line,...calc.lines[i]!,gstRate: seller.gstin ? line.gstRate : 0 }));
  await tx.query(`INSERT INTO invoice_lines(id,invoice_id,position,product_id,name,hsn,unit,qty,price,discount,
    gst_rate,taxable,cgst,sgst,igst,total,cogs)
    SELECT id,$1,position,"productId",name,hsn,unit,qty,price,discount,"gstRate",taxable,cgst,sgst,igst,total,cogs
    FROM json_to_recordset($2::json) AS l(id uuid,position integer,"productId" uuid,name text,hsn text,unit text,
      qty bigint,price bigint,discount bigint,"gstRate" integer,taxable bigint,cgst bigint,sgst bigint,igst bigint,
      total bigint,cogs bigint)`,[invoiceId,JSON.stringify(snapshots)]);
  await deduct(tx,invoiceId,input.date,portions,userId);
  for (const p of input.payments) {
    await recordPayment(tx,{ ...p,date: input.date,direction: 'in',customerId: input.customerId,
      customerName: buyer.name,note: '' },[{ invoiceId,amount: p.amount }],userId);
  }
  return invoiceId;
}

export async function cancel(tx: Tx, id: Id, input: CancelInput, userId: Id) {
  // Match the customer -> invoice lock order of collections before inserting a refund.
  await tx.query(`SELECT id FROM customers WHERE id=(SELECT customer_id FROM invoices WHERE id=$1)
    FOR UPDATE`, [id]);
  const invoice = found((await tx.query<{ paid: number; customer_id: Id | null; customer_name: string; cancelled_at: string | null }>(
    'SELECT paid,customer_id,customer_name,cancelled_at FROM invoices WHERE id=$1 FOR UPDATE',[id]))[0],'Invoice');
  if (invoice.cancelled_at) throw new HttpError(409,'cancelled','This bill has already been cancelled.');
  if (invoice.paid && !input.refundMode) invalid('Select how you refunded the payment.', 'refundMode');
  const date = todayIST();
  await tx.query(`WITH returned AS (
    SELECT a.batch_id,sum(a.qty)::bigint qty FROM invoice_line_batches a JOIN invoice_lines l ON l.id=a.line_id
    WHERE l.invoice_id=$1 GROUP BY a.batch_id
  ), locked AS MATERIALIZED (
    SELECT b.id,r.qty FROM batches b JOIN returned r ON r.batch_id=b.id
    ORDER BY b.product_id,b.expiry_on NULLS LAST,b.received_on,b.id FOR UPDATE OF b
  ), restored AS (
    UPDATE batches b SET qty_remaining=b.qty_remaining+l.qty FROM locked l WHERE l.id=b.id RETURNING b.id,l.qty
  ) INSERT INTO stock_movements(on_date,batch_id,kind,qty_delta,reason,invoice_id,user_id)
    SELECT $2,id,'sale_cancel',qty,$3,$1,$4 FROM restored`,[id,date,input.reason,userId]);
  if (invoice.paid && input.refundMode) {
    await recordPayment(tx,{ date,direction: 'out',mode: input.refundMode,amount: invoice.paid,reference: '',
      customerId: invoice.customer_id,customerName: invoice.customer_name,note: input.reason },
      [{ invoiceId: id,amount: invoice.paid }],userId);
  }
  await tx.query('UPDATE invoices SET cancelled_at=now(),cancel_reason=$2 WHERE id=$1',[id,input.reason]);
}
