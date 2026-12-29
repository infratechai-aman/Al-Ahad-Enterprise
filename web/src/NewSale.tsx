import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Plus, Search, Trash2, X } from 'lucide-react'
import type { Customer, Discount, Invoice, PayMode, Product } from '../../shared/types.ts'
import { dateText, inr, qtyText, todayIST } from '../../shared/format.ts'
import { api, check, useAction, useData, useSession } from './api.ts'
import { blankBill, prepare } from './billing.ts'
import type { Draft } from './billing.ts'
import { modes, uuid } from './values.ts'
import { CustomerForm } from './CustomerForm.tsx'
import { Documents, QR } from './Documents.tsx'
import { Totals } from './Invoices.tsx'
import { Button, Data, EmptyState, Field, Form, Go, MoneyInput, Notes, Page, QtyInput, Segmented, Select, Sheet } from './ui.tsx'

interface Choice { id: string; name: string; detail: string; value?: string; words: string }
function Picker({ items, pick, label, id, empty }: {
  items: Choice[]; pick: (id: string) => void; label: string; id: string; empty: string
}) {
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const matches = items.filter(p => (p.name + ' ' + p.words).toLowerCase().includes(search.toLowerCase().trim()))
  function choose(item: Choice) {
    setSearch('')
    setIndex(0)
    setOpen(false)
    pick(item.id)
  }
  useEffect(() => {
    if (open) document.getElementById(id + index)?.scrollIntoView({ block: 'nearest' })
  }, [open, index, id])
  return <div className="picker" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <label className="search"><Search/>
      <input ref={input} id={id} data-search role="combobox" aria-controls={id + 'list'} aria-expanded={open}
        aria-activedescendant={open && matches[index] ? id + index : undefined}
        autoComplete="off" aria-label={label} placeholder={label} value={search}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onChange={e => { setSearch(e.target.value); setOpen(true); setIndex(0) }}
        onKeyDown={e => {
          if (e.key === 'Escape') { setOpen(false); return }
          if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (open && matches[index]) choose(matches[index]); return }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setOpen(true)
            setIndex(Math.max(0, Math.min(matches.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1))))
          }
        }}/>
    </label>
    {open && <div className="choices" role="listbox" id={id + 'list'} aria-label={label}>
      {matches.map((p, i) => <button type="button" key={p.id} tabIndex={-1} role="option" id={id + i}
        aria-selected={i === index} onMouseDown={e => e.preventDefault()} onClick={() => choose(p)}>
        <span>{p.name}<small>{p.detail}</small></span>{p.value}
      </button>)}
      {!matches.length && <p>{empty}</p>}
    </div>}
  </div>
}
function DiscountField({ name, label, value, change }: {
  name: string; label: string; value: Discount; change: (d: Discount) => void
}) {
  const percent = value?.kind === 'percent'
  return <div className="discount">
    <MoneyInput label={label} percent={percent} name={name + '.value'} value={value?.value ?? 0}
      onChange={amount => change({ kind: percent ? 'percent' : 'amount', value: amount })}/>
    <Button aria-label={percent ? 'Use rupee discount' : 'Use percentage discount'}
      onClick={() => change({ kind: percent ? 'amount' : 'percent', value: 0 })}>{percent ? '₹' : '%'}</Button>
  </div>
}

type Line = Draft['lines'][number]
function Item({ product: p, line, change, remove, date, index, total, requested }: {
  product: Product; line: Line; change: (value: Partial<Line>) => void; remove: () => void
  date: string; index: number; total: number; requested: number
}) {
  const [manual, setManual] = useState(!!line.batchId)
  const stock = useData(`/products/${p.id}`, {}, manual || date !== todayIST())
  const batches = stock.data?.batches.filter(b => b.qtyRemaining && (!b.expiryOn || b.expiryOn >= date))
  const available = batches?.reduce((sum, b) => sum + b.qtyRemaining, 0) ?? p.stockQty
  const field = 'lines.' + index + '.'
  return <div className="item stack">
    <div className="spread"><div><strong>{p.name}</strong>
      <small className={available < requested ? 'error' : ''}>{qtyText(available, p.unit)} available{available < requested && ' · Short stock'}</small>
    </div><div className="inline"><strong>{inr(total)}</strong>
      <Button kind="icon" aria-label={'Remove ' + p.name} onClick={remove}><X/></Button></div></div>
    <div className="item-fields">
      <QtyInput label="Quantity" name={field + 'qty'} unit={p.unit} value={line.qty} required onChange={qty => change({ qty })}/>
      <MoneyInput label="Price" name={field + 'price'} value={line.price} required onChange={price => change({ price })}/>
      <DiscountField name={field + 'discount'} label="Discount" value={line.discount} change={discount => change({ discount })}/>
    </div>
    {manual ? <Data query={stock}>{() => <Select label="Batch" name={field + 'batchId'} value={line.batchId ?? ''}
      options={[['', 'Earliest expiry first'], ...(batches ?? []).map(b => [b.id, b.batchNo + ' · ' + qtyText(b.qtyRemaining, p.unit) +
        (b.expiryOn ? ' · ' + dateText(b.expiryOn) : '')] as const)]}
      error={line.batchId && !batches?.some(b => b.id === line.batchId) ? 'Select an available batch.' : undefined}
      onChange={id => change({ batchId: id || null })}/>}</Data> :
      <Button kind="plain" onClick={() => setManual(true)}>Choose batch</Button>}
  </div>
}

function Editor({ products, customers }: { products: Product[]; customers: Customer[] }) {
  const { business, user } = useSession()
  const key = 'bill-v1-' + user.id
  const [draft, set] = useState<Draft>(() => {
    try {
      const json = sessionStorage.getItem(key)
      if (json) return JSON.parse(json) as Draft
    } catch { /* Storage may be disabled. */ }
    return blankBill()
  })
  const [saved, setSaved] = useState<Invoice>()
  const [sheet, setSheet] = useState('')
  const { busy, error, run, clear } = useAction()
  const close = () => setSheet('')
  const patch = (values: Partial<Draft>) => set(old => ({ ...old, ...values }))
  const byId = new Map(products.map(p => [p.id, p]))
  const customer = customers.find(c => c.id === draft.customerId)
  const { input, preview, balance, errors } = prepare(draft, byId, business, customer)
  const [temporary, setTemporary] = useState(false)
  useEffect(() => {
    try {
      if (saved) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, JSON.stringify(draft))
    } catch { setTemporary(true) }
  }, [draft, key, saved])
  function reset() { clear(); set(blankBill()); setSaved(undefined); close() }
  const updateEntry = (mode: PayMode, change: Partial<Draft['entries'][PayMode]>) =>
    patch({ entries: { ...draft.entries, [mode]: { ...draft.entries[mode], ...change } } })
  const upi = input.payments.find(p => p.mode === 'upi')
  const focus = (selector: string) => window.setTimeout(() => document.querySelector<HTMLElement>(selector)?.focus())
  /** Picking a variety again adds one more; either way the cursor lands on its quantity. */
  function add(id: string) {
    const p = byId.get(id)!
    const at = draft.lines.findIndex(l => l.productId === id && !l.batchId)
    patch({ lines: at >= 0 ? draft.lines.map((l, i) => i === at ? { ...l, qty: l.qty + 1000 } : l) :
      [...draft.lines, { key: uuid(), productId: id, qty: 1000, price: p.price, batchId: null, discount: null }] })
    focus(`[name="lines.${at >= 0 ? at : draft.lines.length}.qty"]`)
  }
  const saveBar = (className: string) => <div className={'save-bar ' + className}>
    <div aria-live="polite"><small>Total{balance > 0 && ' · ' + inr(balance) + ' due'}</small><strong>{inr(preview.totals.total)}</strong></div>
    <Button type="submit" busy={busy} kind="primary" disabled={!draft.lines.length || balance < 0}>Save sale</Button>
  </div>
  if (saved) return <Page title="Sale saved">
    <div className="surface confirmation stack">
      <CheckCircle2 size={44} className="good"/>
      <h2>{saved.number}</h2><div className="figure">{inr(saved.total)}</div>
      <p>{saved.balance ? inr(saved.balance) + ' outstanding' : 'Paid in full'}</p>
      <Documents path={'/invoices/' + saved.id} number={saved.number} receipt/>
      <div className="actions"><Go to={'/sales/' + saved.id}>View invoice</Go>
        <Button kind="primary" onClick={reset}>New sale</Button></div>
    </div>
  </Page>
  return <Page title="New sale" back={['/sales', 'Sales']} action={draft.lines.length > 0 && <Button kind="plain" onClick={() => setSheet('discard')}><Trash2/>Discard</Button>}>
    {temporary && <p className="warn">Storage is unavailable. Save this sale before refreshing.</p>}
    <Form className="bill" error={error} busy={busy} submit={() => run(async () => {
      check(errors)
      return api<Invoice>('/invoices', 'POST', input)
    }, setSaved, 'Sale saved')}>
      <div className="bill-grid" onKeyDown={e => {
        // Enter never saves a bill, only the button does. In an item it moves on to the next variety.
        if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
        e.preventDefault()
        if (e.target.closest('.item')) focus('#variety')
      }}>
        <div className="stack">
          <div className="surface stack">
            <div className="spread"><h2>Items</h2><Field type="date" label="Sale date" name="date" required value={draft.date}
              onChange={date => patch({ date, lines: draft.lines.map(l => ({ ...l, batchId: null })) })}/></div>
            {products.length ? <Picker id="variety" label="Search varieties to add" empty="No varieties found" pick={add}
              items={products.map(p => ({ id: p.id, name: p.name, detail: qtyText(p.stockQty, p.unit) + ' available', value: inr(p.price), words: p.variety + ' ' + p.hsn }))}/> : <EmptyState title="Add your first variety" action={<Go to="/inventory">Open inventory</Go>}>Add stock before starting a sale.</EmptyState>}
            {!draft.lines.length && !!products.length && <small className="keys">Type a variety, press Enter, then type the quantity. Enter again brings you back to search.</small>}
            {draft.lines.map((line, i) => {
              const p = byId.get(line.productId)
              const remove = () => patch({ lines: draft.lines.filter(l => l.key !== line.key) })
              return p ? <Item key={line.key} product={p} line={line} date={draft.date} index={i} remove={remove}
                requested={draft.lines.reduce((sum, l) => sum + (l.productId === p.id ? l.qty : 0), 0)}
                total={preview.lines[i]!.total} change={change => patch({ lines: draft.lines.map(l => l.key === line.key ? { ...l, ...change } : l) })}/> :
                <Button key={line.key} kind="danger" onClick={remove}>Remove unavailable item</Button>
            })}
          </div>
          <div className="surface stack">
            <div className="spread"><h2>Customer</h2><Button kind="plain" onClick={() => setSheet('add')}><Plus/>Add customer</Button></div>
            {customer ? <div className="spread chosen"><div><strong>{customer.name}</strong>
              <small>{[customer.phone, customer.outstanding > 0 && inr(customer.outstanding) + ' already due'].filter(Boolean).join(' · ')}</small></div>
              <Button onClick={() => { patch({ customerId: null }); focus('#customer') }}>Change</Button></div> :
              <Picker id="customer" label="Search saved customers" empty="No customers found" pick={id => patch({ customerId: id })}
                items={customers.map(c => ({ id: c.id, name: c.name, detail: c.phone, value: c.outstanding > 0 ? inr(c.outstanding) + ' due' : '', words: c.phone }))}/>}
            {!customer && <div className="pair">
              <Field label="Walk-in name" name="walkInName" value={draft.walkInName} onChange={walkInName => patch({ walkInName })}/>
              <Field label="Phone" name="walkInPhone" type="tel" value={draft.walkInPhone} onChange={walkInPhone => patch({ walkInPhone })}/>
            </div>}
            <Notes value={draft.notes} onChange={notes => patch({ notes })}/>
          </div>
        </div>
        <div className="stack">
          <div className="surface stack">
            <h2>Bill</h2>
            <DiscountField name="discount" label="Bill discount" value={draft.discount} change={discount => patch({ discount })}/>
            <Totals totals={preview.totals}/>
            <h2>Payment</h2>
            <Segmented label="Payment" value={draft.settlement} onChange={settlement => patch({ settlement })}
              options={[['full', 'Paid in full'], ['split', 'Split'], ['credit', 'On credit']]}/>
            {draft.settlement === 'full' && <Segmented label="Payment method" options={modes} value={draft.mode} onChange={mode => patch({ mode })}/>}
            {modes.map(([mode, label]) => <div key={mode} className="payment-entry">
              {draft.settlement === 'split' && <MoneyInput label={label} value={draft.entries[mode].amount}
                onChange={amount => updateEntry(mode, { amount })}/>}
              {mode !== 'cash' && input.payments.some(p => p.mode === mode) &&
                <Field label={label + ' reference'} value={draft.entries[mode].reference} onChange={reference => updateEntry(mode, { reference })}/>}
            </div>)}
            {upi && <QR amount={upi.amount} note="Sale"/>}
            {errors.payments && <p className="error">{errors.payments}</p>}
            {balance > 0 && <>
              <strong>On credit · {inr(balance)}</strong>
              {!customer && <p className="error">Choose or add a customer above to sell on credit.</p>}
              <Field label="Due date" type="date" min={draft.date} name="dueOn" value={draft.dueOn ?? ''} onChange={dueOn => patch({ dueOn: dueOn || null })}/>
            </>}
            {saveBar('inside')}
          </div>
        </div>
      </div>
      {saveBar('floating')}
    </Form>
    {sheet === 'add' && <CustomerForm close={close} name={draft.walkInName} saved={c => { patch({ customerId: c.id }); close() }}/>}
    {sheet === 'discard' && <Sheet title="Discard this sale?" close={close}>
      <div className="stack"><p>Remove the unsaved bill for {customer?.name || draft.walkInName || 'this walk-in'}?</p>
        <Button kind="danger" onClick={reset}>Discard sale</Button></div></Sheet>}
  </Page>
}
export default function NewSale() {
  const products = useData('/products')
  const customers = useData('/customers')
  return <Data query={products}>{items => <Data query={customers}>{people =>
    <Editor products={items} customers={people}/>}</Data>}</Data>
}
