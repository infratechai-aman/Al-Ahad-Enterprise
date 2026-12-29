import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { Plus } from 'lucide-react'
import { ADJUST_REASONS } from '../../shared/types.ts'
import type { AdjustInput, Batch, BatchInput, Product, ProductInput } from '../../shared/types.ts'
import { dateText, inr, qtyText, rateText, todayIST } from '../../shared/format.ts'
import { api, check, useAction, useData, useSession } from './api.ts'
import { timestamp, units } from './values.ts'
import { Archive } from './Archive.tsx'
import { Button, Data, EmptyState, Field, Form, List, Menu, MoneyInput, Notes, Page, QtyInput, Row, SearchField,
  Section, Segmented, Select, Sheet, Table, useFields } from './ui.tsx'

type Close = { close: () => void }
function ProductForm({ product: p, close }: Close & { product?: Product }) {
  const navigate = useNavigate()
  const { values, bind, set } = useFields<ProductInput>({
    name: p?.name ?? '', variety: p?.variety ?? '', price: p?.price ?? 0, unit: p?.unit ?? 'kg',
    notes: p?.notes ?? '', lowStockQty: p?.lowStockQty ?? 0, gstRate: p?.gstRate ?? 500, hsn: p?.hsn ?? '080410',
  })
  const { busy, error, run } = useAction()
  return <Sheet title={p ? 'Edit variety' : 'Add variety'} close={close} busy={busy}>
    <Form busy={busy} error={error} submit={() => run(async () => {
      if (values.gstRate > 10000) check({ gstRate: 'Use a rate from 0 to 100%.' })
      return api<Product>(p ? '/products/' + p.id : '/products', p ? 'PUT' : 'POST', values)
    }, saved => { close(); if (!p) navigate('/inventory/' + saved.id) }, p ? 'Variety updated' : 'Variety added')}>
      <Field label="Product name" required {...bind('name')}/>
      <Field label="Variety" {...bind('variety')}/>
      <div className="pair">
        <Select label="Sold by" options={units} {...bind('unit')} onChange={unit => set({ ...values, unit, lowStockQty: 0 })}/>
        <MoneyInput label="Selling price" {...bind('price')} required/>
        <Field label="HSN" inputMode="numeric" {...bind('hsn')}/>
        <MoneyInput label="GST rate" percent {...bind('gstRate')}/>
      </div>
      {!p && <small>Dates (HSN 0804) are usually 5%. Fresh dates may be exempt, so confirm the rate with your accountant.</small>}
      <QtyInput key={values.unit} label="Low stock alert" unit={values.unit} {...bind('lowStockQty')}/>
      <Notes {...bind('notes')}/>
      <Button type="submit" busy={busy} kind="primary">{p ? 'Save changes' : 'Add variety'}</Button>
    </Form>
  </Sheet>
}

function Receive({ product: p, close }: Close & { product: Product }) {
  const { values, bind } = useFields<BatchInput>({
    batchNo: '', receivedOn: todayIST(), expiryOn: null, qty: 0, cost: 0, supplier: '',
  })
  const { busy, error, run } = useAction()
  return <Sheet title={'Add stock · ' + p.name} close={close} busy={busy}>
    <Form busy={busy} error={error} submit={() => run(async () => {
      if (!values.qty) check({ qty: 'Enter the quantity received.' })
      return api('/products/' + p.id + '/batches', 'POST', values)
    }, close, 'Stock added')}>
      <Field label="Batch number" placeholder="Automatic" {...bind('batchNo')}/>
      <div className="pair">
        <Field type="date" label="Received" {...bind('receivedOn')} required/>
        <Field type="date" label="Expiry" min={values.receivedOn} {...bind('expiryOn')} value={values.expiryOn ?? ''}
          onChange={v => bind('expiryOn').onChange(v || null)}/>
        <QtyInput label="Quantity" unit={p.unit} {...bind('qty')} required/>
        <MoneyInput label={'Cost per ' + p.unit} {...bind('cost')} required/>
      </div>
      <Field label="Supplier" {...bind('supplier')}/>
      <Button busy={busy} type="submit" kind="primary">Add stock</Button>
    </Form>
  </Sheet>
}

function Adjust({ product: p, batches, close }: Close & { product: Product; batches: Batch[] }) {
  const { busy, error, run } = useAction()
  const [direction, setDirection] = useState('remove')
  const { values, bind } = useFields<AdjustInput>({ batchId: batches[0]!.id, qtyDelta: 0, reason: 'Damaged', note: '' })
  const [confirm, setConfirm] = useState(false)
  const batch = batches.find(b => b.id === values.batchId)!
  const qtyDelta = direction === 'remove' ? -values.qtyDelta : values.qtyDelta
  return <Sheet title={'Adjust ' + p.name} close={close} busy={busy}>
    <Form error={error} busy={busy} submit={() => {
      if (!confirm) { setConfirm(true); return }
      void run(() => api('/products/' + p.id + '/adjust', 'POST', { ...values, qtyDelta }), close, 'Stock adjusted')
    }}>
      {confirm ? <>
        <p>{direction === 'remove' ? 'Remove' : 'Add'} {qtyText(values.qtyDelta, p.unit)} {direction === 'remove' ? 'from' : 'to'} batch {batch.batchNo}?</p>
        <Button kind="primary" type="submit" busy={busy}>Confirm adjustment</Button>
        <Button onClick={() => setConfirm(false)}>Go back</Button>
      </> : <>
        <Select label="Batch" {...bind('batchId')} options={batches.map(b => [b.id, b.batchNo + ' · ' + qtyText(b.qtyRemaining, p.unit)])}/>
        <Segmented label="Change" value={direction} onChange={setDirection} options={[['remove', 'Remove'], ['add', 'Add']]}/>
        <QtyInput label="Quantity" {...bind('qtyDelta')} unit={p.unit} required
          error={batch.qtyRemaining + qtyDelta < 0 ? 'This exceeds the remaining stock.' : undefined}/>
        <Select label="Reason" {...bind('reason')} options={ADJUST_REASONS.map(reason => [reason, reason])}/>
        <Notes label="Note" {...bind('note')}/>
        <Button type="submit" kind="primary" disabled={!qtyDelta || batch.qtyRemaining + qtyDelta < 0}>Review adjustment</Button>
      </>}
    </Form>
  </Sheet>
}
const movements = { purchase: 'Stock received', sale: 'Sale', sale_cancel: 'Sale cancelled', adjustment: 'Adjustment' }

function Detail({ id }: { id: string }) {
  const query = useData(`/products/${id}`)
  const { owner } = useSession()
  const [sheet, setSheet] = useState('')
  const close = () => setSheet('')
  const add = <Button kind="primary" onClick={() => setSheet('stock')}><Plus/>Add stock</Button>
  return <Data query={query}>{({ product: p, batches, movements: history }) =>
    <Page title={p.name} back={['/inventory', 'Inventory']} action={<>
      {!p.archived && add}
      <Menu><Button onClick={() => setSheet('edit')}>Edit variety</Button>
        {owner && batches.length > 0 && <Button onClick={() => setSheet('adjust')}>Adjust stock</Button>}
        {owner && <Button onClick={() => setSheet('archive')}>{p.archived ? 'Restore' : 'Archive'}</Button>}
      </Menu></>}>
      <div className="surface stack">
        <div className="spread"><div><small>{p.archived ? 'Archived' : p.low ? 'Low stock' : 'Available'}</small>
          <h2>{qtyText(p.stockQty, p.unit)}</h2>{!!p.expiredQty && <small className="error">{qtyText(p.expiredQty, p.unit)} expired</small>}</div>
          <div>{inr(p.price)} per {p.unit}{owner && p.stockValue !== null && <small>Stock value {inr(p.stockValue)}</small>}</div>
        </div>
        <small>{[p.variety, p.hsn && 'HSN ' + p.hsn, 'GST ' + rateText(p.gstRate), 'Low at ' + qtyText(p.lowStockQty, p.unit)].filter(Boolean).join(' · ')}</small>
        {p.notes && <p>{p.notes}</p>}
      </div>
      <Section title="Batches">{batches.length ?
        <Table label="Batches" heads={['Batch', 'Received', 'Expiry', ...(owner ? ['Unit cost'] : []), 'Remaining']}>
          {batches.map(b => <tr key={b.id}><td>{b.batchNo}<small>{b.supplier}</small></td>
            <td>{dateText(b.receivedOn)}<small>{qtyText(b.qtyReceived, p.unit)}</small></td>
            <td className={b.expired ? 'error' : ''}>{b.expired && 'Expired '}{b.expiryOn ? dateText(b.expiryOn) : 'No expiry'}</td>
            {owner && <td>{b.cost !== null && inr(b.cost)}</td>}<td>{qtyText(b.qtyRemaining, p.unit)}</td></tr>)}
        </Table> : <EmptyState title="No batches" action={p.archived ? <Button onClick={() => setSheet('edit')}>View details</Button> : add}>Add a delivery to start tracking stock.</EmptyState>}
      </Section>
      <Section title="Stock history">{history.length ? <List>{history.map(h =>
        <Row key={h.id} title={[movements[h.kind], h.invoiceNumber, h.kind === 'sale' || h.kind === 'purchase' ? '' : h.reason].filter(Boolean).join(' · ')}
          detail={h.batchNo + ' · ' + timestamp(h.at) + ' · ' + h.by}
          value={(h.qtyDelta > 0 ? '+' : '') + qtyText(h.qtyDelta, p.unit)} to={h.invoiceId ? '/sales/' + h.invoiceId : undefined}/>)}</List> :
        <EmptyState title="No stock changes" action={!p.archived && add}>Deliveries and sales will appear here.</EmptyState>}</Section>
      {sheet === 'stock' && <Receive product={p} close={close}/>}
      {owner && sheet === 'adjust' && <Adjust product={p} batches={batches} close={close}/>}
      {sheet === 'edit' && <ProductForm product={p} close={close}/>}
      {owner && sheet === 'archive' && <Archive path={'/products/' + id} item={p} close={close}/>}
    </Page>}</Data>
}

function Catalog() {
  const [params, setParams] = useSearchParams()
  const filter = params.get('filter') || 'all'
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')
  const query = useData('/products', { q, archived: filter === 'archived' ? '1' : undefined })
  const add = <Button kind="primary" onClick={() => setAdding(true)}><Plus/>Add variety</Button>
  return <Page title="Inventory" action={add}>
    <div className="filters">
      <SearchField label="Search varieties" value={q} onChange={setQ}/>
      <Segmented label="Stock" value={filter} onChange={filter => setParams({ filter }, { replace: true })}
        options={[['all', 'All'], ['low', 'Low stock'], ['expiring', 'Expiring'], ['archived', 'Archived']]}/>
    </div>
    <Data query={query}>{products => {
      const items = products.filter(p => filter === 'low' ? p.low : filter === 'expiring' ? p.expiringQty || p.expiredQty : true)
      if (!items.length) return filter !== 'all' || q ?
        <EmptyState title="No matching varieties" action={<Button onClick={() => { setQ(''); setParams({}) }}>Clear filters</Button>}/> :
        <EmptyState title="No varieties yet" action={add}>Add a product, then record your first batch.</EmptyState>
      return <Table label="Inventory" heads={['Variety', 'Price', 'Expiry', 'Available']}>
        {items.map(p => <tr key={p.id}><td><Link to={'/inventory/' + p.id}>{p.name}</Link><small>{p.name.toLowerCase().includes(p.variety.toLowerCase()) ? '' : p.variety}</small></td>
          <td>{inr(p.price)} / {p.unit}</td>
          <td className={p.expiringQty ? 'warn' : ''}>{p.nearestExpiry ? dateText(p.nearestExpiry) : 'No expiry'}
            {!!p.expiredQty && <small className="error">{qtyText(p.expiredQty, p.unit)} expired</small>}</td>
          <td>{qtyText(p.stockQty, p.unit)}{p.low && <small className="warn">Low stock</small>}</td></tr>)}
      </Table>
    }}</Data>
    {adding && <ProductForm close={() => setAdding(false)}/>}
  </Page>
}
export default function Inventory() {
  const { id } = useParams()
  return id ? <Detail key={id} id={id}/> : <Catalog/>
}
