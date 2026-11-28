// Pure HTML export: all content is rendered into the file, including a no-script fallback.
function buildShareHTML(data, options = {}) {
  const css = /* READER_CSS */;
  const runtime = /* READER_RUNTIME */;
  const esc = value =>
    String(value ?? '').replace(/[&<>"']/g, char =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])
    );
  const doc = document.implementation.createHTMLDocument('');
  const safeTags = new Set([
    'P', 'DIV', 'SPAN', 'BR', 'H2', 'H3', 'H4', 'STRONG', 'B', 'EM', 'I', 'S', 'STRIKE', 'U',
    'UL', 'OL', 'LI', 'BLOCKQUOTE', 'A', 'IMG', 'DETAILS', 'SUMMARY', 'FONT',
    'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'HR', 'SUP', 'SUB', 'PRE', 'CODE',
  ]);
  const safeStyle = new Set([
    'color', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-align',
  ]);
  const widthStyleTags = new Set(['IMG', 'TABLE', 'TD', 'TH']);
  const safeWidthRe = /^\d{1,4}(?:\.\d+)?(?:px|%)$/;
  const safeLangRe = /^[A-Za-z0-9_+#.-]{1,24}$/;
  const safeImgRe = /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i;

  function sanitizeFragment(html) {
    const holder = doc.createElement('div');
    holder.innerHTML = String(html || '');
    for (const el of [...holder.querySelectorAll('*')]) {
      if (!safeTags.has(el.tagName)) {
        el.remove();
        continue;
      }
      for (const attr of [...el.attributes]) {
        const name = attr.name.toLowerCase();
        const value = attr.value;
        if (name === 'style') {
          for (const prop of [...el.style]) {
            const propVal = el.style.getPropertyValue(prop).trim();
            const allowWidth = prop === 'width' && widthStyleTags.has(el.tagName) && safeWidthRe.test(propVal);
            if ((!safeStyle.has(prop) && !allowWidth) || /url\(|expression\(|@import/i.test(propVal)) {
              el.style.removeProperty(prop);
            }
          }
          if (!el.getAttribute('style')?.trim()) el.removeAttribute('style');
        } else if (name === 'href' && el.tagName === 'A' && /^(https?:\/\/|#)/i.test(value.trim())) {
          el.setAttribute('href', value.trim());
        } else if (name === 'src' && el.tagName === 'IMG' && safeImgRe.test(value.trim())) {
          el.setAttribute('src', value.trim());
        } else if ((name === 'data-entry' || name === 'data-entry-id') && el.tagName === 'A') {
          // Keep entry reference for resolution below.
        } else if (name === 'data-lang' && el.tagName === 'PRE' && safeLangRe.test(value.trim())) {
          el.setAttribute('data-lang', value.trim());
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
      }
    }
    return holder;
  }

  function orderedWorldEntries(worldPages, includeDrafts = false) {
    const raw = Object.entries(worldPages || {}).map(([name, record], index) => ({
      name,
      record,
      index,
      entryId: record?.id || null,
      parentId: record?.parentId ?? null,
      position: Number.isSafeInteger(record?.position) ? record.position : index,
    }));
    const rawById = new Map(raw.filter(item => item.entryId).map(item => [item.entryId, item]));
    const hidden = new Set();
    if (!includeDrafts) {
      const byParentRaw = new Map();
      for (const item of raw) {
        const pid = item.parentId && rawById.has(item.parentId) ? item.parentId : null;
        if (!byParentRaw.has(pid)) byParentRaw.set(pid, []);
        byParentRaw.get(pid).push(item);
      }
      const todo = raw.filter(item => item.record?.visibility === 'draft');
      while (todo.length) {
        const cur = todo.pop();
        if (hidden.has(cur.name)) continue;
        hidden.add(cur.name);
        if (cur.entryId && byParentRaw.has(cur.entryId)) {
          todo.push(...byParentRaw.get(cur.entryId));
        }
      }
    }
    const visibleRaw = includeDrafts ? raw : raw.filter(item => !hidden.has(item.name));
    const byEntryId = new Map(visibleRaw.filter(item => item.entryId).map(item => [item.entryId, item]));
    const childrenOf = parentId =>
      visibleRaw
        .filter(item => {
          const effectiveParent = item.parentId && byEntryId.has(item.parentId) ? item.parentId : null;
          return effectiveParent === parentId;
        })
        .sort((a, b) => a.position - b.position || a.index - b.index);

    const ordered = [];
    const seen = new Set();
    function walk(parentId, depth, trail) {
      for (const item of childrenOf(parentId)) {
        if (seen.has(item.name)) continue;
        seen.add(item.name);
        ordered.push({ ...item, depth, ancestors: trail });
        if (item.entryId) walk(item.entryId, depth + 1, [...trail, item]);
      }
    }
    walk(null, 0, []);
    for (const item of visibleRaw) {
      if (!seen.has(item.name)) {
        ordered.push({ ...item, depth: 0, ancestors: [] });
      }
    }
    return ordered;
  }

  const records = [];
  const lookupByName = new Map();
  const lookupById = new Map();
  const names = options.all ? Object.keys(data.pages) : [data.world];

  names.forEach((worldName, wi) => {
    const ordered = orderedWorldEntries(data.pages[worldName], !!options.includeDrafts);
    ordered.forEach((entryItem, pi) => {
      const item = {
        world: worldName,
        name: entryItem.name,
        record: entryItem.record,
        depth: entryItem.depth,
        ancestors: entryItem.ancestors,
        entryId: entryItem.entryId,
        parentId: entryItem.parentId,
        id: 'entry-' + wi + '-' + pi,
      };
      records.push(item);
      lookupByName.set(worldName + '\u0000' + entryItem.name, item);
      if (entryItem.entryId) lookupById.set(worldName + '\u0000' + entryItem.entryId, item);
    });
  });

  if (!records.length) throw new Error('所选范围内没有可导出的公开词条（可勾选“包含草稿词条”导出）。');

  const lookupEntry = (worldName, name, entryId = null) =>
    (entryId ? lookupById.get(worldName + '\u0000' + entryId) : null) ||
    lookupByName.get(worldName + '\u0000' + name);

  function entryLink(worldName, name, text = name, entryId = null) {
    const target = lookupEntry(worldName, name, entryId);
    return target
      ? '<a href="#' + target.id + '" data-entry="' + esc(target.name) + '">' + esc(text) + '</a>'
      : '<span class="unavailable" title="此词条未收录在分享文件中">' + esc(text) + '</span>';
  }

  function fieldValue(value, worldName) {
    return String(value)
      .split(/(\[\[[^\]\n]{1,100}\]\])/g)
      .map(part =>
        part.startsWith('[[') && part.endsWith(']]')
          ? entryLink(worldName, part.slice(2, -2))
          : esc(part)
      )
      .join('');
  }

  function article(item) {
    const { record, name, world: worldName, id } = item;
    const container = sanitizeFragment(record.html);
    container.querySelectorAll('a[data-entry],a[data-entry-id]').forEach(link => {
      const target = lookupEntry(worldName, link.dataset.entry, link.dataset.entryId);
      if (target) {
        link.setAttribute('href', '#' + target.id);
        link.dataset.entry = target.name;
        link.removeAttribute('target');
        link.removeAttribute('rel');
      } else {
        const span = doc.createElement('span');
        span.className = 'unavailable';
        span.title = '此词条未收录在分享文件中';
        span.textContent = link.textContent;
        link.replaceWith(span);
      }
    });
    container.querySelectorAll('a[href]').forEach(link => {
      if (!link.getAttribute('href').startsWith('#')) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
    });

    const sections = [...container.querySelectorAll('h2,h3,h4')]
      .map((heading, index) => {
        heading.id = id + '-section-' + index;
        return (
          '<a class="' +
          (heading.tagName === 'H2' ? '' : 'sub') +
          '" href="#' +
          heading.id +
          '">' +
          esc(heading.textContent) +
          '</a>'
        );
      })
      .join('');

    const info = record.info || {
      title: name,
      fields: [
        { label: '名称', value: name },
        { label: '类型', value: record.category || '词条' },
      ],
    };
    const color = /^#[0-9a-f]{6}$/i.test(data.worldThemes?.[worldName])
      ? data.worldThemes[worldName]
      : '#2563eb';
    const channels = [1, 3, 5]
      .map(n => parseInt(color.slice(n, n + 2), 16) / 255)
      .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const ink =
      channels.reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0) > 0.179
        ? '#111111'
        : '#ffffff';
    const safeImage = typeof info.image === 'string' && safeImgRe.test(info.image.trim()) ? info.image.trim() : '';
    const image = safeImage
      ? '<img src="' + esc(safeImage) + '" alt="' + esc(info.caption || info.title || name) + '">'
      : info.illustration
        ? '<div class="moon-art" role="img" aria-label="星月示意图">☾</div>'
        : '<div class="placeholder">暂未设置图片</div>';
    const card =
      '<aside class="info" aria-label="' +
      esc(name) +
      '资讯卡"><h2>' +
      esc(info.title || name) +
      '</h2><figure>' +
      image +
      (info.caption ? '<figcaption>' + esc(info.caption) + '</figcaption>' : '') +
      '</figure><dl>' +
      (info.fields || [])
        .map(f => '<div><dt>' + esc(f.label) + '</dt><dd>' + fieldValue(f.value, worldName) + '</dd></div>')
        .join('') +
      '</dl></aside>';

    const ancestorLinks = (item.ancestors || [])
      .map(anc => {
        const target = lookupEntry(worldName, anc.name, anc.entryId);
        return target ? '<a href="#' + target.id + '">' + esc(anc.name) + '</a>' : esc(anc.name);
      })
      .join(' / ');
    const crumb =
      '<div class="crumb">' +
      esc(worldName) +
      (ancestorLinks ? ' / ' + ancestorLinks : '') +
      (record.category ? ' · <span class="crumb-tag">' + esc(record.category) + '</span>' : '') +
      '</div>';

    const childRecords = item.entryId
      ? records.filter(other => other.world === worldName && other.parentId === item.entryId)
      : [];
    const subEntriesHtml = childRecords.length
      ? '<section class="sub-entries" aria-label="下级词条"><h2>下级词条</h2><div class="sub-grid">' +
        childRecords
          .map(
            child =>
              '<a class="sub-card" href="#' +
              child.id +
              '" data-entry="' +
              esc(child.name) +
              '"><strong>' +
              esc(child.name) +
              '</strong><span>' +
              esc(child.record.category || '词条') +
              '</span></a>'
          )
          .join('') +
        '</div></section>'
      : '';

    return (
      '<article class="entry" id="' +
      id +
      '" tabindex="-1" style="--accent:' +
      color +
      ';--on-accent:' +
      ink +
      '">' +
      crumb +
      '<h1>' +
      esc(name) +
      '</h1><div class="content-grid"><div class="prose">' +
      (sections ? '<details class="toc"><summary>本页目录</summary>' + sections + '</details>' : '') +
      container.innerHTML +
      subEntriesHtml +
      '</div>' +
      card +
      '</div><footer class="page-footer"><a href="#reader-menu">返回词条目录</a><span>' +
      esc(worldName) +
      ' · 离线阅读</span></footer></article>'
    );
  }

  const title = options.all ? '亚空间电波塔 · 亚空间合集' : data.world + ' · 亚空间电波塔';
  const start = lookupEntry(data.world, data.page)?.id || records[0].id;
  const navigation = names
    .map(name => {
      const worldRecords = records.filter(item => item.world === name);
      if (!worldRecords.length) return '';
      return (
        '<section class="group"><h2>' +
        esc(name) +
        '</h2>' +
        worldRecords
          .map(
            item =>
              '<a class="entry-link" style="--depth:' +
              Math.min(item.depth, 6) +
              '" href="#' +
              item.id +
              '">' +
              esc(item.name) +
              '</a>'
          )
          .join('') +
        '</section>'
      );
    })
    .join('');

  return (
    '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>' +
    esc(title) +
    '</title><style>' +
    css +
    '</style></head><body data-start="' +
    start +
    '"><header class="top"><a class="brand" href="#reader-menu">亚空间电波塔<small>知らない世界を見せてよ</small></a><span class="badge">只读分享 · ' +
    records.length +
    ' 个词条</span><button type="button" class="read-all script-only">连续阅读</button></header><div class="layout"><details class="navigation" id="reader-menu" open><summary>词条目录 · ' +
    records.length +
    '</summary><div class="nav-content"><label class="script-only"><input class="search" type="search" aria-label="搜索分享词条" placeholder="搜索词条或正文…"></label><nav aria-label="分享词条目录">' +
    navigation +
    '</nav><p class="empty" hidden>没有匹配的词条</p></div></details><main class="reading">' +
    records.map(article).join('') +
    '</main></div><footer class="site-footer">亚空间电波塔 · 内容截至 ' +
    esc(options.date || new Date().toLocaleDateString('zh-CN')) +
    ' · 此文件为分享时的只读副本</footer><div class="preview" id="reader-preview" role="tooltip" hidden></div><script>' +
    runtime +
    '<\/script></body></html>'
  );
}
