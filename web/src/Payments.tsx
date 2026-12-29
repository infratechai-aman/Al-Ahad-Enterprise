import { useState } from 'react'
import { Link } from 'react-router'
import { inr, dateText } from '../../shared/format.ts'
import { useData } from './api.ts'
import { modes } from './values.ts'
import { PaymentList, TakePayment } from './Collections.tsx'
import { Button, Data, EmptyState, Go, Page, Section, Segmented, Table, usePeriod } from './ui.tsx'

export default function Payments() {
  const { dates, valid, control } = usePeriod()
  const [mode, setMode] = useState('')
  const [customerId, setCustomerId] = useState('')
  const dues = useData('/dues')
  const payments = useData('/payments', { ...dates, mode }, valid)
  return <Page title="Payments">
    <Data query={dues}>{d => <>
      <div className="surface">
        <span className="muted">Total due</span><div className="figure">{inr(d.total)}</div>
        <small className={d.overdue ? 'warn' : ''}>{inr(d.overdue)} overdue</small>
        <div className="strip">{d.buckets.map(b => <div key={b.label}>{b.label} days<strong>{inr(b.amount)}</strong></div>)}</div>
      </div>
      <Section title="Outstanding balances">
        {d.customers.length ? <Table label="Outstanding balances" heads={['Customer', 'Oldest bill', 'Overdue', 'Balance', 'Collect']}>
          {d.customers.map(c => <tr key={c.id}><td><Link to={'/customers/' + c.id}>{c.name}</Link><small>{c.phone}</small></td>
            <td>{c.oldestDate ? dateText(c.oldestDate) : 'Opening balance'}</td>
            <td className={c.overdue ? 'warn' : 'muted'}>{inr(c.overdue)}</td><td className="key">{inr(c.outstanding)}</td>
            <td><Button onClick={() => setCustomerId(c.id)}>Take payment</Button></td></tr>)}
        </Table> : <EmptyState title="Nothing to collect" action={<Go to="/sales/new">New sale</Go>}>Credit sales appear here until paid.</EmptyState>}
      </Section>
    </>}</Data>
    <Section title="Collections" action={control}>
      <div className="stack">
        <Segmented label="Payment mode" options={[['', 'All'], ...modes]} value={mode} onChange={setMode}/>
        {valid && <Data query={payments}>{items => !items.length && mode ?
          <EmptyState title="No payments in this mode" action={<Button onClick={() => setMode('')}>All modes</Button>}/> :
          <PaymentList items={items}/>}</Data>}
      </div>
    </Section>
    {customerId && <TakePayment customerId={customerId} close={() => setCustomerId('')}/>}
  </Page>
}
