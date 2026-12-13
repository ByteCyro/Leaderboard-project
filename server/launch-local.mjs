import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const child = spawn(process.execPath, ['server/start.mjs'], {
  cwd: project,
  stdio: ['inherit', 'inherit', 'inherit', 'ipc']
});
child.once('message', message => {
  if (message?.type !== 'spotlight-ready') return;
  if (child.connected) child.disconnect();
  const opener = spawn('/usr/bin/open', [message.origin], { stdio: 'ignore' });
  opener.on('error', () => console.error('Open Spotlight in your browser at ' + message.origin));
  opener.unref();
});
child.once('error', error => {
  console.error('Could not launch Spotlight: ' + error.message);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
