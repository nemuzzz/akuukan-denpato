const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../domain/library.js');

const seed = () => JSON.parse(fs.readFileSync(path.join(__dirname, '../frontend/seed.json'), 'utf8'));

test('moving a parent preserves identity, content and its subtree', () => {
  const w = seed().worlds[0];
  const p = w.entries.find(e => e.title === '角色档案');
  const child = w.entries.find(e => e.title === '月见');
  const dest = w.entries.find(e => e.title === '地理与地点');
  const before = structuredClone(child);
  D.move(w.entries, p.id, dest.id, 0);
  assert.deepEqual(child, before);
  assert.equal(p.parentId, dest.id);
  D.assertTree(w.entries);
});

test('self, descendant and missing parent moves are rejected without mutation', () => {
  const w = seed().worlds[0];
  const p = w.entries.find(e => e.title === '角色档案');
  const child = w.entries.find(e => e.title === '月见');
  const before = JSON.stringify(w.entries);
  for (const target of [p.id, child.id, 'missing']) {
    assert.throws(() => D.move(w.entries, p.id, target));
  }
  assert.equal(JSON.stringify(w.entries), before);
});

test('sibling reorder, lift to root and return to parent', () => {
  const w = seed().worlds[0];
  const p = w.entries.find(e => e.title === '角色档案');
  const child = w.entries.find(e => e.title === '月见');
  D.move(w.entries, child.id, null, 0);
  assert.equal(D.children(w.entries)[0].id, child.id);
  D.move(w.entries, child.id, p.id, 1);
  assert.equal(D.children(w.entries, p.id)[1].id, child.id);
  D.move(w.entries, child.id, p.id, 0);
  assert.equal(D.children(w.entries, p.id)[0].id, child.id);
});

test('renameEntry preserves id, hierarchy and rejects duplicates', () => {
  const w = seed().worlds[0];
  const entry = w.entries.find(e => e.title === '月见');
  const oldId = entry.id;
  D.renameEntry(w.entries, oldId, '月见·改');
  assert.equal(entry.id, oldId);
  assert.equal(entry.title, '月见·改');
  assert.throws(() => D.renameEntry(w.entries, oldId, '白榆'));
  assert.throws(() => D.renameEntry(w.entries, oldId, '   '));
});

test('deleteEntry supports promoting children and cascading subtree', () => {
  const w1 = seed().worlds[0];
  const parent1 = w1.entries.find(e => e.title === '角色档案');
  const child1 = w1.entries.find(e => e.title === '月见');
  const removedPromote = D.deleteEntry(w1.entries, parent1.id, 'promote');
  assert.equal(removedPromote.size, 1);
  assert.equal(w1.entries.find(e => e.id === child1.id).parentId, null);
  D.assertTree(w1.entries);

  const w2 = seed().worlds[0];
  const parent2 = w2.entries.find(e => e.title === '角色档案');
  const removedCascade = D.deleteEntry(w2.entries, parent2.id, 'cascade');
  assert.equal(removedCascade.size, 3);
  assert.equal(w2.entries.some(e => e.title === '月见'), false);
  D.assertTree(w2.entries);
});

test('ancestors and flattenTree reflect canonical tree order', () => {
  const w = seed().worlds[0];
  const child = w.entries.find(e => e.title === '月见');
  const chain = D.ancestors(w.entries, child.id);
  assert.deepEqual(chain.map(e => e.title), ['角色档案']);
  const flat = D.flattenTree(w.entries);
  assert.equal(flat.length, w.entries.length);
  const idxParent = flat.findIndex(x => x.entry.title === '角色档案');
  const idxChild = flat.findIndex(x => x.entry.title === '月见');
  assert.equal(idxChild, idxParent + 1);
  assert.equal(flat[idxChild].depth, 1);
});

test('v1 migration preserves user text/images and rejects malformed v1 objects', () => {
  const raw = {
    version: 1,
    world: '自定义',
    page: '新词条',
    pages: {
      自定义: {
        新词条: {
          category: '自定义标签',
          html: '<p>用户内容</p>',
          info: {
            title: '资料',
            image: 'data:image/png;base64,AAAA',
            caption: '图',
            fields: [{ label: '特殊字段', value: '自定义' }],
          },
        },
      },
    },
    worldThemes: { 自定义: '#123456' },
  };
  const before = JSON.stringify(raw);
  const data = D.migrate(raw);
  assert.equal(JSON.stringify(raw), before);
  assert.deepEqual(D.fromView(D.toView(data)), data);
  assert.equal(data.worlds[0].entries[0].parentId, null);

  assert.throws(() => D.migrate({ version: 1, pages: { bad: null } }));
  assert.throws(() => D.migrate({ version: 1, pages: { bad: { x: null } } }));
});

test('version 2 rejects dangling parents, duplicate IDs and cycles', () => {
  for (const change of [
    w => { w.entries[0].parentId = 'missing'; },
    w => { w.entries[0].id = w.entries[1].id; },
    w => {
      w.entries[0].parentId = w.entries[1].id;
      w.entries[1].parentId = w.entries[0].id;
    },
  ]) {
    const data = seed();
    change(data.worlds[0]);
    assert.throws(() => D.validate(data));
  }
});
