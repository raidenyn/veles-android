import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { buildExtensionManifest, resolveBuildIdentity } from './src/manifest';

// An unknown channel, two channel settings or an invalid release config fail the build.
const identity = resolveBuildIdentity(process.env, (path) => readFileSync(path, 'utf8'));

function emitManifest(): Plugin {
    return {
        name: 'veles-emit-manifest',
        generateBundle() {
            this.emitFile({
                type: 'asset',
                fileName: 'manifest.json',
                source: JSON.stringify(buildExtensionManifest(), null, 2) + '\n',
            });
        },
    };
}

export default defineConfig({
    plugins: [emitManifest()],
    // A build-time constant, never a runtime lookup: a production build folds the
    // development guard and tree-shakes the whole debug/probe chunk.
    define: {
        __VELES_CHANNEL__: JSON.stringify(identity.channel),
    },
    test: {
        setupFiles: ['./test/setup.ts'],
        environment: 'node',
    },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        sourcemap: false,
        minify: false,
        rollupOptions: {
            preserveEntrySignatures: 'strict',
            input: {
                background: resolve(__dirname, 'src/background.ts'),
                connector: resolve(__dirname, 'connector.html'),
                offscreen: resolve(__dirname, 'offscreen.html'),
                options: resolve(__dirname, 'options.html'),
                popup: resolve(__dirname, 'popup.html'),
                // Only the browser checks import it, to store phones; no release holds it.
                ...(identity.channel === 'development'
                    ? { trust: resolve(__dirname, 'src/trust/repository.ts') }
                    : {}),
            },
            output: {
                entryFileNames: '[name].js',
                chunkFileNames: 'chunks/[name]-[hash].js',
                assetFileNames: 'assets/[name]-[hash][extname]',
            },
        },
    },
});
