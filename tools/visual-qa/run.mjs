// Run real renderer verifiers against a previously built standalone app.
// This uses the existing synthetic fixtures; it never opens a personal profile.
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = process.env.TSUGI_DESIGN_DIST ? resolve(process.env.TSUGI_DESIGN_DIST) : join(root, 'packages/web/dist-standalone');
const playwright = process.env.TSUGI_READER_PLAYWRIGHT;
if (!playwright) throw new Error('Set TSUGI_READER_PLAYWRIGHT to the absolute path of the Playwright index.mjs installed for QA.');
await access(resolve(playwright));
await access(join(dist, 'index.html'));
const screenshots = process.env.TSUGI_DESIGN_SCREENSHOTS
  ? resolve(process.env.TSUGI_DESIGN_SCREENSHOTS) : await mkdtemp(join(tmpdir(), 'tsugi-visual-qa-'));
await mkdir(screenshots, { recursive: true });
const requested = process.argv.slice(2);
const verifiers = requested.length ? requested.join(',') : 'verifyMusicSearchHistoryBrowser,verifyMusicPlayerLayoutBrowser';
const server = spawn(process.platform === 'win32' ? 'python' : 'python3', ['-u', '-m', 'http.server', '0', '--bind', '127.0.0.1', '--directory', dist], { stdio: ['ignore', 'pipe', 'inherit'] });
let runner;
try {
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Visual QA preview did not start')), 10000);
    const fail = error => { clearTimeout(timer); reject(error); };
    server.once('error', fail);
    server.once('exit', code => fail(new Error(`Visual QA preview exited (${code})`)));
    let output = '';
    server.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/Serving HTTP on 127\.0\.0\.1 port (\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  const stop = () => { runner?.kill(); server.kill(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.log(`Visual QA screenshots: ${screenshots}`);
  runner = spawn(process.execPath, [join(root, 'packages/web/tests/reader-browser-smoke.mjs')], {
    cwd: root, stdio: 'inherit', env: { ...process.env, TSUGI_EDITION: process.env.TSUGI_EDITION ?? 'kai',
      TSUGI_DISTRIBUTION: process.env.TSUGI_DISTRIBUTION ?? 'tsugi', TSUGI_READER_ORIGIN: `http://127.0.0.1:${port}`,
      TSUGI_READER_PLAYWRIGHT: resolve(playwright), TSUGI_DESIGN_SCREENSHOTS: screenshots,
      TSUGI_BROWSER_VERIFIERS: verifiers, ...(!requested.length ? { TSUGI_TAPE_ONLY: '1' } : {}) },
  });
  process.exitCode = await new Promise((resolve, reject) => {
    runner.once('error', reject);
    runner.once('exit', code => resolve(code ?? 1));
  });
} finally { server.kill(); }
