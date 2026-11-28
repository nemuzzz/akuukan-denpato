import copy
import json
import tempfile
import unittest
from pathlib import Path
from scripts.build_pages import build_pages, render_reader_html, ROOT


class PagesBuildTests(unittest.TestCase):
    def setUp(self):
        self.seed = json.loads((ROOT / 'frontend/seed.json').read_text(encoding='utf-8'))

    def test_reader_sanitizes_html_and_builds_hierarchy(self):
        data = copy.deepcopy(self.seed)
        data['worlds'][0]['entries'][0]['html'] += '<script>alert(1)</script><img src="https://evil.example/a.png" onerror="x()">'
        html = render_reader_html(data, editor_href='./editor/')
        self.assertNotIn('<script>alert(1)</script>', html)
        self.assertNotIn('evil.example', html)
        self.assertNotIn('onerror', html)
        self.assertIn('下级词条', html)
        self.assertIn('--depth:1', html)
        self.assertIn('./editor/', html)
        self.assertNotIn('contenteditable', html)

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
            self.assertTrue((out / 'editor' / 'app.js').is_file())


if __name__ == '__main__':
    unittest.main()
