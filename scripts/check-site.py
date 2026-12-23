"""检查构建后站内的静态链接和资源引用。"""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, unquote

root = Path(__file__).resolve().parents[1] / "网站" / "dist"
errors = set()
links = 0


class SiteLinks(HTMLParser):
    def handle_starttag(self, tag, attrs):
        global links
        for name, value in attrs:
            if name not in ('href', 'src') or not value:
                continue
            url = urlsplit(urljoin('/' + page.relative_to(root).as_posix(), value))
            if url.scheme or url.netloc or url.path.startswith('/grading-api/'):
                continue
            links += 1
            path = root / unquote(url.path).lstrip('/')
            if path.is_dir():
                path /= 'index.html'
            if not path.is_file() or not path.resolve().is_relative_to(root):
                errors.add((page.relative_to(root).as_posix(), url.path))


if not (root / "index.html").exists():
    raise SystemExit('请先运行 npm run build --prefix 网站')
pages = list(root.rglob('*.html'))
for page in pages:
    SiteLinks().feed(page.read_text(encoding='utf-8'))
print(f'{len(pages)} pages, {links} references, {len(errors)} missing')
for referrer, missing in sorted(errors):
    print(referrer, unquote(missing))
raise SystemExit(bool(errors))
