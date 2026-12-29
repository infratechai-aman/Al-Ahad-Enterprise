import { Link } from 'react-router'
import { Download, Printer } from 'lucide-react'
import { dateText, inr, qtyText, rateText } from '../../shared/format.ts'
import type { ExportType } from '../../shared/types.ts'
import { queryString, useData, useSession } from './api.ts'
import { Button, Data, EmptyState, Go, Page, Section, Table, usePeriod } from './ui.tsx'

const exports: [ExportType, string][] = [
  ['invoices', 'Invoices'], ['gst', 'GST'], ['payments', 'Payments'], ['expenses', 'Expenses'], ['stock', 'Stock'], ['customers', 'Customers'],
]
function Line({ name, amount, subtotal, detail }: { name: string; amount: number; subtotal?: boolean; detail?: string }) {
  return <div className={subtotal ? 'subtotal' : ''}><dt>{name}{detail && <small>{detail}</small>}</dt><dd>{inr(amount)}</dd></div>
}
export default function Reports() {
  const { business } = useSession()
  const { dates, valid, control } = usePeriod()
  const report = useData('/reports', dates, valid)
  const empty = <EmptyState title="No sales in this period" action={<Go to="/sales/new">New sale</Go>}>Record a sale or choose another period.</EmptyState>
  return <Page title="Reports" action={control}>
    {valid && <Data query={report}>{r => <>
      <div className="spread">
        <p>{business.name} · {dateText(r.from)} to {dateText(r.to)}</p>
        <Button onClick={() => window.print()}><Printer/>Print</Button>
      </div>
      <Section title="Profit and loss">
        <dl className="statement surface">
          <Line name="Revenue" amount={r.revenue}/>
          <Line name="Cost of goods sold" detail="Stock you bought counts here once it is sold" amount={-r.cogs}/>
          <Line name="Gross profit" amount={r.grossProfit} subtotal/>
          {r.expenses.map(e => <Line key={e.category} name={e.category} amount={-e.amount}/>)}
          <Line name="Total expenses" amount={-r.expensesTotal} subtotal/>
          <Line name="Stock loss" amount={-r.stockLoss}/>
          <Line name="Net profit" amount={r.netProfit} subtotal/>
        </dl>
      </Section>
      <Section title="GST summary">
        {r.gst.length ? <Table label="GST summary" heads={['HSN', 'Rate', 'Taxable', 'CGST', 'SGST', 'IGST']}>
          {r.gst.map((g, i) => <tr key={i}><td>{g.hsn || 'No HSN'}</td><td>{rateText(g.gstRate)}</td>
            <td>{inr(g.taxable)}</td><td>{inr(g.cgst)}</td><td>{inr(g.sgst)}</td><td>{inr(g.igst)}</td></tr>)}
        </Table> : <EmptyState title="No GST entries" action={<Go to="/settings">GST settings</Go>}>Check registration details or choose another period.</EmptyState>}
      </Section>
      <Section title="Varieties">
        {r.products.length ? <Table label="Varieties" heads={['Product', 'Sold', 'Revenue', 'Gross profit']}>
          {r.products.map(p => <tr key={p.productId}><td><Link to={'/inventory/' + p.productId}>{p.name}</Link></td>
            <td>{qtyText(p.qty, p.unit)}</td><td>{inr(p.revenue)}</td><td>{inr(p.profit)}</td></tr>)}
        </Table> : empty}
      </Section>
      <Section title="Customers">
        {r.customers.length ? <Table label="Customers" heads={['Customer', 'Invoices', 'Revenue']}>
          {r.customers.map((c, i) => <tr key={i}><td>{c.customerId ? <Link to={'/customers/' + c.customerId}>{c.name}</Link> : c.name || 'Walk-in'}</td>
            <td>{c.invoices}</td><td>{inr(c.revenue)}</td></tr>)}
        </Table> : empty}
      </Section>
      <Section className="no-print" title="Download CSV">
        <div className="actions">{exports.map(([type, label]) => <a className="button" key={type} download
          href={'/api/export/' + type + queryString(dates)}><Download/>{label}</a>)}</div>
      </Section>
    </>}</Data>}
  </Page>
}
