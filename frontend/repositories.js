/* Storage adapters share load/save with optimistic revisions. No page selectors here. */
(function (scope) {
  function readLegacyLocalStorage() {
    try {
      const raw = localStorage.getItem('shiguang-wiki-v1');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async function safeJson(response) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  function utf8ToBase64(text) {
    const bytes = new TextEncoder().encode(text);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToUtf8(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  const SAFE_ASSET_PATH_RE = /^assets\/[0-9a-f]{64}\.(?:png|jpg|jpeg|webp|gif)$/;
  const SAFE_DATA_IMAGE_RE = /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-z0-9+/=\s]+)$/i;
  const MIME_TO_EXT = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
  };
  const EXT_TO_MIME = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
  };

  function normalizeAssetRef(src) {
    const trimmed = String(src || '')
      .trim()
      .replace(/^(?:\.\.\/|\.\/|\/)+/, '');
    return SAFE_ASSET_PATH_RE.test(trimmed) ? trimmed : '';
  }

  function parseDataImageUrl(dataUrl) {
    const match = SAFE_DATA_IMAGE_RE.exec(String(dataUrl || '').trim());
    if (!match) return null;
    const mime = match[1].toLowerCase();
    const ext = MIME_TO_EXT[mime];
    if (!ext) return null;
    const base64 = match[2].replace(/\s+/g, '');
    if (!base64) return null;
    let binary;
    try {
      binary = atob(base64);
    } catch {
      return null;
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { mime, ext, base64, bytes };
  }

  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  function sha256Pure(bytes) {
    const bitLen = bytes.length * 8;
    const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);

    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));

    for (let i = 0; i < paddedLen; i += 64) {
      for (let t = 0; t < 16; t++) w[t] = view.getUint32(i + t * 4, false);
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
      }
      let a = h0;
      let b = h1;
      let c = h2;
      let d = h3;
      let e = h4;
      let f = h5;
      let g = h6;
      let h = h7;
      for (let t = 0; t < 64; t++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g;
        g = f;
        f = e;
        e = (d + temp1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0;
      h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0;
      h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0;
      h5 = (h5 + f) >>> 0;
      h6 = (h6 + g) >>> 0;
      h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(n => n.toString(16).padStart(8, '0')).join('');
  }

  async function sha256Hex(bytes) {
    if (globalThis.crypto?.subtle?.digest) {
      try {
        const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      } catch {
        // Fallback for non-secure contexts.
      }
    }
    return sha256Pure(bytes);
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || Error('图片读取失败。'));
      reader.readAsDataURL(blob);
    });
  }

  function collectDocumentAssetRefs(documentData) {
    const refs = new Set();
    const parser = typeof DOMParser === 'function' ? new DOMParser() : null;
    for (const world of documentData?.worlds || []) {
      for (const entry of world.entries || []) {
        const infoImg = normalizeAssetRef(entry?.info?.image);
        if (infoImg) refs.add(infoImg);
        const html = entry?.html;
        if (!html || !html.includes('assets/')) continue;
        if (parser) {
          const doc = parser.parseFromString(html, 'text/html');
          for (const img of doc.body.querySelectorAll('img')) {
            const ref = normalizeAssetRef(img.getAttribute('data-asset') || img.getAttribute('src'));
            if (ref) refs.add(ref);
          }
        } else {
          for (const m of html.matchAll(/assets\/[0-9a-f]{64}\.(?:png|jpg|jpeg|webp|gif)/g)) {
            refs.add(m[0]);
          }
        }
      }
    }
    return refs;
  }

  async function rewriteDocumentInlineImages(documentData, externalizer) {
    const cloned = structuredClone(documentData);
    const cache = new Map();
    const convert = async dataUrl => {
      if (cache.has(dataUrl)) return cache.get(dataUrl);
      const ref = await externalizer(dataUrl);
      cache.set(dataUrl, ref);
      return ref;
    };
    const parser = typeof DOMParser === 'function' ? new DOMParser() : null;
    for (const world of cloned.worlds || []) {
      for (const entry of world.entries || []) {
        if (entry?.info && typeof entry.info.image === 'string' && SAFE_DATA_IMAGE_RE.test(entry.info.image.trim())) {
          entry.info.image = await convert(entry.info.image.trim());
        }
        if (typeof entry?.html === 'string' && (entry.html.includes('data:image/') || entry.html.includes('data-asset'))) {
          if (parser) {
            const doc = parser.parseFromString(entry.html, 'text/html');
            let changed = false;
            for (const img of doc.body.querySelectorAll('img')) {
              const dataAsset = normalizeAssetRef(img.getAttribute('data-asset'));
              if (dataAsset) {
                img.setAttribute('src', dataAsset);
                img.removeAttribute('data-asset');
                changed = true;
                continue;
              }
              const src = (img.getAttribute('src') || '').trim();
              if (SAFE_DATA_IMAGE_RE.test(src)) {
                img.setAttribute('src', await convert(src));
                changed = true;
              } else {
                const norm = normalizeAssetRef(src);
                if (norm && norm !== src) {
                  img.setAttribute('src', norm);
                  changed = true;
                }
              }
            }
            if (changed) entry.html = doc.body.innerHTML;
          }
        }
      }
    }
    return cloned;
  }

  class LocalRepository {
    label = '浏览器离线库';
    supportsExternalAssets = false;
    revision = 0;
    db = null;

    async prepareAssetFromDataUrl(dataUrl) {
      return dataUrl;
    }

    resolveAssetDisplayUrl(ref) {
      return ref;
    }

    async loadAssetDataUrl(ref) {
      return ref;
    }

    async open() {
      if (this.db) return this.db;
      if (typeof indexedDB === 'undefined') {
        throw Error('当前浏览器环境不支持 IndexedDB 本地存储。');
      }
      this.db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('shiguang-wiki-v1', 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains('library')) {
            request.result.createObjectStore('library');
          }
        };
        request.onsuccess = () => {
          const database = request.result;
          database.onversionchange = () => {
            database.close();
            if (this.db === database) this.db = null;
          };
          database.onclose = () => {
            if (this.db === database) this.db = null;
          };
          resolve(database);
        };
        request.onerror = () => reject(request.error || Error('无法打开浏览器本地数据库。'));
        request.onblocked = () => reject(Error('请关闭其他旧版本页面后重试。'));
      });
      return this.db;
    }

    async load() {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const request = db.transaction('library', 'readonly').objectStore('library').get('current');
        request.onsuccess = () => {
          const saved = request.result || readLegacyLocalStorage();
          this.revision = saved?.revision || 0;
          resolve(saved?.document || saved || null);
        };
        request.onerror = () => reject(request.error || Error('本地数据库读取失败。'));
      });
    }

    async save(document) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        let tx;
        try {
          tx = db.transaction('library', 'readwrite');
        } catch {
          this.db = null;
          reject(Error('本地数据库连接已中断，请重试保存或导出备份。'));
          return;
        }
        const store = tx.objectStore('library');
        const request = store.get('current');
        let conflict = false;
        request.onsuccess = () => {
          const current = request.result;
          const revision = current?.revision || 0;
          if (revision !== this.revision) {
            conflict = true;
            tx.abort();
            return;
          }
          if (current?.version === 1) store.put(current, 'before-v2-migration');
          store.put({ revision: revision + 1, document }, 'current');
        };
        tx.oncomplete = () => {
          this.revision++;
          resolve();
        };
        tx.onabort = () => {
          const isQuota = tx.error?.name === 'QuotaExceededError';
          const message = conflict
            ? '另一个页面已修改内容。请先导出当前备份，再重新加载最新内容。'
            : isQuota
              ? '浏览器存储空间不足，请精简图片体积或导出 JSON 备份。'
              : '本地保存失败，请导出备份。';
          const error = Error(message);
          error.conflict = conflict;
          reject(error);
        };
        tx.onerror = () => {};
      });
    }
  }

  class HttpRepository {
    label = 'SQLite 数据库';
    supportsExternalAssets = true;
    revision = 0;
    assetCache = new Map();

    async prepareAssetFromDataUrl(dataUrl) {
      const clean = String(dataUrl || '').trim();
      let response;
      try {
        response = await fetch('/api/assets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl: clean }),
        });
      } catch {
        throw Error('无法连接本地服务上传图片。');
      }
      const result = await safeJson(response);
      if (!response.ok || !result?.path) {
        throw Error(result?.error || '图片资产保存失败（HTTP ' + response.status + '）。');
      }
      this.assetCache.set(result.path, clean);
      return result.path;
    }

    resolveAssetDisplayUrl(ref) {
      const norm = normalizeAssetRef(ref);
      if (!norm) return ref;
      return this.assetCache.get(norm) || '/' + norm;
    }

    async loadAssetDataUrl(ref) {
      const norm = normalizeAssetRef(ref);
      if (!norm) return ref;
      if (this.assetCache.has(norm)) return this.assetCache.get(norm);
      const response = await fetch('/' + norm, { cache: 'force-cache' });
      if (!response.ok) throw Error('无法读取本地图片资产：' + norm);
      const dataUrl = await blobToDataUrl(await response.blob());
      this.assetCache.set(norm, dataUrl);
      return dataUrl;
    }

    async load() {
      let response;
      try {
        response = await fetch('/api/library', { cache: 'no-store' });
      } catch {
        throw Error('无法连接本地服务，请确认“启动亚空间电波塔”正在运行。');
      }
      const result = await safeJson(response);
      if (!response.ok || !result) {
        throw Error(result?.error || '数据库读取失败。');
      }
      this.revision = result.revision;
      return result.document;
    }

    async save(documentData) {
      const prepared = await rewriteDocumentInlineImages(documentData, url => this.prepareAssetFromDataUrl(url));
      let response;
      try {
        response = await fetch('/api/library', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ revision: this.revision, document: prepared }),
        });
      } catch {
        throw Error('无法连接本地服务，更改尚未写入数据库。请先导出备份或重启服务。');
      }
      const result = await safeJson(response);
      if (!response.ok) {
        const error = Error(result?.error || '数据库保存失败（HTTP ' + response.status + '）。');
        error.conflict = response.status === 409;
        throw error;
      }
      if (typeof result?.revision === 'number') {
        this.revision = result.revision;
      }
    }
  }

  class GitHubRepository {
    label = 'GitHub 仓库';
    requiresAuth = true;
    supportsExternalAssets = true;
    sha = null;
    userLogin = '';
    lastCommitSha = '';
    assetCache = new Map();
    pendingAssets = new Map();
    uploadedAssets = new Set();

    constructor() {
      this.repo = this.detectRepo();
      this.branch = document.querySelector('meta[name="ww-github-branch"]')?.content || 'main';
      this.filePath = document.querySelector('meta[name="ww-github-path"]')?.content || 'content/library.json';
      this.clientId = (document.querySelector('meta[name="ww-github-client-id"]')?.content || '').trim();
      this.oauthExchangeUrl = (document.querySelector('meta[name="ww-github-oauth-url"]')?.content || '').trim();
      this.storageKey = 'ww-gh-token:' + (this.repo || 'default');
      this.stateKey = 'ww-gh-oauth-state:' + (this.repo || 'default');
      this.rememberKey = 'ww-gh-oauth-remember:' + (this.repo || 'default');
    }

    contentDirPrefix() {
      const idx = this.filePath.lastIndexOf('/');
      return idx === -1 ? '' : this.filePath.slice(0, idx + 1);
    }

    async prepareAssetFromDataUrl(dataUrl) {
      const parsed = parseDataImageUrl(dataUrl);
      if (!parsed) throw Error('图片格式无效，仅支持 PNG、JPEG、WebP 或 GIF。');
      const digest = await sha256Hex(parsed.bytes);
      const assetPath = `assets/${digest}.${parsed.ext}`;
      const cleanUrl = String(dataUrl || '').trim();
      this.assetCache.set(assetPath, cleanUrl);
      if (!this.uploadedAssets.has(assetPath)) {
        this.pendingAssets.set(assetPath, { base64: parsed.base64, mime: parsed.mime, dataUrl: cleanUrl });
      }
      return assetPath;
    }

    resolveAssetDisplayUrl(ref) {
      const norm = normalizeAssetRef(ref);
      if (!norm) return ref;
      return this.assetCache.get(norm) || '../' + norm;
    }

    async loadAssetDataUrl(ref) {
      const norm = normalizeAssetRef(ref);
      if (!norm) return ref;
      if (this.assetCache.has(norm)) return this.assetCache.get(norm);
      try {
        const localRes = await fetch('../' + norm, { cache: 'force-cache' });
        if (localRes.ok) {
          const dataUrl = await blobToDataUrl(await localRes.blob());
          this.assetCache.set(norm, dataUrl);
          return dataUrl;
        }
      } catch {
        // Fall through to GitHub Contents API (covers newly pushed or draft-only assets).
      }
      const token = this.getToken();
      if (!token || !this.repo) throw Error('无法读取远端图片资产：' + norm);
      const repoPath = this.contentDirPrefix() + norm;
      const res = await fetch(
        `https://api.github.com/repos/${this.repo}/contents/${repoPath}?ref=${encodeURIComponent(this.branch)}`,
        { headers: this.headers(token), cache: 'no-store' }
      );
      const data = await safeJson(res);
      if (!res.ok || !data) throw Error('无法读取仓库图片资产：' + norm);
      let b64 = data.content || '';
      if (!b64 && data.sha) {
        const blobRes = await fetch(
          `https://api.github.com/repos/${this.repo}/git/blobs/${data.sha}`,
          { headers: this.headers(token), cache: 'no-store' }
        );
        const blobData = await safeJson(blobRes);
        if (!blobRes.ok || !blobData?.content) throw Error('无法读取大体积图片资产：' + norm);
        b64 = blobData.content;
      }
      const ext = norm.split('.').pop().toLowerCase();
      const mime = EXT_TO_MIME[ext] || 'image/png';
      const dataUrl = `data:${mime};base64,${String(b64).replace(/\s+/g, '')}`;
      this.assetCache.set(norm, dataUrl);
      this.uploadedAssets.add(norm);
      return dataUrl;
    }

    isOAuthConfigured() {
      return Boolean(this.clientId && /^https:\/\//i.test(this.oauthExchangeUrl));
    }

    callbackUrl() {
      return location.origin + location.pathname;
    }

    startOAuthLogin(remember = false) {
      if (!this.isOAuthConfigured()) {
        throw Error('尚未配置 OAuth App（请在仓库 Variables 设置 OAUTH_CLIENT_ID 与 OAUTH_EXCHANGE_URL）。');
      }
      const bytes = new Uint8Array(24);
      crypto.getRandomValues(bytes);
      const state = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem(this.stateKey, state);
      sessionStorage.setItem(this.rememberKey, remember ? '1' : '0');
      const params = new URLSearchParams({
        client_id: this.clientId,
        redirect_uri: this.callbackUrl(),
        scope: 'repo',
        state,
      });
      location.assign('https://github.com/login/oauth/authorize?' + params.toString());
    }

    async completeOAuthCallback() {
      const url = new URL(location.href);
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const oauthError = url.searchParams.get('error');
      if (!code && !oauthError) return false;

      // Immediately scrub sensitive OAuth params from URL bar and history.
      url.searchParams.delete('code');
      url.searchParams.delete('state');
      url.searchParams.delete('error');
      url.searchParams.delete('error_description');
      history.replaceState(null, '', url.pathname + url.search + url.hash);

      if (oauthError) {
        const err = Error(oauthError === 'access_denied' ? '已取消 GitHub 授权登录。' : 'GitHub 授权失败：' + oauthError);
        err.needsAuth = true;
        throw err;
      }

      const expectedState = sessionStorage.getItem(this.stateKey);
      const remember = sessionStorage.getItem(this.rememberKey) === '1';
      sessionStorage.removeItem(this.stateKey);
      sessionStorage.removeItem(this.rememberKey);

      if (!expectedState || state !== expectedState) {
        const err = Error('授权状态校验失败（可能已超时或跨标签页），请重新点击 GitHub 登录。');
        err.needsAuth = true;
        throw err;
      }
      if (!this.isOAuthConfigured()) {
        const err = Error('未配置 OAuth 换取接口。');
        err.needsAuth = true;
        throw err;
      }

      let res;
      try {
        res = await fetch(this.oauthExchangeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, redirect_uri: this.callbackUrl() }),
        });
      } catch {
        const err = Error('无法连接 OAuth 授权服务，请稍后重试。');
        err.needsAuth = true;
        throw err;
      }
      const data = await safeJson(res);
      if (!res.ok || !data?.access_token) {
        const err = Error(data?.error || 'GitHub 授权验证失败，请重试。');
        err.needsAuth = true;
        throw err;
      }
      await this.verifyToken(data.access_token, remember);
      return true;
    }

    detectRepo() {
      const meta = document.querySelector('meta[name="ww-github-repo"]')?.content?.trim();
      if (meta && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(meta)) return meta;
      const host = location.hostname;
      if (host.endsWith('.github.io')) {
        const owner = host.slice(0, -'.github.io'.length);
        const seg = location.pathname.split('/').filter(Boolean)[0];
        if (owner && seg && seg !== 'editor') return owner + '/' + seg;
      }
      return '';
    }

    getToken() {
      try {
        return sessionStorage.getItem(this.storageKey) || localStorage.getItem(this.storageKey) || '';
      } catch {
        return '';
      }
    }

    setToken(token, remember = false) {
      try {
        sessionStorage.removeItem(this.storageKey);
        localStorage.removeItem(this.storageKey);
        if (token) {
          (remember ? localStorage : sessionStorage).setItem(this.storageKey, token);
        }
      } catch {
        // Ignore storage restrictions.
      }
    }

    logout() {
      this.setToken('', false);
      this.userLogin = '';
      this.sha = null;
      this.lastCommitSha = '';
      this.pendingAssets.clear();
      this.uploadedAssets.clear();
    }

    headers(token = this.getToken()) {
      return {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'X-GitHub-Api-Version': '2022-11-28',
      };
    }

    async verifyToken(token, remember = false) {
      if (!this.repo) throw Error('未配置目标 GitHub 仓库。');
      const clean = String(token || '').trim();
      if (!clean) throw Error('请输入 GitHub 访问令牌。');
      let userRes;
      let repoRes;
      try {
        [userRes, repoRes] = await Promise.all([
          fetch('https://api.github.com/user', { headers: this.headers(clean), cache: 'no-store' }),
          fetch(`https://api.github.com/repos/${this.repo}`, { headers: this.headers(clean), cache: 'no-store' }),
        ]);
      } catch {
        throw Error('无法连接 GitHub API，请检查网络连接。');
      }
      const userData = await safeJson(userRes);
      if (!userRes.ok || !userData?.login) {
        throw Error('令牌无效或已过期，请重新生成。');
      }
      const repoData = await safeJson(repoRes);
      if (!repoRes.ok || !repoData) {
        throw Error(`无法访问仓库 ${this.repo}，请确认令牌已授权该仓库。`);
      }
      if (!repoData.permissions?.push) {
        throw Error(`账号 @${userData.login} 没有 ${this.repo} 的写入权限，仅授权协作者可编辑。`);
      }
      this.userLogin = userData.login;
      this.setToken(clean, remember);
      return userData.login;
    }

    async load() {
      const token = this.getToken();
      if (!token) {
        const err = Error('需要授权 GitHub 账号后才能进入在线编辑端。');
        err.needsAuth = true;
        throw err;
      }
      if (!this.userLogin) {
        try {
          await this.verifyToken(token, !!localStorage.getItem(this.storageKey));
        } catch (error) {
          this.logout();
          error.needsAuth = true;
          throw error;
        }
      }
      let res;
      try {
        res = await fetch(
          `https://api.github.com/repos/${this.repo}/contents/${this.filePath}?ref=${encodeURIComponent(this.branch)}`,
          { headers: this.headers(token), cache: 'no-store' }
        );
      } catch {
        throw Error('无法连接 GitHub 读取百科数据。');
      }
      if (res.status === 404) {
        this.sha = null;
        return null;
      }
      if (res.status === 401 || res.status === 403) {
        this.logout();
        const err = Error('GitHub 授权已失效或权限不足，请重新登录。');
        err.needsAuth = true;
        throw err;
      }
      const data = await safeJson(res);
      if (!res.ok || !data) throw Error(data?.message || '读取 GitHub 数据失败。');
      this.sha = data.sha;
      let rawText = '';
      if (data.content) {
        rawText = base64ToUtf8(data.content);
      } else if (data.sha) {
        // GitHub Contents API omits inline content for files > 1MB; fall back to Git Blobs API.
        const blobRes = await fetch(
          `https://api.github.com/repos/${this.repo}/git/blobs/${data.sha}`,
          { headers: this.headers(token), cache: 'no-store' }
        );
        const blobData = await safeJson(blobRes);
        if (!blobRes.ok || !blobData?.content) throw Error('读取大体积百科快照失败。');
        rawText = base64ToUtf8(blobData.content);
      }
      return rawText ? JSON.parse(rawText) : null;
    }

    async ghJson(url, options = {}) {
      let res;
      try {
        res = await fetch(url, {
          ...options,
          headers: { ...this.headers(this.getToken()), ...(options.headers || {}) },
          cache: 'no-store',
        });
      } catch {
        throw Error('无法连接 GitHub，修改尚未保存。请先导出 JSON 备份。');
      }
      const data = await safeJson(res);
      if (res.status === 401 || res.status === 403) {
        const err = Error('GitHub 写入权限不足或令牌已失效，请重新授权。');
        err.needsAuth = true;
        throw err;
      }
      if (res.status === 409 || res.status === 422) {
        const err = Error('远端仓库已被其他提交更新。请先导出当前备份，再重新加载最新内容。');
        err.conflict = true;
        throw err;
      }
      if (!res.ok) {
        throw Error(data?.message || 'GitHub 操作失败（HTTP ' + res.status + '）。');
      }
      return data;
    }

    async saveWithTree(prepared, newAssetPaths, jsonBase64) {
      const refData = await this.ghJson(
        `https://api.github.com/repos/${this.repo}/git/ref/heads/${encodeURIComponent(this.branch)}`
      );
      const headCommitSha = refData?.object?.sha;
      if (!headCommitSha) throw Error('无法读取远端分支最新提交。');

      const commitData = await this.ghJson(
        `https://api.github.com/repos/${this.repo}/git/commits/${headCommitSha}`
      );
      const baseTreeSha = commitData?.tree?.sha;
      if (!baseTreeSha) throw Error('无法读取远端仓库树结构。');

      if (this.sha) {
        const curRes = await fetch(
          `https://api.github.com/repos/${this.repo}/contents/${this.filePath}?ref=${encodeURIComponent(headCommitSha)}`,
          { headers: this.headers(this.getToken()), cache: 'no-store' }
        );
        if (curRes.ok) {
          const curData = await safeJson(curRes);
          if (curData?.sha && curData.sha !== this.sha) {
            const err = Error('远端仓库已被其他提交更新。请先导出当前备份，再重新加载最新内容。');
            err.conflict = true;
            throw err;
          }
        }
      }

      const contentDir = this.contentDirPrefix();
      const assetBlobs = await Promise.all(
        newAssetPaths.map(async assetPath => {
          const asset = this.pendingAssets.get(assetPath);
          const blob = await this.ghJson(`https://api.github.com/repos/${this.repo}/git/blobs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: asset.base64, encoding: 'base64' }),
          });
          return { path: contentDir + assetPath, mode: '100644', type: 'blob', sha: blob.sha };
        })
      );

      const libBlob = await this.ghJson(`https://api.github.com/repos/${this.repo}/git/blobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: jsonBase64, encoding: 'base64' }),
      });

      const treeData = await this.ghJson(`https://api.github.com/repos/${this.repo}/git/trees`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base_tree: baseTreeSha,
          tree: [...assetBlobs, { path: this.filePath, mode: '100644', type: 'blob', sha: libBlob.sha }],
        }),
      });

      const newCommit = await this.ghJson(`https://api.github.com/repos/${this.repo}/git/commits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'chore(wiki): update content and image assets via subspace editor',
          tree: treeData.sha,
          parents: [headCommitSha],
        }),
      });

      await this.ghJson(
        `https://api.github.com/repos/${this.repo}/git/refs/heads/${encodeURIComponent(this.branch)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sha: newCommit.sha, force: false }),
        }
      );

      this.sha = libBlob.sha;
      this.lastCommitSha = newCommit.sha;
      for (const assetPath of newAssetPaths) {
        this.uploadedAssets.add(assetPath);
        this.pendingAssets.delete(assetPath);
      }
      return { commitSha: newCommit.sha };
    }

    async save(documentData) {
      const token = this.getToken();
      if (!token) {
        const err = Error('授权已过期，请重新登录 GitHub 后再保存。');
        err.needsAuth = true;
        throw err;
      }
      const prepared = await rewriteDocumentInlineImages(documentData, url => this.prepareAssetFromDataUrl(url));
      const referenced = collectDocumentAssetRefs(prepared);
      const newAssetPaths = [...referenced].filter(
        p => this.pendingAssets.has(p) && !this.uploadedAssets.has(p)
      );
      const jsonBase64 = utf8ToBase64(JSON.stringify(prepared, null, 2));

      if (newAssetPaths.length > 0) {
        return await this.saveWithTree(prepared, newAssetPaths, jsonBase64);
      }

      const body = {
        message: 'chore(wiki): update content via subspace editor',
        content: jsonBase64,
        branch: this.branch,
      };
      if (this.sha) body.sha = this.sha;

      const result = await this.ghJson(`https://api.github.com/repos/${this.repo}/contents/${this.filePath}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (result?.content?.sha) {
        this.sha = result.content.sha;
      }
      this.lastCommitSha = result?.commit?.sha || '';
      return { commitSha: this.lastCommitSha };
    }

    async getDeployRunStatus(commitSha = this.lastCommitSha) {
      if (!this.repo) return { unavailable: true };
      const url = `https://api.github.com/repos/${this.repo}/actions/runs?branch=${encodeURIComponent(this.branch)}&per_page=8`;
      let res;
      try {
        const token = this.getToken();
        res = await fetch(url, {
          headers: token ? this.headers(token) : { Accept: 'application/vnd.github+json' },
          cache: 'no-store',
        });
        if (res.status === 403 && token) {
          // Public repos allow unauthenticated Actions status reads when PAT lacks Actions permission.
          res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
        }
      } catch {
        return { found: false };
      }
      if (!res.ok) return { unavailable: true };
      const data = await safeJson(res);
      const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
      const match =
        (commitSha && runs.find(r => r.head_sha === commitSha)) ||
        runs.find(r => String(r.name || '').includes('Deploy Subspace Wiki')) ||
        null;
      if (!match) return { found: false };
      return {
        found: true,
        id: match.id,
        status: match.status,
        conclusion: match.conclusion,
        htmlUrl: match.html_url || '',
      };
    }
  }

  scope.WikiRepositories = {
    create: () => {
      const mode = document.documentElement.dataset.storage;
      if (mode === 'http') return new HttpRepository();
      if (mode === 'github') return new GitHubRepository();
      return new LocalRepository();
    },
    assetHelpers: {
      SAFE_ASSET_PATH_RE,
      SAFE_DATA_IMAGE_RE,
      normalizeAssetRef,
      sha256Hex,
      collectDocumentAssetRefs,
      rewriteDocumentInlineImages,
    },
  };
})(globalThis);
