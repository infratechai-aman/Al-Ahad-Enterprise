import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ChevronRight, Download, Plus } from 'lucide-react'
import type { Backup, Business, Role, User } from '../../shared/types.ts'
import { STATES } from '../../shared/states.ts'
import { api, changeSession, useAction, useData, useSession } from './api.ts'
import { timestamp, titleCase } from './values.ts'
import { Alert, Button, Data, EmptyState, Field, Form, List, Notes, Page, Row, Section, Segmented, Select, Sheet, useFields } from './ui.tsx'

type Close = { close: () => void }
function Password({ close }: Close) {
  const { busy, run, error } = useAction()
  const { values, bind } = useFields({ current: '', next: '' })
  return <Sheet title="Change password" close={close} busy={busy}>
    <Form busy={busy} error={error} submit={() => run(() => api('/password', 'POST', values), close, 'Password changed')}>
      <Field label="Current password" {...bind('current')} type="password" autoComplete="current-password" required/>
      <Field label="New password" {...bind('next')} type="password" minLength={8} autoComplete="new-password" required
        hint="Use at least 8 characters. Other devices will be signed out."/>
      <Button busy={busy} kind="primary" type="submit">Change password</Button>
    </Form>
  </Sheet>
}
function BusinessForm({ invoices, close }: Close & { invoices: boolean }) {
  const { business } = useSession()
  const { values, bind, set } = useFields<Business>(business)
  const { busy, run, error } = useAction()
  return <Sheet title={invoices ? 'Invoices and UPI' : 'Business and GST'} close={close} busy={busy}>
    <Form busy={busy} error={error} submit={() => run(() => api<Business>('/settings', 'PUT', values), close, 'Settings saved')}>
      {invoices ? <>
        <Field label="Invoice prefix" required maxLength={4} {...bind('invoicePrefix')} autoCapitalize="characters"/>
        <Field label="UPI ID" {...bind('upiId')} autoCapitalize="none"/>
        <Notes label="Bank details" {...bind('bankDetails')}/>
        <Notes label="Invoice footer" {...bind('invoiceNote')}/>
        <label className="toggle">Round total to the nearest rupee<input type="checkbox" checked={values.roundToRupee}
          onChange={e => set({ ...values, roundToRupee: e.target.checked })}/></label>
      </> : <>
        <Field label="Business name" required {...bind('name')}/>
        <Notes label="Address" {...bind('address')}/>
        <Field label="Phone" type="tel" {...bind('phone')}/>
        <Field label="Email" type="email" {...bind('email')}/>
        <Select label="State" options={[['', 'Select state'], ...STATES]} {...bind('stateCode')}/>
        <Field label="GSTIN" {...bind('gstin')} autoCapitalize="characters" hint="Leave blank if not registered for GST."/>
        <label className="toggle">Prices include GST<input type="checkbox" checked={values.pricesIncludeGst}
          onChange={e => set({ ...values, pricesIncludeGst: e.target.checked })}/></label>
        <Field label="Expiry alert in days" type="number" name="expiryAlertDays" min={0} max={3650} required
          defaultValue={values.expiryAlertDays} onChange={v => set({ ...values, expiryAlertDays: Number(v) })}/>
      </>}
      <Button busy={busy} kind="primary" type="submit">Save changes</Button>
    </Form>
  </Sheet>
}

function Member({ member, close }: Close & { member: User | null }) {
  const { values, bind, set } = useFields({
    name: member?.name ?? '', username: member?.username ?? '', role: member?.role ?? 'staff' as Role,
    password: '', active: member?.active ?? true,
  })
  const [confirm, setConfirm] = useState(false)
  const { busy, run, error } = useAction()
  const risky = member && ((member.active && !values.active) || (member.role !== values.role) || values.password)
  return <Sheet title={member ? 'Edit team member' : 'Add team member'} busy={busy} close={close}>
    <Form busy={busy} error={error} submit={() => {
      if (risky && !confirm) { setConfirm(true); return }
      const { name, role, password, active, username } = values
      void run(() => member ? api('/users/' + member.id, 'PATCH', { name, role, password: password || undefined, active }) :
        api('/users', 'POST', { name, username, role, password }), close, member ? 'Team member updated' : 'Team member added')
    }}>
      {confirm && member ? <>
        <p>Change access for {member.name}? {values.active ? 'Their role will be ' + values.role + '.' : 'They will lose access to the shop.'}
          {values.password && ' Their password will be reset.'}</p>
        <Button kind="primary" busy={busy} type="submit">Confirm changes</Button>
        <Button onClick={() => setConfirm(false)}>Go back</Button>
      </> : <>
        <Field label="Name" required {...bind('name')}/>
        <Field label="Username" required {...bind('username')} disabled={!!member} autoCapitalize="none" autoComplete="off"/>
        <Segmented label="Role" options={[['staff', 'Staff'], ['owner', 'Owner']]} {...bind('role')}/>
        <Field label={member ? 'Reset password' : 'Password'} type="password" {...bind('password')} minLength={8}
          autoComplete="new-password" required={!member} hint={member ? 'Leave blank to keep their password.' : 'Use at least 8 characters.'}/>
        {member && <label className="toggle">Active<input type="checkbox" checked={values.active}
          onChange={e => set({ ...values, active: e.target.checked })}/></label>}
        <Button kind="primary" type="submit" busy={busy}>{member ? 'Save changes' : 'Add team member'}</Button>
      </>}
    </Form>
  </Sheet>
}
function Team() {
  const users = useData('/users')
  const [member, setMember] = useState<User | null>()
  const add = <Button kind="primary" onClick={() => setMember(null)}><Plus/>Add member</Button>
  return <Page title="Team" back={['/settings', 'Settings']} action={add}>
    <Data query={users}>{items => items.length ? <List>{items.map(u => <Row key={u.id} title={u.name} detail={u.username}
      value={titleCase(u.role) + (u.active ? '' : ' · Inactive')} onClick={() => setMember(u)}/>)}</List> :
      <EmptyState title="No team members" action={add}/>}</Data>
    {member !== undefined && <Member member={member} close={() => setMember(undefined)}/>}
  </Page>
}

function Restore({ backup, close }: Close & { backup: Backup }) {
  const { run, error, busy } = useAction()
  const { business } = useSession()
  const [password, setPassword] = useState('')
  return <Sheet title="Restore backup?" busy={busy} close={close}>
    <Form busy={busy} error={error} submit={() => run(() => api('/backups/' + encodeURIComponent(backup.name) + '/restore', 'POST', { password }),
      () => {
        try {
          for (const key of Object.keys(sessionStorage)) if (key.startsWith('bill-v1-')) sessionStorage.removeItem(key)
        } finally { changeSession({ state: 'signed_out', businessName: business.name }) }
      }, 'Backup restored. Sign in again.', false)}>
      <p>Replace all shop data with {backup.name} from {timestamp(backup.createdAt)}? A safety backup will be saved first. Everyone will be signed out.</p>
      <Field label="Owner password" type="password" name="password" value={password} onChange={setPassword} required autoComplete="current-password"/>
      <Button kind="danger" type="submit" busy={busy}>Restore backup</Button>
    </Form>
  </Sheet>
}
function Backups() {
  const query = useData('/backups')
  const [backup, setBackup] = useState<Backup>()
  const [file, setFile] = useState<File>()
  const { busy, run, error } = useAction()
  const [importing, setImporting] = useState(false)
  const create = <Button kind="primary" busy={busy && !importing} disabled={busy} onClick={() => {
    setImporting(false)
    void run(() => api('/backups', 'POST'), undefined, 'Backup created')
  }}>Back up now</Button>
  return <Page title="Backups" back={['/settings', 'Settings']} action={create}>
    <Data query={query}>{status => <>
      <List>
        <Row title="Last backup" value={status.lastAt ? timestamp(status.lastAt) : 'Never'}/>
        <Row title="Next automatic backup" value={timestamp(status.nextAt)}/>
        <Row title="Backup folder" detail={status.folder}/>
      </List>
      {status.lastError && <p role="alert" className="error">{status.lastError}</p>}
      <Section title="Import a backup">
        <div className="surface stack">
          <Field label="Backup file" type="file" accept=".gz,.gzip,application/gzip" disabled={busy}
            onInput={e => setFile(e.currentTarget.files?.[0])} hint="Import adds a file to the list. Restore it separately to replace shop data."/>
          <Button disabled={!file || busy} busy={busy && importing} onClick={() => {
            setImporting(true)
            void run(() => api('/backups/import', 'POST', file), undefined, 'Backup imported')
          }}>Import</Button>
        </div>
      </Section>
      <Alert error={error}/>
      <Section title="Available backups">
        {status.backups.length ? <List>{status.backups.map(b => <Row key={b.name}
          title={titleCase(b.kind.replace('-', ' ')) + ' · ' + timestamp(b.createdAt)}
          detail={b.name + ' · ' + b.rows + ' rows · ' + Math.ceil(b.size / 1024) + ' KB'}
          value={<span className="actions"><a className="button" href={'/api/backups/' + encodeURIComponent(b.name) + '/download'} download>
            <Download/>Download</a><Button onClick={() => setBackup(b)}>Restore</Button></span>}/>)}</List> :
          <EmptyState title="No backups yet" action={create}>Create a copy of the shop data.</EmptyState>}
      </Section>
    </>}</Data>
    {backup && <Restore backup={backup} close={() => setBackup(undefined)}/>}
  </Page>
}

export default function Settings() {
  const { owner, user, business, storage } = useSession()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [sheet, setSheet] = useState('')
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('appearance') || 'system' } catch { return 'system' }
  })
  const { busy, run, error, toast } = useAction()
  const close = () => setSheet('')
  if (owner && params.get('view') === 'team') return <Team/>
  if (owner && storage !== 'demo' && params.get('view') === 'backups') return <Backups/>
  return <Page title="Settings">
    {owner && <Section title={business.name}>
      <List>
        <Row title="Business and GST" detail={business.gstin || 'Not registered for GST'} value={<ChevronRight/>} onClick={() => setSheet('business')}/>
        <Row title="Invoices and UPI" detail={business.upiId} value={<ChevronRight/>} onClick={() => setSheet('invoices')}/>
        <Row title="Team" value={<ChevronRight/>} to="/settings?view=team"/>
        {storage !== 'demo' && <Row title="Backups" detail={storage === 'cloud' ? 'Cloud database' : 'Local database'} value={<ChevronRight/>} to="/settings?view=backups"/>}
      </List>
    </Section>}
    <Section title="Appearance">
      <Segmented label="Appearance" value={theme} options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]}
        onChange={mode => {
          try { localStorage.setItem('appearance', mode); setTheme(mode); window.dispatchEvent(new Event('appearance')) }
          catch { toast('Allow site storage to change appearance.') }
        }}/>
    </Section>
    <Section title="Account">
      <List>
        <Row title={user.name} detail={user.username} value={titleCase(user.role)}/>
        {storage !== 'demo' && <Row title="Change password" value={<ChevronRight/>} onClick={() => setSheet('password')}/>}
        {storage !== 'demo' && <Row title="Sign out" onClick={() => setSheet('logout')}/>}
      </List>
    </Section>
    {owner && (sheet === 'business' || sheet === 'invoices') && <BusinessForm invoices={sheet === 'invoices'} close={close}/>}
    {sheet === 'password' && <Password close={close}/>}
    {sheet === 'logout' && <Sheet title={'Sign out ' + user.name + '?'} close={close} busy={busy}>
      <div className="stack"><Button busy={busy} kind="primary" onClick={() => run(() => api('/logout', 'POST'), () => {
        changeSession({ state: 'signed_out', businessName: business.name })
        navigate('/', { replace: true })
      }, undefined, false)}>Sign out</Button><Alert error={error}/></div>
    </Sheet>}
  </Page>
}
