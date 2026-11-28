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

  class LocalRepository {
    label = '浏览器离线库';
    revision = 0;
    db = null;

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
    revision = 0;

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

    async save(document) {
      let response;
      try {
        response = await fetch('/api/library', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ revision: this.revision, document }),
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
    sha = null;
    userLogin = '';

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

    async save(document) {
      const token = this.getToken();
      if (!token) {
        const err = Error('授权已过期，请重新登录 GitHub 后再保存。');
        err.needsAuth = true;
        throw err;
      }
      const body = {
        message: 'chore(wiki): update content via subspace editor',
        content: utf8ToBase64(JSON.stringify(document, null, 2)),
        branch: this.branch,
      };
      if (this.sha) body.sha = this.sha;

      let res;
      try {
        res = await fetch(`https://api.github.com/repos/${this.repo}/contents/${this.filePath}`, {
          method: 'PUT',
          headers: { ...this.headers(token), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      } catch {
        throw Error('无法连接 GitHub，修改尚未保存。请先导出 JSON 备份。');
      }
      const result = await safeJson(res);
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
        throw Error(result?.message || 'GitHub 保存失败（HTTP ' + res.status + '）。');
      }
      if (result?.content?.sha) {
        this.sha = result.content.sha;
      }
    }
  }

  scope.WikiRepositories = {
    create: () => {
      const mode = document.documentElement.dataset.storage;
      if (mode === 'http') return new HttpRepository();
      if (mode === 'github') return new GitHubRepository();
      return new LocalRepository();
    },
  };
})(globalThis);
