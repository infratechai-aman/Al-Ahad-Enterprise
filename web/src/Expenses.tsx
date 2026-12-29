import { useState } from 'react'
import { Plus } from 'lucide-react'
import { EXPENSE_CATEGORIES } from '../../shared/types.ts'
import type { Expense, ExpenseInput } from '../../shared/types.ts'
import { dateText, inr, todayIST } from '../../shared/format.ts'
import { api, check, useAction, useData, useSession } from './api.ts'
import { modeNames, modes, titleCase } from './values.ts'
import { Button, Data, EmptyState, Field, Form, Go, List, MoneyInput, Notes, Page, Row, Section, Segmented, Select, Sheet, Table, useFields, usePeriod } from './ui.tsx'

const categories = EXPENSE_CATEGORIES.map(name => [name, name] as const)
function Entry({ item, close }: { item: Expense | null; close: () => void }) {
  const { run, busy, error } = useAction()
  const [deleting, setDeleting] = useState(false)
  const { values, bind } = useFields<ExpenseInput>({
    date: item?.date ?? todayIST(), category: item?.category ?? 'Other', mode: item?.mode ?? 'cash',
    amount: item?.amount ?? 0, paidTo: item?.paidTo ?? '', note: item?.note ?? '',
  })
  return <Sheet title={deleting ? 'Delete expense?' : item ? 'Edit expense' : 'Add expense'} close={close} busy={busy}>
    <Form busy={busy} error={error} submit={() => run(async () => {
      if (item && deleting) return api('/expenses/' + item.id, 'DELETE')
      if (!values.amount) check({ amount: 'Enter an amount above zero.' })
      return api(item ? '/expenses/' + item.id : '/expenses', item ? 'PUT' : 'POST', values)
    }, close, deleting ? 'Expense deleted' : 'Expense saved')}>
      {item && deleting ? <>
        <p>Delete {item.category} of {inr(item.amount)} {item.paidTo && 'paid to ' + item.paidTo} on {dateText(item.date)}?</p>
        <Button type="submit" kind="danger" busy={busy}>Delete expense</Button>
        <Button onClick={() => setDeleting(false)}>Keep expense</Button>
      </> : <>
        <Field label="Date" type="date" required {...bind('date')}/>
        <Select label="Category" options={categories} {...bind('category')}/>
        <MoneyInput label="Amount" required {...bind('amount')}/>
        <Segmented label="Payment method" options={modes} {...bind('mode')}/>
        <Field label="Paid to" {...bind('paidTo')}/>
        <Notes label="Note" {...bind('note')}/>
        <Button busy={busy} type="submit" kind="primary">Save expense</Button>
        {item && <Button kind="danger" onClick={() => setDeleting(true)}>Delete expense</Button>}
      </>}
    </Form>
  </Sheet>
}

export default function Expenses() {
  const { owner } = useSession()
  const { control, dates, valid } = usePeriod()
  const [view, setView] = useState('expenses')
  const [category, setCategory] = useState('')
  const [item, setItem] = useState<Expense | null>()
  const expenses = useData('/expenses', { ...dates, category }, valid && view === 'expenses')
  const daybook = useData('/daybook', dates, valid && view === 'book')
  const add = <Button kind="primary" onClick={() => setItem(null)}><Plus/>Add expense</Button>
  return <Page title="Expenses" action={add}>
    <div className="filters">
      <Segmented label="View" options={[['expenses', 'Expenses'], ['book', 'Day book']]} value={view} onChange={setView}/>
      {control}
    </div>
    {valid && (view === 'expenses' ?
      <Section title="Total spent" action={<Select label="Category" options={[['', 'All categories'], ...categories]} value={category} onChange={setCategory}/>}>
        <Data query={expenses}>{items => items.length ? <>
          <div className="figure">{inr(items.reduce((sum, e) => sum + e.amount, 0))}</div>
          <List>{items.map(e => <Row key={e.id} title={e.category + (e.paidTo ? ' · ' + e.paidTo : '')}
            detail={[dateText(e.date), e.by, e.note].filter(Boolean).join(' · ')}
            value={<>{inr(e.amount)}<small>{modeNames[e.mode]}</small></>}
            onClick={owner ? () => setItem(e) : undefined}/>)}</List>
        </> : <EmptyState title="No expenses in this period" action={category ? <Button onClick={() => setCategory('')}>Clear category</Button> : add}>Record a payment made by the shop.</EmptyState>}</Data>
      </Section> :
      <Data query={daybook}>{book => <>
        <Section title="Day book" action={<strong>Billed {inr(book.billed)}</strong>}>
          <Table label="Money in and out" heads={['Mode', 'Money in', 'Money out', 'Net']}>
            {modes.map(([mode, name]) => <tr key={mode}><td>{name}</td><td>{inr(book.moneyIn[mode])}</td>
              <td>{inr(book.moneyOut[mode])}</td><td>{inr(book.moneyIn[mode] - book.moneyOut[mode])}</td></tr>)}
          </Table>
        </Section>
        {book.entries.length ? <List>{book.entries.map(e => <Row key={e.kind + e.id} title={e.title} to={e.link ?? undefined}
          detail={[dateText(e.date), e.detail, e.mode && modeNames[e.mode]].filter(Boolean).join(' · ')}
          value={<>{inr(e.amount)}<small>{titleCase(e.kind)}</small></>}/>)}</List> :
          <EmptyState title="No activity in this period" action={<Go to="/sales/new">New sale</Go>}>Sales, payments and expenses appear here.</EmptyState>}
      </>}</Data>)}
    {item !== undefined && <Entry item={item} close={() => setItem(undefined)}/>}
  </Page>
}
