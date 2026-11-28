const repository = WikiRepositories.create();
let storageReady = false;
let saveTimer = 0;
let writeChain = Promise.resolve();
let dirty = false;
let changeNumber = 0;
let conflicted = false;

const storageLabel = $('.ww-storage-status');
const conflictBanner = $('.ww-conflict-banner');
const conflictText = $('.ww-conflict-text');
const authDialog = $('.ww-auth-dialog');
const isGitHubMode = !!repository.requiresAuth;

function storageStatus(text, state = 'ok') {
  storageLabel.textContent = text;
  storageLabel.dataset.state = state;
  storageLabel.toggleAttribute('data-error', state === 'error');
}

function showConflictBanner(message, isConflict = false) {
  if (!conflictBanner) return;
  conflictText.textContent = message;
  conflictBanner.hidden = false;
  conflictBanner.dataset.conflict = isConflict ? 'true' : 'false';
}

function hideConflictBanner() {
  if (conflictBanner) conflictBanner.hidden = true;
}

function openAuthDialog(message = '') {
  if (!authDialog) return;
  const repoLabel = repository.repo || '当前仓库';
  const oauthReady = typeof repository.isOAuthConfigured === 'function' && repository.isOAuthConfigured();
  $('.ww-auth-repo-hint').textContent = `目标仓库：${repoLabel}（仅拥有 Write/Push 权限的授权账号可编辑）`;
  $('.ww-auth-error').textContent = message;
  const oauthBtn = $('.ww-auth-oauth-btn');
  oauthBtn.disabled = !oauthReady;
  oauthBtn.textContent = oauthReady ? '使用 GitHub 账号原生登录' : 'GitHub 原生 OAuth（待配置代理）';
  $('.ww-auth-setup-note').hidden = oauthReady;
  $('.ww-auth-fallback').hidden = oauthReady;
  $('#ww-auth-token').value = '';
  $('.ww-auth-submit').disabled = false;
  if (!authDialog.open) authDialog.showModal();
  (oauthReady ? oauthBtn : $('#ww-auth-token')).focus();
}

function syncGitHubHeader() {
  if (!isGitHubMode) return;
  const authed = !!repository.userLogin;
  $('.ww-gh-publish').hidden = !authed;
  $('.ww-gh-reader-link').hidden = false;
  $('.ww-gh-logout').hidden = !authed;
  if (authed) {
    $('.ww-demo').textContent = `已授权 @${repository.userLogin} · ${repository.repo}`;
    $('.ww-avatar').textContent = repository.userLogin.slice(0, 1).toUpperCase();
    $('.ww-avatar').setAttribute('title', '已授权账号 @' + repository.userLogin);
  }
}

if (authDialog) {
  authDialog.addEventListener('cancel', e => {
    if (isGitHubMode && !storageReady) e.preventDefault();
  });
  $('.ww-auth-oauth-btn').onclick = () => {
    const errEl = $('.ww-auth-error');
    errEl.textContent = '';
    try {
      repository.startOAuthLogin($('#ww-auth-remember').checked);
    } catch (error) {
      errEl.textContent = error.message || '无法发起 GitHub 登录。';
    }
  };
  $('.ww-auth-form').onsubmit = async e => {
    e.preventDefault();
    const token = $('#ww-auth-token').value.trim();
    const remember = $('#ww-auth-remember').checked;
    const errEl = $('.ww-auth-error');
    const submitBtn = $('.ww-auth-submit');
    errEl.textContent = '';
    submitBtn.disabled = true;
    submitBtn.textContent = '正在验证权限…';
    try {
      await repository.verifyToken(token, remember);
      authDialog.close();
      await initializeStorage();
      announce('已通过 GitHub 协作者权限校验（@' + repository.userLogin + '）。');
    } catch (error) {
      errEl.textContent = error.message || '授权验证失败。';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '验证权限并进入';
    }
  };
}

if ($('.ww-gh-logout')) {
  $('.ww-gh-logout').onclick = () => {
    if (dirty && !confirm('还有未发布到 GitHub 的更改，确定退出授权吗？')) return;
    repository.logout();
    storageReady = false;
    dirty = false;
    syncGitHubHeader();
    storageStatus('已退出 GitHub 授权', 'error');
    openAuthDialog('已清除本浏览器中的授权令牌。');
  };
}

if ($('.ww-gh-publish')) {
  $('.ww-gh-publish').onclick = async () => {
    if (await persist()) {
      announce('已提交到 GitHub，公开阅读站将在约 20 秒内自动更新。');
    }
  };
}

const safeName = WikiDomain.nameOK;
const ALLOWED_HTML_TAGS = new Set([
  'P', 'DIV', 'SPAN', 'BR', 'H2', 'H3', 'H4', 'STRONG', 'B', 'EM', 'I', 'S', 'STRIKE', 'U',
  'UL', 'OL', 'LI', 'BLOCKQUOTE', 'A', 'IMG', 'DETAILS', 'SUMMARY', 'FONT',
  'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'HR', 'SUP', 'SUB',
]);
const SAFE_STYLE_PROPS = new Set([
  'color', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-align',
]);
const SAFE_CLASSES = new Set(['ww-spoiler', 'ww-intro']);
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i;

function cleanHTML(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  for (const el of [...doc.body.querySelectorAll('*')]) {
    if (!ALLOWED_HTML_TAGS.has(el.tagName)) {
      el.remove();
      continue;
    }
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value;
      if (name === 'style') {
        for (const property of [...el.style]) {
          const propVal = el.style.getPropertyValue(property);
          if (!SAFE_STYLE_PROPS.has(property) || /url\(|expression\(|@import/i.test(propVal)) {
            el.style.removeProperty(property);
          }
        }
        if (!el.getAttribute('style')?.trim()) el.removeAttribute('style');
      } else if (name === 'class') {
        const kept = value.split(/\s+/).filter(token => SAFE_CLASSES.has(token));
        if (kept.length) el.setAttribute('class', kept.join(' '));
        else el.removeAttribute('class');
      } else if (name === 'href' && el.tagName === 'A' && /^(https?:\/\/|#)/i.test(value.trim())) {
        el.setAttribute('href', value.trim());
      } else if (name === 'src' && el.tagName === 'IMG' && SAFE_DATA_IMAGE_RE.test(value.trim())) {
        el.setAttribute('src', value.trim());
      } else if (
        (name === 'data-entry' && el.tagName === 'A' && safeName(value)) ||
        (name === 'data-entry-id' && el.tagName === 'A' && WikiDomain.validId(value))
      ) {
        // Keep safe internal entry references.
      } else if (
        ['alt', 'title'].includes(name) ||
        (el.tagName === 'FONT' && ['color', 'size', 'face'].includes(name)) ||
        (el.tagName === 'DETAILS' && name === 'open')
      ) {
        // Keep safe presentation attributes.
      } else {
        el.removeAttribute(attr.name);
      }
    }
    if (el.tagName === 'IMG' && !el.getAttribute('src')) {
      el.remove();
      continue;
    }
    if (el.tagName === 'A' && !el.hasAttribute('data-entry') && !el.hasAttribute('data-entry-id')) {
      if (el.hasAttribute('href')) {
        el.target = '_blank';
        el.rel = 'noopener noreferrer';
      }
    }
  }
  return doc.body.innerHTML;
}

function snapshot() {
  saveCurrent();
  return WikiDomain.fromView({ pages, worldIds, worldThemes, world, page });
}

function persist() {
  if (!storageReady || restoring) return Promise.resolve(false);
  if (conflicted) {
    storageStatus('存在版本冲突，已暂停自动保存', 'error');
    return Promise.resolve(false);
  }
  dirty = true;
  const change = ++changeNumber;
  let data;
  try {
    data = snapshot();
  } catch (error) {
    storageStatus(error.message, 'error');
    return Promise.resolve(false);
  }
  storageStatus('正在保存…', 'saving');
  writeChain = writeChain.catch(() => false).then(async () => {
    if (conflicted) return false;
    try {
      await repository.save(data);
      if (change === changeNumber) {
        dirty = false;
        hideConflictBanner();
        storageStatus('已保存到' + repository.label, 'ok');
      }
      return true;
    } catch (error) {
      conflicted = !!error.conflict;
      const msg = error.message || '保存失败，请导出备份。';
      storageStatus(conflicted ? '版本冲突，已暂停保存' : '保存失败', 'error');
      if (error.needsAuth) {
        openAuthDialog(msg);
      } else {
        showConflictBanner(msg, conflicted);
      }
      announce(msg, true);
      return false;
    }
  });
  return writeChain;
}

function validateSnapshot(raw) {
  const data = WikiDomain.migrate(raw);
  for (const w of data.worlds) {
    for (const e of w.entries) {
      e.html = cleanHTML(e.html);
      e.info ??= WikiDomain.defaultInfo(e.title, e.category);
      const info = e.info;
      if (
        typeof info.title !== 'string' ||
        info.title.length > 100 ||
        !Array.isArray(info.fields) ||
        info.fields.some(
          f =>
            typeof f?.label !== 'string' ||
            !f.label.trim() ||
            f.label.length > 60 ||
            typeof f.value !== 'string' ||
            f.value.length > 2000
        )
      ) {
        throw Error('资讯卡格式不正确。');
      }
      info.image =
        typeof info.image === 'string' && SAFE_DATA_IMAGE_RE.test(info.image.trim())
          ? info.image.trim()
          : '';
      info.caption = String(info.caption || '').slice(0, 200);
      info.illustration = !!info.illustration;
    }
  }
  return data;
}

function restoreSnapshot(data) {
  const view = WikiDomain.toView(data);
  restoring = true;
  editing = false;
  guest = false;
  dirty = false;
  conflicted = false;
  collapsedEntries.clear();
  recentEntries.length = 0;
  hideConflictBanner();
  try {
    for (const target of [pages, worldIds, worldThemes]) {
      for (const key of Object.keys(target)) delete target[key];
    }
    Object.assign(pages, view.pages);
    Object.assign(worldIds, view.worldIds);
    Object.assign(worldThemes, view.worldThemes);
    $('#ww-world').replaceChildren(...Object.keys(pages).map(name => new Option(name, name)));
    world = view.world;
    page = view.page;
    $('#ww-world').value = world;
    $('.ww-search input').value = '';
    updateSearchClear();
    updateNavigation();
    if (page) openPage(page);
    else renderEmpty();
    applyTheme();
    guestMode(false);
  } finally {
    restoring = false;
  }
}

function downloadBackup() {
  try {
    const blob = new Blob([JSON.stringify(snapshot(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '亚空间电波塔备份-' + new Date().toISOString().slice(0, 10) + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    announce('已导出 JSON 备份，包含全部亚空间、正文、资讯卡和图片。');
  } catch (error) {
    announce('备份导出失败：' + error.message, true);
  }
}

/* SHARE_EXPORT */

const shareDialog = $('.ww-share-dialog');

function shareSummary() {
  const all = $('#ww-share-scope').value === 'all';
  const names = all ? Object.keys(pages) : [world];
  const count = names.reduce((sum, name) => sum + Object.keys(pages[name] || {}).length, 0);
  $('.ww-share-summary').textContent =
    names.length + ' 个亚空间，共 ' + count + ' 个词条（包含层级目录、正文、资讯卡与内嵌图片）。';
}

$('.ww-share').onclick = () => {
  $('.ww-share-export-status').textContent = '';
  shareSummary();
  shareDialog.showModal();
};
$('#ww-share-scope').onchange = shareSummary;
$('.ww-close-export').onclick = () => shareDialog.close();

$('.ww-download-share').onclick = () => {
  try {
    saveCurrent();
    for (const worldName of Object.keys(pages)) {
      for (const entryTitle of Object.keys(pages[worldName])) {
        getInfo(entryTitle, worldName);
      }
    }
    const all = $('#ww-share-scope').value === 'all';
    const source = WikiDomain.toView(snapshot());
    const selected = all
      ? source
      : {
          ...source,
          pages: { [world]: source.pages[world] },
          worldThemes: { [world]: source.worldThemes[world] },
        };
    const html = buildShareHTML(selected, { all });
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download =
      (all ? '亚空间电波塔合集' : world).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') + '-只读分享.html';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    $('.ww-share-export-status').textContent = '分享文件已生成，可直接将下载的 HTML 发给对方离线阅读。';
    if (dirty) persist();
  } catch (error) {
    $('.ww-share-export-status').textContent = '导出失败：' + error.message;
  }
};

$('.ww-export').onclick = downloadBackup;
$('.ww-import').onclick = () => $('.ww-backup-file').click();

if ($('.ww-conflict-export')) {
  $('.ww-conflict-export').onclick = downloadBackup;
}
if ($('.ww-conflict-reload')) {
  $('.ww-conflict-reload').onclick = async () => {
    if (dirty && !confirm('重新加载最新内容会丢弃当前尚未保存的更改。建议先点击“导出当前备份”。确定重新加载吗？')) {
      return;
    }
    await initializeStorage();
    announce('已重新加载' + repository.label + '的最新内容。');
  };
}

$('.ww-backup-file').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 100 * 1024 * 1024) throw new Error('备份文件超过 100MB。');
    const data = validateSnapshot(JSON.parse(await file.text()));
    const worldCount = data.worlds.length;
    const entryCount = data.worlds.reduce((sum, w) => sum + w.entries.length, 0);
    if (
      !confirm(
        `即将导入备份（${worldCount} 个亚空间、${entryCount} 个词条），这会替换当前${repository.label}中的全部内容。建议先导出当前备份。确定导入吗？`
      )
    ) {
      return;
    }
    if (conflicted) {
      // User explicitly confirmed replacing the entire library; sync latest revision first.
      await repository.load();
    }
    restoreSnapshot(data);
    storageReady = true;
    if (await persist()) announce('备份已导入并保存到' + repository.label + '。');
  } catch (error) {
    announce('导入失败：' + error.message, true);
  }
};

prose.addEventListener('input', () => {
  dirty = true;
  clearTimeout(saveTimer);
  if (isGitHubMode) {
    storageStatus('有未发布更改（按 Ctrl+S 或点“保存并发布”）', 'saving');
    return;
  }
  storageStatus('有未保存更改…', 'saving');
  saveTimer = setTimeout(persist, 450);
});

window.addEventListener('pagehide', () => {
  clearTimeout(saveTimer);
  if (dirty && !conflicted && !isGitHubMode) persist();
});

window.addEventListener('beforeunload', e => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = '';
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && dirty && !conflicted && !isGitHubMode) {
    clearTimeout(saveTimer);
    persist();
  }
});

async function initializeStorage() {
  root.inert = true;
  storageStatus('正在读取' + repository.label + '…', 'saving');
  syncGitHubHeader();
  try {
    if (typeof repository.completeOAuthCallback === 'function') {
      const justLoggedIn = await repository.completeOAuthCallback();
      if (justLoggedIn) {
        announce('已通过 GitHub 原生 OAuth 授权（@' + repository.userLogin + '）。');
      }
    }
    const saved = await repository.load();
    restoreSnapshot(validateSnapshot(saved || WIKI_SEED));
    storageReady = true;
    syncGitHubHeader();
    if (!saved && !isGitHubMode) await persist();
    else if (saved?.version === 1 && !isGitHubMode) await persist();
    else storageStatus(isGitHubMode ? '已同步 GitHub · 手动或 Ctrl+S 发布' : '已同步 · ' + repository.label, 'ok');
    $('.ww-backup-help').textContent = isGitHubMode
      ? '已接入 GitHub 仓库，保存后自动提交并触发 GitHub Pages 发布。'
      : repository.label === 'SQLite 数据库'
        ? '数据实时写入本机 SQLite 数据库，可随时导出 JSON 备份。'
        : '离线数据保存在当前浏览器；换设备或迁移到数据库版前请导出 JSON。';
    if (!isGitHubMode) {
      $('.ww-demo').textContent =
        repository.label === 'SQLite 数据库' ? '本地数据库 · 自动保存' : '离线模式 · 自动保存';
    }
  } catch (error) {
    storageStatus(error.needsAuth ? '等待 GitHub 授权登录' : '读取失败，已暂停保存', 'error');
    if (error.needsAuth) {
      root.inert = false;
      openAuthDialog(error.message && !error.message.includes('需要授权') ? error.message : '');
      return;
    }
    showConflictBanner(error.message + ' 请勿覆盖旧数据，可先导出当前内容后重试。', false);
    announce(error.message, true);
  } finally {
    root.inert = false;
  }
}
