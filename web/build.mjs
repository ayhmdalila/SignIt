import { cp, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const vendor = join(root, 'public/vendor');
const zoom = join(root, 'node_modules/@zoom/meetingsdk');
await mkdir(join(vendor, 'zoom'), { recursive: true });
await cp(join(zoom, 'dist/lib'), join(vendor, 'zoom/lib'), { recursive: true });
await cp(join(zoom, 'dist/ui'), join(vendor, 'zoom/ui'), { recursive: true });
await cp(join(zoom, 'LICENSE.md'), join(vendor, 'zoom/LICENSE.md'));
await cp(join(zoom, 'oss_attribution.txt'), join(vendor, 'zoom/oss_attribution.txt'));
await cp(join(root, 'node_modules/phonon-tts'), join(vendor, 'tts'), { recursive: true, dereference: true });
await mkdir(join(vendor, 'practice'), { recursive: true });
for (const name of ['hello.mp4', 'alphabet.mp4']) await cp(join(root, '../mobile/assets', name), join(vendor, 'practice', name));
await build({ entryPoints: [join(root, 'src/zoom-entry.js')], outfile: join(vendor, 'zoom/client.js'), bundle: true,
  format: 'esm', platform: 'browser', target: 'es2022', minify: true,
  define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning' });
await build({ entryPoints: [join(root, 'src/zoom-client-entry.js')], outfile: join(vendor, 'zoom/mobile.js'), bundle: true,
  format: 'esm', platform: 'browser', target: 'es2022', minify: true,
  define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning' });
