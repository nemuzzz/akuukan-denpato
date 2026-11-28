/* Domain rules and version migration. No DOM, network or storage dependencies. */
(function (scope) {
  const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
  const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
  const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
  const VALID_VISIBILITY = new Set(['public', 'draft']);

  function normalizeVisibility(value) {
    return value === 'draft' ? 'draft' : 'public';
  }

  function id() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0'));
    return [
      hex.slice(0, 4).join(''),
      hex.slice(4, 6).join(''),
      hex.slice(6, 8).join(''),
      hex.slice(8, 10).join(''),
      hex.slice(10, 16).join(''),
    ].join('-');
  }

  function nameOK(value) {
    return (
      typeof value === 'string' &&
      value.trim().length > 0 &&
      value.length <= 100 &&
      !FORBIDDEN_NAMES.has(value)
    );
  }

  function validId(value) {
    return typeof value === 'string' && ID_RE.test(value);
  }

  function defaultInfo(title, category = '词条') {
    return {
      title,
      image: '',
      caption: '',
      illustration: false,
      fields: [
        { label: '名称', value: title },
        { label: '类型', value: category || '词条' },
      ],
    };
  }

  function assertTree(entries) {
    if (!Array.isArray(entries)) throw Error('词条列表无效。');
    const byId = new Map();
    const names = new Set();
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') throw Error('词条格式无效。');
      if (!validId(entry.id) || byId.has(entry.id)) throw Error('词条 ID 重复或缺失。');
      if (!nameOK(entry.title) || names.has(entry.title)) throw Error('词条名称无效或重复。');
      if (!Number.isSafeInteger(entry.position) || entry.position < 0) throw Error('词条顺序无效。');
      if (entry.parentId !== null && !validId(entry.parentId)) throw Error('上级词条 ID 无效。');
      if (entry.visibility !== undefined && !VALID_VISIBILITY.has(entry.visibility)) {
        throw Error('词条可见性无效。');
      }
      byId.set(entry.id, entry);
      names.add(entry.title);
    }
    for (const entry of entries) {
      const seen = new Set([entry.id]);
      let parent = entry.parentId;
      while (parent !== null) {
        if (!byId.has(parent)) throw Error('上级词条不存在或不属于当前亚空间。');
        if (seen.has(parent)) throw Error('不能把词条移动到自身或下级词条中。');
        seen.add(parent);
        parent = byId.get(parent).parentId;
      }
    }
    return entries;
  }

  function children(entries, parentId = null) {
    return entries
      .filter(e => e.parentId === parentId)
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  }

  function descendants(entries, entryId) {
    const result = new Set();
    const todo = [entryId];
    while (todo.length) {
      const current = todo.pop();
      for (const child of children(entries, current)) {
        if (result.has(child.id)) throw Error('词条层级存在循环。');
        result.add(child.id);
        todo.push(child.id);
      }
    }
    return result;
  }

  function ancestors(entries, entryId) {
    const byId = new Map(entries.map(e => [e.id, e]));
    const chain = [];
    const seen = new Set([entryId]);
    let parentId = byId.get(entryId)?.parentId ?? null;
    while (parentId !== null) {
      if (seen.has(parentId) || !byId.has(parentId)) break;
      seen.add(parentId);
      const parent = byId.get(parentId);
      chain.unshift(parent);
      parentId = parent.parentId ?? null;
    }
    return chain;
  }

  function flattenTree(entries) {
    const result = [];
    const visited = new Set();
    function walk(parentId, depth) {
      for (const entry of children(entries, parentId)) {
        if (visited.has(entry.id)) continue;
        visited.add(entry.id);
        result.push({ entry, depth });
        walk(entry.id, depth + 1);
      }
    }
    walk(null, 0);
    return result;
  }

  function move(entries, entryId, parentId = null, index = Number.MAX_SAFE_INTEGER) {
    assertTree(entries);
    const entry = entries.find(e => e.id === entryId);
    if (!entry) throw Error('词条不存在。');
    if (parentId === entryId || descendants(entries, entryId).has(parentId)) {
      throw Error('不能把词条移动到自身或下级词条中。');
    }
    if (parentId !== null && !entries.some(e => e.id === parentId)) {
      throw Error('上级词条不存在。');
    }
    if (!Number.isSafeInteger(index) || index < 0) throw Error('插入位置无效。');
    const previous = entry.parentId;
    const siblings = children(entries, parentId).filter(e => e.id !== entryId);
    siblings.splice(Math.min(index, siblings.length), 0, entry);
    entry.parentId = parentId;
    siblings.forEach((e, i) => {
      e.position = i;
    });
    if (previous !== parentId) {
      children(entries, previous).forEach((e, i) => {
        e.position = i;
      });
    }
    return entries;
  }

  function renameEntry(entries, entryId, newTitle) {
    assertTree(entries);
    const trimmed = typeof newTitle === 'string' ? newTitle.trim() : '';
    if (!nameOK(trimmed)) throw Error('词条名称无效。');
    const entry = entries.find(e => e.id === entryId);
    if (!entry) throw Error('词条不存在。');
    if (entries.some(e => e.id !== entryId && e.title === trimmed)) {
      throw Error('该名称在当前亚空间中已存在。');
    }
    entry.title = trimmed;
    return entry;
  }

  function deleteEntry(entries, entryId, strategy = 'promote') {
    assertTree(entries);
    const entry = entries.find(e => e.id === entryId);
    if (!entry) throw Error('词条不存在。');
    const removed = new Set([entryId]);
    if (strategy === 'cascade') {
      for (const childId of descendants(entries, entryId)) removed.add(childId);
    } else {
      const parentId = entry.parentId;
      const directChildren = children(entries, entryId);
      const siblings = children(entries, parentId).filter(e => e.id !== entryId);
      const insertAt = Math.min(entry.position, siblings.length);
      for (const child of directChildren) child.parentId = parentId;
      siblings.splice(insertAt, 0, ...directChildren);
      siblings.forEach((e, i) => {
        e.position = i;
      });
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      if (removed.has(entries[i].id)) entries.splice(i, 1);
    }
    if (strategy === 'cascade') {
      children(entries, entry.parentId).forEach((e, i) => {
        e.position = i;
      });
    }
    assertTree(entries);
    return removed;
  }

  function filterPublicEntries(entries) {
    assertTree(entries);
    const hidden = new Set();
    for (const entry of entries) {
      if (normalizeVisibility(entry.visibility) === 'draft') {
        hidden.add(entry.id);
        for (const childId of descendants(entries, entry.id)) hidden.add(childId);
      }
    }
    return entries.filter(e => !hidden.has(e.id));
  }

  function migrate(raw) {
    if (!raw || typeof raw !== 'object') throw Error('请选择有效的百科备份。');
    if (raw.version === 2) {
      const data = structuredClone(raw);
      validate(data);
      for (const w of data.worlds) {
        for (const e of w.entries) {
          e.visibility = normalizeVisibility(e.visibility);
        }
      }
      return data;
    }
    if (raw.version !== 1 || !raw.pages || typeof raw.pages !== 'object' || Array.isArray(raw.pages)) {
      throw Error('请选择有效的百科备份。');
    }
    const worlds = Object.entries(raw.pages).map(([name, worldPages]) => {
      if (!worldPages || typeof worldPages !== 'object' || Array.isArray(worldPages)) {
        throw Error('备份中的亚空间格式不正确。');
      }
      const rawTheme = raw.worldThemes?.[name];
      const theme = typeof rawTheme === 'string' && HEX_COLOR_RE.test(rawTheme) ? rawTheme.toLowerCase() : '#2563eb';
      return {
        id: id(),
        name,
        theme,
        entries: Object.entries(worldPages).map(([title, e], i) => {
          if (!e || typeof e !== 'object') throw Error('备份中的词条格式不正确。');
          const category = typeof e.category === 'string' && e.category.trim() ? e.category.trim().slice(0, 100) : '词条';
          return {
            id: id(),
            title,
            parentId: null,
            position: i,
            category,
            visibility: normalizeVisibility(e.visibility),
            html: typeof e.html === 'string' ? e.html : '',
            info: e.info && typeof e.info === 'object' ? e.info : defaultInfo(title, category),
          };
        }),
      };
    });
    const world = worlds.find(w => w.name === raw.world) || worlds[0];
    const entry = world?.entries.find(e => e.title === raw.page) || world?.entries[0];
    const data = {
      version: 2,
      worlds,
      active: { worldId: world?.id || null, entryId: entry?.id || null },
    };
    validate(data);
    return data;
  }

  function validate(data) {
    if (!data || data.version !== 2 || !Array.isArray(data.worlds) || !data.worlds.length) {
      throw Error('百科数据格式不正确。');
    }
    const ids = new Set();
    const names = new Set();
    for (const world of data.worlds) {
      if (!world || typeof world !== 'object') throw Error('亚空间数据无效。');
      if (!validId(world.id) || ids.has(world.id) || !nameOK(world.name) || names.has(world.name)) {
        throw Error('亚空间名称或 ID 重复。');
      }
      ids.add(world.id);
      names.add(world.name);
      if (typeof world.theme !== 'string' || !HEX_COLOR_RE.test(world.theme) || !Array.isArray(world.entries)) {
        throw Error('亚空间数据无效。');
      }
      assertTree(world.entries);
      for (const entry of world.entries) {
        if (ids.has(entry.id)) throw Error('词条 ID 重复。');
        ids.add(entry.id);
        if (typeof entry.html !== 'string' || typeof entry.category !== 'string' || entry.category.length > 100) {
          throw Error('词条内容无效。');
        }
      }
    }
    return data;
  }

  // The legacy editor/view projection is an adapter, never the persisted schema.
  function toView(data) {
    validate(data);
    const pages = Object.create(null);
    const worldIds = Object.create(null);
    const worldThemes = Object.create(null);
    for (const w of data.worlds) {
      worldIds[w.name] = w.id;
      worldThemes[w.name] = w.theme;
      pages[w.name] = Object.create(null);
      for (const e of w.entries) {
        const clone = structuredClone(e);
        clone.visibility = normalizeVisibility(clone.visibility);
        pages[w.name][e.title] = clone;
      }
    }
    const w = data.worlds.find(item => item.id === data.active?.worldId) || data.worlds[0];
    const e = w.entries.find(item => item.id === data.active?.entryId) || children(w.entries)[0];
    return {
      version: 1,
      pages,
      worldIds,
      worldThemes,
      world: w.name,
      page: e?.title || null,
    };
  }

  function fromView(view) {
    const worlds = Object.entries(view.pages).map(([name, entries]) => ({
      id: view.worldIds[name],
      name,
      theme: view.worldThemes[name] || '#2563eb',
      entries: Object.entries(entries).map(([title, record]) => {
        const copy = structuredClone(record);
        if (copy.visibility === undefined) copy.visibility = 'public';
        return {
          ...copy,
          title,
        };
      }),
    }));
    const data = {
      version: 2,
      worlds,
      active: {
        worldId: view.worldIds[view.world],
        entryId: view.pages[view.world]?.[view.page]?.id || null,
      },
    };
    validate(data);
    return data;
  }

  const api = {
    id,
    nameOK,
    validId,
    normalizeVisibility,
    filterPublicEntries,
    defaultInfo,
    assertTree,
    children,
    descendants,
    ancestors,
    flattenTree,
    move,
    renameEntry,
    deleteEntry,
    migrate,
    validate,
    toView,
    fromView,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else scope.WikiDomain = api;
})(globalThis);
