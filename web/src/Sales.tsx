import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { Plus } from 'lucide-react'
import type { CancelInput, Invoice } from '../../shared/types.ts'
import { dateText, inr, qtyText, rateText } from '../../shared/format.ts'
import { stateName } from '../../shared/states.ts'
import { api, useAction, useData, useSession } from './api.ts'
import { modes } from './values.ts'
import { InvoiceList, InvoiceStatus, Totals } from './Invoices.tsx'
import { PaymentList, TakePayment } from './Collections.tsx'
import { Documents, QR } from './Documents.tsx'
import { Button, Data, EmptyState, Field, Form, Go, Page, SearchField, Section, Select, Sheet, Table, useFields } from './ui.tsx'

function Cancel({ invoice, close }: { invoice: Invoice; close: () => void }) {
  const { busy, run, error } = useAction()
  const { values, bind } = useFields<CancelInput>({ reason: '', refundMode: invoice.paid > 0 ? 'cash' : null })
  return <Sheet title={'Cancel ' + invoice.number + '?'} close={close} busy={busy}>
    <Form busy={busy} error={error} submit={() => run(() => api('/invoices/' + invoice.id + '/cancel', 'POST', values), close, 'Invoice cancelled')}>
      <p>This will return the items to stock{invoice.paid ? ' and record a refund of ' + inr(invoice.paid) : ''}. You cannot undo this.</p>
      <Field label="Reason" required {...bind('reason')}/>
      {values.refundMode && <Select label="Refund via" options={modes} {...bind('refundMode')} value={values.refundMode}/>}
      <Button kind="danger" type="submit" busy={busy}>Cancel invoice</Button>
    </Form>
  </Sheet>
}
function Detail({ id }: { id: string }) {
  const query = useData(`/invoices/${id}`)
  const [sheet, setSheet] = useState('')
  const { owner } = useSession()
  const close = () => setSheet('')
  return <Data query={query}>{bill => <Page title={bill.number} back={['/sales', 'Sales']} action={<InvoiceStatus bill={bill}/>}>
    <div className="surface stack">
      <div className="spread"><div>
        <h2>{bill.customerId ? <Link to={'/customers/' + bill.customerId}>{bill.customerName}</Link> : bill.customerName || 'Walk-in'}</h2>
        <p>{bill.customerPhone}</p><p>{bill.customerAddress}</p>
        {bill.customerGstin && <small>GSTIN {bill.customerGstin}</small>}
        {bill.placeOfSupply && <small>Place of supply · {stateName(bill.placeOfSupply)}</small>}
      </div><div>{dateText(bill.date)}<small>By {bill.createdBy}</small></div></div>
      {bill.cancelled && <p className="error">Cancelled · {bill.cancelReason}</p>}
      <Table label="Invoice items" heads={['Item', 'Quantity', 'Price', 'Discount', 'GST', 'Total']}>
        {bill.lines.map(l => <tr key={l.id}><td>{l.name}<small>{l.hsn && 'HSN ' + l.hsn + ' · '}{l.batches.map(b => b.batchNo).join(', ')}</small></td>
          <td>{qtyText(l.qty, l.unit)}</td><td>{inr(l.price)}</td><td>{inr(l.discount)}</td><td>{rateText(l.gstRate)}</td><td>{inr(l.total)}</td></tr>)}
      </Table>
      <div className="split">
        <div>{bill.notes && <p>{bill.notes}</p>}{owner && bill.profit !== null && !bill.cancelled && <small>Gross profit {inr(bill.profit)}</small>}
          {!bill.cancelled && <QR amount={bill.balance} note={bill.number}/>}</div>
        <div><Totals totals={bill.totals}/>{!bill.cancelled && <dl className="statement">
          <div><dt>Paid</dt><dd>{inr(bill.paid)}</dd></div><div><dt>Balance{bill.dueOn && ' due ' + dateText(bill.dueOn)}</dt><dd>{inr(bill.balance)}</dd></div>
        </dl>}</div>
      </div>
      <Documents path={'/invoices/' + id} number={bill.number} receipt/>
      {!bill.cancelled && <div className="actions">
        {bill.balance > 0 && bill.customerId && <Button kind="primary" onClick={() => setSheet('pay')}>Take payment</Button>}
        {owner && <Button kind="danger" onClick={() => setSheet('cancel')}>Cancel invoice</Button>}
      </div>}
    </div>
    {!!bill.payments.length && <Section title="Payments"><PaymentList items={bill.payments}/></Section>}
    {sheet === 'pay' && bill.customerId && <TakePayment invoiceId={id} customerId={bill.customerId} close={close}/>}
    {sheet === 'cancel' && owner && <Cancel invoice={bill} close={close}/>}
  </Page>}</Data>
}

function SalesList() {
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [offset, setOffset] = useState(0)
  const limit = 30
  const query = useData('/invoices', { q, status, limit, offset })
  const clear = () => { setQ(''); setStatus('all'); setOffset(0) }
  return <Page title="Sales" action={<Go primary to="/sales/new"><Plus/>New sale</Go>}>
    <div className="filters">
      <SearchField label="Search invoices or customers" value={q} onChange={v => { setQ(v); setOffset(0) }}/>
      <Select label="Status" value={status} onChange={v => { setStatus(v); setOffset(0) }}
        options={[['all', 'All sales'], ['paid', 'Paid'], ['partial', 'Partial'], ['unpaid', 'Unpaid'], ['cancelled', 'Cancelled']]}/>
    </div>
    <Data query={query}>{({ items, total }) => !items.length && (offset || q || status !== 'all') ?
      <EmptyState title="No matching sales" action={<Button onClick={clear}>Clear filters</Button>}/> :
      <><InvoiceList items={items}/>
        {total > limit && <div className="spread"><Button disabled={!offset} onClick={() => setOffset(offset - limit)}>Previous</Button>
          <small>{offset + 1} to {offset + items.length} of {total}</small>
          <Button disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)}>Next</Button></div>}
      </>}</Data>
  </Page>
}
export default function Sales() {
  const { id } = useParams()
  return id ? <Detail key={id} id={id}/> : <SalesList/>
}
