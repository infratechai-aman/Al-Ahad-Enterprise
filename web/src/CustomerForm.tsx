import type { Customer, CustomerInput } from '../../shared/types.ts'
import { STATES } from '../../shared/states.ts'
import { api, useAction } from './api.ts'
import { Button, Field, Form, MoneyInput, Notes, Select, Sheet, useFields } from './ui.tsx'

export function CustomerForm({ customer, close, saved, name = '' }: {
  customer?: Customer; close: () => void; saved: (c: Customer) => void; name?: string
}) {
  const { values, bind } = useFields<CustomerInput>({
    name: customer?.name ?? name, phone: customer?.phone ?? '', address: customer?.address ?? '',
    gstin: customer?.gstin ?? '', stateCode: customer?.stateCode ?? '', notes: customer?.notes ?? '',
    openingBalance: customer?.openingBalance ?? 0,
  })
  const { error, busy, run } = useAction()
  return <Sheet title={customer ? 'Edit customer' : 'Add customer'} close={close} busy={busy}>
    <Form error={error} busy={busy} submit={() => run(() => customer ?
      api<Customer>('/customers/' + customer.id, 'PUT', values) : api<Customer>('/customers', 'POST', values),
      saved, customer ? 'Customer updated' : 'Customer added')}>
      <Field label="Name" {...bind('name')} required autoComplete="name"/>
      <Field label="Phone" type="tel" {...bind('phone')} autoComplete="tel"/>
      <Notes label="Address" {...bind('address')}/>
      <Select label="State" options={[['', 'Same as business'], ...STATES]} {...bind('stateCode')}/>
      <Field label="GSTIN" {...bind('gstin')} autoCapitalize="characters"/>
      <MoneyInput label="Opening balance" {...bind('openingBalance')} hint="Amount owed before their first sale here."/>
      <Notes {...bind('notes')}/>
      <Button type="submit" busy={busy} kind="primary">{customer ? 'Save changes' : 'Add customer'}</Button>
    </Form>
  </Sheet>
}
