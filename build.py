"""Build HTTP frontend and standalone offline editor from the same sources."""
from pathlib import Path
import json
import re

ROOT = Path(__file__).parent
FRONT = ROOT / 'frontend'
DIST = ROOT / 'dist'

SVG_ICONS = {
    'book-open': '<path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z"/>',
    'eye': '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    'plus': '<path d="M12 5v14M5 12h14"/>',
    'search': '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/>',
    'pencil-line': '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    'share-2': '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    'bold': '<path d="M6 4h8a4 4 0 0 1 0 8H6z"/><path d="M6 12h9a4 4 0 0 1 0 8H6z"/>',
    'italic': '<path d="M19 4h-9M14 20H5M15 4 9 20"/>',
    'strikethrough': '<path d="M16 4H9a3 3 0 0 0-2.8 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><path d="M4 12h16"/>',
    'baseline': '<path d="M4 20h16"/><path d="m6 16 6-12 6 12"/><path d="M8 12h8"/>',
    'list': '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    'list-ordered': '<path d="M10 6h11M10 12h11M10 18h11"/><path d="M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
    'quote': '<path d="M3 21c3 0 7-1 7-8V5c0-1.2-.8-2-2-2H4c-1.1 0-2 .9-2 2v6c0 1.1.9 2 2 2h4c0 3.2-1.5 4.8-5 5"/><path d="M14 21c3 0 7-1 7-8V5c0-1.2-.8-2-2-2h-4c-1.1 0-2 .9-2 2v6c0 1.1.9 2 2 2h4c0 3.2-1.5 4.8-5 5"/>',
    'chevrons-down-up': '<path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/>',
    'minus': '<path d="M5 12h14"/>',
    'remove-formatting': '<path d="M4 7V4h16v3M5 20h6M13 4 8 20M15 15l5 5M20 15l-5 5"/>',
    'undo-2': '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    'redo-2': '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    'link': '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    'image-plus': '<rect width="14" height="14" x="3" y="5" rx="2"/><circle cx="8" cy="10" r="1.2"/><path d="m17 14-3.5-3.5L7 17"/><path d="M19 3v6M16 6h6"/>',
    'sliders-horizontal': '<path d="M4 6h7M15 6h5M4 12h11M19 12h1M4 18h4M12 18h8"/><circle cx="13" cy="6" r="2"/><circle cx="17" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',
    'list-tree': '<path d="M8 6h13M8 12h13M13 18h8M3 6h.01M3 12h.01M8 18h.01"/>',
    'x': '<path d="M18 6 6 18M6 6l12 12"/>',
    'image': '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
    'sprout': '<path d="M7 20h10M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
    'menu': '<path d="M4 6h16M4 12h16M4 18h16"/>',
    'settings': '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    'download': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>',
    'upload': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/>',
    'palette': '<circle cx="13.5" cy="6.5" r=".8" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".8" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".8" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".8" fill="currentColor"/><path d="M12 2a10 10 0 0 0 0 20c1.3 0 2-.7 2-1.8 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.4 0-1 .8-1.8 1.8-1.8H17a5 5 0 0 0 5-4.7C22 6 17.5 2 12 2z"/>',
    'tags': '<path d="M12 2H2v10l9.3 9.3a2 2 0 0 0 2.8 0l6.2-6.2a2 2 0 0 0 0-2.8Z"/><circle cx="7" cy="7" r="1.2" fill="currentColor"/>',
    'alert-triangle': '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3z"/><path d="M12 9v4M12 17h.01"/>',
    'refresh-cw': '<path d="M3 12a9 9 0 0 1 15.4-6.3L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.4 6.3L3 16"/><path d="M8 16H3v5"/>',
    'trash-2': '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>',
    'edit-3': '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    'folder-tree': '<path d="M3 5v14h4M3 11h4"/><rect width="7" height="5" x="10" y="3" rx="1"/><rect width="7" height="5" x="10" y="9" rx="1"/><rect width="7" height="5" x="10" y="16" rx="1"/>',
    'book-marked': '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M10 2v7l2.5-1.5L15 9V2"/>',
    'code': '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
    'file-code': '<path d="M10 12.5 8 15l2 2.5"/><path d="m14 12.5 2 2.5-2 2.5"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/>',
    'table': '<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>',
    'globe': '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    'eye-off': '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/>',
    'external-link': '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    'more-horizontal': '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    'heading-2': '<path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="M21 18h-4c0-4 4-3 4-6 0-1.5-2-2.5-4-1"/>',
    'heading-3': '<path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="M17.5 10.5c1.7-1 3.5 0 3.5 1.5a2 2 0 0 1-2 2"/><path d="M17 17.5c2 1.5 4 .3 4-1.5a2 2 0 0 0-2-2"/>',
    'underline': '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" x2="20" y1="20" y2="20"/>',
    'arrow-up': '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    'arrow-down': '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
    'indent-increase': '<path d="M21 6H11"/><path d="M21 12H11"/><path d="M21 18H11"/><path d="m3 8 4 4-4 4"/>',
    'indent-decrease': '<path d="M21 6H11"/><path d="M21 12H11"/><path d="M21 18H11"/><path d="m7 8-4 4 4 4"/>',
    'check': '<path d="M20 6 9 17l-5-5"/>',
    'upload-cloud': '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M12 12v9"/><path d="m16 16-4-4-4 4"/>',
}

FAVICON = (
    'data:image/svg+xml,'
    '%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 32 32%22%3E'
    '%3Crect width=%2232%22 height=%2232%22 rx=%228%22 fill=%22%232563eb%22/%3E'
    '%3Cpath d=%22M7 9h7a3 3 0 0 1 2 1 3 3 0 0 1 2-1h7v14h-7a2 2 0 0 0-2 1 2 2 0 0 0-2-1H7z%22 '
    'fill=%22none%22 stroke=%22%23fff%22 stroke-width=%222%22 stroke-linejoin=%22round%22/%3E%3C/svg%3E'
)


def read(name):
    return (FRONT / name).read_text(encoding='utf-8')


def render_icon(name):
    paths = SVG_ICONS.get(name, SVG_ICONS['book-open'])
    return (
        '<svg class="ww-icon" viewBox="0 0 24 24" width="16" height="16" '
        'fill="none" stroke="currentColor" stroke-width="1.85" '
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        f'{paths}</svg>'
    )


def share_source():
    return (
        read('share.js')
        .replace('/* READER_CSS */', json.dumps(read('reader.css'), ensure_ascii=False))
        .replace('/* READER_RUNTIME */', json.dumps(read('reader-runtime.js'), ensure_ascii=False))
    )


def build():
    DIST.mkdir(exist_ok=True)
    markup = read('template.html')
    markup = re.sub(
        r'<i data-lucide="([^"]+)" aria-hidden="true"></i>',
        lambda m: render_icon(m[1]),
        markup,
    )
    css = '\n'.join(read(name) for name in ['base.css', 'app.css', 'tree.css'])
    storage = read('storage.js').replace('/* SHARE_EXPORT */', share_source())
    app = (
        read('app.js')
        .replace('/* LOCAL_STORAGE */', storage)
        .replace('/* TREE_NAVIGATION */', read('navigation.js'))
    )
    seed = (
        'const WIKI_SEED = '
        + json.dumps(json.loads(read('seed.json')), ensure_ascii=False).replace('<', '\\u003c')
        + ';\n'
    )
    scripts = {
        'domain.js': (ROOT / 'domain/library.js').read_text(encoding='utf-8'),
        'search.js': (ROOT / 'domain/search.js').read_text(encoding='utf-8'),
        'repositories.js': read('repositories.js'),
        'editor-core.js': read('editor-core.js'),
        'app.js': seed + app,
    }
    for name, content in scripts.items():
        (DIST / name).write_text(content, encoding='utf-8')
    (DIST / 'app.css').write_text(css, encoding='utf-8')

    head = (
        '<!doctype html><html lang="zh-CN" {mode}><head>'
        '<meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        f'<link rel="icon" href="{FAVICON}">'
        '<title>亚空间电波塔</title>{styles}</head><body>'
    )
    http = (
        head.format(mode='data-storage="http"', styles='<link rel="stylesheet" href="/app.css">')
        + markup
        + ''.join('<script src="/' + name + '"></script>' for name in scripts)
        + '</body></html>'
    )
    (DIST / 'index.html').write_text(http, encoding='utf-8')

    offline = (
        head.format(mode='data-storage="local"', styles='<style>' + css + '</style>')
        + markup
        + ''.join('<script>' + content.replace('</script', '<\\/script') + '</script>' for content in scripts.values())
        + '</body></html>'
    )
    (ROOT / '拾光百科.html').write_text(offline, encoding='utf-8')
    (ROOT / 'world-wiki.html').write_text(
        '<!-- Generated by build.py. Edit frontend/ sources. -->\n'
        + markup
        + '<style>'
        + css
        + '</style>'
        + ''.join('<script>' + s.replace('</script', '<\\/script') + '</script>' for s in scripts.values()),
        encoding='utf-8',
    )
    print('Built dist/ (SQLite HTTP frontend) and 拾光百科.html (offline editor)')


if __name__ == '__main__':
    build()
