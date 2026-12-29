import type { Dashboard, ProfitLoss } from '../../shared/types.ts';
import type { Tx } from '../context.ts';

export type Period = { from: string; to: string };

export const active = 'date between $1 and $2 and cancelled_at is null';

const ledger = `
  select date, taxable + round_off as revenue, 0 as cost, 0 as expense, 0 as loss, 1 as sales
  from invoices where ${active}
  union all
  select i.date, 0, l.cogs, 0, 0, 0
  from invoices i join invoice_lines l on i.id = l.invoice_id where ${active}
  union all
  select date, 0, 0, amount, 0, 0 from expenses where date between $1 and $2
  union all
  select m.on_date, 0, 0, 0, -round(m.qty_delta::numeric * b.cost / 1000), 0
  from stock_movements m join batches b on b.id = m.batch_id
  where kind = 'adjustment' and on_date between $1 and $2
    and m.reason not like 'Returned to supplier%'`; // the supplier refunds it, so it is not a loss

const net = 'coalesce(sum(revenue - cost - expense - loss), 0)::bigint';

type Totals = Pick<ProfitLoss, 'revenue' | 'cogs' | 'expensesTotal' | 'stockLoss' | 'netProfit' | 'grossProfit'>
  & { salesCount: number };

export async function totals(tx: Tx, { from, to }: Period) {
  const [row] = await tx.query<Totals>(`
    select coalesce(sum(revenue),0)::bigint revenue, coalesce(sum(cost),0)::bigint cogs,
      coalesce(sum(revenue - cost),0)::bigint "grossProfit", coalesce(sum(sales),0)::int "salesCount",
      coalesce(sum(expense),0)::bigint "expensesTotal", coalesce(sum(loss),0)::bigint "stockLoss",
      ${net} "netProfit" from (${ledger}) entries`, [from, to]);
  return row!;
}

export function series(tx: Tx, { from, to }: Period, bucket: Dashboard['bucket'], owner: boolean) {
  return tx.query<Dashboard['series'][number]>(`
    with entries as (${ledger}), buckets as (
      select generate_series(date_trunc($3, $1::date::timestamp), $2::date::timestamp,
        ('1 ' || $3)::interval) as start_at
    )
    select start_at::date as date, coalesce(sum(revenue),0)::bigint revenue,
      case when $4::boolean then ${net} end "netProfit"
    from buckets left join entries on date_trunc($3, date::timestamp) = start_at
    group by start_at order by start_at`, [from, to, bucket, owner]);
}

// Differences of cumulative rounded shares allocate even negative round-off without losing a paisa.
export function products(tx: Tx, { from, to }: Period, topOnly: boolean) {
  return tx.query<ProfitLoss['products'][number]>(`
    with lines as (
      select l.*, i.round_off, i.taxable as base,
        sum(l.taxable) over (partition by i.id order by l.position) as running
      from invoices i join invoice_lines l on i.id = l.invoice_id where ${active}
    ), priced as (
      select *, taxable + case when base = 0 then 0 else
        round(round_off * running / base) - round(round_off * (running - taxable) / base) end as value
      from lines
    )
    select product_id "productId", p.name, l.unit, sum(qty)::bigint qty, sum(value)::bigint revenue,
      sum(value - cogs)::bigint profit
    from priced l join products p on p.id = l.product_id
    group by product_id, p.name, l.unit order by revenue desc, p.name, product_id, l.unit
    ${topOnly ? 'limit 5' : ''}`, [from, to]);
}

export function gst(tx: Tx, { from, to }: Period) {
  return tx.query<ProfitLoss['gst'][number]>(`
    select gst_rate "gstRate", hsn, sum(l.taxable)::bigint taxable, sum(l.cgst)::bigint cgst,
      sum(l.sgst)::bigint sgst, sum(l.igst)::bigint igst
    from invoice_lines l join invoices i on i.id = l.invoice_id where ${active}
    group by gst_rate, hsn order by gst_rate, hsn`, [from, to]);
}

export async function profitLoss(tx: Tx, period: Period): Promise<ProfitLoss> {
  const { revenue, cogs, grossProfit, expensesTotal, stockLoss, netProfit } = await totals(tx, period);
  const params = [period.from, period.to];
  return {
    ...period, revenue, cogs, grossProfit, expensesTotal, stockLoss, netProfit,
    expenses: await tx.query(`select category, sum(amount)::bigint amount from expenses
      where date between $1 and $2 group by category order by amount desc, category`, params),
    gst: await gst(tx, period),
    products: await products(tx, period, false),
    customers: await tx.query(`select customer_id "customerId", coalesce(c.name,'Walk-in') as name,
      count(*)::int invoices, sum(taxable + round_off)::bigint revenue
      from invoices i left join customers c on i.customer_id = c.id where ${active}
      group by customer_id, c.name order by revenue desc, name, customer_id`, params),
  };
}
