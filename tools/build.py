#!/usr/bin/env python3
"""수업 HTML 만들기(빌드)와 되돌리기.

수업 원본(src/X.html)은 내용만 담고, 엔진은 CDN 주소 두 줄로 부른다:
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@2/engine/exploragram.css">
  <script defer src="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@2/engine/exploragram.js"></script>

  python3 tools/build.py lessons/src/X.html [-o lessons/out/] → lessons/out/X.html (엔진·수식 글꼴·그림을 모두 넣은 한 파일. 인터넷 없이 열림)
  python3 tools/build.py --strip 옛수업.html -o src/ → src/옛수업.html (엔진을 빼고 CDN 두 줄로: 원본 형식으로 되돌리기)
  python3 tools/build.py --reengine 옛수업.html      → 같은 파일의 엔진만 engine/ 최신으로 교체(원본은 backup/)

그림: 원본의 <img src="media/…">(상대 경로)는 긴 변 1600px 이하로 줄여 data URI로 넣는다(엔진 PptFill.shrink와 같은 규칙).
"""
import argparse
import base64
import io
import re
import shutil
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENGINE = ROOT / 'engine'
CDN = 'https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@2/engine/'
IMG_MAX = 1600
IMG_TYPES = {'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'gif': 'image/gif', 'webp': 'image/webp', 'svg': 'image/svg+xml', 'bmp': 'image/bmp'}

# 엔진 블록 찾기
RE_LINK = re.compile(r'[ \t]*<link\b[^>]*href="[^"]*exploragram(?:\.min)?\.css[^"]*"[^>]*>\s*\n?', re.I)
RE_SCRIPT_SRC = re.compile(r'[ \t]*<script\b[^>]*src="[^"]*exploragram(?:\.min)?\.js[^"]*"[^>]*>\s*</script>\s*\n?', re.I)
RE_STYLE = re.compile(r'<style\b([^>]*)>(.*?)</style>\s*\n?', re.S | re.I)
RE_SCRIPT = re.compile(r'<script\b([^>]*)>(.*?)</script>\s*\n?', re.S | re.I)


def engine_files():
    return {k: (ENGINE / f).read_text(encoding='utf-8') for k, f in
            [('css', 'exploragram.css'), ('js', 'exploragram.js'), ('kcss', 'katex.css'), ('kjs', 'katex.js')]}


def is_engine_css(attrs, body):
    return 'data-katex' not in attrs and body.lstrip().startswith('/*! exploragram engine')


def is_engine_js(attrs, body):
    return 'src=' not in attrs and 'data-katex' not in attrs and 'const Exploragram = {' in body


def strip(html):
    """엔진·KaTeX를 빼고 CDN 두 줄로 바꾼 원본 형식."""
    head_end = html.lower().index('</head>')
    head, rest = html[:head_end], html[head_end:]
    found = {'css': False, 'js': False}

    def st(m):
        if is_engine_css(m.group(1), m.group(2)):
            found['css'] = True
            return '\x00CSS\x00'
        if 'data-katex' in m.group(1):
            return ''
        return m.group(0)

    def sc(m):
        if is_engine_js(m.group(1), m.group(2)):
            found['js'] = True
            return '\x00JS\x00'
        if 'data-katex' in m.group(1):
            return ''
        return m.group(0)

    # 엔진 스크립트 안에 '<style'이 글로 들어 있으므로 스크립트부터 뺀다
    head = RE_SCRIPT.sub(sc, head)
    head = RE_STYLE.sub(st, head)
    head = RE_LINK.sub(lambda m: (found.__setitem__('css', True), '\x00CSS\x00')[1], head)
    head = RE_SCRIPT_SRC.sub(lambda m: (found.__setitem__('js', True), '\x00JS\x00')[1], head)
    if not (found['css'] and found['js']):
        raise SystemExit('엔진 블록을 찾지 못했어요(수업 HTML이 맞나요?)')
    head = head.replace('\x00CSS\x00', f'<link rel="stylesheet" href="{CDN}exploragram.css">\n', 1).replace('\x00CSS\x00', '')
    head = head.replace('\x00JS\x00', f'<script defer src="{CDN}exploragram.js"></script>\n', 1).replace('\x00JS\x00', '')
    return head + rest


def shrink_image(path):
    ext = path.suffix.lower().lstrip('.')
    mime = IMG_TYPES.get(ext)
    data = path.read_bytes()
    if not mime:
        raise SystemExit(f'그림 형식을 모르겠어요: {path}')
    if mime == 'image/svg+xml':
        return f'data:{mime};base64,{base64.b64encode(data).decode()}'
    try:
        from PIL import Image
    except ImportError:
        return f'data:{mime};base64,{base64.b64encode(data).decode()}'
    im = Image.open(io.BytesIO(data))
    scale = min(1, IMG_MAX / max(im.size))
    if scale == 1 and len(data) <= 400 * 1024:
        return f'data:{mime};base64,{base64.b64encode(data).decode()}'
    if scale < 1:
        im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
    has_alpha = im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info)
    if has_alpha:
        rgba = im.convert('RGBA')
        has_alpha = rgba.getchannel('A').getextrema()[0] < 255
    buf = io.BytesIO()
    if has_alpha:
        im.convert('RGBA').save(buf, 'PNG', optimize=True)
        return f'data:image/png;base64,{base64.b64encode(buf.getvalue()).decode()}'
    im.convert('RGB').save(buf, 'JPEG', quality=85)
    return f'data:image/jpeg;base64,{base64.b64encode(buf.getvalue()).decode()}'


def inline(html, base, eng=None):
    """CDN 두 줄 → 엔진 내용, KaTeX 넣기, 상대 경로 그림 → data URI."""
    eng = eng or engine_files()
    if not (RE_LINK.search(html) and RE_SCRIPT_SRC.search(html)):
        html = strip(html)   # 엔진이 이미 들어 있는 파일: 빼고 다시 넣는다(최신 엔진으로)
    js = eng['js'].replace('</script', '<\\/script')
    html = RE_LINK.sub(lambda m: f'<style>\n{eng["css"]}</style>\n', html, count=1)
    html = RE_SCRIPT_SRC.sub(lambda m: f'<script>\n{js}</script>\n', html, count=1)
    head_end = html.lower().index('</head>')
    kjs = eng['kjs'].replace('</script', '<\\/script')
    html = html[:head_end] + f'<style data-katex>\n{eng["kcss"]}</style>\n<script data-katex>\n{kjs}</script>\n' + html[head_end:]

    def img(m):
        src = m.group(2)
        if re.match(r'^(data:|https?:|//)', src):
            return m.group(0)
        p = (base / src).resolve()
        if not p.is_file():
            print(f'  ! 그림 파일이 없어요: {src}', file=sys.stderr)
            return m.group(0)
        return f'{m.group(1)}{shrink_image(p)}{m.group(3)}'
    body_start = html.lower().index('<body')
    html = html[:body_start] + re.sub(r'(<img\b[^>]*?\bsrc=")([^"]+)(")', img, html[body_start:])
    return html


def build(src, out_dir):
    src = Path(src)
    html = src.read_text(encoding='utf-8')
    out = Path(out_dir) / src.name
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(inline(html, src.parent), encoding='utf-8')
    print(f'만듦: {out} ({out.stat().st_size // 1024} KB)')
    return out


def reengine(path):
    path = Path(path)
    bdir = ROOT / 'backup'
    bdir.mkdir(exist_ok=True)
    stamp = time.strftime('%Y%m%d-%H%M%S')
    shutil.copy2(path, bdir / f'{path.stem}.{stamp}{path.suffix}')
    html = path.read_text(encoding='utf-8')
    board = re.search(r'<html\b[^>]*data-board="1"', html)
    if board:
        raise SystemExit(f'{path.name}: 칠판용 파일은 원본에서 다시 내보내 주세요(tools/board.mjs)')
    path.write_text(inline(strip(html), path.parent), encoding='utf-8')
    print(f'엔진 교체: {path} (백업: backup/{path.stem}.{stamp}{path.suffix})')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('files', nargs='+')
    ap.add_argument('-o', '--out', default=None, help='내보낼 폴더(기본: 수업 폴더의 out/)')
    g = ap.add_mutually_exclusive_group()
    g.add_argument('--strip', action='store_true', help='엔진을 빼고 CDN 원본 형식으로')
    g.add_argument('--reengine', action='store_true', help='그 자리에서 엔진만 최신으로')
    a = ap.parse_args()
    for f in a.files:
        f = Path(f)
        if a.reengine:
            reengine(f)
        elif a.strip:
            out = Path(a.out or f.parent) / f.name
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(strip(f.read_text(encoding='utf-8')), encoding='utf-8')
            print(f'원본 형식: {out}')
        else:
            build(f, a.out or (f.parent.parent / 'out' if f.parent.name == 'src' else f.parent / 'out'))


if __name__ == '__main__':
    main()
