"""Build static GitHub Pages reader site + authorized online editor from library JSON."""
import argparse
import base64
import binascii
import copy
from datetime import datetime
import hashlib
import html as html_lib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import shutil
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.database import LibraryRepository
from backend.service import validate_library
from build import FAVICON, build as build_frontend

FRONT = ROOT / 'frontend'
DIST = ROOT / 'dist'
SITE = ROOT / 'site'

SAFE_TAGS = frozenset({
    'p', 'div', 'span', 'br', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 's', 'strike', 'u',
    'ul', 'ol', 'li', 'blockquote', 'a', 'img', 'details', 'summary', 'font',
    'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr', 'sup', 'sub', 'pre', 'code',
})
VOID_TAGS = frozenset({'br', 'hr', 'img'})
DROP_SUBTREE_TAGS = frozenset({'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template'})
SAFE_STYLE_PROPS = frozenset({
    'color', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-align',
})
WIDTH_STYLE_TAGS = frozenset({'img', 'table', 'td', 'th'})
SAFE_WIDTH_RE = re.compile(r'^\d{1,4}(?:\.\d+)?(?:px|%)$')
DATA_IMAGE_RE = re.compile(r'^data:(image/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$', re.I)
ASSET_SRC_RE = re.compile(r'^(?:\.\./|\./|/)?(assets/[0-9a-f]{64}\.(?:png|jpg|jpeg|webp|gif))$')
SAFE_LANG_RE = re.compile(r'^[A-Za-z0-9_+#.-]{1,24}$')
SAFE_HREF_RE = re.compile(r'^(?:https?://|#)', re.I)
WIKI_LINK_RE = re.compile(r'(\[\[[^\]\n]{1,100}\]\])')
IMG_DATA_ATTR_RE = re.compile(
    r'(<img\b[^>]*?\bsrc\s*=\s*)(["\'])(data:image/(?:png|jpeg|webp|gif);base64,[^"\']+)\2',
    re.I,
)
MIME_TO_EXT = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
}


def esc(value):
    return html_lib.escape(str(value or ''), quote=True)


def normalize_img_src(raw):
    val = str(raw or '').strip()
    if DATA_IMAGE_RE.fullmatch(val):
        return val, None
    match = ASSET_SRC_RE.fullmatch(val)
    if match:
        return match.group(1), match.group(1)
    return '', None


def sanitize_style(raw, tag=''):
    kept = []
    for part in str(raw or '').split(';'):
        if ':' not in part:
            continue
        prop, val = part.split(':', 1)
        prop = prop.strip().lower()
        val = val.strip()
        if not val or re.search(r'url\(|expression\(|@import', val, re.I):
            continue
        if prop in SAFE_STYLE_PROPS:
            kept.append(f'{prop}:{val}')
        elif prop == 'width' and tag in WIDTH_STYLE_TAGS and SAFE_WIDTH_RE.fullmatch(val):
            kept.append(f'width:{val}')
    return ';'.join(kept)


def filter_public_entries(entries):
    by_parent = {}
    for entry in entries:
        by_parent.setdefault(entry.get('parentId'), []).append(entry)
    hidden = set()
    todo = [entry['id'] for entry in entries if entry.get('visibility') == 'draft']
    while todo:
        eid = todo.pop()
        if eid in hidden:
            continue
        hidden.add(eid)
        for child in by_parent.get(eid, []):
            todo.append(child['id'])
    return [entry for entry in entries if entry['id'] not in hidden]


def extract_inline_assets(library_data, assets_dir):
    assets_path = Path(assets_dir)
    cloned = copy.deepcopy(library_data)

    def store_data_url(raw_url):
        match = DATA_IMAGE_RE.fullmatch(str(raw_url or '').strip())
        if not match:
            return None
        mime = match.group(1).lower()
        b64_clean = re.sub(r'\s+', '', match.group(2))
        try:
            raw_bytes = base64.b64decode(b64_clean, validate=True)
        except (binascii.Error, ValueError):
            return None
        if not raw_bytes:
            return None
        digest = hashlib.sha256(raw_bytes).hexdigest()
        ext = MIME_TO_EXT[mime]
        filename = f'{digest}.{ext}'
        assets_path.mkdir(parents=True, exist_ok=True)
        dest = assets_path / filename
        if not dest.exists():
            dest.write_bytes(raw_bytes)
        return f'assets/{filename}'

    for world in cloned.get('worlds', []):
        for entry in world.get('entries', []):
            info = entry.get('info')
            if isinstance(info, dict) and isinstance(info.get('image'), str):
                saved_ref = store_data_url(info['image'])
                if saved_ref:
                    info['image'] = saved_ref
            if isinstance(entry.get('html'), str) and 'data:image/' in entry['html'].lower():
                def repl(m):
                    saved_ref = store_data_url(m.group(3))
                    return f'{m.group(1)}{m.group(2)}{saved_ref or m.group(3)}{m.group(2)}'
                entry['html'] = IMG_DATA_ATTR_RE.sub(repl, entry['html'])
    return cloned


class ReaderHTMLProcessor(HTMLParser):
    """Sanitize entry HTML, resolve internal links, and collect section headings."""

    def __init__(self, article_id, lookup_entry):
        super().__init__(convert_charrefs=True)
        self.article_id = article_id
        self.lookup_entry = lookup_entry
        self.out = []
        self.sections = []
        self.used_assets = set()
        self.drop_depth = 0
        self.heading_tag = None
        self.heading_buf = []
        self.unavailable_stack = []

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        if self.drop_depth > 0:
            if t not in VOID_TAGS:
                self.drop_depth += 1
            return
        if t in DROP_SUBTREE_TAGS:
            self.drop_depth = 1
            return
        if t not in SAFE_TAGS:
            return

        attr_map = {k.lower(): (v or '') for k, v in attrs}
        if t == 'a' and ('data-entry' in attr_map or 'data-entry-id' in attr_map):
            target = self.lookup_entry(attr_map.get('data-entry', ''), attr_map.get('data-entry-id', ''))
            if target:
                self.unavailable_stack.append(False)
                self.out.append(f'<a href="#{target["dom_id"]}" data-entry="{esc(target["title"])}">')
            else:
                self.unavailable_stack.append(True)
                self.out.append('<span class="unavailable" title="此词条未收录在当前站点">')
            return

        cleaned = []
        for k, v in attr_map.items():
            if k == 'style':
                s = sanitize_style(v, t)
                if s:
                    cleaned.append(f'style="{esc(s)}"')
            elif k == 'href' and t == 'a' and SAFE_HREF_RE.match(v.strip()):
                cleaned.append(f'href="{esc(v.strip())}"')
            elif k == 'src' and t == 'img':
                norm_src, asset_rel = normalize_img_src(v)
                if norm_src:
                    cleaned.append(f'src="{esc(norm_src)}"')
                    if asset_rel:
                        self.used_assets.add(asset_rel)
            elif k in ('alt', 'title'):
                cleaned.append(f'{k}="{esc(v)}"')
            elif t == 'font' and k in ('color', 'size', 'face'):
                cleaned.append(f'{k}="{esc(v)}"')
            elif t == 'details' and k == 'open':
                cleaned.append('open')
            elif t == 'pre' and k == 'data-lang' and SAFE_LANG_RE.fullmatch(v.strip()):
                cleaned.append(f'data-lang="{esc(v.strip())}"')

        if t == 'img' and not any(a.startswith('src=') for a in cleaned):
            return
        if t == 'a':
            self.unavailable_stack.append(False)
            if any(a.startswith('href="http') for a in cleaned):
                cleaned.append('target="_blank"')
                cleaned.append('rel="noopener noreferrer"')

        if t in ('h2', 'h3', 'h4'):
            sec_id = f'{self.article_id}-section-{len(self.sections)}'
            cleaned.insert(0, f'id="{sec_id}"')
            self.heading_tag = (t, sec_id)
            self.heading_buf = []

        attr_str = (' ' + ' '.join(cleaned)) if cleaned else ''
        self.out.append(f'<{t}{attr_str}>')

    def handle_endtag(self, tag):
        t = tag.lower()
        if self.drop_depth > 0:
            if t not in VOID_TAGS:
                self.drop_depth -= 1
            return
        if t not in SAFE_TAGS or t in VOID_TAGS:
            return
        if t == 'a' and self.unavailable_stack:
            was_unavail = self.unavailable_stack.pop()
            self.out.append('</span>' if was_unavail else '</a>')
            return
        if self.heading_tag and self.heading_tag[0] == t:
            h_tag, sec_id = self.heading_tag
            text = ''.join(self.heading_buf).strip()
            if text:
                cls = '' if h_tag == 'h2' else 'sub'
                self.sections.append(f'<a class="{cls}" href="#{sec_id}">{esc(text)}</a>')
            self.heading_tag = None
            self.heading_buf = []
        self.out.append(f'</{t}>')

    def handle_data(self, data):
        if self.drop_depth > 0:
            return
        if self.heading_tag is not None:
            self.heading_buf.append(data)
        self.out.append(html_lib.escape(data, quote=False))


def contrast_ink(hex_color):
    rgb = [int(hex_color[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]
    lin = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in rgb]
    lum = lin[0] * 0.2126 + lin[1] * 0.7152 + lin[2] * 0.0722
    return '#111111' if lum > 0.179 else '#ffffff'


def ordered_entries(entries):
    by_id = {e['id']: e for e in entries}

    def children_of(parent_id):
        return sorted(
            [e for e in entries if (e['parentId'] if e['parentId'] in by_id else None) == parent_id],
            key=lambda e: (e['position'], e['id']),
        )

    ordered = []
    seen = set()

    def walk(parent_id, depth, trail):
        for entry in children_of(parent_id):
            if entry['id'] in seen:
                continue
            seen.add(entry['id'])
            ordered.append((entry, depth, trail))
            walk(entry['id'], depth + 1, trail + [entry])

    walk(None, 0, [])
    return ordered


def render_reader_html(library_data, editor_href='./editor/', publish_date=None, include_drafts=False, used_assets_out=None):
    data = validate_library(library_data)
    if not any(world['entries'] for world in data['worlds']):
        raise ValueError('词条库为空，无法生成站点。')

    css = (FRONT / 'reader.css').read_text(encoding='utf-8')
    runtime = (FRONT / 'reader-runtime.js').read_text(encoding='utf-8').replace('</script', '<\\/script')

    records = []
    lookup_name = {}
    lookup_id = {}
    for wi, world in enumerate(data['worlds']):
        visible_entries = world['entries'] if include_drafts else filter_public_entries(world['entries'])
        for pi, (entry, depth, ancestors) in enumerate(ordered_entries(visible_entries)):
            dom_id = f'entry-{wi}-{pi}'
            item = {
                'world': world['name'],
                'world_id': world['id'],
                'theme': world['theme'],
                'entry': entry,
                'title': entry['title'],
                'depth': depth,
                'ancestors': ancestors,
                'dom_id': dom_id,
            }
            records.append(item)
            lookup_name[(world['name'], entry['title'])] = item
            lookup_id[(world['name'], entry['id'])] = item

    date_str = publish_date or datetime.now().strftime('%Y-%m-%d')
    editor_link = f' · <a href="{esc(editor_href)}">授权编辑端</a>' if editor_href else ''

    if not records:
        return (
            '<!doctype html>\n<html lang="zh-CN"><head>'
            '<meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1">'
            '<meta name="color-scheme" content="light">'
            f'<link rel="icon" href="{FAVICON}">'
            '<title>亚空间电波塔 · 知らない世界を見せてよ</title>'
            f'<style>{css}</style></head>'
            '<body>'
            '<header class="top">'
            '<a class="brand" href="#">亚空间电波塔<small>知らない世界を見せてよ</small></a>'
            '<span class="badge">在线阅读 · 0 个公开词条</span>'
            '</header>'
            '<div class="layout" style="grid-template-columns:1fr">'
            '<main class="reading"><article class="entry"><h1>暂无公开词条</h1>'
            '<p class="empty">当前暂无已公开词条，所有草稿词条已在公开站自动隐藏。</p>'
            + (f'<p><a href="{esc(editor_href)}">前往授权编辑端管理词条 →</a></p>' if editor_href else '')
            + '</article></main></div>'
            f'<footer class="site-footer">亚空间电波塔 · 发布于 {esc(date_str)}{editor_link}</footer>'
            '</body></html>'
        )

    def lookup(world_name, title='', entry_id=''):
        if entry_id and (world_name, entry_id) in lookup_id:
            return lookup_id[(world_name, entry_id)]
        return lookup_name.get((world_name, title))

    def format_field_value(value, world_name):
        parts = []
        for part in WIKI_LINK_RE.split(str(value or '')):
            if part.startswith('[[') and part.endswith(']]'):
                name = part[2:-2]
                target = lookup(world_name, name)
                if target:
                    parts.append(f'<a href="#{target["dom_id"]}" data-entry="{esc(target["title"])}">{esc(name)}</a>')
                else:
                    parts.append(f'<span class="unavailable" title="此词条未收录在当前站点">{esc(name)}</span>')
            else:
                parts.append(esc(part))
        return ''.join(parts)

    articles_html = []
    for item in records:
        world_name = item['world']
        entry = item['entry']
        dom_id = item['dom_id']
        processor = ReaderHTMLProcessor(dom_id, lambda t, eid, wn=world_name: lookup(wn, t, eid))
        processor.feed(entry['html'])
        processor.close()
        if used_assets_out is not None:
            used_assets_out.update(processor.used_assets)

        sections_html = ''.join(processor.sections)
        info = entry['info']
        ink = contrast_ink(item['theme'])
        info_img_src, info_asset_rel = normalize_img_src(info.get('image'))
        if info_asset_rel and used_assets_out is not None:
            used_assets_out.add(info_asset_rel)
        if info_img_src:
            img_html = f'<img src="{esc(info_img_src)}" alt="{esc(info.get("caption") or info["title"] or entry["title"])}">'
        elif info.get('illustration'):
            img_html = '<div class="moon-art" role="img" aria-label="星月示意图">☾</div>'
        else:
            img_html = '<div class="placeholder">暂未设置图片</div>'
        caption_html = f'<figcaption>{esc(info["caption"])}</figcaption>' if info.get('caption') else ''
        fields_html = ''.join(
            f'<div><dt>{esc(f["label"])}</dt><dd>{format_field_value(f["value"], world_name)}</dd></div>'
            for f in info.get('fields', [])
        )
        card_html = (
            f'<aside class="info" aria-label="{esc(entry["title"])}资讯卡">'
            f'<h2>{esc(info.get("title") or entry["title"])}</h2>'
            f'<figure>{img_html}{caption_html}</figure>'
            f'<dl>{fields_html}</dl></aside>'
        )

        anc_links = []
        for anc in item['ancestors']:
            t = lookup(world_name, anc['title'], anc['id'])
            anc_links.append(f'<a href="#{t["dom_id"]}">{esc(anc["title"])}</a>' if t else esc(anc['title']))
        crumb_html = (
            f'<div class="crumb">{esc(world_name)}'
            + (' / ' + ' / '.join(anc_links) if anc_links else '')
            + (f' · <span class="crumb-tag">{esc(entry["category"])}</span>' if entry.get('category') else '')
            + '</div>'
        )

        kids = [r for r in records if r['world_id'] == item['world_id'] and r['entry']['parentId'] == entry['id']]
        sub_html = ''
        if kids:
            sub_cards = ''.join(
                f'<a class="sub-card" href="#{k["dom_id"]}" data-entry="{esc(k["title"])}">'
                f'<strong>{esc(k["title"])}</strong><span>{esc(k["entry"].get("category") or "词条")}</span></a>'
                for k in kids
            )
            sub_html = f'<section class="sub-entries" aria-label="下级词条"><h2>下级词条</h2><div class="sub-grid">{sub_cards}</div></section>'

        toc_html = f'<details class="toc"><summary>本页目录</summary>{sections_html}</details>' if sections_html else ''
        articles_html.append(
            f'<article class="entry" id="{dom_id}" tabindex="-1" style="--accent:{item["theme"]};--on-accent:{ink}">'
            f'{crumb_html}<h1>{esc(entry["title"])}</h1>'
            f'<div class="content-grid"><div class="prose">{toc_html}{"".join(processor.out)}{sub_html}</div>{card_html}</div>'
            f'<footer class="page-footer"><a href="#reader-menu">返回词条目录</a><span>{esc(world_name)} · 在线阅读</span></footer>'
            f'</article>'
        )

    active = data.get('active') or {}
    active_world = next((w for w in data['worlds'] if w['id'] == active.get('worldId')), data['worlds'][0])
    start_item = lookup(active_world['name'], entry_id=active.get('entryId') or '') or records[0]

    nav_groups = []
    for world in data['worlds']:
        world_records = [r for r in records if r['world_id'] == world['id']]
        if not world_records:
            continue
        links = ''.join(
            f'<a class="entry-link" style="--depth:{min(r["depth"], 6)}" href="#{r["dom_id"]}">{esc(r["title"])}</a>'
            for r in world_records
        )
        nav_groups.append(f'<section class="group"><h2>{esc(world["name"])}</h2>{links}</section>')

    return (
        '<!doctype html>\n<html lang="zh-CN"><head>'
        '<meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        '<meta name="color-scheme" content="light">'
        f'<link rel="icon" href="{FAVICON}">'
        '<title>亚空间电波塔 · 知らない世界を見せてよ</title>'
        f'<style>{css}</style></head>'
        f'<body data-start="{start_item["dom_id"]}">'
        '<header class="top">'
        '<a class="brand" href="#reader-menu">亚空间电波塔<small>知らない世界を見せてよ</small></a>'
        f'<span class="badge">在线阅读 · {len(records)} 个词条</span>'
        '<button type="button" class="read-all script-only">连续阅读</button>'
        '</header>'
        '<div class="layout">'
        f'<details class="navigation" id="reader-menu" open><summary>词条目录 · {len(records)}</summary>'
        '<div class="nav-content">'
        '<label class="script-only"><input class="search" type="search" aria-label="搜索词条或正文" placeholder="搜索词条或正文（支持空格多词）…"></label>'
        f'<nav aria-label="词条目录">{"".join(nav_groups)}</nav>'
        '<p class="empty" hidden>没有匹配的词条</p>'
        '</div></details>'
        f'<main class="reading">{"".join(articles_html)}</main>'
        '</div>'
        f'<footer class="site-footer">亚空间电波塔 · 发布于 {esc(date_str)}{editor_link}</footer>'
        '<div class="preview" id="reader-preview" role="tooltip" hidden></div>'
        f'<script>{runtime}</script></body></html>'
    )


def build_pages(
    source_json=None,
    repo=None,
    branch='main',
    content_path='content/library.json',
    oauth_client_id='',
    oauth_exchange_url='',
    out_dir=SITE,
    assets_dir=None,
):
    build_frontend()
    out_dir = Path(out_dir)
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    json_path = Path(source_json) if source_json else (ROOT / content_path)
    if not json_path.is_file():
        json_path = FRONT / 'seed.json'
    library_data = json.loads(json_path.read_text(encoding='utf-8'))

    if assets_dir is not None:
        src_assets_dir = Path(assets_dir)
    elif source_json and (Path(source_json).parent / 'assets').is_dir():
        src_assets_dir = Path(source_json).parent / 'assets'
    else:
        src_assets_dir = ROOT / 'content' / 'assets'

    used_assets = set()
    reader_html = render_reader_html(library_data, editor_href='./editor/', used_assets_out=used_assets)
    (out_dir / 'index.html').write_text(reader_html, encoding='utf-8')
    (out_dir / '.nojekyll').write_text('', encoding='utf-8')

    if used_assets and src_assets_dir.is_dir():
        src_assets_resolved = src_assets_dir.resolve()
        for rel in sorted(used_assets):
            src_file = (src_assets_dir / Path(rel).name).resolve()
            if src_file.is_relative_to(src_assets_resolved) and src_file.is_file():
                dest_file = out_dir / rel
                dest_file.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src_file, dest_file)

    editor_dir = out_dir / 'editor'
    editor_dir.mkdir(exist_ok=True)
    for asset in ('app.css', 'domain.js', 'search.js', 'repositories.js', 'editor-core.js', 'app.js'):
        shutil.copy2(DIST / asset, editor_dir / asset)

    editor_html = (DIST / 'index.html').read_text(encoding='utf-8')
    editor_html = editor_html.replace('data-storage="http"', 'data-storage="github"', 1)
    editor_html = editor_html.replace('href="/app.css"', 'href="./app.css"')
    for asset in ('domain.js', 'search.js', 'repositories.js', 'editor-core.js', 'app.js'):
        editor_html = editor_html.replace(f'src="/{asset}"', f'src="./{asset}"')

    repo_slug = repo or os.environ.get('GITHUB_REPOSITORY', '')
    client_id = oauth_client_id or os.environ.get('OAUTH_CLIENT_ID', '')
    exchange_url = oauth_exchange_url or os.environ.get('OAUTH_EXCHANGE_URL', '')
    meta_tags = (
        f'<meta name="ww-github-repo" content="{esc(repo_slug)}">'
        f'<meta name="ww-github-branch" content="{esc(branch)}">'
        f'<meta name="ww-github-path" content="{esc(content_path)}">'
        f'<meta name="ww-github-client-id" content="{esc(client_id)}">'
        f'<meta name="ww-github-oauth-url" content="{esc(exchange_url)}">'
    )
    editor_html = editor_html.replace('<title>', meta_tags + '<title>', 1)
    (editor_dir / 'index.html').write_text(editor_html, encoding='utf-8')
    print(f'Built GitHub Pages site in {out_dir} (reader + authorized editor for {repo_slug or "auto-detect"})')


def main():
    parser = argparse.ArgumentParser(description='Build static GitHub Pages reader & authorized editor.')
    parser.add_argument('--from-db', type=Path, help='Export local SQLite database into content/library.json first.')
    parser.add_argument('--extract-assets', action='store_true', help='Extract inline data:image URLs into content/assets/.')
    parser.add_argument('--source', type=Path, help='Library v2 JSON file (default: content/library.json).')
    parser.add_argument('--repo', default='', help='GitHub owner/repo slug (defaults to GITHUB_REPOSITORY env).')
    parser.add_argument('--branch', default='main', help='Target branch for GitHub editor commits.')
    parser.add_argument('--oauth-client-id', default='', help='GitHub OAuth App Client ID.')
    parser.add_argument('--oauth-exchange-url', default='', help='Stateless OAuth code-exchange URL.')
    parser.add_argument('--out', type=Path, default=SITE, help='Output directory (default: site/).')
    args = parser.parse_args()

    if args.from_db:
        loaded = LibraryRepository(args.from_db).load()
        if not loaded or not loaded.get('document'):
            raise SystemExit('SQLite 数据库为空，无法导出。')
        exported = extract_inline_assets(loaded['document'], ROOT / 'content' / 'assets')
        target = ROOT / 'content' / 'library.json'
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(exported, ensure_ascii=False, indent=2), encoding='utf-8')
        print(f'Exported SQLite snapshot to {target}')
    elif args.extract_assets:
        target = args.source or (ROOT / 'content' / 'library.json')
        if target.is_file():
            raw = json.loads(target.read_text(encoding='utf-8'))
            extracted = extract_inline_assets(raw, target.parent / 'assets')
            target.write_text(json.dumps(extracted, ensure_ascii=False, indent=2), encoding='utf-8')
            print(f'Extracted inline assets from {target}')

    build_pages(
        source_json=args.source,
        repo=args.repo,
        branch=args.branch,
        oauth_client_id=args.oauth_client_id,
        oauth_exchange_url=args.oauth_exchange_url,
        out_dir=args.out,
    )


if __name__ == '__main__':
    main()
