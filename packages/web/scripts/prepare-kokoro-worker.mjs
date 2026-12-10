import { build } from 'esbuild';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const output = join(root, 'public', 'tsugi-kokoro');
const ort = dirname(require.resolve('onnxruntime-web/wasm'));
await mkdir(output, { recursive: true });
const compiled = await build({
  absWorkingDir: root, entryPoints: ['kokoro-worker/worker.mjs'],
  bundle: true, write: false, platform: 'browser', format: 'esm',
  target: 'es2022', minify: true, legalComments: 'inline',
});
await Promise.all([
  writeFile(join(output, 'worker.mjs'), compiled.outputFiles[0].contents),
  ...['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'].map(file => copyFile(join(ort, file), join(output, file))),
  copyFile(join(root, 'kokoro-worker', 'LICENSES.txt'), join(output, 'LICENSES.txt')),
  copyFile(join(root, 'kokoro-worker', 'ONNX-THIRD-PARTY-NOTICES.txt'), join(output, 'ONNX-THIRD-PARTY-NOTICES.txt')),
]);
console.log('Prepared the local Kokoro speech worker. Voice models are downloaded only on request.');
