// pdf.js loads its worker, fonts and decoders by URL at runtime. Copying them
// on every build keeps them on our own origin and in step with the package.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const source = path.dirname(require.resolve('pdfjs-dist/package.json'));
const target = path.resolve(import.meta.dirname, '../public/pdfjs');

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(
  path.join(source, 'legacy/build/pdf.worker.min.mjs'),
  path.join(target, 'pdf.worker.min.mjs')
);
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(path.join(source, folder), path.join(target, folder), {
    recursive: true,
  });
}
