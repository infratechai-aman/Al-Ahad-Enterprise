import { api, useAction } from './api.ts'
import { Alert, Button, Sheet } from './ui.tsx'

export function Archive({ item, path, close }: { item: { name: string; archived: boolean }; path: string; close: () => void }) {
  const { run, busy, error } = useAction()
  const verb = item.archived ? 'Restore' : 'Archive'
  return <Sheet title={verb + ' ' + item.name + '?'} close={close} busy={busy}>
    <div className="stack">
      <p>{item.archived ? 'This will be available for new sales again.' : 'This will be hidden from new sales. Past bills stay unchanged.'}</p>
      <Button kind={item.archived ? 'primary' : 'danger'} busy={busy} onClick={() =>
        run(() => api(path + '/archive', 'POST', { archived: !item.archived }), close, item.archived ? 'Restored' : 'Archived')}>{verb}</Button>
      <Alert error={error}/>
    </div>
  </Sheet>
}
