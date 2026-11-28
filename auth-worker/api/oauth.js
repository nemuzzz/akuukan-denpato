/**
 * Vercel Serverless Function equivalent of worker.js (deploy `auth-worker/` on Vercel).
 * Env vars: GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, ALLOWED_ORIGIN, ALLOWED_REPO, ALLOWED_REDIRECT_PREFIX
 */
export default async function handler(req, res) {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || 'https://nemuzzz.github.io';
  const allowedRepo = process.env.ALLOWED_REPO || 'nemuzzz/akuukan-denpato';
  const allowedRedirect = process.env.ALLOWED_REDIRECT_PREFIX || `${allowedOrigin}/akuukan-denpato/editor`;
  const origin = req.headers.origin || '';

  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');
  if (origin === allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }

  if (req.method === 'OPTIONS') {
    return res.status(origin === allowedOrigin ? 204 : 403).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (origin !== allowedOrigin) {
    return res.status(403).json({ error: 'Origin not allowed.' });
  }
  const clientId = (process.env.GITHUB_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GITHUB_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    return res.status(500).json({ error: 'OAuth service is not configured.' });
  }

  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const redirectUri = typeof req.body?.redirect_uri === 'string' ? req.body.redirect_uri.trim() : '';
  if (!code || code.length > 200) {
    return res.status(400).json({ error: 'Missing authorization code.' });
  }
  if (redirectUri && !redirectUri.startsWith(allowedRedirect)) {
    return res.status(400).json({ error: 'Invalid redirect_uri.' });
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
    return res.status(401).json({
      error: detail ? `GitHub 授权失败：${detail}` : 'GitHub 授权码无效或已过期，请重新登录。',
    });
  }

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
    return res.status(403).json({
      error: `当前 GitHub 账号没有仓库 ${allowedRepo} 的写入权限，仅授权协作者可编辑。`,
    });
  }

  return res.status(200).json({
    access_token: tokenData.access_token,
    token_type: tokenData.token_type || 'bearer',
    scope: tokenData.scope || '',
  });
}
