import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Plus } from 'lucide-react'
import { inr, dateText } from '../../shared/format.ts'
import { stateName } from '../../shared/states.ts'
import { useData, useSession } from './api.ts'
import { Archive } from './Archive.tsx'
import { CustomerForm } from './CustomerForm.tsx'
import { InvoiceList } from './Invoices.tsx'
import { PaymentList, TakePayment } from './Collections.tsx'
import { ShareButton } from './Documents.tsx'
import { Button, Data, EmptyState, Menu, Page, SearchField, Section, Segmented, Table } from './ui.tsx'

function Profile({ id }: { id: string }) {
  const { owner } = useSession()
  const query = useData(`/customers/${id}`)
  const [sheet, setSheet] = useState('')
  const close = () => setSheet('')
  return <Data query={query}>{({ customer: c, openingBalanceDue, invoices, payments }) =>
    <Page title={c.name} back={['/customers', 'Customers']} action={<>
      <Button onClick={() => setSheet('edit')}>Edit</Button>
      {owner && <Menu><Button onClick={() => setSheet('archive')}>{c.archived ? 'Restore' : 'Archive'}</Button></Menu>}
    </>}>
      <div className="surface stack">
        <div className="spread"><div>
          {c.archived && <p className="warn">Archived</p>}
          {c.phone && <a href={'tel:' + c.phone}>{c.phone}</a>}
          <p>{c.address}</p><p>{stateName(c.stateCode)}</p>{c.gstin && <small>GSTIN {c.gstin}</small>}
          <p>{c.notes}</p>
        </div><div><small>Outstanding</small><h2>{inr(c.outstanding)}</h2>
          {!!openingBalanceDue && <small>Includes {inr(openingBalanceDue)} opening balance</small>}
          <small>{inr(c.billed)} billed</small></div></div>
        {c.outstanding > 0 && <div className="actions">
          <Button kind="primary" onClick={() => setSheet('pay')}>Take payment</Button>
          <ShareButton path={'/customers/' + id} reminder/>
        </div>}
      </div>
      <Section title="Purchases"><InvoiceList items={invoices}/></Section>
      <Section title="Payments"><PaymentList items={payments}/></Section>
      {sheet === 'pay' && <TakePayment customerId={id} close={close}/>}
      {sheet === 'edit' && <CustomerForm customer={c} close={close} saved={close}/>}
      {sheet === 'archive' && owner && <Archive item={c} path={'/customers/' + id} close={close}/>}
    </Page>}</Data>
}
function Directory() {
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('active')
  const [adding, setAdding] = useState(false)
  const query = useData('/customers', { q, archived: filter === 'archived' ? '1' : undefined })
  const add = <Button kind="primary" onClick={() => setAdding(true)}><Plus/>Add customer</Button>
  return <Page title="Customers" action={add}>
    <div className="filters">
      <SearchField label="Search names or phones" value={q} onChange={setQ}/>
      <Segmented label="Show customers" value={filter} onChange={setFilter} options={[['active', 'Active'], ['archived', 'Archived']]}/>
    </div>
    <Data query={query}>{customers => customers.length ?
      <Table label="Customers" heads={['Customer', 'Last purchase', 'Billed', 'Outstanding']}>
        {customers.map(c => <tr key={c.id}>
          <td><Link to={'/customers/' + c.id}>{c.name}</Link><small>{c.phone}</small></td>
          <td>{c.lastPurchaseOn ? dateText(c.lastPurchaseOn) : 'No purchases'}</td><td>{inr(c.billed)}</td>
          <td className={c.outstanding ? 'warn' : ''}>{inr(c.outstanding)}</td></tr>)}
      </Table> : q || filter === 'archived' ?
        <EmptyState title="No matching customers" action={<Button onClick={() => { setFilter('active'); setQ('') }}>Clear filters</Button>}/> :
        <EmptyState title="No customers yet" action={add}>Save a customer to track purchases and credit.</EmptyState>}</Data>
    {adding && <CustomerForm close={() => setAdding(false)} saved={c => navigate('/customers/' + c.id)}/>}
  </Page>
}
export default function Customers() {
  const { id } = useParams()
  return id ? <Profile key={id} id={id}/> : <Directory/>
}
