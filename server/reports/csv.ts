import { todayIST } from '../../shared/format.ts';
import type { ExportType } from '../../shared/types.ts';
import type { Tx } from '../context.ts';
import { balances } from './dues.ts';
import { active, gst } from './finance.ts';
import type { Period } from './finance.ts';

function cell(value: unknown) {
  const text = String(value ?? '');
  if (typeof value !== 'string') return text;
  const prefix = /^[\s\p{Cf}]*[=+@\-＝＋＠－\t\r\n]/u.test(text) ? "'" : '';
  return '"' + prefix + text.replaceAll('"', '""') + '"';
}

function csv(headers: string[], rows: object[], money: string[], quantities: string[] = []) {
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(Object.entries(row).map(([key, value]) => {
      if (money.includes(key)) {
        const n = BigInt(value);
        const abs = n < 0n ? -n : n;
        return (n < 0n ? '-' : '') + abs / 100n + '.' + String(abs % 100n).padStart(2, '0');
      }
      if (quantities.includes(key)) return (value / 1000).toFixed(3);
      return cell(value);
    }).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export async function exportCsv(tx: Tx, type: ExportType, period: Period) {
  const params = [period.from, period.to];
  switch (type) {
    case 'invoices':
      return csv(['Date','Invoice','Customer','Phone','GSTIN','Gross','Discount','Taxable','CGST','SGST',
        'IGST','Round off','Revenue','Total','Paid','Balance'], await tx.query(`
        select date, number, customer_name, customer_phone, customer_gstin, gross, discount, taxable, cgst,
          sgst, igst, round_off, taxable + round_off revenue, total, paid, total-paid balance
        from invoices where ${active} order by date, number`, params),
      ['gross','discount','taxable','cgst','sgst','igst','round_off','revenue','total','paid','balance']);
    case 'gst':
      return csv(['GST rate (%)','HSN','Taxable','CGST','SGST','IGST'], await gst(tx, period),
        ['gstRate','taxable','cgst','sgst','igst']);
    case 'payments':
      return csv(['Date','Receipt','Customer','Direction','Mode','Amount','Reference','Note'], await tx.query(`
        select date, receipt_no, customer_name, direction, mode, amount, reference, note
        from payments where date between $1 and $2 and voided_at is null order by date, receipt_no`, params), ['amount']);
    case 'expenses':
      return csv(['Date','Category','Mode','Amount','Paid to','Note','Entered by'], await tx.query(`
        select date, category, mode, amount, paid_to, note, u.name
        from expenses e join users u on e.created_by=u.id where date between $1 and $2 order by date,e.id`,
      params), ['amount']);
    case 'stock':
      return csv(['Product','Variety','Unit','Price','Batch','Received','Expiry','Remaining','Cost','Stock value','Supplier','Expired','Archived'],
        await tx.query(`select name, variety, unit, price, batch_no, received_on, expiry_on,
          coalesce(qty_remaining,0) qty, coalesce(cost,0) cost,
          coalesce(round(qty_remaining::numeric * cost / 1000),0)::bigint value, supplier,
          coalesce(expiry_on < $1,false) expired, archived
          from products p left join batches b on p.id=b.product_id order by name, batch_no`, [todayIST()]),
        ['price','cost','value'], ['qty']);
    case 'customers':
      return csv(['Customer','Phone','Address','GSTIN','Opening balance','Billed','Outstanding','Notes','Archived'],
        await tx.query(`${balances} select name, phone, address, gstin, opening_balance,
          coalesce(billed,0)::bigint billed, coalesce(outstanding,0)::bigint outstanding, notes, archived
          from customers c left join (select customer_id,sum(amount) outstanding from debts group by customer_id) d
          on c.id=d.customer_id left join (select customer_id,sum(total) billed from invoices
          where cancelled_at is null group by customer_id) i on c.id=i.customer_id order by name,c.id`),
        ['opening_balance','billed','outstanding']);
  }
}
