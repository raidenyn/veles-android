// Loads the client with the web extension's Vite: its sources use extensionless imports.
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [repo, cache, linkArgv] = process.argv.slice(2);
const webExtension = join(repo, 'web-extension');
const { createServer } = await import(
    pathToFileURL(join(webExtension, 'node_modules/vite/dist/node/index.js')).href
);
const server = await createServer({
    configFile: false,
    root: webExtension,
    cacheDir: join(cache, 'vite'),
    appType: 'custom',
    logLevel: 'error',
    server: { middlewareMode: true, ws: false, hmr: false, watch: null, fs: { strict: false } },
    optimizeDeps: { noDiscovery: true },
});
try {
    const { serve } = await server.ssrLoadModule(fileURLToPath(new URL('./watch.ts', import.meta.url)));
    await serve({ repo, linkArgv: JSON.parse(linkArgv) });
} finally {
    await server.close();
}
