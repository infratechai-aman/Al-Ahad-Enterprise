import { useLayoutEffect, useRef, useState } from 'react'
import { ChartLine, Table2 } from 'lucide-react'
import type { Dashboard } from '../../shared/types.ts'
import { dateText, inr } from '../../shared/format.ts'
import { Button, Table } from './ui.tsx'

const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 })
/** A step of 1, 2, 2.5 or 5 times a power of ten, never below one rupee. */
function niceStep(span: number) {
  const rough = Math.max(100, span / 4)
  const power = 10 ** Math.floor(Math.log10(rough))
  return power * [1, 2, 2.5, 5, 10].find(n => n * power >= rough)!
}
export function Chart({ series, bucket, profit }: Pick<Dashboard, 'series' | 'bucket'> & { profit: boolean }) {
  const [table, setTable] = useState(false)
  const [active, setActive] = useState<number | null>(null)
  const [width, setWidth] = useState(640)
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const watch = new ResizeObserver(entries => setWidth(entries[0]!.contentRect.width))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const lines = [series.map(row => row.revenue)]
  if (profit) lines.push(series.map(row => row.netProfit ?? 0))
  const low = Math.min(0, ...lines.flat())
  const high = Math.max(0, ...lines.flat()) || (low ? 0 : 100)
  const step = niceStep(high - low)
  const min = Math.floor(low / step)
  const max = Math.ceil(high / step)
  const left = 59, right = width - 8
  const last = series.length - 1
  const x = (i: number) => left + (right - left) * (last ? i / last : .5)
  const y = (value: number) => 14 + 166 * (max - value / step) / (max - min)
  const point = active === null ? null : series[active]
  const label = (date: string) => bucket === 'month' ? dateText(date.slice(0, 7) + '-01').replace(/^\d+\s*/, '') : dateText(date)
  const heads = ['Period', 'Revenue', ...(profit ? ['Net profit'] : [])]
  return <div ref={box}>
    <div className="chart-head">
      <span className="legend">Revenue</span>{profit && <span className="legend second">Net profit</span>}
      <Button kind="plain" onClick={() => setTable(!table)}>{table ? <ChartLine/> : <Table2/>}{table ? 'Chart' : 'Table'}</Button>
    </div>
    {table ? <Table heads={heads} label="Performance by period">{series.map(row =>
      <tr key={row.date}><td>{label(row.date)}</td><td>{inr(row.revenue)}</td>
        {profit && <td>{inr(row.netProfit ?? 0)}</td>}</tr>)}</Table> :
      <div className="chart" tabIndex={0} role="group" aria-label="Trend. Use the arrow keys to explore values."
        onBlur={() => setActive(null)} onPointerLeave={() => setActive(null)}
        onPointerMove={e => setActive(Math.max(0, Math.min(last, Math.round(last *
          (e.clientX - e.currentTarget.getBoundingClientRect().left - left) / (right - left)))))}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            setActive(Math.max(0, Math.min(last, (active ?? (e.key === 'ArrowLeft' ? last + 1 : -1)) + (e.key === 'ArrowLeft' ? -1 : 1))))
          }
          if (e.key === 'Escape') setActive(null)
        }}>
        <svg width="100%" height="215" aria-hidden>
          {Array.from({ length: max - min + 1 }, (_, i) => (i + min) * step).map(value =>
            <g key={value}><line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke={value ? 'var(--line)' : 'var(--muted)'}/>
              <text x={0} y={y(value) + 4}>₹{compact.format(value / 100)}</text></g>)}
          {series.map((row, i) => (i === 0 || i === last || (width > 480 && last > 2 && i === Math.round(last / 2))) &&
            <text key={row.date} x={x(i)} y={207} textAnchor={!last ? 'middle' : i === 0 ? 'start' : i === last ? 'end' : 'middle'}>
              {label(row.date)}</text>)}
          {lines.map((line, k) => {
            const path = line.map((value, i) => (i ? 'L' : 'M') + x(i) + ',' + y(value)).join(' ')
            return <g key={k} color={k ? 'var(--chart2)' : 'var(--chart1)'}>
              <path d={path + ' V' + y(0) + ' H' + x(0) + ' Z'} fill="currentColor" opacity=".1"/>
              <path d={path} stroke="currentColor" fill="none" strokeWidth="2" strokeLinejoin="round"/>
              {[...new Set([0, last, active])].map(i => i !== null && line[i] !== undefined &&
                <circle key={i} r="4" cx={x(i)} cy={y(line[i])} fill="currentColor"/>)}
            </g>
          })}
          {point && <line x1={x(active!)} x2={x(active!)} y1="8" y2="184" stroke="var(--muted)"/>}
        </svg>
        {point && <div role="status" className="tooltip" style={{ left: Math.max(0, Math.min(width - 180, x(active!) - 90)) }}>
          <strong>{label(point.date)}</strong><span>Revenue {inr(point.revenue)}</span>
          {profit && <span>Net profit {inr(point.netProfit ?? 0)}</span>}</div>}
      </div>}
  </div>
}
