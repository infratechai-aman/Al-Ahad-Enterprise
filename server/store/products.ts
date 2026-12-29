import { randomBytes } from 'node:crypto';
import { lineAmount } from '../../shared/calc.ts';
import { addDays, todayIST } from '../../shared/format.ts';
import type { AdjustInput, BatchInput, Id, Product, ProductDetail, ProductInput, Role, Unit } from '../../shared/types.ts';
import type { Tx } from '../context.ts';
import { HttpError } from '../context.ts';
import { checkQty, found, invalid, safe } from '../validate.ts';
import { getBusiness } from './settings.ts';

interface Filter { id?: Id; q?: string; archived?: boolean }
export async function listProducts(tx: Tx, role: Role, filter: Filter) {
  const today = todayIST();
  const alert = addDays(today, (await getBusiness(tx)).expiryAlertDays);
  return tx.query<Product>(`
    WITH inventory AS (
      SELECT product_id,
        sum(qty_remaining) FILTER (WHERE expiry_on IS NULL OR expiry_on >= $1) AS stock,
        sum(qty_remaining) FILTER (WHERE expiry_on < $1) AS expired,
        sum(qty_remaining) FILTER (WHERE expiry_on BETWEEN $1 AND $2) AS expiring,
        min(expiry_on) FILTER (WHERE expiry_on >= $1) AS nearest,
        sum(round(qty_remaining::numeric*cost/1000)) AS value
      FROM batches WHERE qty_remaining>0 AND ($3::uuid IS NULL OR product_id=$3) GROUP BY product_id
    )
    SELECT p.id,name,variety,unit,hsn,gst_rate "gstRate",price,low_stock_qty "lowStockQty",notes,archived,
      coalesce(stock,0)::bigint "stockQty", coalesce(expired,0)::bigint "expiredQty",
      coalesce(expiring,0)::bigint "expiringQty",nearest "nearestExpiry",coalesce(stock,0)<=low_stock_qty low,
      CASE WHEN $4 THEN coalesce(value,0)::bigint END "stockValue"
    FROM products p LEFT JOIN inventory b ON p.id=b.product_id
    WHERE ($3::uuid IS NULL OR p.id=$3) AND ($5::boolean IS NULL OR archived=$5)
      AND strpos(lower(concat_ws(' ',name,variety,hsn)),lower($6))>0 ORDER BY name,p.id`,
    [today,alert,filter.id ?? null,role === 'owner',filter.archived ?? null,filter.q ?? '']);
}

export async function getProduct(tx: Tx, id: Id, role: Role) {
  return found((await listProducts(tx,role,{ id }))[0], 'Product');
}

export async function productDetail(tx: Tx, id: Id, role: Role): Promise<ProductDetail> {
  return {
    product: await getProduct(tx,id,role),
    batches: await tx.query(`SELECT id,product_id "productId",batch_no "batchNo",received_on "receivedOn",
      expiry_on "expiryOn",qty_received "qtyReceived",qty_remaining "qtyRemaining",
      CASE WHEN $2 THEN cost END cost,supplier,coalesce(expiry_on<$3,false) expired
      FROM batches WHERE product_id=$1 ORDER BY expiry_on NULLS LAST,received_on,id`, [id,role === 'owner',todayIST()]),
    movements: await tx.query(`SELECT m.id::text,m.at,b.batch_no "batchNo",m.kind,m.qty_delta "qtyDelta",m.reason,
      m.invoice_id "invoiceId",i.number "invoiceNumber",u.name "by"
      FROM stock_movements m JOIN batches b ON b.id=m.batch_id JOIN users u ON u.id=m.user_id
      LEFT JOIN invoices i ON i.id=m.invoice_id WHERE b.product_id=$1 ORDER BY m.id DESC`, [id]),
  };
}

export async function saveProduct(tx: Tx, input: ProductInput, id?: Id) {
  const { name,variety,unit,hsn,gstRate,price,lowStockQty,notes } = input;
  checkQty(unit, lowStockQty);
  const values = [name,variety,unit,hsn,gstRate,price,lowStockQty,notes];
  if (id) {
    const old = found((await tx.query<{ unit: Unit }>('SELECT unit FROM products WHERE id=$1 FOR UPDATE',[id]))[0], 'Product');
    if (old.unit !== unit && (await tx.query('SELECT 1 FROM batches WHERE product_id=$1 LIMIT 1',[id])).length)
      invalid('Create a new product to change the unit after stock was received.', 'unit');
    await tx.query(`UPDATE products SET name=$1,variety=$2,unit=$3,hsn=$4,gst_rate=$5,price=$6,low_stock_qty=$7,notes=$8
      WHERE id=$9`, [...values,id]);
    return id;
  }
  return (await tx.query<{ id: Id }>(`INSERT INTO products(name,variety,unit,hsn,gst_rate,price,low_stock_qty,notes)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, values))[0]!.id;
}

export async function receiveBatch(tx: Tx, id: Id, input: BatchInput, userId: Id) {
  const product = found((await tx.query<{ unit: Unit; archived: boolean }>(
    'SELECT unit,archived FROM products WHERE id=$1 FOR SHARE',[id]))[0], 'Product');
  if (product.archived) invalid('Restore the product before adding stock.');
  checkQty(product.unit,input.qty);
  safe(lineAmount(input.qty,input.cost));
  const batchNo = input.batchNo || 'B-' + randomBytes(5).toString('hex').toUpperCase();
  await tx.query(`WITH received AS (
    INSERT INTO batches(product_id,batch_no,received_on,expiry_on,qty_received,qty_remaining,cost,supplier)
    VALUES ($1,$2,$3,$4,$5,$5,$6,$7) RETURNING id,received_on,qty_received
  ) INSERT INTO stock_movements(on_date,batch_id,kind,qty_delta,reason,user_id)
    SELECT received_on,id,'purchase',qty_received,'Stock received',$8 FROM received`,
    [id,batchNo,input.receivedOn,input.expiryOn,input.qty,input.cost,input.supplier,userId]);
}

export async function adjust(tx: Tx, id: Id, input: AdjustInput, userId: Id) {
  const batch = found((await tx.query<{ unit: Unit; qty: number }>(`SELECT unit,qty_remaining qty FROM batches b
    JOIN products p ON p.id=b.product_id WHERE b.id=$1 AND p.id=$2 FOR UPDATE OF b`, [input.batchId,id]))[0], 'Batch');
  checkQty(batch.unit,input.qtyDelta);
  if (safe(batch.qty + input.qtyDelta) < 0) throw new HttpError(409, 'insufficient_stock', 'The batch has less stock than that.');
  await tx.query('UPDATE batches SET qty_remaining=qty_remaining+$2 WHERE id=$1',[input.batchId,input.qtyDelta]);
  await tx.query(`INSERT INTO stock_movements(on_date,batch_id,kind,qty_delta,reason,user_id)
    VALUES ($1,$2,'adjustment',$3,$4,$5)`, [todayIST(),input.batchId,input.qtyDelta,
    [input.reason,input.note].filter(Boolean).join(': '),userId]);
}
