import { Component, lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router'
import { QueryClientProvider } from '@tanstack/react-query'
import { ChartNoAxesCombined, ChevronRight, CirclePlus, Ellipsis, House, Package, Plus, ReceiptText,
  Settings as Gear, ShoppingBag, UsersRound, Wallet } from 'lucide-react'
import { api, cache, changeSession, demo, SessionContext, ToastContext, useAction, useData, useSession } from './api.ts'
import type { Session } from '../../shared/types.ts'
import { Button, Data, EmptyState, Field, Form, List, Loading, Page, Row, useFields } from './ui.tsx'
import './style.css'

const Dashboard = lazy(() => import('./Dashboard.tsx'))
const Sales = lazy(() => import('./Sales.tsx'))
const NewSale = lazy(() => import('./NewSale.tsx'))
const Inventory = lazy(() => import('./Inventory.tsx'))
const Customers = lazy(() => import('./Customers.tsx'))
const Payments = lazy(() => import('./Payments.tsx'))
const Expenses = lazy(() => import('./Expenses.tsx'))
const Reports = lazy(() => import('./Reports.tsx'))
const Settings = lazy(() => import('./Settings.tsx'))

// After an update the old page asks for files that no longer exist. Reload once to get the new version.
window.addEventListener('vite:preloadError', event => {
  const last = Number(sessionStorage.getItem('reloaded') ?? 0)
  if (Date.now() - last < 10000) return
  sessionStorage.setItem('reloaded', String(Date.now()))
  event.preventDefault()
  window.location.reload()
})

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  override render() {
    return this.state.failed ? <EmptyState title="This page could not open"
      action={<Button kind="primary" onClick={() => window.location.reload()}>Reload</Button>}>Your saved data is safe. Reload to continue.</EmptyState> : this.props.children
  }
}

function Brand({ name }: { name: string }) {
  return <div className="brand"><img src="/date.svg" alt="" width="36" height="36"/><strong>{name}</strong></div>
}
function SignIn({ session }: { session: Exclude<Session, { state: 'signed_in' }> }) {
  const setup = session.state === 'setup'
  const { values, bind } = useFields({ username: '', password: '', name: '', businessName: 'Al-Ahad Enterprise', setupToken: '' })
  const { busy, error, run } = useAction()
  const submit = () => run(() => {
    const { username, password, name, businessName, setupToken } = values
    return api<Session>(setup ? '/setup' : '/login', 'POST',
      setup ? { username, password, name, businessName, setupToken: setupToken || undefined } : { username, password })
  }, changeSession, undefined, false)
  return <main className="auth"><div>
    <Brand name={setup ? 'Al-Ahad Enterprise' : session.businessName}/>
    <h1>{setup ? 'Set up your shop' : 'Sign in'}</h1>
    <Form {...{ busy, error, submit }}>
      {setup && <>
        <Field label="Business name" {...bind('businessName')} required autoComplete="organization"/>
        <Field label="Owner’s name" {...bind('name')} required autoComplete="name"/>
        {session.needsSetupToken && <Field label="Setup token" type="password" {...bind('setupToken')} required autoComplete="off"/>}
      </>}
      <Field label="Username" {...bind('username')} autoCapitalize="none" autoComplete="username" required/>
      <Field label="Password" type="password" {...bind('password')} required minLength={setup ? 8 : undefined}
        hint={setup ? 'Use at least 8 characters.' : undefined} autoComplete={setup ? 'new-password' : 'current-password'}/>
      <Button kind="primary" type="submit" busy={busy}>{setup ? 'Create shop' : 'Sign in'}</Button>
    </Form>
  </div></main>
}

const links = [
  ['/', 'Dashboard', House], ['/sales', 'Sales', ShoppingBag], ['/inventory', 'Inventory', Package],
  ['/customers', 'Customers', UsersRound], ['/payments', 'Payments', Wallet], ['/expenses', 'Expenses', ReceiptText],
  ['/reports', 'Reports', ChartNoAxesCombined], ['/settings', 'Settings', Gear],
] as const
const mobile = [links[0], links[1], ['/sales/new', 'New sale', CirclePlus], links[2], ['/more', 'More', Ellipsis]] as const

function Shell() {
  const { business, owner, user } = useSession()
  const { pathname, key: routeKey } = useLocation()
  const navigate = useNavigate()
  const nav = links.filter(([path]) => owner || path !== '/reports')
  useEffect(() => {
    window.scrollTo(0, 0)
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
        document.querySelector('dialog[open]') || (event.target as HTMLElement).closest('input,select,textarea,[contenteditable]')) return
      if (event.key.toLowerCase() === 'n') { event.preventDefault(); navigate('/sales/new') }
      if (event.key === '/') { event.preventDefault(); document.querySelector<HTMLInputElement>('[data-search]')?.focus() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [navigate, pathname])
  return <div className="layout">
    <aside>
      <Brand name={business.name}/>
      <Link to="/sales/new" className="button primary"><Plus/>New sale<kbd>N</kbd></Link>
      <nav aria-label="Main">{nav.map(([path, label, Icon]) =>
        <NavLink key={path} to={path}><Icon/>{label}{path === '/settings' && <small>{user.name}</small>}</NavLink>)}</nav>
    </aside>
    <main className="content">{demo && <p className="demo no-print">Demo with sample data. A refresh starts it again.</p>}<Boundary key={pathname}><Suspense fallback={<Loading/>}>
      <Routes>
        <Route index element={<Dashboard/>}/>
        <Route path="sales/new" element={<NewSale key={routeKey}/>}/>
        <Route path="sales/:id?" element={<Sales/>}/>
        <Route path="inventory/:id?" element={<Inventory/>}/>
        <Route path="customers/:id?" element={<Customers/>}/>
        <Route path="payments" element={<Payments/>}/>
        <Route path="expenses" element={<Expenses/>}/>
        {owner && <Route path="reports" element={<Reports/>}/>}
        <Route path="settings" element={<Settings/>}/>
        <Route path="more" element={<Page title="More"><List>{nav.slice(3).map(([path, label, Icon]) =>
          <Row key={path} title={<span className="inline"><Icon/>{label}</span>} value={<ChevronRight/>} to={path}/>)}</List></Page>}/>
        <Route path="*" element={<Navigate to="/" replace/>}/>
      </Routes>
    </Suspense></Boundary></main>
    <nav className="tabs" aria-label="Main">{mobile.map(([path, label, Icon]) =>
      <NavLink to={path} key={path} end={path === '/sales' && pathname === '/sales/new'}
        className={({ isActive }) => isActive || (path === '/more' && nav.slice(3).some(([p]) => pathname.startsWith(p))) ? 'active' : ''}>
        <Icon/>{label}</NavLink>)}</nav>
  </div>
}

function App() {
  const session = useData('/session')
  const [toast, setToast] = useState('')
  const timer = useRef<number>(0)
  const [offline, setOffline] = useState(!navigator.onLine)
  useEffect(() => {
    const refresh = () => { setOffline(!navigator.onLine); if (navigator.onLine) void cache.invalidateQueries() }
    const logout = () => changeSession({ state: 'signed_out', businessName: 'Al-Ahad Enterprise' })
    window.addEventListener('signed-out', logout)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    return () => {
      window.removeEventListener('signed-out', logout)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
    }
  }, [])
  const data = session.data
  const identity = data?.state === 'signed_in' ? data.user.id + data.user.role : ''
  useEffect(() => {
    cache.removeQueries({ predicate: q => q.queryKey[0] !== '/session' && !q.isActive() })
  }, [identity])
  return <ToastContext.Provider value={message => {
    setToast(message)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(''), 4000)
  }}>
    {offline && !demo && <div className="offline" role="status">You’re offline. Reconnect to save changes.</div>}
    {data ? data.state === 'signed_in' ?
      <SessionContext.Provider key={identity} value={data}><Shell/></SessionContext.Provider> :
      <SignIn key={data.state} session={data}/> : <main className="auth"><div>
        {demo && <Brand name="Al-Ahad Enterprise"/>}
        <Data query={session}>{() => null}</Data>
      </div></main>}
    <div className="toast" role="status">{toast}</div>
  </ToastContext.Provider>
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={cache}><BrowserRouter><App/></BrowserRouter></QueryClientProvider>
)
