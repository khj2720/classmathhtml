"""원본(PPT·PDF·HWP·HWPX·그림) → 칠판용 수업 HTML 한 파일.

1. 원본 읽기: pptx_layout.py(PPT 배치 그대로 초안), extract_doc.py(PDF·HWPX), hwp5.py(HWP)
2. AI가 한 장(한 쪽)씩 지침(guide/plain-guide.md)대로 옮긴다. 캡처 그림 속 글·수식은 타이핑한다.
3. 장을 모아 수업 HTML을 만들고 점검(check_plain.py)한다.
4. 고친 엔진과 그림, 수식 도구(KaTeX)를 넣어 한 파일로 묶는다(bundle.py).
"""
import contextlib
import io
import os
import re
import shutil
import sys
import tempfile
import threading
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

FROZEN = getattr(sys, 'frozen', False)
RES = Path(getattr(sys, '_MEIPASS', Path(__file__).resolve().parent.parent))
if not FROZEN:
    for p in ('tools', 'skills/exploragram/scripts', 'app'):
        sys.path.insert(0, str(RES / p))

import bundle          # noqa: E402
import check_plain     # noqa: E402
import extract_doc     # noqa: E402
import pptx_layout     # noqa: E402
import hwp5            # noqa: E402
from llm import LLMError  # noqa: E402

APPDIR = Path(os.environ.get('APPDATA', Path.home())) / '수업HTML변환기'
SUPPORTED = ('.pptx', '.pdf', '.hwp', '.hwpx', '.png', '.jpg', '.jpeg', '.bmp', '.gif', '.webp')
IMG_EXT = ('.png', '.jpg', '.jpeg', '.bmp', '.gif', '.webp', '.jfif')
SEND_MAX = 1568          # AI에 보내는 그림의 긴 변(px)


def resource(rel):
    return RES / rel


def engine_dir():
    """exe 옆에 engine 폴더(exploragram.css·js)가 있으면 그것을, 없으면 exe 안의 엔진을 쓴다."""
    here = Path(sys.executable).parent if FROZEN else RES
    for d in (here / 'engine', RES / 'engine'):
        if (d / 'exploragram.js').is_file() and (d / 'exploragram.css').is_file():
            return d
    raise FileNotFoundError('엔진(exploragram.css·js)을 찾지 못했습니다.')


def katex_dir(log):
    """수식 도구 KaTeX를 한 번 받아 APPDATA에 둔다. 다음부터는 인터넷 없이 쓴다."""
    d = APPDIR / 'katex'
    if (d / 'katex.min.js').is_file() and (d / 'katex.min.css').is_file():
        return d
    try:
        (d / 'fonts').mkdir(parents=True, exist_ok=True)
        get = lambda n: urllib.request.urlopen(bundle.KATEX_URL + n, timeout=30).read()
        css = get('katex.min.css')
        for f in sorted(set(re.findall(r'(fonts/[^)"\']+\.woff2)', css.decode('utf-8')))):
            (d / f).write_bytes(get(f))
        (d / 'katex.min.js').write_bytes(get('katex.min.js'))
        (d / 'katex.min.css').write_bytes(css)
        log('수식 도구(KaTeX)를 받아 두었습니다. 다음부터는 인터넷 없이도 넣습니다.')
        return d
    except Exception as e:
        shutil.rmtree(d, ignore_errors=True)
        log(f'수식 도구(KaTeX)를 받지 못했습니다({e}). 수식은 파일을 열 때 인터넷으로 그립니다.')
        return None


# ---------------- 지침 ----------------
ADDENDUM = """

## 이 프로그램에서 쓸 때 (위 지침보다 우선한다)

- 너는 도구나 명령을 실행할 수 없다. 프로그램이 이미 원본을 읽어 재료(초안 HTML, 글, 쪽 그림, 원본 그림)를 준다. 점검과 「칠판용으로 만들기」(엔진 넣기)도 프로그램이 한다. 지침의 `py -3 …` 명령은 무시한다.
- 한 번에 원본의 한 장(한 쪽) 또는 한 묶음만 맡는다. 답에는 `<section class="slide" …>…</section>`만 낸다(긴 내용은 장을 쪼개지 말고 `data-size="h2"` 같은 긴 종이로). 설명, 인사, ``` 코드 울타리, `<html>`·`<head>`·`<body>`, 엔진 줄은 쓰지 않는다.
- 그림의 일부만 쓰려면(글과 그래프가 섞인 캡처, PDF 쪽 그림 속 그래프·도형) `<img src="받은 그림 이름" data-crop="x0 y0 x1 y1" alt="…" …>`로 쓴다. 좌표는 '받은 그림'의 픽셀 좌표다. 프로그램이 잘라 넣는다. PPT 배치 그대로일 때는 class="pp-img"와 자리(left·top·width·height)를 함께 쓴다.
- `.pp-t` 글상자는 세로로 쌓는 상자다. 안의 글은 반드시 `<p>`나 `<div>`로 한 줄(문단)씩 감싼다. 글이나 `<span>`·`<b>`를 `.pp-t` 바로 아래에 두면 줄이 깨진다.
- 받은 그림 이름(`media/…`, `pages/…`)만 쓴다. 없는 그림을 지어내지 않는다.
- 확인이 필요한 곳(흐린 수식, 옮기지 못한 차트 등)은 section 안 끝에 `<!-- 메모: … -->` 한 줄로 남긴다. 답·풀이는 메모에도 쓰지 않는다.
- 원본에 있는 글·수식·문제·빈칸은 하나도 빼지 않는다. 원본에 없는 것은 더하지 않는다.
"""

EXPLORA_NOTE = """

## 익스플로라그램 요청

선생님이 익스플로라그램(움직이는 그림·슬라이더 등)을 요청했다. 아래 '선생님 요청'에 적힌 장·내용에만 아래 exploragram 지침대로 넣는다. 요청에 장이 정해지지 않았으면 핵심 개념 장 한두 곳에만 넣는다. 나머지 장은 기본 변환 그대로다. 이 경우에만 그 장 안 `<script>`를 쓸 수 있다.

"""


def system_prompt(exploragram):
    s = resource('guide/plain-guide.md').read_text(encoding='utf-8') + ADDENDUM
    if exploragram:
        s += EXPLORA_NOTE + resource('guide/exploragram-guide.md').read_text(encoding='utf-8')
    return s


# ---------------- 그림 ----------------
def load_image(path):
    """AI에 보낼 그림: (bytes, mime, 보낸 가로, 보낸 세로, 원본/보낸 배율). 못 열면 None."""
    from PIL import Image
    try:
        with Image.open(path) as im:
            im.load()
            w, h = im.size
            scale = 1.0
            if max(w, h) > SEND_MAX:
                scale = max(w, h) / SEND_MAX
                im = im.resize((round(w / scale), round(h / scale)), Image.LANCZOS)
            buf = io.BytesIO()
            if im.mode in ('RGBA', 'LA', 'P'):
                im = im.convert('RGBA')
                bg = Image.new('RGB', im.size, 'white')
                bg.paste(im, mask=im.split()[-1])
                im = bg
            else:
                im = im.convert('RGB')
            im.save(buf, 'PNG', optimize=True)
            data, mime = buf.getvalue(), 'image/png'
            if len(data) > 3_500_000:
                buf = io.BytesIO()
                im.save(buf, 'JPEG', quality=88)
                data, mime = buf.getvalue(), 'image/jpeg'
            return data, mime, im.size[0], im.size[1], scale
    except Exception:
        return None


def normalize_media(work, log):
    """브라우저가 못 여는 그림(BMP·WMF·EMF·TIFF)을 PNG로 바꾼다. 바뀐 이름표 {옛: 새}."""
    from PIL import Image
    moved = {}
    media = work / 'media'
    if not media.is_dir():
        return moved
    for f in list(media.iterdir()):
        if f.suffix.lower() in ('.bmp', '.wmf', '.emf', '.tif', '.tiff', '.dib'):
            new = f.with_suffix('.png')
            try:
                with Image.open(f) as im:
                    im.save(new)
                moved[f'media/{f.name}'] = f'media/{new.name}'
            except Exception:
                log(f'  그림 {f.name}을(를) 열지 못했습니다(빼고 진행).')
    return moved


# ---------------- AI 답 정리 ----------------
SECTION_RE = re.compile(r'<section\b[^>]*>[\s\S]*?</section\s*>', re.I)
MEMO_RE = re.compile(r'<!--\s*메모\s*:\s*([\s\S]*?)-->')


def clean_answer(text, allow_script):
    text = re.sub(r'```(?:html)?', '', text)
    memos = [m.strip() for m in MEMO_RE.findall(text)]
    text = MEMO_RE.sub('', text)
    secs = SECTION_RE.findall(text)
    if not allow_script:
        secs = [re.sub(r'<script\b[\s\S]*?</script\s*>', '', s, flags=re.I) for s in secs]
    return secs, memos


PPT_RE = re.compile(r'(<div class="pp-t"[^>]*>)((?:(?!<div\b|</div>)[\s\S])*?)(</div>)')


def wrap_pp_text(sec):
    """.pp-t(세로 flex 상자) 바로 아래 글·인라인 요소를 <p>로 감싼다. 감싸지 않으면 배지가 늘어나고 글이 다음 줄로 밀린다."""
    def repl(m):
        inner = m.group(2)
        if not inner.strip() or re.search(r'<(p|table|ul|ol|h\d)\b', inner, re.I):
            return m.group(0)
        return m.group(1) + '<p>' + inner.strip() + '</p>' + m.group(3)
    return PPT_RE.sub(repl, sec)


def set_ids(secs, base):
    out = []
    for k, s in enumerate(secs):
        sid = base if k == 0 else f'{base}-{k + 1}'
        tag = re.match(r'<section\b[^>]*>', s, re.I).group(0)
        new = re.sub(r'\sid="[^"]*"', '', tag)
        new = new[:-1] + f' id="{sid}">' if new.endswith('>') else new
        out.append(new + s[len(tag):])
    return out


class Cropper:
    """data-crop="x0 y0 x1 y1"(보낸 그림 좌표) → 원본에서 잘라 media/에 저장하고 src를 바꾼다."""

    def __init__(self, work):
        self.work = work
        self.n = 0
        self.lock = threading.Lock()
        self.scales = {}

    def __call__(self, html):
        from PIL import Image

        def repl(m):
            tag = m.group(0)
            src = re.search(r'\ssrc="([^"]+)"', tag)
            box = re.search(r'\sdata-crop="([^"]+)"', tag)
            if not src or not box:
                return tag
            path = self.work / src.group(1)
            try:
                x0, y0, x1, y1 = (float(v) for v in re.split(r'[\s,]+', box.group(1).strip())[:4])
                s = self.scales.get(src.group(1), 1.0)
                with Image.open(path) as im:
                    W, H = im.size
                    b = (max(0, int(x0 * s)), max(0, int(y0 * s)), min(W, int(x1 * s)), min(H, int(y1 * s)))
                    if b[2] - b[0] < 4 or b[3] - b[1] < 4:
                        raise ValueError
                    with self.lock:
                        self.n += 1
                        name = f'media/crop-{self.n}.png'
                    (self.work / 'media').mkdir(exist_ok=True)
                    im.crop(b).save(self.work / name)
            except Exception:
                return tag.replace(box.group(0), '')
            return tag.replace(box.group(0), '').replace(src.group(0), f' src="{name}"')
        return re.sub(r'<img\b[^>]*>', repl, html, flags=re.I)


# ---------------- 원본별 작업 단위 ----------------
def units_pptx(src, work, relayout, log):
    draft = work / 'draft.html'
    try:
        n = pptx_layout.convert(src, draft)
    except SystemExit as e:
        raise RuntimeError(str(e))
    page = draft.read_text(encoding='utf-8')
    log(f'PPT {n}장을 배치 그대로 읽었습니다.')
    moved = normalize_media(work, log)
    for a, b in moved.items():
        page = page.replace(a, b)
    first = page.find('<section')
    last = page.rfind('</section>') + len('</section>')
    head, tail = page[:first], page[last:]
    units = []
    for k, sec in enumerate(SECTION_RE.findall(page), 1):
        sid = re.search(r'\sid="([^"]+)"', sec).group(1)
        imgs = []
        for m in re.finditer(r'<img class="pp-img" src="([^"]+)"[^>]*style="left:([\d.]+)px;top:([\d.]+)px;width:([\d.]+)px;height:([\d.]+)px', sec):
            imgs.append((m.group(1), f'상자 left {m.group(2)} top {m.group(3)} · {m.group(4)}×{m.group(5)}px'))
        if relayout:
            ask = (f'PPT {k}장이다. 선생님이 "판서용으로 다시 배치"를 요청했다. 아래 초안의 글·수식·표·그림을 지침 3~9절대로 '
                   f'새로 배치한다(.pp·절대 위치 버림, 문제마다 .prob + .space). 캡처 그림 속 글·수식은 타이핑한다.')
        else:
            ask = (f'PPT {k}장이다. 아래 초안을 지침 1-1절대로 고친다(배치 그대로). 자리·크기·글자 크기·빈칸은 두고, '
                   f'캡처 그림은 하나씩 보고 글·수식·표면 같은 자리 .pp-t로 타이핑, 그래프·도형은 그림으로 둔다. 수식은 $…$로.')
        units.append({'id': sid, 'label': f'{k}장', 'text': ask + '\n\n초안:\n' + sec, 'images': imgs, 'fallback': sec})
    return units, head, tail


def skeleton(title, deck):
    return (f'<!doctype html>\n<html lang="ko" data-deck="{deck}" data-mode="plain" data-toolbar="bottom" data-live="off" data-tool="pen">\n'
            '<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            f'<title>{pptx_layout.esc(title)}</title>\n'
            '<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@1/engine/exploragram.css">\n'
            '<script defer src="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@1/engine/exploragram.js"></script>\n'
            '</head>\n<body data-theme="ppt">\n\n', '\n\n</body>\n</html>\n')


def split_pages(lines):
    """'## N쪽' 머리로 나눈다. 머리 앞의 빈 줄·제목은 버린다."""
    pages, cur = [], None
    for ln in lines:
        if re.match(r'^## \d+쪽', ln):
            if cur and any(x.strip() for x in cur):
                pages.append(cur)
            cur = []
        elif cur is not None:
            cur.append(ln)
    if cur and any(x.strip() for x in cur):
        pages.append(cur)
    return pages


def units_pdf(src, work, log):
    try:
        lines, n = extract_doc.pdf(src, work, 150)
    except SystemExit as e:
        raise RuntimeError(str(e))
    pages = split_pages([l for l in lines if not l.startswith('> ')])
    log(f'PDF {len(pages)}쪽을 읽었습니다(그림 {n}개).')
    units = []
    for no, pg in enumerate(pages, 1):
        text = '\n'.join(pg)
        page_img = re.search(r'\[쪽 그림: (pages/[^\]]+)\]', text)
        imgs = [(page_img.group(1), '이 쪽 전체 그림(수식·빈칸·배치는 이 그림이 기준)')] if page_img else []
        imgs += [(m, '쪽 속 그림') for m in re.findall(r'\[그림: (media/[^ \]]+)', text)]
        ask = (f'PDF {no}쪽이다. 쪽 그림을 기준으로 지침 3~9절대로 이 쪽을 옮긴다. 아래 추출 글은 수식이 깨졌을 수 있으니 '
               f'참고만 한다. 표지·빈 쪽·답지 쪽이면 아무 section도 내지 않는다. 그래프·도형은 쪽 그림에서 data-crop으로 잘라 넣는다.')
        units.append({'id': f'p{no}', 'label': f'{no}쪽', 'text': ask + '\n\n추출 글:\n' + text, 'images': imgs, 'fallback': None})
    return units


def units_hwp(src, work, log):
    try:
        if src.suffix.lower() == '.hwpx':
            lines, n = extract_doc.hwpx(src, work)
        else:
            lines, n = hwp5.hwp(src, work)
    except SystemExit as e:
        raise RuntimeError(str(e))
    except hwp5.HwpError as e:
        raise RuntimeError(str(e))
    moved = normalize_media(work, log)
    text_all = '\n'.join(lines)
    for a, b in moved.items():
        text_all = text_all.replace(a, b)
    pages = split_pages(text_all.split('\n'))
    # 한 묶음이 너무 길지 않게 자른다(쪽 경계 우선, 없으면 줄 경계)
    chunks, cur, size = [], [], 0
    for pg in pages:
        for ln in pg + ['']:
            for piece in ln.split('\n'):
                if size + len(piece) > 3500 and cur:
                    chunks.append(cur)
                    cur, size = [], 0
                cur.append(piece)
                size += len(piece) + 1
        if size > 1500:
            chunks.append(cur)
            cur, size = [], 0
    if any(x.strip() for x in cur):
        chunks.append(cur)
    log(f'한글 파일을 읽었습니다: {len(chunks)}묶음, 그림 {n}개.')
    units = []
    for k, ch in enumerate(chunks, 1):
        text = '\n'.join(ch).strip()
        if not text:
            continue
        imgs = [(m, '원본 그림') for m in dict.fromkeys(re.findall(r'\[그림: (media/[^ \]]+)', text))]
        ask = (f'한글 파일의 {k}번째 묶음이다(전체 {len(chunks)}묶음). 지침 3~9절대로 장(section)으로 옮긴다. '
               f'수식 [수식: …]은 한글 수식 문법이니 LaTeX $…$로 바꾼다. 원본 한 쪽(또는 한 문제 묶음)이 한 장이다. '
               f'그림 자리 [그림: media/…]에는 받은 그림을 그대로 쓴다(글·수식을 캡처한 그림이면 타이핑, 그래프·도형은 그림). '
               f'쪽 번호·머리말·꼬리말·정답 및 풀이 안내·답은 옮기지 않는다.')
        units.append({'id': f'h{k}', 'label': f'{k}묶음', 'text': ask + '\n\n추출 글:\n' + text, 'images': imgs[:12], 'fallback': None})
    return units


def units_image(src, work):
    (work / 'media').mkdir(exist_ok=True)
    name = 'media/source' + (src.suffix.lower() if src.suffix.lower() != '.bmp' else '.png')
    if src.suffix.lower() == '.bmp':
        from PIL import Image
        with Image.open(src) as im:
            im.save(work / name)
    else:
        shutil.copy(src, work / name)
    ask = '학습지·교재를 찍거나 캡처한 그림이다. 지침 3~9절대로 장(section)으로 옮긴다. 글·수식·표는 모두 타이핑하고, 그래프·도형만 data-crop으로 잘라 넣는다.'
    return [{'id': 'p1', 'label': '그림', 'text': ask, 'images': [(name, '원본 그림')], 'fallback': None}]


# ---------------- 한 단위 변환 ----------------
def run_unit(client, system, unit, opts, work, cropper, log):
    parts = [('text', unit['text'])]
    for name, desc in unit['images']:
        got = load_image(work / name)
        if not got:
            parts.append(('text', f'[그림 {name}: 열지 못해 보내지 못함]'))
            continue
        data, mime, w, h, scale = got
        cropper.scales[name] = scale
        parts.append(('text', f'그림 {name} — {desc} · 받은 그림 {w}×{h}px'))
        parts.append(('image', data, mime))
    if opts.get('request'):
        parts.append(('text', '선생님 요청: ' + opts['request']))
    answer = client.ask(system, parts)
    secs, memos = clean_answer(answer, opts.get('exploragram'))
    secs = [wrap_pp_text(cropper(s)) for s in secs]
    return secs, memos


# ---------------- 전체 ----------------
def convert(src, client, opts, log=print, progress=lambda done, total: None, cancel=None):
    """src 하나를 변환해 칠판용 HTML 경로를 돌려준다."""
    src = Path(src).resolve()
    ext = src.suffix.lower()
    if ext not in SUPPORTED:
        if ext == '.ppt':
            raise RuntimeError('.ppt(옛 PowerPoint)는 PowerPoint에서 .pptx로 다시 저장해 주세요.')
        raise RuntimeError(f'{ext} 파일은 읽지 못합니다.')
    out_dir = Path(opts.get('out_dir') or src.parent)
    out = out_dir / f'{src.stem}-칠판용.html'
    work = Path(tempfile.mkdtemp(prefix='suup_'))
    try:
        head = tail = None
        if ext == '.pptx':
            units, head, tail = units_pptx(src, work, opts.get('relayout'), log)
        elif ext == '.pdf':
            units = units_pdf(src, work, log)
        elif ext in ('.hwp', '.hwpx'):
            units = units_hwp(src, work, log)
        else:
            units = units_image(src, work)
        if head is None:
            head, tail = skeleton(src.stem, pptx_layout.slug(src.stem))
        if not units:
            raise RuntimeError('옮길 내용을 찾지 못했습니다.')

        system = system_prompt(opts.get('exploragram'))
        cropper = Cropper(work)
        results = [None] * len(units)
        memos_by = [[] for _ in units]
        done = [0]
        progress(0, len(units))

        def job(i):
            if cancel and cancel.is_set():
                return
            u = units[i]
            try:
                secs, memos = run_unit(client, system, u, opts, work, cropper, log)
                if not secs and u['fallback']:
                    log(f'  {u["label"]}: AI 답에 장이 없어 초안을 그대로 둡니다.')
                    secs = [u['fallback']]
                results[i] = set_ids(secs, u['id'])
                memos_by[i].extend(f'{u["label"]}: {m}' for m in memos)
                log(f'  {u["label"]} 완료' + (f' ({len(secs)}장)' if len(secs) != 1 else ''))
            except LLMError as e:
                if u['fallback']:
                    results[i] = [u['fallback']]
                    memos_by[i].append(f'{u["label"]}: AI 변환 실패, 초안 그대로 넣음 — {e}')
                else:
                    memos_by[i].append(f'{u["label"]}: AI 변환 실패 — {e}')
                log(f'  {u["label"]} 실패: {e}')
                if 'API 키' in str(e) or '401' in str(e):
                    if cancel:
                        cancel.set()
            finally:
                done[0] += 1
                progress(done[0], len(units))

        with ThreadPoolExecutor(max_workers=int(opts.get('workers', 4))) as ex:
            list(ex.map(job, range(len(units))))
        if cancel and cancel.is_set() and not any(results):
            raise RuntimeError('멈췄습니다.')

        memos_all = [m for ms in memos_by for m in ms]
        body = '\n\n'.join(s for r in results if r for s in r)
        if not body.strip():
            raise RuntimeError('AI가 장을 하나도 만들지 못했습니다. 기록을 확인해 주세요.')
        lesson = work / 'lesson.html'
        lesson.write_text(head + body + tail, encoding='utf-8')

        # 점검
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            check_plain.check(lesson)
        report = [l for l in buf.getvalue().splitlines()[1:] if l.strip()]
        short = [x.strip() if len(x.strip()) < 220 else x.strip()[:200] + ' …' for x in report]
        log('점검: ' + ' / '.join(short))

        # 칠판용 한 파일로 묶기
        notes = []
        html = bundle.inline_images(lesson.read_text(encoding='utf-8'), work, 1600, notes)
        html = bundle.inline_engine(html, engine_dir())
        html = bundle.inline_katex(html, katex_dir(log), notes)
        out_dir.mkdir(parents=True, exist_ok=True)
        out.write_bytes(html.encode('utf-8'))
        for n in notes:
            log('주의: ' + n)
        if memos_all:
            log('확인할 곳:')
            for m in memos_all:
                log('  - ' + m)
        log(f'완료: {out}  ({len(html.encode("utf-8")) / 1024 / 1024:.1f}MB)')
        return out
    finally:
        shutil.rmtree(work, ignore_errors=True)
