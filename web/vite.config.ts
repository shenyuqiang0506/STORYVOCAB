import {fileURLToPath} from 'node:url';
import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const workspace = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
    root,
    plugins: [react()],
    server: {
        host: '0.0.0.0',
        port: 5173,
        strictPort: true,
        fs: {
            allow: [workspace],
            deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/api/**'],
        },
        proxy: {
            '/api': {
                target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3000',
                changeOrigin: false,
                configure(proxy) {
                    proxy.on('proxyReq', (outgoing, request) => {
                        outgoing.setHeader('X-Real-IP', request.socket.remoteAddress ?? '');
                    });
                },
            },
        },
    },
});
