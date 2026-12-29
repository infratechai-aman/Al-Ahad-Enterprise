import { addDays, todayIST } from '../../shared/format.ts';
import type { Dashboard, DayBook, PayMode } from '../../shared/types.ts';
import type { Tx } from '../context.ts';
import { listInvoices } from '../store/invoices.ts';
import { getBusiness } from '../store/settings.ts';
import { balances } from './dues.ts';
import { active, products, series, totals } from './finance.ts';
import type { Period } from './finance.ts';

export const flows = `
  select mode, direction, amount from payments where voided_at is null and date between $1 and $2`;

export async function dashboard(tx: Tx, period: Period, owner: boolean): Promise<Dashboard> {
  const { from, to } = period;
  const today = todayIST();
  const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  const bucket = days <= 92 ? 'day' : 'month';
  const now = await totals(tx, period);
  // The app stores dates starting at year 1. Clip earlier comparison bounds to an empty day.
  const prior = (offset: number) => Date.parse(from) - offset * 86400000 < Date.parse('0001-01-01')
    ? '0001-12-31 BC' : addDays(from, -offset);
  const prev = await totals(tx, { from: prior(days), to: prior(1) });
  const [money] = await tx.query<{ collected: number; outstanding: number }>(`${balances}
    select coalesce(sum(case when direction='in' then amount else -amount end),0)::bigint collected,
      (select coalesce(sum(amount),0)::bigint from debts) outstanding from (${flows}) f`, [from, to]);
  const { expiryAlertDays } = await getBusiness(tx);
  return {
    from, to, bucket, revenue: now.revenue, revenuePrev: prev.revenue, salesCount: now.salesCount,
    salesCountPrev: prev.salesCount, collected: money!.collected, outstanding: money!.outstanding,
    netProfit: owner ? now.netProfit : null, netProfitPrev: owner ? prev.netProfit : null,
    expenses: owner ? now.expensesTotal : null, grossProfit: owner ? now.grossProfit : null,
    series: await series(tx, period, bucket, owner),
    topProducts: (await products(tx, period, true)).map(({ productId, name, unit, qty, revenue }) =>
      ({ productId, name, unit, qty, revenue })),
    modes: await tx.query(`with sales as (select id, total-paid balance from invoices where ${active})
      select mode, sum(amount)::bigint amount from (
        select p.mode, a.amount from sales s join payment_allocations a on a.invoice_id = s.id
          join payments p on p.id = a.payment_id where voided_at is null and direction='in'
        union all select 'credit', balance from sales where balance > 0
      ) m group by mode order by mode`, [from, to]),
    lowStock: await tx.query(`select p.id "productId", name, unit, low_stock_qty "lowStockQty",
        coalesce(sum(qty_remaining),0)::bigint "stockQty"
      from products p left join batches b on b.product_id=p.id and (expiry_on is null or expiry_on >= $1)
      where not archived group by p.id having coalesce(sum(qty_remaining),0) <= low_stock_qty
      order by "stockQty", name, p.id`, [today]),
    expiring: await tx.query(`select product_id "productId", name, unit, batch_no "batchNo",
        qty_remaining qty, expiry_on "expiryOn", expiry_on < $1 expired
      from batches b join products p on p.id=b.product_id
      where not archived and qty_remaining>0 and expiry_on <= $2 order by expiry_on, name, batch_no`,
      [today, addDays(today, expiryAlertDays)]),
    recent: (await listInvoices(tx, { from, to, status: 'all', q: '', limit: 6, offset: 0 })).items,
  };
}

export async function dayBook(tx: Tx, period: Period): Promise<DayBook> {
  const params = [period.from, period.to];
  const entries = await tx.query<DayBook['entries'][number]>(`
    select id::text, created_at as "at", date, 'sale' as kind, number title, customer_name detail,
      total amount, null as mode, '/sales/' || id as link from invoices where ${active}
    union all
    select p.id::text, p.created_at, p.date, case when direction='in' then 'payment' else 'refund' end,
      receipt_no, customer_name, amount, mode,
      case when customer_id is not null then '/customers/' || customer_id else '/payments' end
    from payments p where voided_at is null and date between $1 and $2
    union all
    select id::text, created_at, date, 'expense', category, concat_ws(' · ',nullif(paid_to,''),nullif(note,'')),
      amount, mode, null from expenses where date between $1 and $2
    order by date desc, "at" desc, id desc`, params);
  const moneyIn = { cash: 0, upi: 0, bank: 0 };
  const moneyOut = { ...moneyIn };
  const amounts = await tx.query<{ direction: string; mode: PayMode; amount: number }>(`
    select direction, mode, sum(amount)::bigint amount from (${flows}
      union all select mode, 'out', amount from expenses where date between $1 and $2
    ) movements group by direction, mode`, params);
  for (const row of amounts) (row.direction === 'in' ? moneyIn : moneyOut)[row.mode] = row.amount;
  const [sales] = await tx.query<{ billed: number }>(
    `select coalesce(sum(total),0)::bigint billed from invoices where ${active}`, params);
  return { ...period, entries, moneyIn, moneyOut, billed: sales!.billed };
}
