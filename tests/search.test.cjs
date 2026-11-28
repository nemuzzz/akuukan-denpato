const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../domain/library.js');
const S = require('../domain/search.js');

const seedView = () =>
  D.toView(JSON.parse(fs.readFileSync(path.join(__dirname, '../frontend/seed.json'), 'utf8')));

test('ranks exact title match above body mentions', () => {
  const view = seedView();
  const res = S.search({ pages: view.pages, currentWorld: '星海纪', query: '月见' });
  assert.ok(res.total >= 2);
  assert.equal(res.items[0].entry.title, '月见');
  assert.equal(res.items[0].matchSource, 'title');
});

test('supports multi-keyword AND search across title, infobox, and body', () => {
  const view = seedView();
  const res = S.search({ pages: view.pages, currentWorld: '星海纪', query: '月见 罗盘' });
  assert.equal(res.total, 1);
  assert.equal(res.items[0].entry.title, '月见');
  assert.ok(res.items[0].snippet.includes('罗盘'));
});

test('matches infobox fields with [[wiki links]] and decodes HTML entities', () => {
  const view = seedView();
  view.pages['星海纪']['白榆'].html = '<p>喜欢喝&nbsp;热茶&amp;修表。</p>';
  const infoRes = S.search({ pages: view.pages, currentWorld: '星海纪', query: '观星者协会 拾星' });
  assert.equal(infoRes.total, 1);
  assert.equal(infoRes.items[0].entry.title, '月见');
  assert.equal(infoRes.items[0].matchSource, 'info');

  const entRes = S.search({ pages: view.pages, currentWorld: '星海纪', query: '热茶&修表' });
  assert.equal(entRes.total, 1);
  assert.equal(entRes.items[0].entry.title, '白榆');
  assert.ok(!entRes.items[0].snippet.includes('&amp;'));
});

test('supports cross-world search and category filtering', () => {
  const view = seedView();
  const localOnly = S.search({ pages: view.pages, currentWorld: '星海纪', query: '薄雾', scope: 'current' });
  assert.equal(localOnly.total, 0);

  const crossWorld = S.search({ pages: view.pages, currentWorld: '星海纪', query: '薄雾', scope: 'all' });
  assert.equal(crossWorld.total, 1);
  assert.equal(crossWorld.items[0].world, '雾中来信');

  const filtered = S.search({ pages: view.pages, currentWorld: '星海纪', query: '', category: '角色档案' });
  assert.deepEqual(filtered.items.map(i => i.entry.title).sort(), ['月见', '白榆'].sort());
});

test('supports fuzzy title subsequence fallback and safe highlight segments', () => {
  const view = seedView();
  const fuzzy = S.search({ pages: view.pages, currentWorld: '星海纪', query: '回岛' });
  assert.equal(fuzzy.total, 1);
  assert.equal(fuzzy.items[0].entry.title, '回声群岛');
  assert.equal(fuzzy.items[0].matchSource, 'fuzzy');

  const segs = S.highlightSegments('来自<script>回声群岛的旅人', ['回声', '群岛']);
  assert.equal(segs.map(s => s.text).join(''), '来自<script>回声群岛的旅人');
  assert.equal(segs.filter(s => s.hit).map(s => s.text).join(''), '回声群岛');
});

test('handles regex metacharacters and NFKC normalization safely', () => {
  const view = seedView();
  view.pages['星海纪']['白榆'].html = '<p>编号 A-01 (测试)</p>';
  const res = S.search({ pages: view.pages, currentWorld: '星海纪', query: 'ａ－０１ (测试)' });
  assert.equal(res.total, 1);
  assert.equal(res.items[0].entry.title, '白榆');
  assert.doesNotThrow(() => S.highlightSegments('a[b](c)*+?', ['[b](c)*+?']));
});
