import * as oidc from 'openid-client';
import {HttpError} from './errors.mjs';

const issuer = 'https://accounts.maimemo.com/oidc';
let configuration;

export const oidcEnabled = () => Boolean(process.env.MAIMEMO_OIDC_CLIENT_ID);

async function discover() {
    const {MAIMEMO_OIDC_CLIENT_ID: id, MAIMEMO_OIDC_CLIENT_SECRET: secret} = process.env;
    const method = process.env.MAIMEMO_OIDC_TOKEN_AUTH_METHOD || (secret ? 'client_secret_basic' : 'none');
    const authentication = method === 'none' ? oidc.None() : method === 'client_secret_basic' && secret ? oidc.ClientSecretBasic(secret) :
        method === 'client_secret_post' && secret ? oidc.ClientSecretPost(secret) : null;
    if (!authentication) throw new HttpError(503, 'oidc_configuration', '墨墨 OIDC 客户端认证配置无效。');
    const config = await oidc.discovery(new URL(issuer), id, undefined, authentication);
    oidc.enableNonRepudiationChecks(config);
    return config;
}

function provider() {
    configuration ??= discover().catch(error => {
        configuration = undefined;
        throw error;
    });
    return configuration;
}

export async function beginOidc(origin, state) {
    const config = await provider();
    const nonce = oidc.randomNonce();
    const verifier = oidc.randomPKCECodeVerifier();
    const scopes = new Set(['openid', 'profile', ...(process.env.MAIMEMO_OIDC_SCOPE || 'open.memo.study').trim().split(/\s+/)]);
    const redirect = oidc.buildAuthorizationUrl(config, {
        redirect_uri: new URL('/api/auth/maimemo/callback', origin).href,
        response_type: 'code', scope: [...scopes].join(' '), state, nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
    });
    return {redirect: redirect.href, nonce, verifier};
}

export async function finishOidc(callback, state, transaction) {
    const result = await oidc.authorizationCodeGrant(await provider(), callback, {
        expectedState: state,
        expectedNonce: transaction.nonce,
        pkceCodeVerifier: transaction.verifier,
        idTokenExpected: true,
    });
    const claims = result.claims();
    if (!claims?.sub || claims.iss !== issuer || !result.access_token) {
        throw new HttpError(502, 'oidc_identity', '墨墨授权结果缺少账号标识或访问凭证。');
    }
    return {
        issuer: claims.iss, sub: claims.sub, token: result.access_token, scope: result.scope,
        expires_at: typeof result.expires_in === 'number' ? new Date(Date.now() + result.expires_in * 1000) : null
    };
}
