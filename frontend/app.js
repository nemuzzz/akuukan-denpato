(() => {
  const root = document.getElementById('world-wiki');
  const $ = s => root.querySelector(s);
  const $$ = s => Array.from(root.querySelectorAll(s));
  const prose = $('.ww-prose');
  const seedView = WikiDomain.toView(WIKI_SEED);

  let page = seedView.page;
  let world = seedView.world;
  let editing = false;
  let guest = false;
  let creation = 'page';
  let range = null;
  let restoring = false;
  let toastTimer = 0;

  const pages = seedView.pages;
  const worldIds = seedView.worldIds;
  const worldThemes = seedView.worldThemes;

  function announce(text, isError = false) {
    const toast = $('.ww-toast');
    const msg = $('.ww-announcement');
    clearTimeout(toastTimer);
    msg.textContent = text;
    toast.toggleAttribute('data-error', !!isError);
    toast.hidden = !text;
    if (text) {
      toastTimer = setTimeout(() => {
        toast.hidden = true;
      }, isError ? 5200 : 3400);
    }
  }

  function setDrawer(open) {
    root.classList.toggle('is-drawer-open', !!open);
    $('.ww-drawer-backdrop').hidden = !open;
    $('.ww-menu-toggle').setAttribute('aria-expanded', String(!!open));
  }

  $('.ww-menu-toggle').onclick = () => setDrawer(!root.classList.contains('is-drawer-open'));
  $('.ww-drawer-backdrop').onclick = () => setDrawer(false);

  const validColor = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
  function channels(hex) {
    return [1, 3, 5].map(n => parseInt(hex.slice(n, n + 2), 16));
  }
  function luminance(rgb) {
    return rgb
      .map(v => {
        v /= 255;
        return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      })
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  }
  function mix(hex, white) {
    return (
      '#' +
      channels(hex)
        .map(v => Math.round(v + (255 - v) * white).toString(16).padStart(2, '0'))
        .join('')
    );
  }
  function readableAccent(hex) {
    let rgb = channels(hex);
    while (1.05 / (luminance(rgb) + 0.05) < 4.5) rgb = rgb.map(v => Math.floor(v * 0.9));
    return '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');
  }
  function applyTheme(color = worldThemes[world] || '#2563eb') {
    if (!validColor(color)) return;
    const lum = luminance(channels(color));
    Object.entries({
      '--w-tint': color,
      '--w-accent': readableAccent(color),
      '--w-button': color,
      '--w-button-text': lum > 0.179 ? '#111111' : '#ffffff',
      '--w-sidebar': mix(color, 0.96),
      '--w-soft': mix(color, 0.90),
      '--w-line': mix(color, 0.80),
    }).forEach(([key, value]) => root.style.setProperty(key, value));
  }

  /* LOCAL_STORAGE */

  function setupBackdropClose(dialog, onClose) {
    dialog.addEventListener('click', e => {
      if (e.target === dialog) {
        if (onClose) onClose();
        else dialog.close();
      }
    });
  }

  function toc() {
    const tocBox = $('.ww-toc');
    const nav = $('.ww-toc-links');
    nav.replaceChildren();
    const headings = prose.querySelectorAll('h2,h3');
    tocBox.hidden = !headings.length;
    headings.forEach((h, i) => {
      h.id = 'ww-section-' + i;
      const a = document.createElement('a');
      a.href = '#' + h.id;
      a.textContent = h.textContent;
      a.style.paddingLeft = h.tagName === 'H3' ? '12px' : '0';
      a.onclick = e => {
        e.preventDefault();
        h.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      nav.append(a);
    });
  }

  function syncToolbarState() {
    if (!editing) return;
    $$('[data-command]').forEach(btn => {
      const cmd = btn.dataset.command;
      if (['bold', 'italic', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'].includes(cmd)) {
        let active = false;
        try {
          active = document.queryCommandState(cmd);
        } catch {
          active = false;
        }
        btn.classList.toggle('is-active', active);
      }
    });
    const sel = window.getSelection();
    if (sel.rangeCount && prose.contains(sel.anchorNode)) {
      const node = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
      const block = node?.closest?.('h2,h3,blockquote,p');
      const tag = block && prose.contains(block) ? block.tagName.toLowerCase() : 'p';
      if (['p', 'h2', 'h3', 'blockquote'].includes(tag)) {
        $('.ww-format').value = tag;
      }
    }
  }

  function decorateProseLinks() {
    const currentEntries = entries();
    const byId = new Map(currentEntries.map(e => [e.id, e]));
    prose.querySelectorAll('a[data-entry],a[data-entry-id]').forEach(link => {
      const entry =
        (link.dataset.entryId && byId.get(link.dataset.entryId)) ||
        (link.dataset.entry && pages[world]?.[link.dataset.entry]) ||
        null;
      if (entry) {
        link.dataset.entryId = entry.id;
        link.dataset.entry = entry.title;
        link.classList.remove('ww-missing-link');
        link.removeAttribute('title');
      } else {
        link.classList.add('ww-missing-link');
        link.title = guest ? '词条尚未创建' : '词条尚未创建，点击可立即新建';
      }
    });
  }

  function mode(edit) {
    editing = edit && !guest && !!page;
    prose.contentEditable = String(editing);
    prose.setAttribute('aria-label', editing ? '可编辑词条正文' : '词条正文');
    $('.ww-editor-tools').hidden = !editing;
    $('.ww-edit').classList.toggle('is-active', editing);
    $('.ww-edit').setAttribute('aria-selected', String(editing));
    $('.ww-read').classList.toggle('is-active', !editing);
    $('.ww-read').setAttribute('aria-selected', String(!editing));
    $('.ww-save-status').textContent = editing ? '编辑中 · Ctrl+S 保存' : '阅读中';
    if (editing) {
      clearInPageHighlights();
      hideInfoPreview();
      prose.focus();
      syncToolbarState();
    } else {
      hideWikiLinkPopup();
      hideTableBar();
      deselectImage();
      decorateProseLinks();
      toc();
    }
  }

  function saveCurrent() {
    if (editing && pages[world]?.[page]) {
      pages[world][page].html = cleanHTML(prose.innerHTML);
    }
  }

  function syncVisibilityControls() {
    const current = page ? pages[world]?.[page] : null;
    const badge = $('.ww-draft-badge');
    const btn = $('.ww-toggle-visibility');
    if (!current) {
      if (badge) badge.hidden = true;
      if (btn) btn.hidden = true;
      return;
    }
    const all = entries();
    const ownDraft = WikiDomain.normalizeVisibility(current.visibility) === 'draft';
    const effDraft = isEntryEffectivelyDraft(current, all);
    if (badge) {
      badge.hidden = !effDraft;
      badge.textContent = ownDraft ? '草稿 · 仅编辑可见' : '上级为草稿 · 仅编辑可见';
    }
    if (btn) {
      btn.hidden = guest;
      btn.classList.toggle('is-draft', ownDraft);
      btn.title = ownDraft
        ? '当前为草稿（仅编辑端可见），点击设为公开'
        : effDraft
          ? '本词条设为公开，但上级词条为草稿'
          : '当前公开可见，点击转为草稿';
      const span = btn.querySelector('span');
      if (span) span.textContent = ownDraft ? '草稿' : '公开';
    }
  }

  function openPage(name, options = {}) {
    if (!safeName(name) || !Object.hasOwn(pages[world] || {}, name)) return;
    const changed = page !== name;
    saveCurrent();
    clearInPageHighlights();
    hideInfoPreview();
    hideWikiLinkPopup();
    hideTableBar();
    deselectImage();
    page = name;
    const data = pages[world][page];
    recordRecent(world, data.id);
    prose.innerHTML = cleanHTML(data.html);
    hydrateAssetImages(prose);
    decorateProseLinks();
    $('.ww-title').textContent = page;
    $('.ww-category').textContent = data.category || '词条';
    $('.ww-seal').textContent = page.slice(0, 1);
    $('.ww-entry-settings').hidden = guest;
    syncVisibilityControls();
    renderBreadcrumb();
    renderCurrentInfo();
    renderSubEntries();
    updateNavigation();
    mode(false);
    if (!options.skipPersist && changed && !isGitHubMode) persist();
  }

  function escapeText(s) {
    const p = document.createElement('span');
    p.textContent = s;
    return p.innerHTML;
  }

  /* TREE_NAVIGATION */

  function guestMode(value) {
    if (value) {
      saveCurrent();
      mode(false);
    }
    guest = value;
    $('.ww-guest-banner').hidden = !guest;
    $$(
      '.ww-edit,.ww-share,.ww-new,.ww-new-inline,.ww-add-world,.ww-manage-world,.ww-edit-info,.ww-theme-settings,.ww-entry-settings,.ww-toggle-visibility,.ww-add-sub-entry'
    ).forEach(el => {
      el.hidden =
        guest ||
        (el.classList.contains('ww-entry-settings') && !page) ||
        (el.classList.contains('ww-toggle-visibility') && !page) ||
        (el.classList.contains('ww-edit-info') && !page);
    });
    $('.ww-view span').textContent = guest ? '退出预览' : '访客预览';
    $('.ww-avatar').textContent = guest ? '客' : '我';
    syncVisibilityControls();
    decorateProseLinks();
    renderSubEntries();
    updateNavigation();
  }

  root.addEventListener('click', e => {
    const target = e.target.closest('[data-page],[data-entry],[data-entry-id]');
    if (target) {
      if (editing && prose.contains(target)) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      openEntryLink(target);
    }
  });

  $('.ww-brand').onclick = e => {
    e.preventDefault();
    openFirstPage();
  };
  $('.ww-edit').onclick = () => {
    if (!page) return;
    mode(true);
  };
  $('.ww-read').onclick = () => {
    const wasDirty = dirty;
    saveCurrent();
    mode(false);
    if (wasDirty) persist();
  };
  $('.ww-save').onclick = () => {
    saveCurrent();
    mode(false);
    persist();
    announce('修改已保存。');
  };
  $('.ww-view').onclick = () => guestMode(!guest);
  $('.ww-exit-guest').onclick = () => guestMode(false);
  $('.ww-entry-settings').onclick = () => {
    if (page && pages[world]?.[page]) openEntryDialog(pages[world][page].id);
  };
  $('.ww-toggle-visibility').onclick = () => {
    if (guest || !page || !pages[world]?.[page]) return;
    const entry = pages[world][page];
    const next = WikiDomain.normalizeVisibility(entry.visibility) === 'draft' ? 'public' : 'draft';
    entry.visibility = next;
    syncVisibilityControls();
    updateNavigation();
    renderSubEntries();
    persist();
    announce(next === 'draft' ? '已转为草稿（公开站与默认分享将隐藏此词条及下级）。' : '已设为公开。');
  };
  $('.ww-add-sub-entry').onclick = () => {
    if (page && pages[world]?.[page]) create('page', { parentId: pages[world][page].id });
  };

  $('#ww-world').onchange = e => {
    saveCurrent();
    mode(false);
    world = e.target.value;
    pages[world] ??= Object.create(null);
    applyTheme();
    $('.ww-search-input').value = '';
    updateSearchClear();
    updateNavigation();
    openFirstPage();
    if (!isGitHubMode) persist();
  };

  $('.ww-search-input').oninput = () => {
    sidebarSelected = 0;
    updateSearchClear();
    updateNavigation();
  };
  $('.ww-search-clear').onclick = () => {
    sidebarSelected = 0;
    $('.ww-search-input').value = '';
    updateSearchClear();
    updateNavigation();
    $('.ww-search-input').focus();
  };
  $('.ww-quick-search-btn').onclick = () => openSearchPalette();

  // Create Entry / World Dialog
  const createDialog = $('.ww-create-dialog');
  const createPreset = $('#ww-create-theme-preset');
  const createColor = $('#ww-create-theme-color');
  const createThemeWrap = $('.ww-create-theme');

  createPreset.onchange = () => {
    if (validColor(createPreset.value)) createColor.value = createPreset.value;
  };
  createColor.oninput = () => {
    createPreset.value = Array.from(createPreset.options).some(o => o.value === createColor.value)
      ? createColor.value
      : 'custom';
  };

  function create(type, prefill = {}) {
    if (guest) return;
    creation = type;
    $('.ww-create-title').textContent = type === 'world' ? '创建亚空间' : '新建词条';
    $('.ww-create-kind-wrap').hidden = type === 'world';
    $('.ww-create-parent').hidden = type === 'world';
    $('.ww-create-visibility').hidden = type === 'world';
    createThemeWrap.hidden = type !== 'world';
    $('.ww-create-hint').textContent =
      type === 'world'
        ? '每个亚空间拥有独立的词条树、主题色与资讯卡体系。'
        : '创建后自动保存，可随时在目录中拖动或通过 ⋮ 调整层级。';
    $('.ww-create-error').textContent = '';

    if (type === 'page') {
      fillParentOptions($('#ww-parent'));
      const defaultParent = prefill.parentId !== undefined ? prefill.parentId || '' : pages[world]?.[page]?.id || '';
      $('#ww-parent').value = defaultParent;
      const parentEntry = defaultParent ? entryById(defaultParent) : null;
      $('#ww-create-visibility').value =
        prefill.visibility || (isEntryEffectivelyDraft(parentEntry) ? 'draft' : 'public');
      $('#ww-kind').value = prefill.category || '词条';
      $('#ww-categories').replaceChildren(
        ...[...new Set(entries().map(e => e.category).filter(Boolean))].map(name => new Option(name, name))
      );
    } else {
      createColor.value = '#2563eb';
      createPreset.value = '#2563eb';
    }

    $('#ww-name').value = prefill.name || '';
    createDialog.showModal();
    $('#ww-name').focus();
    if (prefill.name) $('#ww-name').select();
  }

  $('.ww-new').onclick = () => create('page');
  $('.ww-new-inline').onclick = () => create('page');
  $('.ww-add-world').onclick = () => create('world');
  $('.ww-close-create').onclick = () => createDialog.close();
  $('.ww-cancel-create').onclick = () => createDialog.close();
  setupBackdropClose(createDialog);

  $('.ww-create-form').onsubmit = e => {
    e.preventDefault();
    const name = $('#ww-name').value.trim();
    const errEl = $('.ww-create-error');
    errEl.textContent = '';
    if (!safeName(name)) {
      errEl.textContent = '请填写有效的名称（1～100 个字符）。';
      return;
    }
    if (creation === 'world') {
      if (Object.hasOwn(pages, name)) {
        errEl.textContent = '该亚空间名称已存在。';
        return;
      }
      saveCurrent();
      mode(false);
      pages[name] = Object.create(null);
      worldIds[name] = WikiDomain.id();
      worldThemes[name] = createColor.value;
      world = name;
      page = null;
      const title = '序章';
      pages[name][title] = {
        id: WikiDomain.id(),
        title,
        parentId: null,
        position: 0,
        html: '<p>在这里记录「' + escapeText(name) + '」的世界观设定。</p>',
        category: '词条',
        visibility: 'public',
        info: WikiDomain.defaultInfo(title),
      };
      $('#ww-world').add(new Option(name, name));
      $('#ww-world').value = name;
      applyTheme();
      $('.ww-search-input').value = '';
      updateSearchClear();
      openPage(title, { skipPersist: true });
      createDialog.close();
      setDrawer(false);
      persist();
      announce('已创建亚空间“' + name + '”。');
    } else {
      if (Object.hasOwn(pages[world], name)) {
        errEl.textContent = '当前亚空间中已存在同名词条。';
        return;
      }
      const parentId = $('#ww-parent').value || null;
      const category = ($('#ww-kind').value.trim() || '词条').slice(0, 100);
      const visibility = WikiDomain.normalizeVisibility($('#ww-create-visibility').value);
      pages[world][name] = {
        id: WikiDomain.id(),
        title: name,
        parentId,
        position: WikiDomain.children(entries(), parentId).length,
        html: '<p>写下关于“' + escapeText(name) + '”的设定。</p>',
        category,
        visibility,
        info: WikiDomain.defaultInfo(name, category),
      };
      if (parentId) collapsedEntries.delete(parentId);
      $('.ww-search-input').value = '';
      updateSearchClear();
      createDialog.close();
      setDrawer(false);
      openPage(name, { skipPersist: true });
      mode(true);
      persist();
      announce('已创建词条“' + name + '”，进入编辑模式。');
    }
  };

  // World Management Dialog (Rename / Delete)
  const worldDialog = $('.ww-world-dialog');
  setupBackdropClose(worldDialog);
  $('.ww-close-world').onclick = () => worldDialog.close();
  $('.ww-cancel-world').onclick = () => worldDialog.close();

  $('.ww-manage-world').onclick = () => {
    if (guest) return;
    const count = Object.keys(pages[world] || {}).length;
    const worldCount = Object.keys(pages).length;
    $('.ww-world-dialog-sub').textContent = `当前包含 ${count} 个词条`;
    $('#ww-world-rename').value = world;
    $('.ww-world-error').textContent = '';
    const delBtn = $('.ww-delete-world');
    delBtn.disabled = worldCount <= 1;
    $('.ww-delete-world-hint').textContent =
      worldCount <= 1
        ? '至少需要保留一个亚空间，无法删除最后一个。'
        : `删除后将移除该亚空间下的全部 ${count} 个词条，无法撤销。`;
    worldDialog.showModal();
    $('#ww-world-rename').focus();
  };

  $('.ww-world-form').onsubmit = e => {
    e.preventDefault();
    const newName = $('#ww-world-rename').value.trim();
    const errEl = $('.ww-world-error');
    errEl.textContent = '';
    if (!safeName(newName)) {
      errEl.textContent = '请填写有效的亚空间名称。';
      return;
    }
    if (newName === world) {
      worldDialog.close();
      return;
    }
    if (Object.hasOwn(pages, newName)) {
      errEl.textContent = '该亚空间名称已存在。';
      return;
    }
    saveCurrent();
    const oldName = world;
    pages[newName] = pages[oldName];
    worldIds[newName] = worldIds[oldName];
    worldThemes[newName] = worldThemes[oldName];
    delete pages[oldName];
    delete worldIds[oldName];
    delete worldThemes[oldName];
    world = newName;
    $('#ww-world').replaceChildren(...Object.keys(pages).map(n => new Option(n, n)));
    $('#ww-world').value = world;
    renderBreadcrumb();
    worldDialog.close();
    persist();
    announce('已将亚空间重命名为“' + newName + '”。');
  };

  $('.ww-delete-world').onclick = () => {
    const names = Object.keys(pages);
    if (names.length <= 1) return;
    const count = Object.keys(pages[world] || {}).length;
    if (!confirm(`确定要删除亚空间“${world}”及其全部 ${count} 个词条吗？建议先导出 JSON 备份。`)) return;
    const deleted = world;
    delete pages[deleted];
    delete worldIds[deleted];
    delete worldThemes[deleted];
    const remaining = Object.keys(pages);
    world = remaining[0];
    page = null;
    $('#ww-world').replaceChildren(...remaining.map(n => new Option(n, n)));
    $('#ww-world').value = world;
    applyTheme();
    worldDialog.close();
    openFirstPage();
    persist();
    announce('已删除亚空间“' + deleted + '”。');
  };

  // Rich-text editing commands, selection & clean paste
  function markProseDirty(immediate = false) {
    dirty = true;
    clearTimeout(saveTimer);
    if (isGitHubMode) {
      storageStatus('有未发布更改（按 Ctrl+S 或点“保存并发布”）', 'saving');
      $('.ww-save-status').textContent = '编辑中 · 未发布（Ctrl+S）';
      return;
    }
    $('.ww-save-status').textContent = '编辑中 · 自动保存';
    storageStatus('有未保存更改…', 'saving');
    if (immediate) persist();
    else saveTimer = setTimeout(persist, 450);
  }

  function rememberSelection() {
    const sel = window.getSelection();
    if (sel.rangeCount && prose.contains(sel.anchorNode)) {
      range = sel.getRangeAt(0).cloneRange();
    }
    syncToolbarState();
    syncTableBar();
  }

  prose.addEventListener('keyup', () => {
    rememberSelection();
    detectWikiLinkContext();
  });
  prose.addEventListener('mouseup', () => {
    rememberSelection();
    detectWikiLinkContext();
  });
  document.addEventListener('selectionchange', () => {
    if (editing && (document.activeElement === prose || prose.contains(window.getSelection()?.anchorNode))) {
      syncToolbarState();
      syncTableBar();
    }
  });
  prose.addEventListener('input', () => {
    $('.ww-save-status').textContent = isGitHubMode ? '编辑中 · 未发布（Ctrl+S）' : '编辑中 · 自动保存';
    if (selectedImg && (!selectedImg.isConnected || !prose.contains(selectedImg))) deselectImage();
    else if (selectedImg) positionImgResizer();
    detectWikiLinkContext();
    syncTableBar();
  });

  function insertImageFile(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      announce('单张图片请选择 5MB 以内的文件。', true);
      return;
    }
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
      announce('仅支持 PNG、JPEG、WebP 或 GIF 图片。', true);
      return;
    }
    const targetWorld = world;
    const targetPage = page;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const assetRef = await repository.prepareAssetFromDataUrl(reader.result);
        if (targetWorld !== world || targetPage !== page || !editing) return;
        const img = document.createElement('img');
        const normRef = normalizeAssetRef(assetRef);
        if (normRef) {
          img.dataset.asset = normRef;
          img.src = repository.resolveAssetDisplayUrl(normRef);
        } else {
          img.src = assetRef;
        }
        const altBase = String(file.name || '').replace(/\.[^.]+$/, '').slice(0, 80);
        if (altBase) img.alt = altBase;
        command('insertHTML', img.outerHTML);
        hydrateAssetImages(prose);
        dirty = true;
        saveCurrent();
        if (isGitHubMode) {
          storageStatus('有未发布更改（按 Ctrl+S 或点“保存并发布”）', 'saving');
          $('.ww-save-status').textContent = '编辑中 · 未发布（Ctrl+S）';
          announce('图片已插入，点击“保存并发布”将自动拆分提交。');
        } else {
          persist();
          announce('图片已插入并随正文保存。');
        }
      } catch (error) {
        announce(error.message || '图片插入失败，请重试。', true);
      }
    };
    reader.onerror = () => announce('图片读取失败，请重试。', true);
    reader.readAsDataURL(file);
  }

  prose.addEventListener('paste', e => {
    if (!editing) return;
    const dt = e.clipboardData;
    if (!dt) return;
    const sel = window.getSelection();
    const anchorEl = sel?.anchorNode?.nodeType === 1 ? sel.anchorNode : sel?.anchorNode?.parentElement;
    if (anchorEl?.closest?.('pre, code')) {
      e.preventDefault();
      document.execCommand('insertText', false, dt.getData('text/plain'));
      return;
    }
    const imageItem = Array.from(dt.items || []).find(item => /^image\/(png|jpeg|webp|gif)$/.test(item.type));
    if (imageItem) {
      e.preventDefault();
      insertImageFile(imageItem.getAsFile());
      return;
    }
    const html = dt.getData('text/html');
    if (html) {
      e.preventDefault();
      const cleaned = cleanHTML(html);
      if (cleaned) document.execCommand('insertHTML', false, cleaned);
      else document.execCommand('insertText', false, dt.getData('text/plain'));
    }
  });

  function restore() {
    prose.focus();
    if (range && prose.contains(range.startContainer)) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      const r = document.createRange();
      r.selectNodeContents(prose);
      r.collapse(false);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }
  }

  function command(name, value) {
    if (!editing) return;
    restore();
    document.execCommand(name, false, value);
    rememberSelection();
  }

  $$('[data-command]').forEach(b => {
    b.onmousedown = e => e.preventDefault();
    b.onclick = () => command(b.dataset.command);
  });
  $('.ww-format').onchange = e => command('formatBlock', e.target.value);
  $('.ww-font').onchange = e => command('fontSize', e.target.value);
  $('.ww-color').oninput = e => command('foreColor', e.target.value);

  $('.ww-insert-spoiler').onmousedown = e => e.preventDefault();
  $('.ww-insert-spoiler').onclick = () => {
    command(
      'insertHTML',
      '<details class="ww-spoiler" open><summary>折叠设定（点击展开）</summary><p>在这里写下折叠内容。</p></details><p><br></p>'
    );
  };
  $('.ww-insert-hr').onmousedown = e => e.preventDefault();
  $('.ww-insert-hr').onclick = () => command('insertHorizontalRule');

  // Helper: insert block nodes cleanly at caret (avoids wrapping <pre>/<table> inside empty <p>)
  function insertBlocksAtSelection(nodes, focusNode = null, collapseStart = true) {
    if (!editing) return;
    restore();
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const anchorEl = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
    const emptyPara = anchorEl?.closest?.('p');
    if (
      emptyPara &&
      emptyPara.parentElement === prose &&
      !emptyPara.textContent.trim() &&
      !emptyPara.querySelector('img')
    ) {
      emptyPara.replaceWith(...nodes);
    } else {
      for (let i = nodes.length - 1; i >= 0; i--) {
        r.insertNode(nodes[i]);
      }
    }
    if (focusNode) {
      const next = document.createRange();
      next.selectNodeContents(focusNode);
      if (collapseStart) next.collapse(true);
      sel.removeAllRanges();
      sel.addRange(next);
    }
    rememberSelection();
    markProseDirty();
  }

  // Inline code & code block tools
  $('.ww-insert-inline-code').onmousedown = e => e.preventDefault();
  $('.ww-insert-inline-code').onclick = () => {
    if (!editing) return;
    restore();
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const anchorEl = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    const existingCode = anchorEl?.closest?.('code');
    if (existingCode && prose.contains(existingCode) && !existingCode.closest('pre')) {
      const textNode = document.createTextNode(existingCode.textContent);
      existingCode.replaceWith(textNode);
      const r = document.createRange();
      r.selectNodeContents(textNode);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
      rememberSelection();
      markProseDirty();
      return;
    }
    const selected = sel.toString();
    const code = document.createElement('code');
    code.textContent = selected || '代码';
    const space = document.createTextNode(' ');
    const r = sel.getRangeAt(0);
    r.deleteContents();
    r.insertNode(space);
    r.insertNode(code);
    const next = document.createRange();
    if (selected) {
      next.setStart(space, 1);
      next.collapse(true);
    } else {
      next.selectNodeContents(code);
    }
    sel.removeAllRanges();
    sel.addRange(next);
    rememberSelection();
    markProseDirty();
  };

  $('.ww-insert-code-block').onmousedown = e => e.preventDefault();
  $('.ww-insert-code-block').onclick = () => {
    if (!editing) return;
    restore();
    const sel = window.getSelection();
    const selected = sel?.toString() || '';
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = selected || '// 在此输入代码';
    pre.append(code);
    const after = document.createElement('p');
    after.append(document.createElement('br'));
    insertBlocksAtSelection([pre, after], code, false);
  };

  // Table insertion dialog & contextual row/column toolbar
  const tableDialog = $('.ww-table-dialog');
  const tableBar = $('.ww-table-bar');
  let activeTableCell = null;
  setupBackdropClose(tableDialog);
  $('.ww-close-table').onclick = () => tableDialog.close();
  $('.ww-cancel-table').onclick = () => tableDialog.close();

  $('.ww-insert-table').onmousedown = e => e.preventDefault();
  $('.ww-insert-table').onclick = () => {
    if (!editing) return;
    rememberSelection();
    $('#ww-table-rows').value = '3';
    $('#ww-table-cols').value = '3';
    $('#ww-table-header').checked = true;
    tableDialog.showModal();
    $('#ww-table-rows').focus();
  };

  $('.ww-table-form').onsubmit = e => {
    e.preventDefault();
    const rows = Math.max(1, Math.min(20, parseInt($('#ww-table-rows').value, 10) || 3));
    const cols = Math.max(1, Math.min(10, parseInt($('#ww-table-cols').value, 10) || 3));
    const hasHeader = $('#ww-table-header').checked;
    const table = document.createElement('table');
    let firstCell = null;
    if (hasHeader) {
      const thead = document.createElement('thead');
      const tr = document.createElement('tr');
      for (let c = 0; c < cols; c++) {
        const th = document.createElement('th');
        th.textContent = '列 ' + (c + 1);
        if (!firstCell) firstCell = th;
        tr.append(th);
      }
      thead.append(tr);
      table.append(thead);
    }
    const tbody = document.createElement('tbody');
    const bodyRows = hasHeader ? Math.max(1, rows - 1) : rows;
    for (let r = 0; r < bodyRows; r++) {
      const tr = document.createElement('tr');
      for (let c = 0; c < cols; c++) {
        const td = document.createElement('td');
        td.append(document.createElement('br'));
        if (!firstCell) firstCell = td;
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(tbody);
    const after = document.createElement('p');
    after.append(document.createElement('br'));
    tableDialog.close();
    insertBlocksAtSelection([table, after], firstCell, !hasHeader);
    syncTableBar();
  };

  function hideTableBar() {
    if (tableBar) tableBar.hidden = true;
    activeTableCell = null;
  }

  function syncTableBar() {
    if (!tableBar || !editing) {
      hideTableBar();
      return;
    }
    const sel = window.getSelection();
    if (!sel?.rangeCount) {
      hideTableBar();
      return;
    }
    const anchorEl = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    const cell = anchorEl?.closest?.('td, th');
    const table = cell?.closest?.('table');
    if (!cell || !table || !prose.contains(table)) {
      hideTableBar();
      return;
    }
    activeTableCell = cell;
    tableBar.hidden = false;
    const tr = table.getBoundingClientRect();
    const barRect = tableBar.getBoundingClientRect();
    const x = Math.max(8, Math.min(tr.left, window.innerWidth - barRect.width - 8));
    let y = tr.top - barRect.height - 8;
    if (y < 8) y = Math.min(window.innerHeight - barRect.height - 8, tr.bottom + 8);
    tableBar.style.left = x + 'px';
    tableBar.style.top = y + 'px';
  }

  function focusTableCell(cell) {
    if (!cell) return;
    const sel = window.getSelection();
    const r = document.createRange();
    r.selectNodeContents(cell);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    rememberSelection();
  }

  function makeTableRow(colCount, cellTag = 'td') {
    const tr = document.createElement('tr');
    for (let i = 0; i < colCount; i++) {
      const cell = document.createElement(cellTag);
      cell.append(document.createElement('br'));
      tr.append(cell);
    }
    return tr;
  }

  tableBar.addEventListener('mousedown', e => {
    if (e.target.closest('button')) e.preventDefault();
  });
  tableBar.addEventListener('click', e => {
    const btn = e.target.closest('[data-table-op]');
    if (!btn || !activeTableCell || !prose.contains(activeTableCell)) return;
    const op = btn.dataset.tableOp;
    const cell = activeTableCell;
    const tr = cell.closest('tr');
    const table = cell.closest('table');
    if (!tr || !table) return;
    const colIdx = cell.cellIndex;
    const colCount = tr.cells.length;
    const inThead = tr.parentElement?.tagName === 'THEAD';

    if (op === 'row-above' || op === 'row-below') {
      if (inThead && op === 'row-below') {
        let tbody = table.querySelector('tbody');
        if (!tbody) {
          tbody = document.createElement('tbody');
          table.append(tbody);
        }
        const newRow = makeTableRow(colCount, 'td');
        tbody.insertBefore(newRow, tbody.firstChild);
        focusTableCell(newRow.cells[Math.min(colIdx, colCount - 1)]);
      } else {
        const newRow = makeTableRow(colCount, inThead ? 'th' : 'td');
        tr.parentElement.insertBefore(newRow, op === 'row-above' ? tr : tr.nextSibling);
        focusTableCell(newRow.cells[Math.min(colIdx, colCount - 1)]);
      }
    } else if (op === 'col-left' || op === 'col-right') {
      const insertAt = op === 'col-left' ? colIdx : colIdx + 1;
      for (const row of [...table.rows]) {
        const tag = row.parentElement?.tagName === 'THEAD' ? 'th' : 'td';
        const newCell = document.createElement(tag);
        newCell.append(document.createElement('br'));
        row.insertBefore(newCell, row.cells[insertAt] || null);
      }
      focusTableCell(tr.cells[insertAt] || tr.cells[tr.cells.length - 1]);
    } else if (op === 'del-row') {
      if (table.rows.length <= 1) {
        table.remove();
        hideTableBar();
        prose.focus();
      } else {
        const allRows = [...table.rows];
        const rowIdx = allRows.indexOf(tr);
        const fallbackRow = allRows[rowIdx + 1] || allRows[rowIdx - 1];
        tr.remove();
        focusTableCell(fallbackRow?.cells[Math.min(colIdx, (fallbackRow?.cells.length || 1) - 1)]);
      }
    } else if (op === 'del-col') {
      if (colCount <= 1) {
        table.remove();
        hideTableBar();
        prose.focus();
      } else {
        for (const row of [...table.rows]) {
          row.cells[colIdx]?.remove();
        }
        focusTableCell(tr.cells[Math.min(colIdx, tr.cells.length - 1)]);
      }
    } else if (op === 'del-table') {
      table.remove();
      hideTableBar();
      prose.focus();
    }
    syncTableBar();
    markProseDirty();
  });

  // [[ Wiki-link live autocomplete
  const wikiLinkPopup = $('.ww-wikilink-popup');
  let wikiLinkCtx = null;
  let wikiLinkItems = [];
  let wikiLinkSelected = 0;

  function hideWikiLinkPopup() {
    if (wikiLinkPopup) {
      wikiLinkPopup.hidden = true;
      wikiLinkPopup.replaceChildren();
    }
    wikiLinkCtx = null;
    wikiLinkItems = [];
    wikiLinkSelected = 0;
  }

  function createWikiLinkElement(title) {
    const link = document.createElement('a');
    link.href = '#';
    link.textContent = title;
    link.dataset.entry = title;
    if (pages[world]?.[title]) {
      link.dataset.entryId = pages[world][title].id;
    } else {
      link.classList.add('ww-missing-link');
      link.title = '词条尚未创建，点击可立即新建';
    }
    return link;
  }

  function replaceRangeWithWikiLink(node, startOffset, endOffset, title) {
    const r = document.createRange();
    r.setStart(node, startOffset);
    r.setEnd(node, endOffset);
    r.deleteContents();
    const link = createWikiLinkElement(title);
    const space = document.createTextNode(' ');
    r.insertNode(space);
    r.insertNode(link);
    const sel = window.getSelection();
    const caret = document.createRange();
    caret.setStart(space, 1);
    caret.collapse(true);
    sel.removeAllRanges();
    sel.addRange(caret);
    hideWikiLinkPopup();
    decorateProseLinks();
    rememberSelection();
    markProseDirty();
  }

  function commitWikiLink(title) {
    if (!wikiLinkCtx || !title) return;
    const { node, startOffset, endOffset } = wikiLinkCtx;
    if (!node.isConnected) {
      hideWikiLinkPopup();
      return;
    }
    const after = node.nodeValue.slice(endOffset);
    let consumeRight = 0;
    if (after.startsWith(']]')) consumeRight = 2;
    else if (after.startsWith(']')) consumeRight = 1;
    replaceRangeWithWikiLink(node, startOffset, endOffset + consumeRight, title);
  }

  function renderWikiLinkPopup(rect) {
    wikiLinkPopup.replaceChildren();
    if (!wikiLinkItems.length) {
      wikiLinkPopup.append(element('div', 'ww-wikilink-empty', '输入词条名建立站内链接…'));
    } else {
      wikiLinkItems.forEach((item, idx) => {
        const btn = element('button', 'ww-wikilink-item' + (idx === wikiLinkSelected ? ' is-selected' : ''));
        btn.type = 'button';
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(idx === wikiLinkSelected));
        const label = item.kind === 'create' ? `＋ 引用待建词条「${item.title}」` : item.title;
        btn.append(
          element('span', '', label),
          element('span', 'ww-wikilink-meta', item.kind === 'create' ? '红链' : item.category || '词条')
        );
        btn.onmousedown = e => {
          e.preventDefault();
          commitWikiLink(item.title);
        };
        btn.onmouseenter = () => {
          wikiLinkSelected = idx;
          wikiLinkPopup.querySelectorAll('.is-selected').forEach(el => el.classList.remove('is-selected'));
          btn.classList.add('is-selected');
        };
        wikiLinkPopup.append(btn);
      });
    }
    wikiLinkPopup.hidden = false;
    const box = wikiLinkPopup.getBoundingClientRect();
    const x = Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8));
    let y = rect.bottom + 6;
    if (y + box.height > window.innerHeight - 10) {
      y = Math.max(8, rect.top - box.height - 6);
    }
    wikiLinkPopup.style.left = x + 'px';
    wikiLinkPopup.style.top = y + 'px';
  }

  function detectWikiLinkContext() {
    if (!editing) {
      hideWikiLinkPopup();
      return;
    }
    const sel = window.getSelection();
    if (!sel?.rangeCount || !sel.isCollapsed) {
      hideWikiLinkPopup();
      return;
    }
    const node = sel.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE || !prose.contains(node)) {
      hideWikiLinkPopup();
      return;
    }
    if (node.parentElement?.closest?.('pre, code, a')) {
      hideWikiLinkPopup();
      return;
    }
    const offset = sel.anchorOffset;
    const before = node.nodeValue.slice(0, offset);

    // Auto-convert completed [[词条名]] when closing brackets are typed.
    const closedMatch = /\[\[([^\]\[\n]{1,100})\]\]$/.exec(before);
    if (closedMatch) {
      const targetName = closedMatch[1].trim();
      if (safeName(targetName) && !/[:/]/.test(targetName)) {
        replaceRangeWithWikiLink(node, closedMatch.index, offset, targetName);
        return;
      }
    }

    const openMatch = /\[\[([^\]\[\n]{0,60})$/.exec(before);
    if (!openMatch) {
      hideWikiLinkPopup();
      return;
    }
    const query = openMatch[1];
    const qNorm = WikiSearch.normalizeText(query.trim());
    const all = entries();
    const matched = all
      .filter(e => !qNorm || WikiSearch.normalizeText(e.title).includes(qNorm))
      .sort((a, b) => {
        if (!qNorm) return a.title.localeCompare(b.title, 'zh-CN');
        const an = WikiSearch.normalizeText(a.title);
        const bn = WikiSearch.normalizeText(b.title);
        const ap = an.startsWith(qNorm) ? 0 : 1;
        const bp = bn.startsWith(qNorm) ? 0 : 1;
        return ap - bp || an.localeCompare(bn, 'zh-CN');
      })
      .slice(0, 10)
      .map(e => ({ kind: 'entry', title: e.title, category: e.category }));

    const trimmed = query.trim();
    if (trimmed && safeName(trimmed) && !/[:/]/.test(trimmed) && !Object.hasOwn(pages[world] || {}, trimmed)) {
      matched.push({ kind: 'create', title: trimmed });
    }

    wikiLinkCtx = { node, startOffset: openMatch.index, endOffset: offset };
    wikiLinkItems = matched;
    if (wikiLinkSelected >= wikiLinkItems.length) wikiLinkSelected = 0;

    const caretRange = document.createRange();
    caretRange.setStart(node, Math.max(0, offset - 1));
    caretRange.setEnd(node, offset);
    let rect = caretRange.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) {
      rect = node.parentElement?.getBoundingClientRect() || prose.getBoundingClientRect();
    }
    renderWikiLinkPopup(rect);
  }

  // Image click-to-select & drag-to-resize overlay
  const imgResizer = $('.ww-img-resizer');
  const imgSizeLabel = $('.ww-img-resizer-size');
  const imgHandle = $('.ww-img-resizer-handle');
  const imgBar = $('.ww-img-resizer-bar');
  let selectedImg = null;
  let imgDrag = null;

  function deselectImage() {
    selectedImg = null;
    imgDrag = null;
    if (imgResizer) imgResizer.hidden = true;
  }

  function positionImgResizer() {
    if (!imgResizer || !editing || !selectedImg || !selectedImg.isConnected || !prose.contains(selectedImg)) {
      deselectImage();
      return;
    }
    const r = selectedImg.getBoundingClientRect();
    imgResizer.hidden = false;
    imgResizer.style.left = r.left + 'px';
    imgResizer.style.top = r.top + 'px';
    imgResizer.style.width = r.width + 'px';
    imgResizer.style.height = r.height + 'px';
    const maxW = Math.max(1, prose.clientWidth - 40);
    const pct = Math.min(100, Math.round((r.width / maxW) * 100));
    imgSizeLabel.textContent = `${Math.round(r.width)}px · ${pct}%`;
    if (imgBar) {
      imgBar.style.top = r.top < 46 ? 'calc(100% + 6px)' : '-36px';
    }
  }

  function selectImage(img) {
    selectedImg = img;
    positionImgResizer();
  }

  prose.addEventListener('click', e => {
    if (!editing) return;
    if (e.target.tagName === 'IMG' && prose.contains(e.target)) {
      selectImage(e.target);
    } else {
      deselectImage();
    }
  });

  if (imgHandle) {
    imgHandle.addEventListener('pointerdown', e => {
      if (!editing || !selectedImg) return;
      e.preventDefault();
      e.stopPropagation();
      imgHandle.setPointerCapture(e.pointerId);
      imgDrag = { startX: e.clientX, startW: selectedImg.getBoundingClientRect().width };
    });
    imgHandle.addEventListener('pointermove', e => {
      if (!imgDrag || !selectedImg) return;
      const maxW = Math.max(120, prose.clientWidth - 40);
      const nextW = Math.max(80, Math.min(maxW, imgDrag.startW + (e.clientX - imgDrag.startX)));
      selectedImg.style.width = Math.round(nextW) + 'px';
      positionImgResizer();
    });
    const finishImgDrag = () => {
      if (!imgDrag) return;
      imgDrag = null;
      markProseDirty();
    };
    imgHandle.addEventListener('pointerup', finishImgDrag);
    imgHandle.addEventListener('pointercancel', finishImgDrag);
  }

  if (imgBar) {
    imgBar.addEventListener('mousedown', e => {
      if (e.target.closest('button')) e.preventDefault();
    });
    imgBar.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn || !selectedImg || !prose.contains(selectedImg)) return;
      if (btn.dataset.imgWidth) {
        const w = btn.dataset.imgWidth;
        if (w === 'auto') {
          selectedImg.style.removeProperty('width');
          if (!selectedImg.getAttribute('style')?.trim()) selectedImg.removeAttribute('style');
        } else {
          selectedImg.style.width = w;
        }
        positionImgResizer();
        markProseDirty();
      } else if (btn.dataset.imgAction === 'alt') {
        const next = prompt('图片说明（alt 文本）', selectedImg.alt || '');
        if (next !== null) {
          selectedImg.alt = next.trim().slice(0, 200);
          markProseDirty();
        }
      } else if (btn.dataset.imgAction === 'delete') {
        selectedImg.remove();
        deselectImage();
        markProseDirty();
      }
    });
  }

  // Editor keyboard ergonomics: [[ autocomplete, <pre> Enter/Tab, table Tab navigation
  prose.addEventListener('keydown', e => {
    if (!editing || e.isComposing || e.keyCode === 229) return;

    if (!wikiLinkPopup.hidden && wikiLinkItems.length) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        wikiLinkSelected = (wikiLinkSelected + 1) % wikiLinkItems.length;
        wikiLinkPopup.querySelectorAll('.ww-wikilink-item').forEach((el, i) => {
          el.classList.toggle('is-selected', i === wikiLinkSelected);
          el.setAttribute('aria-selected', String(i === wikiLinkSelected));
        });
        wikiLinkPopup.querySelector('.is-selected')?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        wikiLinkSelected = (wikiLinkSelected - 1 + wikiLinkItems.length) % wikiLinkItems.length;
        wikiLinkPopup.querySelectorAll('.ww-wikilink-item').forEach((el, i) => {
          el.classList.toggle('is-selected', i === wikiLinkSelected);
          el.setAttribute('aria-selected', String(i === wikiLinkSelected));
        });
        wikiLinkPopup.querySelector('.is-selected')?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        commitWikiLink(wikiLinkItems[wikiLinkSelected].title);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        hideWikiLinkPopup();
        return;
      }
    }

    const sel = window.getSelection();
    if (!sel?.rangeCount) return;
    const anchorEl = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;

    const pre = anchorEl?.closest?.('pre');
    if (pre && prose.contains(pre)) {
      if (e.key === 'Tab') {
        e.preventDefault();
        document.execCommand('insertText', false, '  ');
        return;
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || e.shiftKey)) {
        e.preventDefault();
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        pre.insertAdjacentElement('afterend', p);
        const r = document.createRange();
        r.setStart(p, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        rememberSelection();
        markProseDirty();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        document.execCommand('insertText', false, '\n');
        return;
      }
    }

    const cell = anchorEl?.closest?.('td, th');
    const table = cell?.closest?.('table');
    if (cell && table && prose.contains(table) && e.key === 'Tab') {
      e.preventDefault();
      const cells = Array.from(table.querySelectorAll('th, td'));
      const idx = cells.indexOf(cell);
      if (e.shiftKey) {
        if (idx > 0) focusTableCell(cells[idx - 1]);
      } else if (idx >= 0 && idx < cells.length - 1) {
        focusTableCell(cells[idx + 1]);
      } else {
        const tbody = table.querySelector('tbody') || table;
        const newRow = makeTableRow(cell.closest('tr')?.cells.length || 1, 'td');
        tbody.append(newRow);
        focusTableCell(newRow.cells[0]);
        syncTableBar();
        markProseDirty();
      }
    }
  });

  // Insert Link Dialog with Autocomplete
  const linkDialog = $('.ww-link-dialog');
  setupBackdropClose(linkDialog);
  $('.ww-close-link').onclick = () => linkDialog.close();
  $('.ww-cancel-link').onclick = () => linkDialog.close();

  $('.ww-insert-link').onclick = () => {
    rememberSelection();
    $('#ww-entry-list').replaceChildren(
      ...entries().map(item => new Option(item.title, item.title))
    );
    $('.ww-link-error').textContent = '';
    const selectedText = window.getSelection().toString().trim();
    $('#ww-link-target').value = selectedText && pages[world]?.[selectedText] ? selectedText : '';
    linkDialog.showModal();
    $('#ww-link-target').focus();
  };

  $('.ww-link-form').onsubmit = e => {
    e.preventDefault();
    const value = $('#ww-link-target').value.trim();
    const errEl = $('.ww-link-error');
    errEl.textContent = '';
    if (!value) return;
    const external = /^https?:\/\//i.test(value);
    if (!external && (/[:/]/.test(value) || !safeName(value))) {
      errEl.textContent = '请输入有效的词条名称，或以 http:// / https:// 开头的网址。';
      return;
    }
    linkDialog.close();
    restore();
    const selected = window.getSelection().toString();
    const link = document.createElement('a');
    link.textContent = selected || value;
    link.href = external ? value : '#';
    if (external) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    } else {
      link.dataset.entry = value;
      if (pages[world]?.[value]) link.dataset.entryId = pages[world][value].id;
    }
    command('insertHTML', link.outerHTML);
    $('#ww-link-target').value = '';
  };

  $('.ww-insert-image').onclick = () => {
    rememberSelection();
    $('.ww-image-file').click();
  };
  $('.ww-image-file').onchange = e => {
    const file = e.target.files[0];
    e.target.value = '';
    insertImageFile(file);
  };

  // Infobox & Hover Preview
  const infoDialog = $('.ww-info-dialog');
  const infoPreview = $('.ww-link-preview');
  let infoDraft = null;
  let infoTarget = null;
  let imageReadId = 0;
  let previewAnchor = null;
  let previewTimer = 0;

  const defaultInfo = (name, data) => WikiDomain.defaultInfo(name, data?.category);

  function getInfo(name, worldName = world) {
    const worldPages = pages[worldName] || {};
    const data = Object.hasOwn(worldPages, name) ? worldPages[name] : null;
    if (!data) return defaultInfo(name, null);
    data.info ??= defaultInfo(name, data);
    return data.info;
  }

  function element(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function createImagePlaceholderIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ww-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '28');
    svg.setAttribute('height', '28');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>';
    return svg;
  }

  function appendInfoValue(parent, value, preview) {
    const pattern = /\[\[([^\]\n]{1,100})\]\]/g;
    let offset = 0;
    for (const match of value.matchAll(pattern)) {
      parent.append(document.createTextNode(value.slice(offset, match.index)));
      const targetName = match[1];
      const link = element(preview ? 'span' : 'a', '', targetName);
      if (!preview) {
        link.href = '#';
        link.dataset.entry = targetName;
        if (pages[world]?.[targetName]) {
          link.dataset.entryId = pages[world][targetName].id;
        } else {
          link.classList.add('ww-missing-link');
          link.title = guest ? '词条尚未创建' : '词条尚未创建，点击可立即新建';
        }
      }
      parent.append(link);
      offset = match.index + match[0].length;
    }
    parent.append(document.createTextNode(value.slice(offset)));
  }

  function renderInfo(container, name, preview = false) {
    const info = getInfo(name);
    container.replaceChildren();
    container.append(element('h2', 'ww-info-title', info.title || name));
    const figure = element('figure', 'ww-info-picture');
    if (info.image) {
      const img = element('img');
      const normRef = normalizeAssetRef(info.image);
      if (normRef) {
        img.dataset.asset = normRef;
        img.src = repository.resolveAssetDisplayUrl(normRef);
      } else {
        img.src = info.image;
      }
      img.alt = info.caption || info.title || name;
      figure.append(img);
    } else if (info.illustration) {
      const art = element('div', 'ww-portrait');
      art.setAttribute('role', 'img');
      art.setAttribute('aria-label', name + '的星月示意图');
      ['ww-orbit ww-orbit-one', 'ww-orbit ww-orbit-two', 'ww-moon'].forEach(c => art.append(element('span', c)));
      const label = element('div', 'ww-portrait-label', name);
      label.append(element('small', '', '星月示意图 · 可在资讯卡中替换'));
      art.append(label);
      figure.append(art);
    } else {
      const blank = element('div', 'ww-info-placeholder');
      blank.append(createImagePlaceholderIcon(), element('span', '', '暂未设置图片'));
      figure.append(blank);
    }
    if (info.caption) figure.append(element('figcaption', '', info.caption));
    container.append(figure);
    hydrateAssetImages(container);

    const fields = preview ? info.fields.slice(0, 5) : info.fields;
    if (fields.length) {
      const list = element('dl', 'ww-info-list');
      fields.forEach(field => {
        const row = element('div');
        const value = element('dd');
        appendInfoValue(
          value,
          preview && field.value.length > 100 ? field.value.slice(0, 100) + '…' : field.value,
          preview
        );
        row.append(element('dt', '', field.label), value);
        list.append(row);
      });
      container.append(list);
    } else {
      container.append(element('p', 'ww-info-empty', '暂无资料字段'));
    }
    if (preview) {
      container.append(
        element(
          'div',
          'ww-preview-footer',
          info.fields.length > 5
            ? '另有 ' + (info.fields.length - 5) + ' 项资料 · 点击链接查看完整词条'
            : '点击链接进入词条'
        )
      );
    }
  }

  function renderCurrentInfo() {
    if (!page) {
      $('.ww-profile').hidden = true;
      $('.ww-edit-info').hidden = true;
      return;
    }
    renderInfo($('.ww-profile'), page);
    $('.ww-profile').hidden = false;
    $('.ww-edit-info').hidden = guest;
  }

  function renderInfoRows() {
    const holder = $('.ww-info-fields');
    holder.replaceChildren();
    infoDraft.fields.forEach((field, index) => {
      const row = element('div', 'ww-info-field-row');
      const keyLabel = element('label', '', '字段名称');
      const valueLabel = element('label', '', '资料内容');
      const key = element('input', 'ww-field');
      const value = element('textarea', 'ww-field');
      key.value = field.label;
      key.maxLength = 60;
      key.placeholder = '如：种族、阵营';
      key.setAttribute('aria-label', '字段名称 ' + (index + 1));
      value.value = field.value;
      value.maxLength = 2000;
      value.placeholder = '填写内容，可用 [[词条名]] 关联';
      value.setAttribute('aria-label', '资料内容 ' + (index + 1));
      key.oninput = () => {
        field.label = key.value;
      };
      value.oninput = () => {
        field.value = value.value;
      };
      keyLabel.append(key);
      valueLabel.append(value);

      const actions = element('div', 'ww-field-actions');
      [
        ['↑', '上移', -1],
        ['↓', '下移', 1],
        ['×', '删除', 0],
      ].forEach(([symbol, label, delta]) => {
        const b = element('button', 'ww-tool', symbol);
        b.type = 'button';
        b.title = label;
        b.setAttribute('aria-label', label + '字段 ' + (index + 1));
        b.disabled = (delta === -1 && index === 0) || (delta === 1 && index === infoDraft.fields.length - 1);
        b.onclick = () => {
          if (delta) {
            [infoDraft.fields[index], infoDraft.fields[index + delta]] = [
              infoDraft.fields[index + delta],
              infoDraft.fields[index],
            ];
          } else {
            infoDraft.fields.splice(index, 1);
          }
          renderInfoRows();
        };
        actions.append(b);
      });
      row.append(keyLabel, valueLabel, actions);
      holder.append(row);
    });
  }

  function renderDraftImage() {
    const img = $('.ww-info-image-preview');
    img.hidden = !infoDraft.image;
    if (infoDraft.image) {
      const normRef = normalizeAssetRef(infoDraft.image);
      if (normRef) {
        img.dataset.asset = normRef;
        img.src = repository.resolveAssetDisplayUrl(normRef);
      } else {
        img.removeAttribute('data-asset');
        img.src = infoDraft.image;
      }
      hydrateAssetImages(img.parentElement);
    } else {
      img.removeAttribute('data-asset');
      img.removeAttribute('src');
    }
    $('.ww-info-image-status span').textContent = infoDraft.image
      ? '已选择图片'
      : infoDraft.illustration
        ? '使用默认星月示意图'
        : '尚未选择图片';
    $('.ww-remove-info-image').disabled = !infoDraft.image && !infoDraft.illustration;
  }

  function closeInfo() {
    imageReadId++;
    infoDialog.close();
    infoDraft = null;
    infoTarget = null;
    $('.ww-edit-info').focus();
  }

  $('.ww-edit-info').onclick = () => {
    if (guest || !page) return;
    hideInfoPreview();
    infoTarget = { world, page };
    infoDraft = structuredClone(getInfo(page));
    $('#ww-info-title').value = infoDraft.title;
    $('#ww-info-caption').value = infoDraft.caption;
    $('#ww-info-image').value = '';
    $('.ww-info-context').textContent = world + ' / ' + page;
    $('.ww-info-error').textContent = '';
    $('.ww-save-info').disabled = false;
    renderInfoRows();
    renderDraftImage();
    infoDialog.showModal();
    $('#ww-info-title').focus();
  };
  $('.ww-close-info').onclick = closeInfo;
  $('.ww-cancel-info').onclick = closeInfo;
  infoDialog.addEventListener('cancel', e => {
    e.preventDefault();
    closeInfo();
  });
  setupBackdropClose(infoDialog, closeInfo);

  $('.ww-add-info-field').onclick = () => {
    infoDraft.fields.push({ label: '', value: '' });
    renderInfoRows();
    $('.ww-info-fields').lastElementChild?.querySelector('input')?.focus();
  };

  $('.ww-remove-info-image').onclick = () => {
    imageReadId++;
    infoDraft.image = '';
    infoDraft.illustration = false;
    $('#ww-info-image').value = '';
    $('.ww-save-info').disabled = false;
    renderDraftImage();
  };

  $('#ww-info-image').onchange = e => {
    const file = e.target.files[0];
    if (!file || !infoDraft) return;
    const token = ++imageReadId;
    const error = $('.ww-info-error');
    error.textContent = '';
    if (file.size > 5 * 1024 * 1024 || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
      error.textContent = '请选择 5MB 以内的 PNG、JPEG、WebP 或 GIF 图片。';
      e.target.value = '';
      $('.ww-save-info').disabled = false;
      return;
    }
    $('.ww-save-info').disabled = true;
    const reader = new FileReader();
    function failed() {
      if (token !== imageReadId || !infoDraft) return;
      error.textContent = '图片无法读取或格式损坏，请重新选择。';
      $('.ww-save-info').disabled = false;
    }
    reader.onerror = failed;
    reader.onload = () => {
      if (token !== imageReadId || !infoDraft) return;
      const image = new Image();
      image.onerror = failed;
      image.onload = async () => {
        if (token !== imageReadId || !infoDraft) return;
        try {
          const assetRef = await repository.prepareAssetFromDataUrl(reader.result);
          if (token !== imageReadId || !infoDraft) return;
          infoDraft.image = assetRef;
          infoDraft.illustration = false;
          renderDraftImage();
        } catch (err) {
          error.textContent = err.message || '图片处理失败，请重试。';
        } finally {
          if (token === imageReadId) $('.ww-save-info').disabled = false;
        }
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  $('.ww-info-form').onsubmit = e => {
    e.preventDefault();
    if (!infoDraft || $('.ww-save-info').disabled) return;
    const title = $('#ww-info-title').value.trim();
    if (!title) {
      $('.ww-info-error').textContent = '请填写资讯卡标题。';
      return;
    }
    const fields = infoDraft.fields.filter(f => f.label.trim() || f.value.trim());
    if (fields.some(f => !f.label.trim())) {
      $('.ww-info-error').textContent = '请为每项资料填写字段名称，或删除空字段。';
      return;
    }
    infoDraft.title = title;
    infoDraft.caption = $('#ww-info-caption').value.trim();
    infoDraft.fields = fields.map(f => ({ label: f.label.trim(), value: f.value.trim() }));
    pages[infoTarget.world][infoTarget.page].info = structuredClone(infoDraft);
    closeInfo();
    renderCurrentInfo();
    persist();
    announce('资讯卡已更新，站内悬停预览已同步。');
  };

  function hideInfoPreview() {
    clearTimeout(previewTimer);
    infoPreview.hidden = true;
    if (previewAnchor) previewAnchor.removeAttribute('aria-describedby');
    previewAnchor = null;
  }

  function showInfoPreview(link) {
    if (editing || infoDialog.open || !link.isConnected) return;
    const name = entryName(link.dataset.entryId) || link.dataset.entry;
    if (!name || !Object.hasOwn(pages[world] || {}, name)) return;
    hideInfoPreview();
    previewAnchor = link;
    renderInfo(infoPreview, name, true);
    link.setAttribute('aria-describedby', 'ww-link-preview');
    infoPreview.hidden = false;
    const rect = link.getBoundingClientRect();
    const box = infoPreview.getBoundingClientRect();
    let x = rect.left;
    let y = rect.bottom + 9;
    if (y + box.height > window.innerHeight - 10) y = rect.top - box.height - 9;
    if (y < 10) {
      y = 10;
      x = rect.right + 12;
      if (x + box.width > window.innerWidth - 10) x = rect.left - box.width - 12;
    }
    infoPreview.style.left = Math.max(10, Math.min(x, window.innerWidth - box.width - 10)) + 'px';
    infoPreview.style.top = Math.max(10, y) + 'px';
  }

  root.addEventListener('pointerover', e => {
    const link = e.target.closest('a[data-entry]');
    if (!link || e.pointerType === 'touch' || editing || infoDialog.open || link.contains(e.relatedTarget)) return;
    hideInfoPreview();
    previewTimer = setTimeout(() => showInfoPreview(link), 160);
  });
  root.addEventListener('pointerout', e => {
    const link = e.target.closest('a[data-entry]');
    if (link && !link.contains(e.relatedTarget)) hideInfoPreview();
  });
  root.addEventListener('focusin', e => {
    const link = e.target.closest('a[data-entry]');
    if (link) showInfoPreview(link);
  });
  root.addEventListener('focusout', e => {
    if (e.target.closest('a[data-entry]')) hideInfoPreview();
  });
  window.addEventListener(
    'scroll',
    () => {
      hideInfoPreview();
      hideWikiLinkPopup();
      if (editing) {
        syncTableBar();
        if (selectedImg) positionImgResizer();
      }
    },
    true
  );
  window.addEventListener('resize', () => {
    hideInfoPreview();
    hideWikiLinkPopup();
    if (editing) {
      syncTableBar();
      if (selectedImg) positionImgResizer();
    }
  });
  window.addEventListener('blur', () => {
    hideInfoPreview();
    hideWikiLinkPopup();
  });

  // Theme Dialog
  const themeDialog = $('.ww-theme-dialog');

  function setThemeDraft(color) {
    if (!validColor(color)) return;
    const normalized = color.toLowerCase();
    $('#ww-theme-color').value = normalized;
    $('#ww-theme-hex').value = normalized;
    $('#ww-theme-preset').value = Array.from($('#ww-theme-preset').options).some(o => o.value === normalized)
      ? normalized
      : 'custom';
    $$('.ww-swatch').forEach(btn => btn.classList.toggle('is-selected', btn.dataset.color === normalized));
    applyTheme(normalized);
  }

  function cancelTheme() {
    themeDialog.close();
    applyTheme();
    $('.ww-theme-settings').focus();
  }

  $('.ww-theme-settings').onclick = () => {
    if (guest) return;
    $('.ww-theme-world').textContent = world + ' · 仅应用于当前亚空间';
    setThemeDraft(worldThemes[world] || '#2563eb');
    themeDialog.showModal();
    $('#ww-theme-preset').focus();
  };
  $$('.ww-swatch').forEach(btn => {
    btn.onclick = () => setThemeDraft(btn.dataset.color);
  });
  $('#ww-theme-preset').onchange = e => {
    if (validColor(e.target.value)) setThemeDraft(e.target.value);
  };
  $('#ww-theme-color').oninput = e => setThemeDraft(e.target.value);
  $('#ww-theme-hex').oninput = e => {
    if (validColor(e.target.value)) setThemeDraft(e.target.value.toLowerCase());
  };
  $('.ww-close-theme').onclick = cancelTheme;
  $('.ww-cancel-theme').onclick = cancelTheme;
  themeDialog.addEventListener('cancel', e => {
    e.preventDefault();
    cancelTheme();
  });
  setupBackdropClose(themeDialog, cancelTheme);

  $('.ww-theme-form').onsubmit = e => {
    e.preventDefault();
    const color = $('#ww-theme-hex').value;
    if (!validColor(color)) return;
    worldThemes[world] = color.toLowerCase();
    applyTheme();
    persist();
    themeDialog.close();
    announce('已保存“' + world + '”的主题色。');
    $('.ww-theme-settings').focus();
  };

  // Share, Entry & Search dialog backdrop close
  setupBackdropClose(shareDialog);
  setupBackdropClose(entryDialog);
  setupBackdropClose(searchDialog);
  $('.ww-close-export-btn').onclick = () => shareDialog.close();

  // Global keyboard shortcuts & overlay dismissal
  root.addEventListener('pointerdown', e => {
    if (!editing) return;
    if (!e.target.closest('.ww-wikilink-popup')) hideWikiLinkPopup();
    if (!e.target.closest('.ww-img-resizer, #ww-prose img')) deselectImage();
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      hideInfoPreview();
      hideWikiLinkPopup();
      deselectImage();
      if (root.classList.contains('is-drawer-open')) setDrawer(false);
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (editing || (isGitHubMode && dirty)) {
        e.preventDefault();
        clearTimeout(saveTimer);
        saveCurrent();
        persist();
        if (editing) $('.ww-save-status').textContent = '已保存 · 继续编辑中';
        announce(isGitHubMode ? '正在提交并发布到 GitHub…' : '正文已保存。');
      }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSearchPalette();
    }
  });

  // Boot
  $('#ww-world').replaceChildren(...Object.keys(pages).map(name => new Option(name, name)));
  $('#ww-world').value = world;
  applyTheme();
  if (page) openPage(page, { skipPersist: true });
  else renderEmpty();
  mode(false);
  initializeStorage();
})();
