// The demo has no server. The shop's own code runs in a worker inside this browser and answers the same requests.
type Waiting = { resolve: (response: Response) => void; reject: (error: unknown) => void }
export type Question = { id: number; url: string; method: string; body: unknown }
export type Answer = { id: number; status: number; headers: [string, string][]; body: ArrayBuffer | null }

const waiting = new Map<number, Waiting>()
let shop: Worker | undefined
let last = 0

function open() {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    const request = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.status) request?.resolve(new Response(data.body, { status: data.status, headers: data.headers }))
    else request?.reject(new Error('The demo could not open.'))
  }
  worker.onerror = () => {
    worker.terminate()
    shop = undefined
    for (const { reject } of waiting.values()) reject(new Error('The demo could not open.'))
    waiting.clear()
  }
  return worker
}

export function send(url: string, { method = 'GET', body, signal }: RequestInit = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const id = ++last
    waiting.set(id, { resolve, reject })
    signal?.addEventListener('abort', () => { waiting.delete(id); reject(signal.reason) })
    shop ??= open()
    shop.postMessage({ id, url, method, body } satisfies Question)
  })
}

// Export links point at the server, so fetch the file here and hand it to the browser.
document.addEventListener('click', event => {
  const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="/api/"]')
  if (!link) return
  event.preventDefault()
  void send(link.getAttribute('href')!).then(async response => {
    const file = document.createElement('a')
    file.href = URL.createObjectURL(await response.blob())
    file.download = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'export'
    file.click()
    setTimeout(() => URL.revokeObjectURL(file.href), 60000)
  })
})
