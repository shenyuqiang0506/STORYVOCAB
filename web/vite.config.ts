import {fileURLToPath} from 'node:url';
import react from '@vitejs/plugin-react';
import {defineConfig, type PreviewServer, type ViteDevServer} from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const workspace = fileURLToPath(new URL('..', import.meta.url));

function adminPage(server: ViteDevServer | PreviewServer) {
    server.middlewares.use((req, res, next) => {
        if (req.url && /^\/admin(?:\/|\.html)?(?:\?|$)/.test(req.url)) {
            req.url = req.url.replace(/^\/admin(?:\/|\.html)?/, '/admin.html');
            res.setHeader('Cache-Control', 'no-store');
        }
        next();
    });
}

export default defineConfig({
    root,
    plugins: [react(), {name: 'admin-page', configureServer: adminPage, configurePreviewServer: adminPage}],
    build: {
        rollupOptions: {input: {index: root + 'index.html', admin: root + 'admin.html'}},
    },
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
