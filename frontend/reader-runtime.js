(() => {
  const entries = [...document.querySelectorAll('.entry')];
  const links = [...document.querySelectorAll('.entry-link')];
  const nav = document.querySelector('.navigation');
  const filter = document.querySelector('.search');
  const preview = document.querySelector('.preview');
  const ids = new Map(entries.map(el => [el.id, el]));
  let timer = 0;
  let anchor = null;
  let showAll = false;

  document.documentElement.classList.add('js');
  const mobile = matchMedia('(max-width:760px)');
  if (mobile.matches) nav.open = false;

  // Cache original titles and searchable text for fast multi-keyword search
  const index = links.map(link => {
    const id = link.hash.slice(1);
    const entry = ids.get(id);
    const title = link.textContent.trim();
    const bodyText = (entry?.querySelector('.prose')?.textContent || '').replace(/\s+/g, ' ').trim();
    const infoText = (entry?.querySelector('.info')?.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      link,
      id,
      title,
      titleNorm: title.normalize('NFKC').toLocaleLowerCase(),
      fullText: (bodyText + ' ' + infoText).trim(),
      fullNorm: (bodyText + ' ' + infoText).normalize('NFKC').toLocaleLowerCase(),
    };
  });

  const statusLine = document.createElement('p');
  statusLine.className = 'search-status';
  statusLine.hidden = true;
  filter?.closest('label')?.insertAdjacentElement('afterend', statusLine);

  function appendMark(parent, text, tokens) {
    if (!tokens.length) {
      parent.append(document.createTextNode(text));
      return;
    }
    const escaped = tokens
      .slice()
      .sort((a, b) => b.length - a.length)
      .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp('(' + escaped.join('|') + ')', 'gi');
    for (const part of text.split(re)) {
      if (!part) continue;
      const lower = part.normalize('NFKC').toLocaleLowerCase();
      if (tokens.includes(lower)) {
        const mark = document.createElement('mark');
        mark.textContent = part;
        parent.append(mark);
      } else {
        parent.append(document.createTextNode(part));
      }
    }
  }

  function makeSnippet(text, tokens) {
    if (!text) return '';
    const norm = text.normalize('NFKC').toLocaleLowerCase();
    let pos = -1;
    for (const t of tokens) {
      const idx = norm.indexOf(t);
      if (idx !== -1 && (pos === -1 || idx < pos)) pos = idx;
    }
    if (pos === -1) return '';
    const start = Math.max(0, pos - 22);
    const end = Math.min(text.length, pos + 44);
    return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
  }

  function hidePreview() {
    clearTimeout(timer);
    preview.hidden = true;
    if (anchor) anchor.removeAttribute('aria-describedby');
    anchor = null;
  }

  function route(scroll = true) {
    const target = document.getElementById(location.hash.slice(1));
    if (target === nav) {
      nav.open = true;
      if (scroll) nav.scrollIntoView({ block: 'start' });
      hidePreview();
      return;
    }
    const entry = target?.closest('.entry') || ids.get(document.body.dataset.start) || entries[0];
    if (!entry) return;
    entries.forEach(el => {
      el.hidden = !showAll && el !== entry;
    });
    links.forEach(link => {
      if (link.hash === '#' + entry.id) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    document.title = entry.querySelector('h1').textContent + ' · 亚空间电波塔';
    hidePreview();
    if (scroll) {
      (target || entry).scrollIntoView({ block: 'start' });
      if (!target || target === entry) entry.focus({ preventScroll: true });
    }
  }

  document.addEventListener('click', e => {
    const link = e.target.closest('a[href^="#"]');
    if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const target = document.getElementById(link.hash.slice(1));
    if (target === nav) {
      e.preventDefault();
      nav.open = true;
      nav.scrollIntoView({ block: 'start' });
      hidePreview();
      return;
    }
    if (!target?.closest('.entry')) return;
    e.preventDefault();
    if (mobile.matches) nav.open = false;
    if (location.hash === link.hash) route();
    else location.hash = link.hash;
  });

  window.addEventListener('hashchange', () => route());

  let topMatchLink = null;
  function applyFilter() {
    const raw = filter.value.trim();
    const tokens = [...new Set(raw.normalize('NFKC').toLocaleLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);
    let count = 0;
    let bestScore = -1;
    topMatchLink = null;

    for (const item of index) {
      item.link.replaceChildren();
      if (!tokens.length) {
        item.link.textContent = item.title;
        item.link.hidden = false;
        count++;
        continue;
      }
      let score = 0;
      let ok = true;
      let bodyHit = false;
      for (const token of tokens) {
        const inTitle = item.titleNorm.includes(token);
        const inFull = item.fullNorm.includes(token);
        if (!inTitle && !inFull) {
          ok = false;
          break;
        }
        if (inTitle) score += 100;
        if (inFull) {
          score += 20;
          if (!inTitle) bodyHit = true;
        }
      }
      item.link.hidden = !ok;
      if (!ok) continue;
      count++;
      if (score > bestScore) {
        bestScore = score;
        topMatchLink = item.link;
      }
      const titleSpan = document.createElement('span');
      appendMark(titleSpan, item.title, tokens);
      item.link.append(titleSpan);
      const snippet = makeSnippet(item.fullText, tokens);
      if (snippet && (bodyHit || tokens.length > 1)) {
        const snipEl = document.createElement('span');
        snipEl.className = 'entry-snippet';
        appendMark(snipEl, snippet, tokens);
        item.link.append(snipEl);
      }
    }
    document.querySelectorAll('.group').forEach(group => {
      group.hidden = ![...group.querySelectorAll('.entry-link')].some(link => !link.hidden);
    });
    document.querySelector('.empty').hidden = count > 0;
    statusLine.hidden = !tokens.length;
    statusLine.textContent = count > 0 ? '找到 ' + count + ' 个匹配词条（按 Enter 打开首个）' : '';
    if (tokens.length) nav.open = true;
  }

  filter.addEventListener('input', applyFilter);
  filter.addEventListener('keydown', e => {
    if (e.key === 'Enter' && topMatchLink) {
      e.preventDefault();
      topMatchLink.click();
    } else if (e.key === 'Escape' && filter.value) {
      filter.value = '';
      applyFilter();
    }
  });

  document.querySelector('.read-all').onclick = () => {
    showAll = !showAll;
    document.querySelector('.read-all').textContent = showAll ? '逐篇阅读' : '连续阅读';
    route(false);
  };

  function showPreview(link) {
    if (mobile.matches) return;
    const card = ids.get(link.hash.slice(1))?.querySelector('.info');
    if (!card) return;
    hidePreview();
    anchor = link;
    const copy = card.cloneNode(true);
    copy.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
    copy.querySelectorAll('a').forEach(el => {
      const span = document.createElement('span');
      span.textContent = el.textContent;
      el.replaceWith(span);
    });
    const hostEntry = card.closest('.entry');
    preview.style.setProperty('--accent', hostEntry.style.getPropertyValue('--accent'));
    preview.style.setProperty('--on-accent', hostEntry.style.getPropertyValue('--on-accent'));
    const note = document.createElement('div');
    note.className = 'preview-note';
    note.textContent = '点击链接查看完整词条';
    preview.replaceChildren(copy, note);
    preview.hidden = false;
    link.setAttribute('aria-describedby', 'reader-preview');

    function position() {
      if (anchor !== link) return;
      const r = link.getBoundingClientRect();
      const box = preview.getBoundingClientRect();
      preview.style.left = Math.max(12, Math.min(r.left, innerWidth - box.width - 12)) + 'px';
      preview.style.top =
        Math.max(12, r.bottom + box.height + 10 < innerHeight ? r.bottom + 8 : r.top - box.height - 8) + 'px';
    }
    position();
    copy.querySelectorAll('img').forEach(img => img.addEventListener('load', position, { once: true }));
  }

  document.addEventListener('pointerover', e => {
    const link = e.target.closest('a[data-entry]');
    if (!link || e.pointerType === 'touch' || link.contains(e.relatedTarget)) return;
    hidePreview();
    timer = setTimeout(() => showPreview(link), 160);
  });
  document.addEventListener('pointerout', e => {
    const link = e.target.closest('a[data-entry]');
    if (link && !link.contains(e.relatedTarget)) hidePreview();
  });
  document.addEventListener('focusin', e => {
    const link = e.target.closest('a[data-entry]');
    if (link) {
      hidePreview();
      timer = setTimeout(() => showPreview(link), 180);
    }
  });
  document.addEventListener('focusout', hidePreview);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') hidePreview();
  });
  window.addEventListener('scroll', hidePreview, true);
  window.addEventListener('resize', hidePreview);
  window.addEventListener('blur', hidePreview);

  // Mobile reader polish: collapsible long infoboxes & floating quick catalog/search button.
  document.querySelectorAll('.info').forEach(card => {
    const rows = card.querySelectorAll('dl > div');
    if (rows.length <= 4) return;
    card.classList.add('is-collapsed');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'info-toggle script-only';
    const labelCollapsed = `展开全部资料（共 ${rows.length} 项）`;
    toggle.textContent = labelCollapsed;
    toggle.onclick = () => {
      const collapsed = card.classList.toggle('is-collapsed');
      toggle.textContent = collapsed ? labelCollapsed : '收起部分资料';
    };
    card.append(toggle);
  });

  if (nav) {
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'reader-fab script-only';
    fab.textContent = '目录 / 搜索';
    fab.onclick = () => {
      nav.open = true;
      nav.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (filter) setTimeout(() => filter.focus({ preventScroll: true }), 260);
    };
    document.body.append(fab);
  }

  route(false);
})();
