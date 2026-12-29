import { useState } from 'react'
import type { Payment, PaymentInput } from '../../shared/types.ts'
import { dateText, inr, todayIST } from '../../shared/format.ts'
import { api, check, useAction, useData, useSession } from './api.ts'
import { modeNames, modes, uuid } from './values.ts'
import { Documents, QR } from './Documents.tsx'
import { Alert, Button, Data, EmptyState, Field, Form, Go, List, MoneyInput, Notes, Row, Segmented, Select, Sheet, useFields } from './ui.tsx'

export function TakePayment({ customerId, invoiceId, close }: { customerId: string; invoiceId?: string; close: () => void }) {
  const detail = useData(`/customers/${customerId}`)
  const { busy, run, error } = useAction()
  const [paid, setPaid] = useState<Payment>()
  const { values, set, bind } = useFields<PaymentInput>({
    idempotencyKey: uuid(), customerId, invoiceId: invoiceId ?? null, date: todayIST(),
    amount: 0, mode: 'cash', reference: '', note: '',
  })
  if (paid) return <Receipt payment={paid} close={close}/>
  return <Sheet title="Take payment" close={close} busy={busy}>
    <Data query={detail}>{({ customer, invoices }) => {
      const bills = invoices.filter(i => !i.cancelled && i.balance > 0)
      const due = values.invoiceId ? bills.find(i => i.id === values.invoiceId)?.balance ?? 0 : customer.outstanding
      return <Form busy={busy} error={error} submit={() => run(async () => {
        if (values.amount <= 0 || values.amount > due) check({ amount: 'Enter an amount above zero, up to ' + inr(due) + '.' })
        return api<Payment>('/payments', 'POST', values)
      }, setPaid, 'Payment recorded')}>
        <strong>{customer.name} · {inr(customer.outstanding)} due</strong>
        <Select label="Apply to" value={values.invoiceId ?? ''} name="invoiceId"
          options={[['', 'Oldest dues first'], ...bills.map(b => [b.id, b.number + ' · ' + inr(b.balance)] as const)]}
          onChange={id => set({ ...values, invoiceId: id || null, amount: 0 })}/>
        <Field type="date" label="Date" {...bind('date')} required/>
        <MoneyInput label="Amount" {...bind('amount')} required/>
        <Button kind="plain" onClick={() => set({ ...values, amount: due })}>Pay full balance of {inr(due)}</Button>
        <Segmented label="Payment mode" options={modes} {...bind('mode')}/>
        {values.mode === 'upi' && <QR amount={values.amount} note="Payment"/>}
        <Field label="Reference" {...bind('reference')}/>
        <Notes label="Note" {...bind('note')}/>
        <Button type="submit" busy={busy} kind="primary">Record payment</Button>
      </Form>
    }}</Data>
  </Sheet>
}

function Receipt({ payment: p, close }: { payment: Payment; close: () => void }) {
  const { owner } = useSession()
  const [confirm, setConfirm] = useState(false)
  const { busy, run, error } = useAction()
  return <Sheet title={p.receiptNo} close={close} busy={busy}>
    <div className="stack">
      <div><h2>{inr(p.amount)} · {p.voided ? 'Voided' : p.direction === 'out' ? 'Refund' : modeNames[p.mode]}</h2>
        <p>{p.customerName || 'Walk-in'} · {dateText(p.date)}</p></div>
      {p.reference && <p>Reference {p.reference}</p>}{p.note && <p>{p.note}</p>}
      <List>{p.allocations.map((a, i) => <Row key={i} title={a.invoiceNumber ?? 'Opening balance'}
        to={a.invoiceId ? '/sales/' + a.invoiceId : undefined} value={inr(a.amount)}/>)}</List>
      {!p.voided && <Documents path={'/payments/' + p.id} number={p.receiptNo}/>}
      {owner && !p.voided && p.direction === 'in' && (confirm ?
        <div className="stack"><p>Void {p.receiptNo} and reopen the balance of {inr(p.amount)}?</p>
          <div className="actions"><Button disabled={busy} onClick={() => setConfirm(false)}>Keep payment</Button>
            <Button busy={busy} kind="danger" onClick={() => run(() => api('/payments/' + p.id + '/void', 'POST'), close, 'Payment voided')}>Confirm void</Button>
          </div></div> : <Button kind="danger" onClick={() => setConfirm(true)}>Void payment</Button>)}
      <Alert error={error}/>
    </div>
  </Sheet>
}

export function PaymentList({ items }: { items: Payment[] }) {
  const [selected, setSelected] = useState<Payment>()
  if (!items.length) return <EmptyState title="No payments" action={<Go to="/customers">View customers</Go>}>Take a payment from a customer with a balance.</EmptyState>
  return <>
    <List>{items.map(p => <Row key={p.id} title={p.customerName || 'Walk-in'}
      detail={p.receiptNo + ' · ' + dateText(p.date)}
      value={<>{inr(p.amount)}<small>{p.voided ? 'Voided' : (p.direction === 'out' ? 'Refund · ' : '') + modeNames[p.mode]}</small></>}
      onClick={() => setSelected(p)}/>)}</List>
    {selected && <Receipt payment={selected} close={() => setSelected(undefined)}/>}
  </>
}
