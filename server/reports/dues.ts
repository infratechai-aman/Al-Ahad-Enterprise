import type { Dues } from '../../shared/types.ts';
import type { Tx } from '../context.ts';

export const balances = `
  with opening as (
    select customer_id, sum(a.amount)::bigint paid from payments p
    join payment_allocations a on a.payment_id = p.id
    where a.invoice_id is null and p.voided_at is null and p.direction = 'in'
    group by customer_id
  ), debts as (
    select customer_id, date, due_on, total - paid as amount
    from invoices where cancelled_at is null and customer_id is not null and total > paid
    union all
    select c.id, (created_at at time zone 'Asia/Kolkata')::date, null, opening_balance - coalesce(paid,0)
    from customers c left join opening o on c.id = o.customer_id
    where opening_balance > coalesce(paid,0)
  )`;

export async function dues(tx: Tx, today: string): Promise<Dues> {
  const customers = await tx.query<Dues['customers'][number]>(`${balances}
    select c.id, name, phone, sum(amount)::bigint outstanding, min(date) "oldestDate",
      coalesce(sum(amount) filter (where due_on < $1),0)::bigint overdue
    from debts join customers c on c.id = customer_id group by c.id
    order by outstanding desc, name, c.id`, [today]);
  const [row] = await tx.query<{ total: number; overdue: number; a: number; b: number; c: number; d: number }>(
    `${balances} select coalesce(sum(amount),0)::bigint total,
      coalesce(sum(amount) filter (where due_on < $1),0)::bigint overdue,
      coalesce(sum(amount) filter (where age <= 30),0)::bigint a,
      coalesce(sum(amount) filter (where age between 31 and 60),0)::bigint b,
      coalesce(sum(amount) filter (where age between 61 and 90),0)::bigint c,
      coalesce(sum(amount) filter (where age > 90),0)::bigint d
    from (select *, $1::date - date as age from debts) aged`, [today]);
  const { total, overdue, a, b, c, d } = row!;
  return { total, overdue, customers, buckets: [
    { label: '0-30', amount: a }, { label: '31-60', amount: b },
    { label: '61-90', amount: c }, { label: '90+', amount: d },
  ] };
}
