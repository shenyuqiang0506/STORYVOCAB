import {isIP, SocketAddress} from 'node:net';

export function normalizeIp(value) {
    if (typeof value !== 'string' || value.includes('%')) return null;
    const family = isIP(value);
    if (family === 4) return value;
    if (family !== 6) return null;
    const {address} = new SocketAddress({family: 'ipv6', address: value});
    return address.startsWith('::ffff:') && address.includes('.') ? address.slice(7) : address;
}

export function clientIp(req, origin) {
    // Caddy, or the private Compose proxy, overwrites this header at the edge.
    // Missing/invalid proxy data must not associate everyone with the proxy itself.
    const proxied = origin.protocol === 'https:' || process.env.TRUST_PROXY_IP === 'true';
    return normalizeIp(proxied ? req.get('X-Real-IP') : req.ip);
}
