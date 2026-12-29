import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, CSSProperties, ReactNode } from 'react'
import { Link } from 'react-router'
import { animate } from 'motion/mini'
import { spring } from 'motion'
import { ChevronLeft, Ellipsis, LoaderCircle, Search, X } from 'lucide-react'
import type { UseQueryResult } from '@tanstack/react-query'
import { inr, qtyText } from '../../shared/format.ts'
import type { Unit } from '../../shared/types.ts'
import { Problem } from './api.ts'
import { range, scaled } from './values.ts'
import type { Period } from './values.ts'

type Children = { children: ReactNode }
type Action = { action?: ReactNode }
export type Options<T extends string> = readonly (readonly [T, string])[]
type Choice<T extends string> = { options: Options<T>; value: T; onChange: (value: T) => void; label: string }

export function Button({ busy, kind = 'default', className = '', children, ...props }: ComponentProps<'button'> & {
  busy?: boolean; kind?: 'default' | 'primary' | 'plain' | 'danger' | 'icon'
}) {
  return <button type="button" {...props} className={`button ${kind} ${className}`} aria-busy={busy}
    disabled={props.disabled || busy}>{busy && <LoaderCircle className="spin" aria-hidden/>}{children}</button>
}
export function Go({ to, children, primary }: Children & { to: string; primary?: boolean }) {
  return <Link className={primary ? 'button primary' : 'button'} to={to}>{children}</Link>
}
export function Page({ title, action, back, children }: Children & Action & { title: string; back?: [string, string] }) {
  useEffect(() => { document.title = title + ' · Al-Ahad' }, [title])
  return <div className="page">
    {back && <Link className="back" to={back[0]}><ChevronLeft/>{back[1]}</Link>}
    <header className="page-head"><h1>{title}</h1>{action && <div className="actions">{action}</div>}</header>
    {children}
  </div>
}
export function Section({ title, children, action, className = '' }: Children & Action & { title: string; className?: string }) {
  return <section className={className}><header className="section-head"><h2>{title}</h2>{action}</header>{children}</section>
}

const Errors = createContext<Record<string, string>>({})
export function Alert({ error }: { error?: Error | null }) {
  if (!error) return null
  return <div className="error alert" tabIndex={-1} role="alert">{error.message}</div>
}
export function Form({ children, error, submit, className = '', busy }: Children & {
  error: Problem | null; submit: () => void; className?: string; busy?: boolean
}) {
  return <Errors.Provider value={error?.fields ?? {}}>
    <form className={'stack ' + className} onSubmit={event => { event.preventDefault(); if (!busy) submit() }}>
      <fieldset disabled={busy} className="stack">{children}</fieldset>
      <Alert error={error}/>
    </form>
  </Errors.Provider>
}

type LabelProps = { label: string; name?: string; hint?: string; error?: string }
type FieldProps = LabelProps & Omit<ComponentProps<'input'>, 'onChange'> & { onChange?: (text: string) => void }
function useLabel({ label, name, hint, error }: LabelProps) {
  const id = useId()
  const errors = useContext(Errors)
  const message = error || (name && (errors[name] || errors[name.replace(/\.value$/, '')]))
  const input = { id, name, 'aria-invalid': message ? true : undefined, 'aria-describedby': message || hint ? id + '-hint' : undefined }
  function wrap(child: ReactNode) {
    return <div className="field"><label htmlFor={id}>{label}</label>{child}
      {(message || hint) && <small id={id + '-hint'} className={message ? 'error' : ''}>{message || hint}</small>}
    </div>
  }
  return { wrap, input }
}

export function Field({ label, name, hint, error, onChange, ...rest }: FieldProps) {
  const { wrap, input } = useLabel({ label, name, hint, error })
  return wrap(<input {...input} {...rest} onChange={e => onChange?.(e.target.value)}/>)
}

export function Notes({ label = 'Notes', name = 'notes', value, onChange }: Partial<LabelProps> & {
  value: string; onChange: (value: string) => void
}) {
  const { wrap, input } = useLabel({ label, name })
  return wrap(<textarea {...input} rows={2} value={value} onChange={e => onChange(e.target.value)}/>)
}

export function Select<T extends string>({ options, value, onChange, disabled, ...label }: LabelProps & Choice<T> & { disabled?: boolean }) {
  const { wrap, input } = useLabel(label)
  return wrap(<select {...input} disabled={disabled} value={value} onChange={e => onChange(e.target.value as T)}>
    {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select>)
}

export function Segmented<T extends string>({ options, label, value, onChange }: Choice<T>) {
  return <div role="group" aria-label={label} className="segments">
    {options.map(([key, text]) => <button key={key} type="button" aria-pressed={key === value} onClick={() => onChange(key)}>{text}</button>)}
  </div>
}

type NumberProps = LabelProps & { value: number; onChange: (value: number) => void; required?: boolean; disabled?: boolean }
function Amount({ value, onChange, unit, percent, error, ...rest }: NumberProps & { unit?: Unit; percent?: boolean }) {
  const [raw, setRaw] = useState<string | null>(null)
  const whole = !!unit && unit !== 'kg'
  const digits = unit ? 3 : 2
  const parse = (text: string) => scaled(text, digits, whole)
  const invalid = raw !== null && parse(raw) === null
  const message = invalid ? whole ? 'Enter a whole number.' : `Enter a number with up to ${digits} decimal places.` : ''
  const pretty = unit ? qtyText(value) : inr(value, { symbol: false })
  return <Field {...rest} error={message || error} inputMode={whole ? 'numeric' : 'decimal'} placeholder="0"
    value={raw ?? (value || rest.required ? pretty : '')}
    onFocus={event => { event.currentTarget.select() }}
    ref={element => { element?.setCustomValidity(message) }}
    onChange={text => {
      setRaw(text)
      const next = parse(text)
      if (next !== null) onChange(next)
    }}
    onBlur={() => { if (!invalid) setRaw(null) }}/>
}
export function MoneyInput(props: NumberProps & { percent?: boolean }) {
  return <Amount {...props} label={props.label + (props.percent ? ' (%)' : ' (₹)')}/>
}
export function QtyInput(props: NumberProps & { unit: Unit }) {
  return <Amount {...props} label={props.label + ' (' + props.unit + ')'}/>
}

export function SearchField({ value, onChange, label }: { value: string; onChange: (s: string) => void; label: string }) {
  return <label className="search"><Search/><input data-search type="search" aria-label={label}
    placeholder={label} value={value} onChange={e => onChange(e.target.value)}/></label>
}

export function Menu({ label = 'More actions', children }: Children & { label?: string }) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    function dismiss(event: Event) {
      if (ref.current && !ref.current.contains(event.target as Node)) ref.current.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [])
  return <details ref={ref} className="menu" onKeyDown={e => {
    if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus() }
  }}>
    <summary className="button icon" aria-label={label}><Ellipsis/></summary>
    <div onClick={() => {
      if (ref.current) { ref.current.open = false; ref.current.querySelector('summary')?.focus() }
    }}>{children}</div>
  </details>
}

export function Sheet({ title, close, children, busy }: Children & { title: string; close: () => void; busy?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const anim = useRef<ReturnType<typeof animate> | null>(null)
  const drag = useRef<{ start: number; last: number; time: number; velocity: number } | null>(null)
  const exiting = useRef(false)
  const id = useId()
  function slide(out: boolean, initial = false) {
    const element = dialog.current!
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const offset = window.matchMedia('(max-width: 760px)').matches ? '100%' : '24px'
    anim.current?.stop()
    const move = `translateY(${offset})`
    const rest = 'translateY(0px)'
    const effect = reduced ? {} : { transform: initial ? [move, rest] : out ? move : rest }
    anim.current = animate(element, { ...effect, opacity: initial ? [0, 1] : out ? 0 : 1 },
      reduced ? { duration: .15 } : { type: spring, duration: .35, bounce: 0 })
    if (out) void anim.current.then(close)
  }
  function dismiss() {
    if (!busy && !exiting.current) { exiting.current = true; slide(true) }
  }
  useLayoutEffect(() => {
    const el = dialog.current!
    const previous = document.activeElement
    el.showModal()
    slide(false, true)
    return () => {
      anim.current?.stop()
      el.close()
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    }
  }, [])
  return <dialog ref={dialog} aria-labelledby={id} onCancel={e => { e.preventDefault(); dismiss() }}
    onClick={e => { if (e.target === e.currentTarget) dismiss() }}>
    <div className="sheet">
      <header onPointerDown={e => {
        if (busy || exiting.current || !matchMedia('(max-width: 760px)').matches || (e.target as Element).closest('button')) return
        e.currentTarget.setPointerCapture(e.pointerId)
        anim.current?.stop()
        drag.current = { start: e.clientY, last: e.clientY, time: e.timeStamp, velocity: 0 }
      }} onPointerMove={e => {
        const d = drag.current
        if (!d) return
        d.velocity = (e.clientY - d.last) / Math.max(e.timeStamp - d.time, 1)
        d.last = e.clientY
        d.time = e.timeStamp
        dialog.current!.style.transform = `translateY(${Math.max(0, d.last - d.start)}px)`
      }} onPointerUp={e => {
        const d = drag.current
        drag.current = null
        if (!d) return
        if (d.last - d.start > dialog.current!.offsetHeight * .3 || (d.velocity > .6 && e.timeStamp - d.time < 90)) dismiss()
        else slide(false)
      }} onPointerCancel={() => { drag.current = null; slide(false) }}>
        <h2 id={id}>{title}</h2><Button kind="icon" aria-label="Close" disabled={busy} onClick={dismiss}><X/></Button>
      </header>
      <div className="sheet-content">{children}</div>
    </div>
  </dialog>
}

export function EmptyState({ title, children, action }: Partial<Children> & Action & { title: string }) {
  return <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}{action}</div>
}
export function Loading() {
  return <div className="loading" role="status"><LoaderCircle className="spin"/>Loading…</div>
}
export function Data<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.isError && query.data === undefined) return <EmptyState title={query.error.message}
    action={<Button onClick={() => void query.refetch()} busy={query.isFetching}>Try again</Button>}/>
  if (query.data === undefined) return <Loading/>
  return <>{query.isError && <div className="actions">
    <Alert error={query.error}/><Button onClick={() => void query.refetch()} busy={query.isFetching}>Try again</Button>
  </div>}{children(query.data)}</>
}
export function List({ children }: Children) {
  return <ul className="list">{children}</ul>
}
export function Row({ title, detail, value, to, onClick }: {
  title: ReactNode; detail?: ReactNode; value?: ReactNode; to?: string; onClick?: () => void
}) {
  const inner = <><span>{title}{detail && <small>{detail}</small>}</span>{value != null && <span>{value}</span>}</>
  return <li>{to ? <Link to={to}>{inner}</Link> : onClick ? <button type="button" onClick={onClick}>{inner}</button> : <div>{inner}</div>}</li>
}
export function Table({ heads, children, label, text = '' }: Children & { heads: string[]; label: string; text?: string }) {
  const labels = Object.fromEntries(heads.map((head, i) => ['--head' + (i + 1), JSON.stringify(head + ' ')]))
  return <div className={'table ' + text} style={labels as CSSProperties}><table aria-label={label}>
    <thead><tr>{heads.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{children}</tbody>
  </table></div>
}

const periods: Options<Period> = [['today', 'Today'], ['week', '7 days'], ['month', '30 days'], ['year', 'This FY'], ['custom', 'Custom']]
export function usePeriod(initial: Exclude<Period, 'custom'> = 'month') {
  const [period, setPeriod] = useState<Period>(initial)
  const [dates, setDates] = useState(range(initial))
  const valid = !!dates.from && !!dates.to && dates.from <= dates.to
  const control = <div className="period">
    <Segmented label="Period" options={periods} value={period} onChange={next => {
      setPeriod(next)
      if (next !== 'custom') setDates(range(next))
    }}/>
    {period === 'custom' && <div className="pair">
      <Field type="date" label="From" value={dates.from} onChange={from => setDates({ ...dates, from })}/>
      <Field type="date" label="To" value={dates.to} onChange={to => setDates({ ...dates, to })}/>
    </div>}
    {!valid && <small className="error">Choose a start date on or before the end date.</small>}
  </div>
  return { dates, control, valid }
}

export function useFields<T extends object>(initial: T) {
  const [values, set] = useState(initial)
  function bind<K extends keyof T & string>(key: K) {
    return { name: key, value: values[key], onChange: (value: T[K]) => set(old => ({ ...old, [key]: value })) }
  }
  return { values, set, bind }
}
