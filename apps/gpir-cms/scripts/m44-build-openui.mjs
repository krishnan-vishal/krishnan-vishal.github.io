import { writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const destination = new URL('../../../assets/js/gpir-openui-reader.bundle.mjs', import.meta.url);
const result = await build({
  entryPoints: [new URL('./m44-openui-reader.jsx', import.meta.url).pathname],
  outfile: destination.pathname,
  write: false,
  bundle: true,
  format: 'esm',
  minify: true,
  lineLimit: 1000,
  legalComments: 'eof',
  define: { 'process.env.NODE_ENV': '"production"' }
});
await writeFile(destination, result.outputFiles[0].text.replace(/^ +$/gm, ''));
