import base64
import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from scripts.build_pages import build_pages, extract_inline_assets, render_reader_html, ROOT

TINY_PNG_BYTES = base64.b64decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
)
TINY_PNG_URL = 'data:image/png;base64,' + base64.b64encode(TINY_PNG_BYTES).decode('ascii')
TINY_GIF_BYTES = b'GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;'
TINY_GIF_URL = 'data:image/gif;base64,' + base64.b64encode(TINY_GIF_BYTES).decode('ascii')


class PagesBuildTests(unittest.TestCase):
    def setUp(self):
        self.seed = json.loads((ROOT / 'frontend/seed.json').read_text(encoding='utf-8'))

    def test_reader_sanitizes_html_and_builds_hierarchy(self):
        data = copy.deepcopy(self.seed)
        png_hash = hashlib.sha256(TINY_PNG_BYTES).hexdigest()
        data['worlds'][0]['entries'][0]['html'] += (
            '<script>alert(1)</script>'
            '<img src="https://evil.example/a.png" onerror="x()">'
            '<pre data-lang="js"><code>const star = 1;</code></pre>'
            f'<img src="assets/{png_hash}.png" style="width:320px;background-image:url(x)">'
            '<img src="assets/../evil.png" style="width:expression(1)">'
        )
        html = render_reader_html(data, editor_href='./editor/')
        self.assertNotIn('<script>alert(1)</script>', html)
        self.assertNotIn('evil.example', html)
        self.assertNotIn('onerror', html)
        self.assertNotIn('assets/../evil.png', html)
        self.assertNotIn('expression(', html)
        self.assertIn('<pre data-lang="js"><code>const star = 1;</code></pre>', html)
        self.assertIn(f'src="assets/{png_hash}.png"', html)
        self.assertIn('style="width:320px"', html)
        self.assertIn('下级词条', html)
        self.assertIn('--depth:1', html)
        self.assertIn('./editor/', html)
        self.assertNotIn('contenteditable', html)

    def test_draft_isolation_and_selective_asset_copy(self):
        data = copy.deepcopy(self.seed)
        pub_asset = f'assets/{hashlib.sha256(TINY_PNG_BYTES).hexdigest()}.png'
        draft_asset = f'assets/{hashlib.sha256(TINY_GIF_BYTES).hexdigest()}.gif'

        # Mark "角色档案" parent as draft -> parent + children ("月见", "白榆") must be hidden.
        role_entry = next(e for e in data['worlds'][0]['entries'] if e['title'] == '角色档案')
        role_entry['visibility'] = 'draft'
        role_entry['info']['image'] = draft_asset

        # Public entry "回声群岛" keeps a public image asset and references draft "月见".
        echo_entry = next(e for e in data['worlds'][0]['entries'] if e['title'] == '回声群岛')
        echo_entry['info']['image'] = pub_asset

        with tempfile.TemporaryDirectory() as td:
            td_path = Path(td)
            src_json = td_path / 'library.json'
            src_assets = td_path / 'assets'
            src_assets.mkdir()
            (src_assets / Path(pub_asset).name).write_bytes(TINY_PNG_BYTES)
            (src_assets / Path(draft_asset).name).write_bytes(TINY_GIF_BYTES)
            src_json.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')

            out = td_path / 'site'
            build_pages(
                source_json=src_json,
                repo='nemuzzz/akuukan-denpato',
                out_dir=out,
                assets_dir=src_assets,
            )
            reader = (out / 'index.html').read_text(encoding='utf-8')
            self.assertNotIn('<h1>月见</h1>', reader)
            self.assertNotIn('<h1>角色档案</h1>', reader)
            self.assertIn('<h1>回声群岛</h1>', reader)
            self.assertIn('class="unavailable"', reader)
            self.assertTrue((out / pub_asset).is_file())
            self.assertFalse((out / draft_asset).exists())

    def test_all_drafts_render_clean_empty_state(self):
        data = copy.deepcopy(self.seed)
        for w in data['worlds']:
            for e in w['entries']:
                e['visibility'] = 'draft'
        html = render_reader_html(data, editor_href='./editor/')
        self.assertIn('暂无公开词条', html)
        self.assertIn('./editor/', html)

    def test_extract_inline_assets_splits_images_cleanly(self):
        data = copy.deepcopy(self.seed)
        data['worlds'][0]['entries'][0]['info']['image'] = TINY_PNG_URL
        data['worlds'][0]['entries'][0]['html'] += f'<p><img src="{TINY_GIF_URL}" alt="star"></p>'
        with tempfile.TemporaryDirectory() as td:
            assets_dir = Path(td) / 'assets'
            extracted = extract_inline_assets(data, assets_dir)
            pub_asset = f'assets/{hashlib.sha256(TINY_PNG_BYTES).hexdigest()}.png'
            gif_asset = f'assets/{hashlib.sha256(TINY_GIF_BYTES).hexdigest()}.gif'
            self.assertEqual(extracted['worlds'][0]['entries'][0]['info']['image'], pub_asset)
            self.assertIn(f'src="{gif_asset}"', extracted['worlds'][0]['entries'][0]['html'])
            self.assertTrue((assets_dir / Path(pub_asset).name).is_file())
            self.assertTrue((assets_dir / Path(gif_asset).name).is_file())

    def test_build_pages_outputs_reader_and_github_editor(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / 'site'
            build_pages(
                source_json=ROOT / 'frontend/seed.json',
                repo='nemuzzz/akuukan-denpato',
                oauth_client_id='Ov23liTestClient',
                oauth_exchange_url='https://oauth.example.workers.dev',
                out_dir=out,
            )
            self.assertTrue((out / 'index.html').is_file())
            self.assertTrue((out / '.nojekyll').is_file())
            editor_html = (out / 'editor' / 'index.html').read_text(encoding='utf-8')
            self.assertIn('data-storage="github"', editor_html)
            self.assertIn('nemuzzz/akuukan-denpato', editor_html)
            self.assertIn('Ov23liTestClient', editor_html)
            self.assertIn('https://oauth.example.workers.dev', editor_html)
            self.assertIn('src="./search.js"', editor_html)
            self.assertIn('src="./editor-core.js"', editor_html)
            self.assertTrue((out / 'editor' / 'editor-core.js').is_file())
            self.assertTrue((out / 'editor' / 'app.js').is_file())


if __name__ == '__main__':
    unittest.main()
