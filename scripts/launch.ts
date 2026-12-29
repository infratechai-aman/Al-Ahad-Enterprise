import { spawn } from 'node:child_process';
import { loadConfig } from '../server/config.ts';
import { run } from '../server/index.ts';

// Used by the double-click launcher: start the shop if it is not running yet, then open it in the browser.
const url = 'http://localhost:' + loadConfig().port;
async function running() {
  try {
    const response = await fetch(url + '/api/session', { signal: AbortSignal.timeout(3000) });
    return response.ok && 'state' in await response.json();
  } catch { return false; }
}

if (await running() || await run()) {
  const [command, ...args] = process.platform === 'win32' ? ['explorer.exe', url]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', url];
  if (process.env.OPEN_BROWSER !== '0') spawn(command!, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  console.log('Shop is open at ' + url + '. Keep this window open while you work.');
}
