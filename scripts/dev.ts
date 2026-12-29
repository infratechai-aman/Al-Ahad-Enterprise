import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import { loadConfig } from '../server/config.ts';

const { port,host } = loadConfig();
const address = host === '0.0.0.0' ? '127.0.0.1' : host;
const target = 'http://' + (address.includes(':') ? '[' + address + ']' : address) + ':' + port;
const vite = await createServer({ server: { proxy: { '/api': target, '^/i/': target } } });
await vite.listen();
vite.printUrls();

const api = spawn(process.execPath,['--watch','server/index.ts'], { stdio: 'inherit', windowsHide: true });
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  if (api.exitCode === null && api.signalCode === null) api.kill('SIGTERM');
  await vite.close();
}
process.once('SIGINT',stop);
process.once('SIGTERM',stop);
api.once('error',() => {
  process.exitCode = 1;
  void stop();
});
api.once('exit',code => {
  if (!stopping) process.exitCode = code ?? 1;
  void stop();
});
