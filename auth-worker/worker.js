/**
 * Stateless GitHub OAuth code-exchange proxy for Subspace Wiki (Cloudflare Worker).
 *
 * Required secrets/vars:
 *   GITHUB_CLIENT_ID      - GitHub OAuth App Client ID
 *   GITHUB_CLIENT_SECRET  - GitHub OAuth App Client Secret (wrangler secret put)
 *   ALLOWED_ORIGIN        - e.g. https://nemuzzz.github.io
 *   ALLOWED_REPO          - e.g. nemuzzz/akuukan-denpato
 *   ALLOWED_REDIRECT_PREFIX - e.g. https://nemuzzz.github.io/akuukan-denpato/editor
 */

function corsHeaders(origin, allowedOrigin) {
  const matched = origin && origin === allowedOrigin ? origin : allowedOrigin;
  return {
    'Access-Control-Allow-Origin': matched,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
  };
}

function jsonResponse(status, body, origin, allowedOrigin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin, allowedOrigin),
    },
  });
}

export default {
  async fetch(request, env) {
    const allowedOrigin = env.ALLOWED_ORIGIN || 'https://nemuzzz.github.io';
    const allowedRepo = env.ALLOWED_REPO || 'nemuzzz/akuukan-denpato';
    const allowedRedirect = env.ALLOWED_REDIRECT_PREFIX || `${allowedOrigin}/akuukan-denpato/editor`;
    const origin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      if (origin !== allowedOrigin) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, { status: 204, headers: corsHeaders(origin, allowedOrigin) });
    }

    if (request.method !== 'POST') {
      return jsonResponse(405, { error: 'Method not allowed.' }, origin, allowedOrigin);
    }

    if (origin !== allowedOrigin) {
      return jsonResponse(403, { error: 'Origin not allowed.' }, origin, allowedOrigin);
    }

    const clientId = (env.GITHUB_CLIENT_ID || '').trim();
    const clientSecret = (env.GITHUB_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
      return jsonResponse(500, { error: 'OAuth service is not configured.' }, origin, allowedOrigin);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse(400, { error: 'Invalid JSON body.' }, origin, allowedOrigin);
    }

    const code = typeof payload?.code === 'string' ? payload.code.trim() : '';
    const redirectUri = typeof payload?.redirect_uri === 'string' ? payload.redirect_uri.trim() : '';
    if (!code || code.length > 200) {
      return jsonResponse(400, { error: 'Missing authorization code.' }, origin, allowedOrigin);
    }
    if (redirectUri && !redirectUri.startsWith(allowedRedirect)) {
      return jsonResponse(400, { error: 'Invalid redirect_uri.' }, origin, allowedOrigin);
    }

    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'akuukan-denpato-oauth-proxy',
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        ...(redirectUri ? { redirect_uri: redirectUri } : {}),
      }),
    });

    const tokenData = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !tokenData?.access_token) {
      const detail = tokenData?.error_description || tokenData?.error || '';
      return jsonResponse(
        401,
        { error: detail ? `GitHub 授权失败：${detail}` : 'GitHub 授权码无效或已过期，请重新登录。' },
        origin,
        allowedOrigin
      );
    }

    // Server-side collaborator push-permission check (defense in depth)
    const repoRes = await fetch(`https://api.github.com/repos/${allowedRepo}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${tokenData.access_token}`,
        'User-Agent': 'akuukan-denpato-oauth-proxy',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    const repoData = await repoRes.json().catch(() => null);
    if (!repoRes.ok || !repoData?.permissions?.push) {
      return jsonResponse(
        403,
        { error: `当前 GitHub 账号没有仓库 ${allowedRepo} 的写入权限，仅授权协作者可编辑。` },
        origin,
        allowedOrigin
      );
    }

    return jsonResponse(
      200,
      {
        access_token: tokenData.access_token,
        token_type: tokenData.token_type || 'bearer',
        scope: tokenData.scope || '',
      },
      origin,
      allowedOrigin
    );
  },
};
