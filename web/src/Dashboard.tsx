import { Link } from 'react-router'
import { inr, qtyText, dateText } from '../../shared/format.ts'
import { useData, useSession } from './api.ts'
import { Data, EmptyState, Go, List, Page, Row, Section, usePeriod } from './ui.tsx'
import { Chart } from './Chart.tsx'
import { InvoiceList } from './Invoices.tsx'

export default function Dashboard() {
  const { owner } = useSession()
  const { dates, control, valid } = usePeriod('week')
  const dashboard = useData('/dashboard', dates, valid)
  const dues = useData('/dues')
  return <Page title="Dashboard" action={control}>
    {valid && <Data query={dashboard}>{d => {
      const profit = owner && d.netProfit !== null
      const change = d.revenue - d.revenuePrev
      const difference = d.revenuePrev ? (Math.abs(change / d.revenuePrev) * 100).toLocaleString('en-IN', { maximumFractionDigits: 1 }) + '%' : inr(Math.abs(change))
      return <>
        <section className="surface overview">
          <div className="muted">Revenue</div><div className="figure">{inr(d.revenue)}</div>
          <small className={change > 0 ? 'good' : change < 0 ? 'warn' : ''}>
            {change ? difference + (change > 0 ? ' higher' : ' lower') + ' than the previous period' : 'Unchanged from the previous period'}
          </small>
          {d.series.length > 0 && <Chart series={d.series} bucket={d.bucket} profit={profit}/>}
          <div className="strip">
            {profit && <div>Net profit<strong>{inr(d.netProfit!)}</strong></div>}
            <Link to="/sales">Sales<strong>{d.salesCount}</strong></Link>
            <Link to="/payments">Collected<strong>{inr(d.collected)}</strong></Link>
            <Link to="/payments">Outstanding<strong>{inr(d.outstanding)}</strong></Link>
          </div>
        </section>
        <div className="split">
          <Section title="Needs attention">
            <List>
              {d.lowStock.map(p => <Row key={p.productId} to={'/inventory/' + p.productId}
                title={p.name} detail="Low stock" value={<span className="warn">{qtyText(p.stockQty, p.unit)} left</span>}/>)}
              {d.expiring.map((p, i) => <Row key={i} to={'/inventory/' + p.productId} title={p.name}
                detail={p.batchNo + ' · ' + qtyText(p.qty, p.unit)}
                value={<span className={p.expired ? 'error' : 'warn'}>{p.expired ? 'Expired' : 'Expires'} {dateText(p.expiryOn)}</span>}/>)}
              <Data query={dues}>{due => due.overdue > 0 ?
                <Row to="/payments" title="Overdue payments" value={<span className="error">{inr(due.overdue)}</span>}/> :
                !d.lowStock.length && !d.expiring.length ? <Row title="All caught up" detail="No stock or payment alerts" to="/inventory" value="View stock"/> : null}</Data>
            </List>
          </Section>
          <Section title="Top varieties">
            {d.topProducts.length ? <List>{d.topProducts.map(p =>
              <Row key={p.productId} to={'/inventory/' + p.productId} title={p.name} detail={qtyText(p.qty, p.unit)} value={inr(p.revenue)}/>)}</List> :
              <EmptyState title="No varieties sold" action={<Go to="/sales/new">New sale</Go>}>Record a sale to see your best sellers.</EmptyState>}
          </Section>
        </div>
        <Section title="Recent sales" action={<Link to="/sales">All sales</Link>}><InvoiceList items={d.recent}/></Section>
      </>
    }}</Data>}
  </Page>
}
