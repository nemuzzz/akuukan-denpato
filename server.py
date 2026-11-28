"""Local application host. Binds loopback only; static frontend and JSON API are separate."""
import argparse
import base64
import binascii
import hashlib
import json
import os
import re
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote
from backend.database import LibraryRepository, ConflictError
from backend.service import ValidationError

ROOT = Path(__file__).resolve().parent
MAX_BODY_BYTES = 100 * 1024 * 1024
MAX_ASSET_BODY_BYTES = 8 * 1024 * 1024
MAX_ASSET_RAW_BYTES = 5 * 1024 * 1024
ASSET_MIME = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
}
MIME_TO_EXT = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
}
ASSET_PATH_RE = re.compile(r'^/assets/([0-9a-f]{64}\.(?:png|jpg|jpeg|webp|gif))$')
DATA_IMAGE_RE = re.compile(r'^data:(image/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$', re.I)


def validate_image_magic(raw, mime):
    if mime == 'image/png':
        return raw.startswith(b'\x89PNG\r\n\x1a\n')
    if mime == 'image/jpeg':
        return raw.startswith(b'\xff\xd8\xff')
    if mime == 'image/webp':
        return len(raw) >= 12 and raw[:4] == b'RIFF' and raw[8:12] == b'WEBP'
    if mime == 'image/gif':
        return raw[:6] in (b'GIF87a', b'GIF89a')
    return False


def make_handler(repository, static_dir, assets_dir=None):
    static_root = Path(static_dir).resolve()
    assets_root = Path(assets_dir).resolve() if assets_dir is not None else (ROOT / 'content' / 'assets').resolve()

    class Handler(BaseHTTPRequestHandler):
        def allowed(self):
            port = self.server.server_port
            allowed_hosts = {f'127.0.0.1:{port}', f'localhost:{port}'}
            host = self.headers.get('Host', '')
            origin = self.headers.get('Origin')
            return host in allowed_hosts and (origin is None or origin in {f'http://{h}' for h in allowed_hosts})

        def send(self, status, body=b'', content_type='application/json; charset=utf-8', cache_control='no-store'):
            if not isinstance(body, bytes):
                body = json.dumps(body, ensure_ascii=False).encode('utf-8')
            try:
                self.send_response(status)
                if status != 204:
                    self.send_header('Content-Type', content_type)
                    self.send_header('Content-Length', str(len(body)))
                self.send_header('Cache-Control', cache_control)
                self.send_header('X-Content-Type-Options', 'nosniff')
                self.send_header('X-Frame-Options', 'DENY')
                self.send_header('Referrer-Policy', 'no-referrer')
                self.end_headers()
                if status != 204 and body:
                    self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

        def do_GET(self):
            if not self.allowed():
                self.send(403, {'error': '仅允许本机同源访问。'})
                return
            path = unquote(urlsplit(self.path).path)
            if path == '/api/library':
                self.send(200, repository.load())
                return
            if path == '/api/health':
                self.send(200, {'ok': True, 'storage': 'sqlite', 'schema': 2})
                return
            if path == '/favicon.ico':
                self.send(204)
                return
            asset_match = ASSET_PATH_RE.fullmatch(path)
            if asset_match:
                target = (assets_root / asset_match.group(1)).resolve()
                if not target.is_relative_to(assets_root) or not target.is_file():
                    self.send(404, {'error': '图片资源不存在。'})
                    return
                self.send(200, target.read_bytes(), ASSET_MIME[target.suffix], cache_control='public, max-age=31536000, immutable')
                return
            if path == '/':
                path = '/index.html'
            target = (static_root / path.lstrip('/')).resolve()
            if not target.is_relative_to(static_root) or not target.is_file() or target.suffix not in ('.html', '.js', '.css'):
                self.send(404, {'error': '页面不存在。'})
                return
            mime = {
                '.html': 'text/html; charset=utf-8',
                '.js': 'text/javascript; charset=utf-8',
                '.css': 'text/css; charset=utf-8',
            }[target.suffix]
            self.send(200, target.read_bytes(), mime)

        def do_POST(self):
            if not self.allowed():
                self.send(403, {'error': '仅允许本机同源访问。'})
                return
            if urlsplit(self.path).path != '/api/assets':
                self.send(404, {'error': '接口不存在。'})
                return
            if self.headers.get_content_type() != 'application/json':
                self.send(415, {'error': '需要 application/json。'})
                return
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= MAX_ASSET_BODY_BYTES:
                    self.send(413, {'error': '请求大小无效或超过 8MB。'})
                    return
                raw = self.rfile.read(size)
                if len(raw) != size:
                    raise ValidationError('请求内容不完整。')
                payload = json.loads(raw.decode('utf-8'))
                if not isinstance(payload, dict) or not isinstance(payload.get('dataUrl'), str):
                    raise ValidationError('需要 dataUrl 字符串。')
                match = DATA_IMAGE_RE.fullmatch(payload['dataUrl'].strip())
                if not match:
                    raise ValidationError('仅支持 PNG、JPEG、WebP 或 GIF base64 图片。')
                mime = match.group(1).lower()
                b64_clean = re.sub(r'\s+', '', match.group(2))
                try:
                    img_bytes = base64.b64decode(b64_clean, validate=True)
                except (binascii.Error, ValueError) as exc:
                    raise ValidationError('图片 base64 编码无效。') from exc
                if not 0 < len(img_bytes) <= MAX_ASSET_RAW_BYTES:
                    raise ValidationError('图片大小无效或超过 5MB。')
                if not validate_image_magic(img_bytes, mime):
                    raise ValidationError('图片内容与格式不匹配。')
                digest = hashlib.sha256(img_bytes).hexdigest()
                ext = MIME_TO_EXT[mime]
                filename = f'{digest}.{ext}'
                assets_root.mkdir(parents=True, exist_ok=True)
                dest = assets_root / filename
                if not dest.exists():
                    fd, tmp_name = tempfile.mkstemp(dir=assets_root, prefix='.tmp-', suffix=f'.{ext}')
                    try:
                        with os.fdopen(fd, 'wb') as f:
                            f.write(img_bytes)
                        os.replace(tmp_name, dest)
                    except BaseException:
                        if os.path.exists(tmp_name):
                            os.unlink(tmp_name)
                        raise
                self.send(200, {'path': f'assets/{filename}'})
            except (ValidationError, ValueError, TypeError, UnicodeDecodeError) as error:
                self.send(400, {'error': str(error)})
            except Exception:
                self.send(500, {'error': '图片资产保存失败。'})

        def do_PUT(self):
            if not self.allowed():
                self.send(403, {'error': '仅允许本机同源访问。'})
                return
            if urlsplit(self.path).path != '/api/library':
                self.send(404, {'error': '接口不存在。'})
                return
            if self.headers.get_content_type() != 'application/json':
                self.send(415, {'error': '需要 application/json。'})
                return
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= MAX_BODY_BYTES:
                    self.send(413, {'error': '请求大小无效或超过 100MB。'})
                    return
                raw = self.rfile.read(size)
                if len(raw) != size:
                    raise ValidationError('请求内容不完整。')
                payload = json.loads(raw.decode('utf-8'))
                if not isinstance(payload, dict):
                    raise ValidationError('请求格式无效。')
                revision = repository.save(payload.get('document'), payload.get('revision'))
                self.send(200, {'revision': revision})
            except ConflictError as error:
                self.send(409, {'error': str(error)})
            except (ValidationError, ValueError, TypeError, KeyError, UnicodeDecodeError) as error:
                self.send(400, {'error': str(error)})
            except Exception:
                self.send(500, {'error': '数据库写入失败，原数据已保留。'})

    return Handler


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8768)
    parser.add_argument('--database', type=Path, default=ROOT / 'data' / 'wiki.sqlite3')
    parser.add_argument('--assets-dir', type=Path, default=ROOT / 'content' / 'assets')
    args = parser.parse_args()
    static_dir = (ROOT / 'dist').resolve()
    if not (static_dir / 'index.html').is_file():
        print('提示：未检测到 dist/index.html，请先运行 python build.py 构建前端资源。', flush=True)
    repository = LibraryRepository(args.database)
    server = ThreadingHTTPServer(('127.0.0.1', args.port), make_handler(repository, static_dir, args.assets_dir))
    print(f'亚空间电波塔：http://127.0.0.1:{server.server_port}  数据库：{args.database}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
