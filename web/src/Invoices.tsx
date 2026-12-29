import { Link } from 'react-router'
import type { InvoiceSummary, InvoiceTotals } from '../../shared/types.ts'
import { dateText, inr, todayIST } from '../../shared/format.ts'
import { titleCase } from './values.ts'
import { EmptyState, Go, Table } from './ui.tsx'

export function InvoiceStatus({ bill }: { bill: InvoiceSummary }) {
  const overdue = bill.balance > 0 && bill.dueOn && bill.dueOn < todayIST()
  const status = bill.cancelled ? 'Cancelled' : overdue ? 'Overdue' : titleCase(bill.paymentStatus)
  return <span className={bill.cancelled ? 'muted' : overdue ? 'error' : bill.balance ? 'warn' : 'good'}>{status}</span>
}
export function InvoiceList({ items }: { items: InvoiceSummary[] }) {
  if (!items.length) return <EmptyState title="No sales yet" action={<Go to="/sales/new">New sale</Go>}>Create a bill to record a sale.</EmptyState>
  return <Table heads={['Invoice', 'Customer', 'Status', 'Balance', 'Total']} label="Sales" text="text2 text3">
    {items.map(b => <tr key={b.id}>
      <td><Link to={'/sales/' + b.id}>{b.number}</Link><small>{dateText(b.date)}</small></td>
      <td>{b.customerName || 'Walk-in'}</td><td><InvoiceStatus bill={b}/></td>
      <td className={b.balance && !b.cancelled ? '' : 'muted'}>{inr(b.cancelled ? 0 : b.balance)}</td><td>{inr(b.total)}</td>
    </tr>)}
  </Table>
}
export function Totals({ totals: t }: { totals: InvoiceTotals }) {
  return <dl className="statement">
    <div><dt>Subtotal</dt><dd>{inr(t.gross)}</dd></div>
    {!!t.discount && <div><dt>Discount</dt><dd>{inr(-t.discount)}</dd></div>}
    {!!(t.cgst || t.igst) && <div><dt>Taxable value</dt><dd>{inr(t.taxable)}</dd></div>}
    {!!t.cgst && <><div><dt>CGST</dt><dd>{inr(t.cgst)}</dd></div>
      <div><dt>SGST</dt><dd>{inr(t.sgst)}</dd></div></>}
    {!!t.igst && <div><dt>IGST</dt><dd>{inr(t.igst)}</dd></div>}
    {!!t.roundOff && <div><dt>Round off</dt><dd>{inr(t.roundOff)}</dd></div>}
    <div className="subtotal"><dt>Total</dt><dd>{inr(t.total)}</dd></div>
  </dl>
}
