import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, MessageCircle, Printer, ReceiptText } from 'lucide-react'
import type { Share } from '../../shared/types.ts'
import { inr } from '../../shared/format.ts'
import { api, downloadBlob, Problem, queryString, useAction, useSession } from './api.ts'
import { Alert, Button } from './ui.tsx'

function save(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

async function printPdf(blob: Blob) {
  const frame = document.createElement('iframe')
  frame.className = 'print-frame'
  frame.title = 'Print PDF'
  frame.src = URL.createObjectURL(blob)
  const dispose = () => { URL.revokeObjectURL(frame.src); frame.remove() }
  await new Promise<void>((resolve, reject) => {
    const fail = () => {
      dispose()
      reject(new Problem('Could not open the print window. Download the PDF to print it.'))
    }
    const timer = window.setTimeout(fail, 15000)
    frame.onload = () => {
      window.clearTimeout(timer)
      try {
        frame.contentWindow!.focus()
        frame.contentWindow!.print()
        window.setTimeout(dispose, 60000)
        resolve()
      } catch { fail() }
    }
    frame.onerror = () => { window.clearTimeout(timer); fail() }
    document.body.append(frame)
  })
}

export function ShareButton({ path, reminder }: { path: string; reminder?: boolean }) {
  const { busy, run, error, toast } = useAction()
  const [url, setUrl] = useState('')
  async function send() {
    setUrl('')
    const native = !reminder && navigator.maxTouchPoints > 0 && navigator.canShare?.({
      files: [new File([], 'bill.pdf', { type: 'application/pdf' })],
    })
    const tab = native ? null : window.open('about:blank', '_blank')
    if (tab) tab.opener = null
    try {
      const share = await api<Share>(path + '/share')
      if (share.pdfUrl) {
        const file = new File([await downloadBlob(share.pdfUrl)], share.fileName || 'bill.pdf', { type: 'application/pdf' })
        if (native && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], text: share.message }); return }
          catch (e) { if (e instanceof Error && e.name === 'AbortError') throw e }
        }
        save(file, file.name)
        toast('PDF downloaded. Attach it in the WhatsApp chat.')
      }
      if (tab && !tab.closed) tab.location.replace(share.waUrl)
      else setUrl(share.waUrl)
    } catch (e) { tab?.close(); throw e }
  }
  return <>
    <Button busy={busy} onClick={() => run(send, undefined, undefined, false)}><MessageCircle/>{reminder ? 'WhatsApp reminder' : 'Send on WhatsApp'}</Button>
    {url && <a className="button" href={url} target="_blank" rel="noreferrer">Open WhatsApp chat</a>}
    <Alert error={error}/>
  </>
}

export function Documents({ path, number, receipt }: { path: string; number: string; receipt?: boolean }) {
  const { run, error, busy } = useAction()
  const [action, setAction] = useState('')
  function open(kind: 'Print' | 'PDF' | 'Receipt') {
    setAction(kind)
    void run(async () => {
      const file = await downloadBlob('/api' + path + '/pdf' + (kind === 'Receipt' ? '?format=receipt' : ''))
      if (kind === 'Print') return printPdf(file)
      save(file, number.replaceAll('/', '-') + (kind === 'Receipt' ? '-receipt' : '') + '.pdf')
    }, undefined, kind === 'Print' ? undefined : 'PDF downloaded', false)
  }
  return <div className="actions">
    <ShareButton path={path}/>
    <Button busy={busy && action === 'Print'} disabled={busy} onClick={() => open('Print')}><Printer/>Print</Button>
    <Button busy={busy && action === 'PDF'} disabled={busy} onClick={() => open('PDF')}><Download/>Download PDF</Button>
    {receipt && <Button busy={busy && action === 'Receipt'} disabled={busy} onClick={() => open('Receipt')}><ReceiptText/>Receipt</Button>}
    <Alert error={error}/>
  </div>
}

export function QR({ amount, note }: { amount: number; note: string }) {
  const { business } = useSession()
  const shown = !!business.upiId && amount > 0
  const { data, isError, refetch } = useQuery({
    queryKey: ['/upi-qr', business.upiId, business.name, amount, note], enabled: shown,
    queryFn: async () => 'data:image/svg+xml,' + encodeURIComponent(await (await downloadBlob('/api/upi-qr' + queryString({ amount, note }))).text()),
  })
  if (!shown) return null
  return <figure className="qr">
    {isError ? <Button onClick={() => void refetch()}>Retry QR code</Button> :
      <img alt={'Scan to pay ' + inr(amount)} src={data} width={164} height={164}/>}
    <figcaption>{business.upiId} · {inr(amount)}</figcaption>
  </figure>
}
