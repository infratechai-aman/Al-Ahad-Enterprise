import { createContext, useContext, useRef, useState } from 'react'
import { QueryClient, useQuery } from '@tanstack/react-query'
import type {
  ApiError, BackupStatus, Business, Customer, CustomerDetail, Dashboard, DayBook, Dues, Expense, Invoice,
  InvoiceSummary, Payment, Product, ProductDetail, ProfitLoss, Session, User,
} from '../../shared/types.ts'

export type SignedIn = Extract<Session, { state: 'signed_in' }>
export const SessionContext = createContext<SignedIn | null>(null)
export function useSession() {
  const session = useContext(SessionContext)!
  return { ...session, owner: session.user.role === 'owner' }
}
export const ToastContext = createContext<(message: string) => void>(() => {})
export const cache = new QueryClient({
  defaultOptions: { queries: { retry: false, networkMode: 'always', staleTime: 0 } },
})
export class Problem extends Error {
  fields: Record<string, string>
  code: string
  constructor(message: string, fields: Record<string, string> = {}, code = '') {
    super(message)
    this.fields = fields
    this.code = code
  }
}
export function check(fields: Record<string, string>) {
  if (Object.keys(fields).length) throw new Problem('Check the highlighted fields.', fields)
}

/** True in the build that shows sample data without a server. */
export const demo = import.meta.env.MODE === 'demo'
const send = demo ? (await import('./demo/client.ts')).send : (url: string, init: RequestInit) => fetch(url, init)

type Params = Record<string, string | number | undefined>
export function queryString(params: Params) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  return query.size ? '?' + query.toString() : ''
}

export function changeSession(session: Session) {
  cache.removeQueries({ predicate: query => query.queryKey[0] !== '/session' })
  cache.setQueryData(['/session', {}], session)
}

async function request(url: string, method: string, body?: unknown, signal?: AbortSignal) {
  let response: Response
  try {
    const file = body instanceof Blob
    response = await send(url, {
      method, signal, mode: 'same-origin',
      headers: method === 'GET' ? {} : { 'Content-Type': file ? 'application/gzip' : 'application/json' },
      body: method === 'GET' ? undefined : file ? body : JSON.stringify(body ?? {}),
    })
  } catch {
    throw new Problem('Cannot reach the shop. Check your connection and try again.')
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null) as ApiError | null
    if (response.status === 401 && data?.error?.code !== 'incorrect_password' && !['/api/login', '/api/setup', '/api/session'].includes(url)) {
      window.dispatchEvent(new Event('signed-out'))
    }
    if (response.status === 403) void cache.invalidateQueries({ queryKey: ['/session'] })
    throw new Problem(data?.error?.message || 'The request failed. Please try again.', data?.error?.fields, data?.error?.code)
  }
  return response
}

export async function api<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await request('/api' + path, method, body, signal)
  if (response.status === 204) return undefined as T
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Problem('The shop returned an unexpected response. Please retry.')
  }
  return response.json()
}

export async function downloadBlob(url: string) {
  return (await request(url, 'GET')).blob()
}

interface Endpoints {
  '/session': Session
  '/users': User[]
  '/dashboard': Dashboard
  '/settings': Business
  '/invoices': { items: InvoiceSummary[]; total: number }
  '/customers': Customer[]
  '/products': Product[]
  '/payments': Payment[]
  '/expenses': Expense[]
  '/daybook': DayBook
  '/reports': ProfitLoss
  '/dues': Dues
  '/backups': BackupStatus
  [path: `/products/${string}`]: ProductDetail
  [path: `/customers/${string}`]: CustomerDetail
  [path: `/invoices/${string}`]: Invoice
}
export function useData<P extends keyof Endpoints>(path: P, params: Params = {}, enabled = true) {
  const session = useContext(SessionContext)
  return useQuery({
    queryKey: session ? [path, params, session.user.id, session.user.role] : [path, params],
    queryFn: ({ signal }) => api<Endpoints[P]>(path + queryString(params), 'GET', undefined, signal),
    enabled, refetchInterval: path === '/session' ? 60000 : false,
  })
}

export function useAction() {
  const [error, setError] = useState<Problem | null>(null)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const toast = useContext(ToastContext)
  async function run<T>(work: () => Promise<T>, done?: (value: T) => void, success?: string, refresh = true) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
    try {
      const value = await work()
      if (refresh) await cache.invalidateQueries()
      done?.(value)
      if (success) toast(success)
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return
      setError(e instanceof Problem ? e : new Problem('Could not finish. Check your connection and try again.'))
      requestAnimationFrame(() => {
        const root = document.querySelector('dialog[open]') ?? document
        root.querySelector<HTMLElement>('[aria-invalid=true], [role=alert]')?.focus()
      })
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  return { busy, error, run, toast, clear: () => setError(null) }
}
