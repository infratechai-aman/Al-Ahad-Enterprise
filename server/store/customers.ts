import type { Customer, CustomerDetail, CustomerInput, Id } from '../../shared/types.ts';
import type { Tx } from '../context.ts';
import { found, invalid } from '../validate.ts';
import { listInvoices } from './invoices.ts';
import { listPayments, openingPaid } from './payments.ts';

interface Filter { q?: string; id?: Id; archived?: boolean }
export function listCustomers(tx: Tx, f: Filter): Promise<Customer[]> {
  return tx.query(`WITH sales AS (
    SELECT customer_id,sum(total) billed,sum(total-paid) due,count(*) n,max(date) latest FROM invoices
    WHERE cancelled_at IS NULL AND ($1::uuid IS NULL OR customer_id=$1) GROUP BY customer_id
  ), opening AS (
    SELECT p.customer_id,sum(a.amount) paid FROM payments p JOIN payment_allocations a ON p.id=a.payment_id
    WHERE p.voided_at IS NULL AND p.direction='in' AND a.invoice_id IS NULL
      AND ($1::uuid IS NULL OR p.customer_id=$1) GROUP BY p.customer_id
  )
  SELECT c.id,c.name,c.phone,c.address,c.gstin,c.state_code "stateCode",c.opening_balance "openingBalance",
    c.notes,c.archived,coalesce(s.billed,0)::bigint billed,coalesce(s.n,0) "invoiceCount",s.latest "lastPurchaseOn",
    (c.opening_balance-coalesce(o.paid,0)+coalesce(s.due,0))::bigint outstanding
    FROM customers c LEFT JOIN sales s ON s.customer_id=c.id LEFT JOIN opening o ON o.customer_id=c.id
    WHERE ($1::uuid IS NULL OR c.id=$1) AND ($2::boolean IS NULL OR archived=$2)
      AND strpos(lower(concat_ws(' ',name,phone,gstin)),lower($3))>0 ORDER BY name,c.id`,
    [f.id ?? null,f.archived ?? null,f.q ?? '']);
}
export async function getCustomer(tx: Tx, id: Id) {
  return found((await listCustomers(tx,{ id }))[0],'Customer');
}
export async function getCustomerDetail(tx: Tx, id: Id): Promise<CustomerDetail> {
  const customer = await getCustomer(tx,id);
  return {
    customer,openingBalanceDue: customer.openingBalance - await openingPaid(tx,id),
    invoices: (await listInvoices(tx,{ customerId: id })).items,
    payments: await listPayments(tx,{ customerId: id }),
  };
}

export async function saveCustomer(tx: Tx, input: CustomerInput, id?: Id) {
  const values = [input.name,input.phone,input.address,input.gstin,input.stateCode,input.openingBalance,input.notes];
  if (id) {
    found((await tx.query('SELECT id FROM customers WHERE id=$1 FOR UPDATE',[id]))[0],'Customer');
    if (input.openingBalance < await openingPaid(tx,id))
      invalid('The opening balance cannot be less than payments already collected against it.', 'openingBalance');
    await tx.query(`UPDATE customers SET name=$1,phone=$2,address=$3,gstin=$4,state_code=$5,opening_balance=$6,notes=$7
      WHERE id=$8`, [...values,id]);
    return id;
  }
  return (await tx.query<{ id: Id }>(`INSERT INTO customers(name,phone,address,gstin,state_code,opening_balance,notes)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,values))[0]!.id;
}
