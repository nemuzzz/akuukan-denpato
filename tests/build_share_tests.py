from pathlib import Path
import json

root = Path(__file__).resolve().parent.parent
front = root / 'frontend'
share = (
    (front / 'share.js')
    .read_text(encoding='utf-8')
    .replace('/* READER_CSS */', json.dumps((front / 'reader.css').read_text(encoding='utf-8'), ensure_ascii=False))
    .replace('/* READER_RUNTIME */', json.dumps((front / 'reader-runtime.js').read_text(encoding='utf-8'), ensure_ascii=False))
)
test = (root / 'tests/share-fixture.js').read_text(encoding='utf-8')
page = (
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
    '<meta name="viewport" content="width=device-width,initial-scale=1">'
    '<title>分享导出验证</title>'
    '<style>body{margin:0;font:14px system-ui}pre{white-space:pre-wrap;padding:16px;background:#edf6ef}'
    'iframe{display:block;border:0;width:100%;height:850px}</style>'
    '<pre id="results">测试中</pre>'
    '<h2>交互阅读</h2><iframe id="preview" title="分享阅读预览"></iframe>'
    '<h2>禁止脚本的预览环境</h2><iframe id="fallback" sandbox title="无脚本阅读"></iframe>'
    '<script>' + share + '\n' + test + '</script></html>'
)
(root / 'tests/share-tests.html').write_text(page, encoding='utf-8')
print('Built tests/share-tests.html')
