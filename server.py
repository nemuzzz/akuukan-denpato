"""Local application host. Binds loopback only; static frontend and JSON API are separate."""
import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote
from backend.database import LibraryRepository, ConflictError
from backend.service import ValidationError

ROOT = Path(__file__).resolve().parent
MAX_BODY_BYTES = 100 * 1024 * 1024


def make_handler(repository, static_dir):
    static_root = Path(static_dir).resolve()

    class Handler(BaseHTTPRequestHandler):
        def allowed(self):
            port = self.server.server_port
            allowed_hosts = {f'127.0.0.1:{port}', f'localhost:{port}'}
            host = self.headers.get('Host', '')
            origin = self.headers.get('Origin')
            return host in allowed_hosts and (origin is None or origin in {f'http://{h}' for h in allowed_hosts})

        def send(self, status, body=b'', content_type='application/json; charset=utf-8'):
            if not isinstance(body, bytes):
                body = json.dumps(body, ensure_ascii=False).encode('utf-8')
            try:
                self.send_response(status)
                if status != 204:
                    self.send_header('Content-Type', content_type)
                    self.send_header('Content-Length', str(len(body)))
                self.send_header('Cache-Control', 'no-store')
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
    args = parser.parse_args()
    static_dir = (ROOT / 'dist').resolve()
    if not (static_dir / 'index.html').is_file():
        print('提示：未检测到 dist/index.html，请先运行 python build.py 构建前端资源。', flush=True)
    repository = LibraryRepository(args.database)
    server = ThreadingHTTPServer(('127.0.0.1', args.port), make_handler(repository, static_dir))
    print(f'亚空间电波塔：http://127.0.0.1:{server.server_port}  数据库：{args.database}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
