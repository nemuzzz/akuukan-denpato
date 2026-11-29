const collapsedEntries = new Set();
const recentEntries = [];
let draggedId = null;
let dragSourceWorld = null;
let dragBlocked = new Set();
let manageEntryId = null;

let sidebarSearchScope = 'current';
let sidebarResults = [];
let sidebarSelected = 0;

let paletteScope = 'current';
let paletteCategory = '';
let paletteResults = [];
let paletteSelected = 0;
let highlightClearTimer = 0;

const entries = () => Object.values(pages[world] || {});
const entryById = id => entries().find(e => e.id === id) || null;
const entryName = id => entryById(id)?.title;

function isEntryEffectivelyDraft(entry, list = entries()) {
  if (!entry) return false;
  if (WikiDomain.normalizeVisibility(entry.visibility) === 'draft') return true;
  return WikiDomain.ancestors(list, entry.id).some(
    anc => WikiDomain.normalizeVisibility(anc.visibility) === 'draft'
  );
}

function recordRecent(worldName, entryId) {
  if (!worldName || !entryId) return;
  const idx = recentEntries.findIndex(r => r.world === worldName && r.id === entryId);
  if (idx !== -1) recentEntries.splice(idx, 1);
  recentEntries.unshift({ world: worldName, id: entryId });
  if (recentEntries.length > 8) recentEntries.length = 8;
}

function appendHighlighted(parent, text, tokens) {
  const segments = WikiSearch.highlightSegments(text, tokens);
  for (const seg of segments) {
    if (!seg.text) continue;
    if (seg.hit) parent.append(element('mark', 'ww-hl', seg.text));
    else parent.append(document.createTextNode(seg.text));
  }
}

function clearInPageHighlights() {
  clearTimeout(highlightClearTimer);
  if (globalThis.CSS && CSS.highlights) {
    CSS.highlights.delete('ww-search-hit');
  }
  root.querySelectorAll('.ww-hit-flash').forEach(el => el.classList.remove('ww-hit-flash'));
}

function highlightInPage(tokens, matchSource, jumpTerm) {
  clearInPageHighlights();
  if (!tokens || !tokens.length) return;
  const normalizedTokens = tokens.map(t => WikiSearch.normalizeText(t)).filter(Boolean);
  if (!normalizedTokens.length) return;

  const containers = matchSource === 'info' ? [$('.ww-profile'), prose] : [prose, $('.ww-profile')];
  const ranges = [];
  let firstMatchEl = null;

  for (const container of containers) {
    if (!container) continue;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const raw = node.nodeValue || '';
      if (!raw.trim()) continue;
      const norm = WikiSearch.normalizeText(raw);
      if (norm.length !== raw.length) continue;
      for (const token of normalizedTokens) {
        let from = 0;
        while (from < norm.length) {
          const idx = norm.indexOf(token, from);
          if (idx === -1) break;
          try {
            const r = document.createRange();
            r.setStart(node, idx);
            r.setEnd(node, idx + token.length);
            ranges.push(r);
          } catch {
            // Ignore detached range edge cases.
          }
          if (!firstMatchEl) {
            firstMatchEl = node.parentElement?.closest('h2,h3,h4,p,li,blockquote,summary,dd,dt,td,th') || node.parentElement;
          }
          from = idx + token.length;
        }
      }
    }
  }

  // Prefer matching heading when search matched a heading
  if (matchSource === 'heading' && jumpTerm) {
    const targetHeading = Array.from(prose.querySelectorAll('h2,h3,h4')).find(
      h => WikiSearch.normalizeText(h.textContent).includes(WikiSearch.normalizeText(jumpTerm))
    );
    if (targetHeading) firstMatchEl = targetHeading;
  }

  if (ranges.length && globalThis.CSS && CSS.highlights && typeof Highlight === 'function') {
    try {
      CSS.highlights.set('ww-search-hit', new Highlight(...ranges.slice(0, 80)));
    } catch {
      // Gracefully skip if browser rejects highlight API.
    }
  }

  if (firstMatchEl) {
    const parentDetails = firstMatchEl.closest('details');
    if (parentDetails) parentDetails.open = true;
    firstMatchEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    firstMatchEl.classList.remove('ww-hit-flash');
    void firstMatchEl.offsetWidth;
    firstMatchEl.classList.add('ww-hit-flash');
  }

  highlightClearTimer = setTimeout(clearInPageHighlights, 4500);
}

function openSearchResult(item) {
  if (!item || !item.entry) return;
  if (searchDialog.open) searchDialog.close();
  setDrawer(false);
  const targetWorld = item.world;
  const targetTitle = item.entry.title;
  if (targetWorld && targetWorld !== world && Object.hasOwn(pages, targetWorld)) {
    saveCurrent();
    mode(false);
    world = targetWorld;
    $('#ww-world').value = world;
    applyTheme();
    openPage(targetTitle, { skipPersist: true });
    persist();
  } else {
    openPage(targetTitle);
  }
  if (item.tokens && item.tokens.length && item.matchSource !== 'title' && item.matchSource !== 'fuzzy') {
    highlightInPage(item.focusTokens?.length ? item.focusTokens : item.tokens, item.matchSource, item.jumpTerm);
  } else if (item.tokens && item.tokens.length && item.matchSource === 'title') {
    // Still highlight mentions in page subtly without scrolling away from top
    clearInPageHighlights();
  }
}

function openFirstPage() {
  const first = WikiDomain.children(entries())[0];
  if (first) openPage(first.title);
  else renderEmpty();
}

function renderBreadcrumb() {
  const nav = $('.ww-breadcrumb');
  nav.replaceChildren();
  const worldSpan = element('span', 'ww-world-label', world);
  nav.append(worldSpan);
  const current = page ? pages[world]?.[page] : null;
  if (!current) return;
  for (const anc of WikiDomain.ancestors(entries(), current.id)) {
    nav.append(element('span', 'ww-crumb-sep', '/'));
    const btn = element('button', '', anc.title);
    btn.type = 'button';
    btn.onclick = () => openPage(anc.title);
    nav.append(btn);
  }
  nav.append(element('span', 'ww-crumb-sep', '/'));
  nav.append(element('span', 'ww-crumb-current', current.title));
}

function renderSubEntries() {
  const section = $('.ww-sub-entries');
  const grid = $('.ww-sub-grid');
  const addBtn = $('.ww-add-sub-entry');
  const current = page ? pages[world]?.[page] : null;
  if (!current) {
    section.hidden = true;
    return;
  }
  const all = entries();
  const kids = WikiDomain.children(all, current.id);
  addBtn.hidden = guest;
  if (!kids.length && guest) {
    section.hidden = true;
    return;
  }
  section.hidden = !kids.length;
  grid.replaceChildren();
  for (const child of kids) {
    const grandCount = WikiDomain.children(all, child.id).length;
    const card = element('button', 'ww-sub-card');
    card.type = 'button';
    card.dataset.page = child.title;
    const draftNote = isEntryEffectivelyDraft(child, all) ? ' · 草稿' : '';
    card.append(
      element('span', 'ww-sub-card-title', child.title),
      element(
        'span',
        'ww-sub-card-meta',
        (child.category || '词条') + draftNote + (grandCount ? ' · ' + grandCount + ' 个下级' : '')
      )
    );
    grid.append(card);
  }
}

function renderEmpty() {
  page = null;
  prose.innerHTML = '<p>这个亚空间还没有词条，点击左侧「新建词条」开始记录第一份设定。</p>';
  $('.ww-title').textContent = '空白亚空间';
  $('.ww-category').textContent = '暂无词条';
  $('.ww-seal').textContent = world.slice(0, 1) || '空';
  $('.ww-profile').replaceChildren();
  $('.ww-profile').hidden = true;
  $('.ww-edit-info').hidden = true;
  $('.ww-entry-settings').hidden = true;
  $('.ww-sub-entries').hidden = true;
  $('.ww-toc').hidden = true;
  renderBreadcrumb();
  syncVisibilityControls();
  hideWikiLinkPopup();
  hideTableBar();
  deselectImage();
  mode(false);
  updateNavigation();
}

function openEntryLink(target) {
  const targetId = target.dataset.entryId;
  const name = entryName(targetId) || target.dataset.page || target.dataset.entry;
  if (name && Object.hasOwn(pages[world] || {}, name)) {
    openPage(name);
    setDrawer(false);
    return;
  }
  if (!guest && name && safeName(name)) {
    create('page', { name, parentId: pages[world]?.[page]?.id || null });
    announce('词条“' + name + '”尚未创建，已为你预填名称。');
  } else {
    announce('此词条尚未创建。');
  }
}

function updateSearchClear() {
  const input = $('.ww-search-input');
  const clearBtn = $('.ww-search-clear');
  if (clearBtn) clearBtn.hidden = !input.value;
}

function canOfferQuickCreate(query) {
  const trimmed = String(query || '').trim();
  return !guest && safeName(trimmed) && !Object.hasOwn(pages[world] || {}, trimmed);
}

function renderSidebarSearch(query) {
  const holder = $('.ww-search-results');
  const meta = $('.ww-search-meta');
  const countEl = $('.ww-search-count');
  const scopeBtn = $('.ww-search-scope-toggle');

  const res = WikiSearch.search({
    pages,
    currentWorld: world,
    query,
    scope: sidebarSearchScope,
    limit: 30,
  });
  const offerCreate = canOfferQuickCreate(query);
  sidebarResults = res.items.map(item => ({ kind: 'entry', item }));
  if (offerCreate) sidebarResults.push({ kind: 'create', name: query.trim() });
  if (sidebarSelected >= sidebarResults.length) sidebarSelected = 0;

  meta.hidden = false;
  countEl.textContent = res.total ? `找到 ${res.total} 条` : '无匹配结果';
  scopeBtn.textContent = sidebarSearchScope === 'all' ? '全部亚空间' : '仅当前亚空间';
  scopeBtn.hidden = Object.keys(pages).length <= 1;

  holder.replaceChildren();
  holder.hidden = false;
  $('.ww-entry-tree').hidden = true;
  $('.ww-empty').hidden = sidebarResults.length > 0;

  sidebarResults.forEach((entryObj, idx) => {
    const isSel = idx === sidebarSelected;
    if (entryObj.kind === 'create') {
      const btn = element('button', 'ww-search-create-btn' + (isSel ? ' is-selected' : ''), `＋ 新建词条「${entryObj.name}」`);
      btn.type = 'button';
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(isSel));
      btn.onclick = () => create('page', { name: entryObj.name });
      holder.append(btn);
      return;
    }

    const { item } = entryObj;
    const card = element('button', 'ww-search-card' + (isSel ? ' is-selected' : ''));
    card.type = 'button';
    card.setAttribute('role', 'option');
    card.setAttribute('aria-selected', String(isSel));

    const top = element('div', 'ww-search-card-top');
    const titleEl = element('span', 'ww-search-card-title');
    appendHighlighted(titleEl, item.entry.title, item.tokens);
    top.append(titleEl);
    if (isEntryEffectivelyDraft(item.entry, Object.values(pages[item.world] || {}))) {
      top.append(element('span', 'ww-tree-draft-pill', '草稿'));
    }
    top.append(element('span', 'ww-search-card-badge', item.sourceLabel));
    card.append(top);

    const subParts = [];
    if (sidebarSearchScope === 'all') subParts.push(item.world);
    if (item.ancestors.length) subParts.push(item.ancestors.join(' / '));
    else if (item.entry.category) subParts.push(item.entry.category);
    if (subParts.length) card.append(element('div', 'ww-search-card-sub', subParts.join(' · ')));

    if (item.snippet) {
      const snip = element('div', 'ww-search-card-snippet');
      appendHighlighted(snip, item.snippet, item.tokens);
      card.append(snip);
    }

    card.onmouseenter = () => {
      sidebarSelected = idx;
      holder.querySelectorAll('.is-selected').forEach(el => el.classList.remove('is-selected'));
      card.classList.add('is-selected');
    };
    card.onclick = () => openSearchResult(item);
    holder.append(card);
  });
}

function updateNavigation() {
  const holder = $('.ww-entry-tree');
  const all = entries();
  const countEl = $('.ww-entry-count');
  if (countEl) countEl.textContent = String(all.length);
  $('.ww-new-inline').hidden = guest;

  const query = $('.ww-search-input').value.trim();
  if (query) {
    renderSidebarSearch(query);
    return;
  }

  sidebarResults = [];
  sidebarSelected = 0;
  $('.ww-search-meta').hidden = true;
  $('.ww-search-results').hidden = true;
  holder.hidden = false;
  holder.replaceChildren();

  function draw(parent, container, depth) {
    for (const item of WikiDomain.children(all, parent)) {
      const node = element('li', 'ww-tree-node');
      const row = element('div', 'ww-tree-row');
      row.dataset.id = item.id;
      row.draggable = !guest;
      row.style.setProperty('--depth', Math.min(depth, 8));
      const isCurrent = page === item.title;
      const isOwnDraft = WikiDomain.normalizeVisibility(item.visibility) === 'draft';
      const isEffDraft = isEntryEffectivelyDraft(item, all);
      row.classList.toggle('is-active', isCurrent);
      row.classList.toggle('is-draft', isEffDraft);

      const children = WikiDomain.children(all, item.id);
      const isCollapsed = collapsedEntries.has(item.id);
      const toggle = element('button', 'ww-tree-toggle', children.length ? (isCollapsed ? '▸' : '▾') : '·');
      toggle.type = 'button';
      toggle.disabled = !children.length;
      toggle.setAttribute('aria-label', (isCollapsed ? '展开' : '折叠') + item.title);
      if (children.length) toggle.setAttribute('aria-expanded', String(!isCollapsed));
      toggle.onclick = () => {
        if (collapsedEntries.has(item.id)) collapsedEntries.delete(item.id);
        else collapsedEntries.add(item.id);
        updateNavigation();
      };

      const button = element('button', 'ww-nav');
      button.type = 'button';
      button.dataset.page = item.title;
      button.classList.toggle('is-active', isCurrent);
      if (isCurrent) button.setAttribute('aria-current', 'page');
      button.append(element('span', '', item.title));
      if (isEffDraft) {
        const draftPill = element('span', 'ww-tree-draft-pill', isOwnDraft ? '草稿' : '隐');
        if (!isOwnDraft) draftPill.title = '上级词条为草稿，公开阅读站将同步隐藏';
        button.append(draftPill);
      }

      const actions = element('div', 'ww-row-actions');
      actions.hidden = guest;

      const addChild = element('button', 'ww-tree-add-child', '＋');
      addChild.type = 'button';
      addChild.title = '在“' + item.title + '”下新建词条';
      addChild.setAttribute('aria-label', '在 ' + item.title + ' 下新建词条');
      addChild.onclick = e => {
        e.stopPropagation();
        create('page', { parentId: item.id });
      };

      const manage = element('button', 'ww-tree-move', '⋮');
      manage.type = 'button';
      manage.title = '管理或移动“' + item.title + '”';
      manage.setAttribute('aria-label', '管理词条 ' + item.title);
      manage.onclick = e => {
        e.stopPropagation();
        openEntryDialog(item.id);
      };

      actions.append(addChild, manage);
      row.append(toggle, button, actions);
      node.append(row);
      container.append(node);

      if (children.length && !isCollapsed) {
        const ul = element('ul', 'ww-tree-children');
        node.append(ul);
        draw(item.id, ul, depth + 1);
      }
    }
  }

  draw(null, holder, 0);
  $('.ww-empty').hidden = all.length > 0;
}

$('.ww-search-scope-toggle').onclick = () => {
  sidebarSearchScope = sidebarSearchScope === 'current' ? 'all' : 'current';
  sidebarSelected = 0;
  updateNavigation();
  $('.ww-search-input').focus();
};

$('.ww-search-input').addEventListener('keydown', e => {
  const query = $('.ww-search-input').value.trim();
  if (!query) return;
  if (e.key === 'ArrowDown' && sidebarResults.length) {
    e.preventDefault();
    sidebarSelected = (sidebarSelected + 1) % sidebarResults.length;
    renderSidebarSearch(query);
    $('.ww-search-results .is-selected')?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'ArrowUp' && sidebarResults.length) {
    e.preventDefault();
    sidebarSelected = (sidebarSelected - 1 + sidebarResults.length) % sidebarResults.length;
    renderSidebarSearch(query);
    $('.ww-search-results .is-selected')?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && sidebarResults.length) {
    e.preventDefault();
    const chosen = sidebarResults[sidebarSelected];
    if (chosen?.kind === 'entry') openSearchResult(chosen.item);
    else if (chosen?.kind === 'create') create('page', { name: chosen.name });
  } else if (e.key === 'Escape') {
    e.preventDefault();
    $('.ww-search-input').value = '';
    updateSearchClear();
    updateNavigation();
  }
});

// Command Search Palette (Ctrl+K)
const searchDialog = $('.ww-search-dialog');
const paletteInput = $('#ww-palette-input');
const paletteList = $('.ww-palette-list');
const paletteCats = $('.ww-palette-cats');
const paletteStatus = $('.ww-palette-status');
const paletteClear = $('.ww-palette-clear');

function renderPaletteCategories() {
  const worldNames = paletteScope === 'all' ? Object.keys(pages) : [world];
  const cats = new Set();
  for (const wn of worldNames) {
    for (const rec of Object.values(pages[wn] || {})) {
      if (rec.category) cats.add(rec.category);
    }
  }
  const catList = [...cats];
  if (paletteCategory && !cats.has(paletteCategory)) paletteCategory = '';
  paletteCats.hidden = catList.length <= 1;
  paletteCats.replaceChildren();
  if (paletteCats.hidden) return;

  const allChip = element('button', 'ww-cat-chip' + (!paletteCategory ? ' is-active' : ''), '全部标签');
  allChip.type = 'button';
  allChip.onclick = () => {
    paletteCategory = '';
    paletteSelected = 0;
    renderPalette();
    paletteInput.focus();
  };
  paletteCats.append(allChip);

  for (const cat of catList) {
    const chip = element('button', 'ww-cat-chip' + (paletteCategory === cat ? ' is-active' : ''), cat);
    chip.type = 'button';
    chip.onclick = () => {
      paletteCategory = paletteCategory === cat ? '' : cat;
      paletteSelected = 0;
      renderPalette();
      paletteInput.focus();
    };
    paletteCats.append(chip);
  }
}

function getRecentSearchItems() {
  const items = [];
  for (const ref of recentEntries) {
    if (paletteScope === 'current' && ref.world !== world) continue;
    const worldEntries = Object.values(pages[ref.world] || {});
    const found = worldEntries.find(e => e.id === ref.id);
    if (!found) continue;
    if (paletteCategory && found.category !== paletteCategory) continue;
    const plain = WikiSearch.htmlToPlainText(found.html);
    items.push({
      world: ref.world,
      entry: found,
      ancestors: WikiDomain.ancestors(worldEntries, found.id).map(a => a.title),
      score: 0,
      matchSource: 'recent',
      sourceLabel: '最近查看',
      snippet: plain.slice(0, 74) + (plain.length > 74 ? '…' : ''),
      tokens: [],
      jumpTerm: '',
    });
  }
  return items;
}

function renderPalette() {
  const query = paletteInput.value.trim();
  paletteClear.hidden = !paletteInput.value;

  $$('.ww-scope-pill').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.scope === paletteScope);
  });
  renderPaletteCategories();

  let items = [];
  let sectionTitle = '';
  if (!query && !paletteCategory) {
    const recent = getRecentSearchItems();
    if (recent.length) {
      items = recent;
      sectionTitle = '最近访问';
    } else {
      const res = WikiSearch.search({
        pages,
        currentWorld: world,
        query: '',
        scope: paletteScope,
        limit: 12,
      });
      items = res.items;
      sectionTitle = paletteScope === 'all' ? '全部亚空间词条' : `${world} 词条`;
    }
    paletteStatus.textContent = items.length ? `共 ${items.length} 项快速跳转` : '';
  } else {
    const res = WikiSearch.search({
      pages,
      currentWorld: world,
      query,
      scope: paletteScope,
      category: paletteCategory,
      limit: 40,
    });
    items = res.items;
    paletteStatus.textContent = res.total
      ? `找到 ${res.total} 条匹配` + (res.total > items.length ? `（显示前 ${items.length} 条）` : '')
      : '没有找到匹配词条';
  }

  paletteResults = items.map(item => ({ kind: 'entry', item }));
  if (query && canOfferQuickCreate(query)) {
    paletteResults.push({ kind: 'create', name: query });
  }
  if (paletteSelected >= paletteResults.length) paletteSelected = 0;

  paletteList.replaceChildren();
  if (sectionTitle && items.length) {
    paletteList.append(element('div', 'ww-palette-section-label', sectionTitle));
  }

  if (!paletteResults.length) {
    const empty = element('div', 'ww-palette-empty');
    empty.append(
      element('span', '', query ? `没有找到与“${query}”相关的内容` : '当前筛选条件下暂无词条')
    );
    if (paletteScope === 'current' && Object.keys(pages).length > 1) {
      const switchBtn = element('button', 'ww-button', '在全部亚空间中搜索');
      switchBtn.type = 'button';
      switchBtn.onclick = () => {
        paletteScope = 'all';
        paletteSelected = 0;
        renderPalette();
        paletteInput.focus();
      };
      empty.append(switchBtn);
    }
    paletteList.append(empty);
    return;
  }

  paletteResults.forEach((entryObj, idx) => {
    const isSel = idx === paletteSelected;
    if (entryObj.kind === 'create') {
      const btn = element(
        'button',
        'ww-palette-create' + (isSel ? ' is-selected' : ''),
        `＋ 在「${world}」中新建词条「${entryObj.name}」`
      );
      btn.type = 'button';
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(isSel));
      btn.onclick = () => {
        searchDialog.close();
        create('page', { name: entryObj.name });
      };
      paletteList.append(btn);
      return;
    }

    const { item } = entryObj;
    const row = element('button', 'ww-palette-item' + (isSel ? ' is-selected' : ''));
    row.type = 'button';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(isSel));

    const top = element('div', 'ww-palette-item-top');
    const titleEl = element('span', 'ww-palette-item-title');
    appendHighlighted(titleEl, item.entry.title, item.tokens);
    top.append(titleEl);
    if (paletteScope === 'all') {
      top.append(element('span', 'ww-search-tag is-world', item.world));
    }
    if (isEntryEffectivelyDraft(item.entry, Object.values(pages[item.world] || {}))) {
      top.append(element('span', 'ww-search-tag is-draft', '草稿'));
    }
    if (item.entry.category) {
      top.append(element('span', 'ww-search-tag', item.entry.category));
    }
    top.append(element('span', 'ww-search-tag is-source', item.sourceLabel));
    row.append(top);

    if (item.ancestors.length) {
      row.append(element('div', 'ww-palette-item-path', item.world + ' / ' + item.ancestors.join(' / ')));
    }
    if (item.snippet) {
      const snip = element('div', 'ww-palette-item-snippet');
      appendHighlighted(snip, item.snippet, item.tokens);
      row.append(snip);
    }

    row.onmouseenter = () => {
      paletteSelected = idx;
      paletteList.querySelectorAll('.is-selected').forEach(el => el.classList.remove('is-selected'));
      row.classList.add('is-selected');
    };
    row.onclick = () => openSearchResult(item);
    paletteList.append(row);
  });
}

function openSearchPalette(initialQuery = '') {
  saveCurrent();
  paletteSelected = 0;
  paletteCategory = '';
  paletteInput.value = initialQuery;
  renderPalette();
  if (!searchDialog.open) searchDialog.showModal();
  paletteInput.focus();
  if (initialQuery) paletteInput.select();
}

paletteInput.addEventListener('input', () => {
  paletteSelected = 0;
  renderPalette();
});
paletteClear.onclick = () => {
  paletteInput.value = '';
  paletteSelected = 0;
  renderPalette();
  paletteInput.focus();
};
$('.ww-close-palette').onclick = () => searchDialog.close();
$$('.ww-scope-pill').forEach(btn => {
  btn.onclick = () => {
    paletteScope = btn.dataset.scope;
    paletteSelected = 0;
    renderPalette();
    paletteInput.focus();
  };
});

searchDialog.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' && paletteResults.length) {
    e.preventDefault();
    paletteSelected = (paletteSelected + 1) % paletteResults.length;
    renderPalette();
    paletteList.querySelector('.is-selected')?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'ArrowUp' && paletteResults.length) {
    e.preventDefault();
    paletteSelected = (paletteSelected - 1 + paletteResults.length) % paletteResults.length;
    renderPalette();
    paletteList.querySelector('.is-selected')?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && paletteResults.length) {
    e.preventDefault();
    const chosen = paletteResults[paletteSelected];
    if (chosen?.kind === 'entry') openSearchResult(chosen.item);
    else if (chosen?.kind === 'create') {
      searchDialog.close();
      create('page', { name: chosen.name });
    }
  } else if (e.key === 'Tab' && Object.keys(pages).length > 1) {
    e.preventDefault();
    paletteScope = paletteScope === 'current' ? 'all' : 'current';
    paletteSelected = 0;
    renderPalette();
  }
});

// Tree drag-and-drop & hierarchy movement
function moveEntry(id, parentId, index) {
  if (guest) return;
  try {
    WikiDomain.move(entries(), id, parentId, index);
    if (parentId) collapsedEntries.delete(parentId);
    updateNavigation();
    renderBreadcrumb();
    renderSubEntries();
    persist();
    announce('已移动“' + entryName(id) + '”，下级词条已随同保留。');
  } catch (error) {
    announce(error.message, true);
  }
}

const tree = $('.ww-tree');

function clearDragMarks() {
  tree.querySelectorAll('[data-drop]').forEach(el => delete el.dataset.drop);
}

tree.addEventListener('dragstart', e => {
  const row = e.target.closest('.ww-tree-row');
  if (!row || guest || $('.ww-search-input').value.trim()) {
    e.preventDefault();
    return;
  }
  draggedId = row.dataset.id;
  dragSourceWorld = world;
  dragBlocked = WikiDomain.descendants(entries(), draggedId);
  dragBlocked.add(draggedId);
  e.dataTransfer.setData('text/plain', draggedId);
  e.dataTransfer.effectAllowed = 'move';
  row.classList.add('is-dragging');
  tree.classList.add('is-dragging-tree');
});

tree.addEventListener('dragend', () => {
  draggedId = null;
  dragSourceWorld = null;
  dragBlocked = new Set();
  clearDragMarks();
  tree.classList.remove('is-dragging-tree');
  tree.querySelectorAll('.is-dragging').forEach(el => el.classList.remove('is-dragging'));
});

function dropPosition(e) {
  const row = e.target.closest('.ww-tree-row');
  if (!row) return null;
  const r = row.getBoundingClientRect();
  const portion = (e.clientY - r.top) / r.height;
  return { row, mode: portion < 0.25 ? 'before' : portion > 0.75 ? 'after' : 'inside' };
}

tree.addEventListener('dragover', e => {
  if (!draggedId || guest || dragSourceWorld !== world) return;
  const rootDrop = e.target.closest('.ww-root-drop');
  const target = dropPosition(e);
  if (!rootDrop && !target) return;
  if (target && dragBlocked.has(target.row.dataset.id)) {
    clearDragMarks();
    return;
  }
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  clearDragMarks();
  if (rootDrop) rootDrop.dataset.drop = 'inside';
  else target.row.dataset.drop = target.mode;
});

tree.addEventListener('drop', e => {
  if (!draggedId || guest || dragSourceWorld !== world) return;
  e.preventDefault();
  const id = draggedId;
  const target = dropPosition(e);
  clearDragMarks();
  tree.classList.remove('is-dragging-tree');
  if (e.target.closest('.ww-root-drop')) {
    moveEntry(id, null, Number.MAX_SAFE_INTEGER);
  } else if (target && !dragBlocked.has(target.row.dataset.id)) {
    const entry = entryById(target.row.dataset.id);
    if (entry && entry.id !== id) {
      if (target.mode === 'inside') {
        moveEntry(id, entry.id, Number.MAX_SAFE_INTEGER);
      } else {
        const siblings = WikiDomain.children(entries(), entry.parentId).filter(item => item.id !== id);
        const idx = siblings.findIndex(item => item.id === entry.id) + (target.mode === 'after' ? 1 : 0);
        moveEntry(id, entry.parentId, idx);
      }
    }
  }
  draggedId = null;
  dragSourceWorld = null;
  dragBlocked = new Set();
});

// Unified Entry Management Dialog (Rename / Category / Move / Delete)
const entryDialog = $('.ww-entry-dialog');

function fillParentOptions(select, excludeId = null) {
  select.replaceChildren(new Option('亚空间记录（顶层）', ''));
  const blocked = excludeId ? WikiDomain.descendants(entries(), excludeId) : new Set();
  if (excludeId) blocked.add(excludeId);
  function add(parent, depth) {
    for (const e of WikiDomain.children(entries(), parent)) {
      if (blocked.has(e.id)) continue;
      select.add(new Option('　'.repeat(Math.min(depth, 8)) + e.title, e.id));
      add(e.id, depth + 1);
    }
  }
  add(null, 0);
}

function fillMovePositions(selectedIndex = 'keep') {
  const parent = $('#ww-move-parent').value || null;
  const select = $('#ww-move-position');
  const current = entryById(manageEntryId);
  const siblings = WikiDomain.children(entries(), parent).filter(e => e.id !== manageEntryId);
  select.replaceChildren();
  siblings.forEach((e, i) => select.add(new Option('放在“' + e.title + '”之前', String(i))));
  select.add(new Option('放到最后', 'end'));
  if (selectedIndex === 'keep' && current && current.parentId === parent) {
    const allSibs = WikiDomain.children(entries(), parent);
    const curPos = allSibs.findIndex(e => e.id === manageEntryId);
    select.value = curPos >= siblings.length || curPos < 0 ? 'end' : String(curPos);
  } else {
    select.value = 'end';
  }
}

function syncEntryReorderButtons() {
  const entry = entryById(manageEntryId);
  if (!entry) return;
  const all = entries();
  const siblings = WikiDomain.children(all, entry.parentId);
  const idx = siblings.findIndex(e => e.id === entry.id);
  const upBtn = $('[data-entry-move="up"]');
  const downBtn = $('[data-entry-move="down"]');
  const indentBtn = $('[data-entry-move="indent"]');
  const outdentBtn = $('[data-entry-move="outdent"]');
  if (upBtn) upBtn.disabled = idx <= 0;
  if (downBtn) downBtn.disabled = idx < 0 || idx >= siblings.length - 1;
  if (indentBtn) indentBtn.disabled = idx <= 0;
  if (outdentBtn) outdentBtn.disabled = entry.parentId === null;
}

function openEntryDialog(id) {
  if (guest) return;
  const entry = entryById(id);
  if (!entry) return;
  manageEntryId = id;
  $('.ww-entry-dialog-title').textContent = '管理词条 · ' + entry.title;
  $('#ww-entry-rename').value = entry.title;
  $('#ww-entry-category').value = entry.category || '词条';
  $('#ww-categories').replaceChildren(
    ...[...new Set(entries().map(e => e.category).filter(Boolean))].map(name => new Option(name, name))
  );
  fillParentOptions($('#ww-move-parent'), id);
  $('#ww-move-parent').value = entry.parentId || '';
  fillMovePositions('keep');
  $('#ww-entry-visibility').value = WikiDomain.normalizeVisibility(entry.visibility);
  syncEntryReorderButtons();
  $('.ww-entry-error').textContent = '';

  const descCount = WikiDomain.descendants(entries(), id).size;
  const cascadeBtn = $('.ww-delete-entry-cascade');
  const promoteBtn = $('.ww-delete-entry');
  if (descCount > 0) {
    $('.ww-delete-entry-hint').textContent =
      `此词条下有 ${descCount} 个下级词条。可仅删除本词条（下级自动上移一层），或连同下级一起删除。`;
    promoteBtn.querySelector('span').textContent = '仅删除本词条';
    cascadeBtn.textContent = `连同 ${descCount} 个下级删除`;
    cascadeBtn.hidden = false;
  } else {
    $('.ww-delete-entry-hint').textContent = '删除后无法撤销，建议重要修改前导出 JSON 备份。';
    promoteBtn.querySelector('span').textContent = '删除词条';
    cascadeBtn.hidden = true;
  }

  entryDialog.showModal();
  $('#ww-entry-rename').focus();
}

$('#ww-move-parent').onchange = () => fillMovePositions('end');
$$('[data-entry-move]').forEach(btn => {
  btn.onclick = () => {
    const entry = entryById(manageEntryId);
    if (!entry) return;
    const all = entries();
    const siblings = WikiDomain.children(all, entry.parentId);
    const idx = siblings.findIndex(e => e.id === entry.id);
    const op = btn.dataset.entryMove;
    try {
      if (op === 'up' && idx > 0) {
        WikiDomain.move(all, entry.id, entry.parentId, idx - 1);
      } else if (op === 'down' && idx >= 0 && idx < siblings.length - 1) {
        WikiDomain.move(all, entry.id, entry.parentId, idx + 1);
      } else if (op === 'indent' && idx > 0) {
        const newParent = siblings[idx - 1];
        WikiDomain.move(all, entry.id, newParent.id, Number.MAX_SAFE_INTEGER);
        collapsedEntries.delete(newParent.id);
      } else if (op === 'outdent' && entry.parentId !== null) {
        const parent = entryById(entry.parentId);
        if (!parent) return;
        const grandSibs = WikiDomain.children(all, parent.parentId);
        const pIdx = grandSibs.findIndex(e => e.id === parent.id);
        WikiDomain.move(all, entry.id, parent.parentId, pIdx + 1);
      } else {
        return;
      }
      fillParentOptions($('#ww-move-parent'), entry.id);
      $('#ww-move-parent').value = entry.parentId || '';
      fillMovePositions('keep');
      syncEntryReorderButtons();
      updateNavigation();
      renderBreadcrumb();
      renderSubEntries();
      persist();
      announce('已调整“' + entry.title + '”的位置。');
    } catch (error) {
      $('.ww-entry-error').textContent = error.message;
    }
  };
});
$('.ww-close-entry').onclick = () => entryDialog.close();
$('.ww-cancel-entry').onclick = () => entryDialog.close();
$('.ww-entry-add-child').onclick = () => {
  const parentId = manageEntryId;
  entryDialog.close();
  create('page', { parentId });
};

function syncRenamedLinks(worldName, entryId, newTitle) {
  const parser = new DOMParser();
  for (const record of Object.values(pages[worldName] || {})) {
    if (!record.html || !record.html.includes(entryId)) continue;
    const doc = parser.parseFromString(record.html, 'text/html');
    let changed = false;
    doc.body.querySelectorAll('a[data-entry-id]').forEach(link => {
      if (link.dataset.entryId === entryId) {
        link.dataset.entry = newTitle;
        changed = true;
      }
    });
    if (changed) record.html = doc.body.innerHTML;
  }
}

$('.ww-entry-form').onsubmit = e => {
  e.preventDefault();
  const entry = entryById(manageEntryId);
  if (!entry) return;
  saveCurrent();
  const oldTitle = entry.title;
  const newTitle = $('#ww-entry-rename').value.trim();
  const newCategory = $('#ww-entry-category').value.trim() || '词条';
  const newParent = $('#ww-move-parent').value || null;
  const posValue = $('#ww-move-position').value;
  const newIndex = posValue === 'end' ? Number.MAX_SAFE_INTEGER : Number(posValue);
  const errorEl = $('.ww-entry-error');
  errorEl.textContent = '';

  try {
    const all = entries();
    if (newTitle !== oldTitle) {
      WikiDomain.renameEntry(all, entry.id, newTitle);
      delete pages[world][oldTitle];
      pages[world][newTitle] = entry;
      if (entry.info && entry.info.title === oldTitle) entry.info.title = newTitle;
      if (page === oldTitle) page = newTitle;
      syncRenamedLinks(world, entry.id, newTitle);
    }
    entry.category = newCategory.slice(0, 100);
    entry.visibility = WikiDomain.normalizeVisibility($('#ww-entry-visibility').value);
    WikiDomain.move(all, entry.id, newParent, newIndex);
    if (newParent) collapsedEntries.delete(newParent);
    entryDialog.close();
    if (page === entry.title) openPage(entry.title, { skipPersist: true });
    else {
      syncVisibilityControls();
      updateNavigation();
      renderBreadcrumb();
      renderSubEntries();
    }
    persist();
    announce('词条设置已更新。');
  } catch (error) {
    errorEl.textContent = error.message;
  }
};

function handleDeleteEntry(strategy) {
  const entry = entryById(manageEntryId);
  if (!entry) return;
  const descCount = WikiDomain.descendants(entries(), entry.id).size;
  const confirmMsg =
    strategy === 'cascade' && descCount > 0
      ? `确定要删除“${entry.title}”及其全部 ${descCount} 个下级词条吗？此操作无法撤销。`
      : descCount > 0
        ? `确定要删除“${entry.title}”吗？其 ${descCount} 个下级词条将自动移至上一层级。`
        : `确定要删除词条“${entry.title}”吗？此操作无法撤销。`;
  if (!confirm(confirmMsg)) return;

  saveCurrent();
  const list = entries();
  try {
    const removedIds = WikiDomain.deleteEntry(list, entry.id, strategy);
    const activeDeleted = page && removedIds.has(pages[world]?.[page]?.id);
    for (const [title, rec] of Object.entries(pages[world])) {
      if (removedIds.has(rec.id)) {
        delete pages[world][title];
        collapsedEntries.delete(rec.id);
      }
    }
    entryDialog.close();
    if (activeDeleted) {
      page = null;
      openFirstPage();
    } else {
      updateNavigation();
      renderBreadcrumb();
      renderSubEntries();
      if (page) openPage(page, { skipPersist: true });
    }
    persist();
    announce(
      removedIds.size > 1
        ? `已删除“${entry.title}”及 ${removedIds.size - 1} 个下级词条。`
        : `已删除词条“${entry.title}”。`
    );
  } catch (error) {
    $('.ww-entry-error').textContent = error.message;
  }
}

$('.ww-delete-entry').onclick = () => handleDeleteEntry('promote');
$('.ww-delete-entry-cascade').onclick = () => handleDeleteEntry('cascade');
