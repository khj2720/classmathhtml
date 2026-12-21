#!/usr/bin/env python3
"""수업 자료 추출: PPTX·PDF·HWPX(·HWP)·그림 → lessons/work/<파일 이름>/ (manifest.json, pages/pNN.png, media/)

  tools/.venv/bin/python tools/extract.py lessons/원본/1.지수.pptx [-o lessons/work/]

결과 폴더는 lessons/work/<파일 이름>/ (예: lessons/work/1.지수.pptx/). AI(Claude Code 스킬 또는 compose_api.py)는 이 결과만 보고 수업 HTML을 짠다.
- pages/pNN.png : 쪽(장) 미리보기. AI가 눈으로 보는 그림.
- media/S-K.ext  : 쪽 S의 K번째 그림(PPTX는 엔진 data-ppt 번호 규칙과 같음). 수업에 그림을 그대로 쓸 때 src="media/S-K.png".
- manifest.json : 쪽마다 글(위치·크기·굵기), 그림(위치·크기), 표, 수식(원문). 위치는 1280×720(PDF·HWPX는 가로 1280) 기준 px.

HWP(.hwp)는 바이너리라 글(미리보기 글)과 첫 쪽 미리보기만 읽는다. 한글에서 「다른 이름으로 저장 → HWPX 또는 PDF」로 저장해 주세요.
"""
import argparse
import io
import json
import re
import shutil
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:   # 미리보기 합성 없이도 글·그림 추출은 된다
    Image = None

W = 1280
NS = {
    'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'rel': 'http://schemas.openxmlformats.org/package/2006/relationships',
    'm': 'http://schemas.openxmlformats.org/officeDocument/2006/math',
}
FONT_PATHS = [
    '/mnt/c/Windows/Fonts/malgun.ttf', 'C:/Windows/Fonts/malgun.ttf', '/usr/share/fonts/truetype/nanum/NanumGothic.ttf',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/System/Library/Fonts/AppleSDGothicNeo.ttc', '/Library/Fonts/AppleGothic.ttf',
]


def q(tag):
    pre, name = tag.split(':')
    return f'{{{NS[pre]}}}{name}'


def font(size):
    if Image is None:
        return None
    for p in FONT_PATHS:
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, size)
            except OSError:
                pass
    return ImageFont.load_default()


class Out:
    def __init__(self, src, out_root):
        self.src = Path(src)
        # 같은 문서를 HWPX와 PDF로 함께 줄 수 있으므로 확장자까지 폴더 이름에 넣는다(work/1.지수.pptx/)
        self.dir = Path(out_root) / re.sub(r'[\\/:*?"<>|\s]+', '_', self.src.name)
        if self.dir.exists():
            shutil.rmtree(self.dir)
        (self.dir / 'pages').mkdir(parents=True)
        (self.dir / 'media').mkdir()
        self.manifest = {'source': self.src.name, 'kind': '', 'width': W, 'pages': [], 'notes': []}

    def save_media(self, name, data):
        p = self.dir / 'media' / name
        p.write_bytes(data)
        return f'media/{name}'

    def write(self):
        (self.dir / 'manifest.json').write_text(json.dumps(self.manifest, ensure_ascii=False, indent=1), encoding='utf-8')
        n = len(self.manifest['pages'])
        imgs = sum(len(p.get('images', [])) for p in self.manifest['pages'])
        txt = sum(len(p.get('texts', [])) + len(p.get('blocks', [])) for p in self.manifest['pages'])
        print(f'추출: {self.dir}  쪽 {n}, 그림 {imgs}, 글 조각 {txt}')
        for note in self.manifest['notes']:
            print(f'  ! {note}')
        return self.dir


# ---------------- PPTX ----------------
def rels(z, path):
    rp = re.sub(r'([^/]+)$', r'_rels/\1.rels', path)
    out = {}
    if rp not in z.namelist():
        return out
    base = path.rsplit('/', 1)[0]
    for r in ET.fromstring(z.read(rp)).findall(q('rel:Relationship')):
        if r.get('TargetMode') == 'External':
            continue
        t = r.get('Target')
        parts = (t[1:] if t.startswith('/') else f'{base}/{t}').split('/')
        res = []
        for s in parts:
            if s == '..':
                res.pop()
            elif s not in ('', '.'):
                res.append(s)
        out[r.get('Id')] = '/'.join(res)
    return out


def omml_text(el):
    return ''.join(t.text or '' for t in el.iter(q('m:t')))


def para_text(p):
    out = []
    for node in p:
        if node.tag == q('a:r') or node.tag == q('a:fld'):
            out.append(''.join(t.text or '' for t in node.iter(q('a:t'))))
        elif node.tag == q('a:br'):
            out.append('\n')
        elif node.tag.endswith('}AlternateContent') or node.tag.endswith('}oMath') or node.tag.endswith('}oMathPara'):
            m = omml_text(node)
            if m:
                out.append(f'⟦{m}⟧')   # OMML 수식(원문 기호). AI가 LaTeX로 옮긴다
    return ''.join(out)


def run_style(p):
    sizes, bold = [], False
    for rpr in p.iter(q('a:rPr')):
        if rpr.get('sz'):
            sizes.append(int(rpr.get('sz')) / 100)
        if rpr.get('b') == '1':
            bold = True
    return (max(sizes) if sizes else None), bold


def extract_pptx(src, out):
    out.manifest['kind'] = 'pptx'
    z = zipfile.ZipFile(src)
    pres = ET.fromstring(z.read('ppt/presentation.xml'))
    sz = pres.find(q('p:sldSz'))
    cx, cy = int(sz.get('cx')), int(sz.get('cy'))
    k = W / cx
    H = round(cy * k)
    out.manifest['height'] = H
    prels = rels(z, 'ppt/presentation.xml')
    sids = pres.find(q('p:sldIdLst'))
    for n, sid in enumerate(sids if sids is not None else [], 1):
        path = prels.get(sid.get(q('r:id')))
        page = {'n': n, 'texts': [], 'images': [], 'tables': [], 'preview': f'pages/p{n:02d}.png'}
        out.manifest['pages'].append(page)
        if not path or path not in z.namelist():
            continue
        root = ET.fromstring(z.read(path))
        srels = rels(z, path)
        parent = {c: p for p in root.iter() for c in p}

        def frame(el):
            # 그룹 변환까지 따라 1280 기준 px로
            xf = None
            for tag in ('p:spPr', 'p:grpSpPr'):
                sp = el.find(q(tag))
                if sp is not None and sp.find(q('a:xfrm')) is not None:
                    xf = sp.find(q('a:xfrm'))
            if xf is None:
                xf = el.find(q('p:xfrm'))
            if xf is None or xf.find(q('a:off')) is None:
                return None
            off, ext = xf.find(q('a:off')), xf.find(q('a:ext'))
            x, y, w, h = int(off.get('x')), int(off.get('y')), int(ext.get('cx')), int(ext.get('cy'))
            g = parent.get(el)
            while g is not None and g.tag != q('p:spTree'):
                if g.tag == q('p:grpSp'):
                    gx = g.find(q('p:grpSpPr')).find(q('a:xfrm'))
                    if gx is not None and gx.find(q('a:chOff')) is not None:
                        o, e = gx.find(q('a:off')), gx.find(q('a:ext'))
                        co, ce = gx.find(q('a:chOff')), gx.find(q('a:chExt'))
                        sx = int(e.get('cx')) / max(1, int(ce.get('cx')))
                        sy = int(e.get('cy')) / max(1, int(ce.get('cy')))
                        x = int(o.get('x')) + (x - int(co.get('x'))) * sx
                        y = int(o.get('y')) + (y - int(co.get('y'))) * sy
                        w, h = w * sx, h * sy
                g = parent.get(g)
            return [round(x * k), round(y * k), round(w * k), round(h * k)]

        def owner(el):
            g = parent.get(el)
            while g is not None and g.tag not in (q('p:pic'), q('p:sp'), q('p:graphicFrame'), q('p:grpSp')):
                g = parent.get(g)
            return g

        # 그림: 문서 순서대로 a:blip(r:embed)을 센다 — 엔진 Pptx.open과 같은 번호
        kk = 0
        for blip in root.iter(q('a:blip')):
            rid = blip.get(q('r:embed'))
            if not rid:
                continue
            kk += 1
            media = srels.get(rid)
            if not media or media not in z.namelist():
                continue
            data = z.read(media)
            ext = media.rsplit('.', 1)[-1].lower()
            o = owner(blip)
            box = frame(o) if o is not None else None
            fill = parent.get(blip)
            crop = fill.find(q('a:srcRect')) if fill is not None else None
            img = {'id': f'{n}-{kk}', 'box': box}
            if Image is not None and ext in ('png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'tif', 'tiff'):
                im = Image.open(io.BytesIO(data))
                im.load()
                if crop is not None and any(crop.get(s) for s in 'ltrb'):
                    l, t, r, b = (int(crop.get(s) or 0) / 100000 for s in 'ltrb')
                    W0, H0 = im.size
                    im = im.crop((round(W0 * l), round(H0 * t), round(W0 * (1 - r)), round(H0 * (1 - b))))
                buf = io.BytesIO()
                im.save(buf, 'PNG')
                img['file'] = out.save_media(f'{n}-{kk}.png', buf.getvalue())
                img['px'] = list(im.size)
                img['_im'] = im
            else:
                img['file'] = out.save_media(f'{n}-{kk}.{ext}', data)
                out.manifest['notes'].append(f'{n}쪽 그림 {kk}: {ext} 형식은 미리보기에 넣지 못했어요')
            page['images'].append(img)
        # 글상자
        for sp in root.iter(q('p:sp')):
            body = sp.find(q('p:txBody'))
            if body is None:
                continue
            paras = []
            for p in body.findall(q('a:p')):
                t = para_text(p)
                size, bold = run_style(p)
                if t.strip():
                    paras.append({'text': t, 'size': size, 'bold': bold})
            if paras:
                ph = sp.find(f".//{q('p:ph')}")
                page['texts'].append({'box': frame(sp), 'role': ph.get('type', 'body') if ph is not None else None, 'paras': paras})
        # 표
        for gf in root.iter(q('p:graphicFrame')):
            tbl = gf.find(f".//{q('a:tbl')}")
            if tbl is None:
                continue
            rows = []
            for tr in tbl.findall(q('a:tr')):
                row = []
                for tc in tr.findall(q('a:tc')):
                    if tc.get('hMerge') == '1' or tc.get('vMerge') == '1':
                        row.append(None)
                        continue
                    cell = ' '.join(para_text(p) for p in tc.iter(q('a:p'))).strip()
                    span = {k2: int(tc.get(k2)) for k2 in ('gridSpan', 'rowSpan') if tc.get(k2)}
                    row.append({'text': cell, **span} if span else cell)
                rows.append(row)
            page['tables'].append({'box': frame(gf), 'rows': rows})
        # 발표자 메모
        for rid, target in srels.items():
            if 'notesSlide' in target and target in z.namelist():
                nt = ET.fromstring(z.read(target))
                memo = '\n'.join(para_text(p) for p in nt.iter(q('a:p'))).strip()
                memo = re.sub(r'^\d+$', '', memo).strip()
                if memo:
                    page['notes'] = memo
        render_preview(out, page, H)
        for img in page['images']:
            img.pop('_im', None)
        if not page['texts'] and page['images']:
            page['hint'] = '글이 없고 그림만 있는 장(캡처). 미리보기 그림을 읽어 글·수식을 다시 써야 한다.'


def render_preview(out, page, H):
    if Image is None:
        return
    canvas = Image.new('RGB', (W, H), 'white')
    d = ImageDraw.Draw(canvas)
    for img in page['images']:
        im, box = img.get('_im'), img.get('box')
        if im is None or not box or box[2] <= 0 or box[3] <= 0:
            continue
        pic = im.convert('RGBA').resize((max(1, box[2]), max(1, box[3])), Image.LANCZOS)
        canvas.paste(pic, (box[0], box[1]), pic)
    for t in page['texts']:
        box = t.get('box')
        if not box:
            continue
        d.rectangle([box[0], box[1], box[0] + box[2], box[1] + box[3]], outline='#9AB')
        y = box[1] + 4
        for p in t['paras']:
            size = max(10, round((p.get('size') or 18) * 96 / 72 * W / 1280 * 0.75))
            f = font(size)
            for line in p['text'].split('\n'):
                d.text((box[0] + 4, y), line, fill='#123', font=f)
                y += size + 6
    for tb in page['tables']:
        box = tb.get('box')
        if box:
            d.rectangle([box[0], box[1], box[0] + box[2], box[1] + box[3]], outline='#C60')
            d.text((box[0] + 4, box[1] + 4), f"표 {len(tb['rows'])}줄", fill='#C60', font=font(16))
    canvas.save(out.dir / page['preview'])


# ---------------- PDF ----------------
def extract_pdf(src, out):
    import pymupdf
    out.manifest['kind'] = 'pdf'
    doc = pymupdf.open(src)
    for n, pg in enumerate(doc, 1):
        k = W / pg.rect.width
        page = {'n': n, 'height': round(pg.rect.height * k), 'texts': [], 'images': [], 'preview': f'pages/p{n:02d}.png'}
        pg.get_pixmap(matrix=pymupdf.Matrix(2 * k, 2 * k)).save(out.dir / page['preview'])   # 가로 2560px(작은 글자도 읽히게)
        for b in pg.get_text('dict')['blocks']:
            if b.get('type') != 0:
                continue
            paras = []
            for line in b['lines']:
                spans = [s for s in line['spans'] if s['text'].strip()]
                if not spans:
                    continue
                paras.append({'text': ''.join(s['text'] for s in line['spans']).replace('\u2060', '').strip(),
                              'size': round(max(s['size'] for s in spans) * k, 1),
                              'bold': any(s['flags'] & 16 for s in spans)})
            if paras:
                x0, y0, x1, y1 = b['bbox']
                page['texts'].append({'box': [round(x0 * k), round(y0 * k), round((x1 - x0) * k), round((y1 - y0) * k)], 'paras': paras})
        kk = 0
        for info in pg.get_images(full=True):
            xref = info[0]
            try:
                img = doc.extract_image(xref)
            except Exception:
                continue
            rects = pg.get_image_rects(xref)
            if img['width'] * img['height'] < 40 * 40:
                continue   # 장식 점·줄
            kk += 1
            r = rects[0] if rects else None
            page['images'].append({'id': f'{n}-{kk}', 'file': out.save_media(f"{n}-{kk}.{img['ext']}", img['image']), 'px': [img['width'], img['height']],
                                   'box': [round(r.x0 * k), round(r.y0 * k), round(r.width * k), round(r.height * k)] if r else None})
        if not page['texts']:
            page['hint'] = '글자 층이 없는 쪽(스캔·캡처). 미리보기 그림을 읽어 글·수식을 다시 써야 한다.'
        out.manifest['pages'].append(page)


# ---------------- HWPX ----------------
HWP_EQ = {
    'times': r'\times', 'div': r'\div', 'pm': r'\pm', 'mp': r'\mp', 'le': r'\le', 'leq': r'\le', 'ge': r'\ge', 'geq': r'\ge', 'ne': r'\ne', 'neq': r'\ne',
    'cdots': r'\cdots', 'ldots': r'\ldots', 'cdot': r'\cdot', 'inf': r'\infty', 'infty': r'\infty', 'therefore': r'\therefore', 'because': r'\because',
    'alpha': r'\alpha', 'beta': r'\beta', 'gamma': r'\gamma', 'delta': r'\delta', 'theta': r'\theta', 'pi': r'\pi', 'sigma': r'\sigma', 'omega': r'\omega',
    'lambda': r'\lambda', 'mu': r'\mu', 'DELTA': r'\Delta', 'SIGMA': r'\Sigma', 'sum': r'\sum', 'int': r'\int', 'lim': r'\lim', 'log': r'\log', 'ln': r'\ln',
    'sin': r'\sin', 'cos': r'\cos', 'tan': r'\tan', 'rarrow': r'\Rightarrow', 'larrow': r'\Leftarrow', 'lrarrow': r'\Leftrightarrow', '->': r'\to',
    'LEFT': r'\left', 'RIGHT': r'\right', 'angle': r'\angle', 'triangle': r'\triangle', 'circ': r'\circ', 'deg': r'^\circ', 'prime': "'",
    'sim': r'\sim', 'approx': r'\approx', 'equiv': r'\equiv', 'in': r'\in', 'subset': r'\subset', 'cup': r'\cup', 'cap': r'\cap', 'emptyset': r'\emptyset',
}


def brace(s, i):
    """s[i]부터 한 덩어리({…} 또는 낱말) → (덩어리, 끝 위치)"""
    while i < len(s) and s[i] == ' ':
        i += 1
    if i < len(s) and s[i] == '{':
        depth = 0
        for j in range(i, len(s)):
            depth += {'{': 1, '}': -1}.get(s[j], 0)
            if depth == 0:
                return s[i + 1:j], j + 1
    m = re.match(r'[^\s{}^_]+', s[i:])
    return (m.group(0), i + len(m.group(0))) if m else ('', i)


def hwp_eq_to_latex(script):
    """한글 수식 스크립트 → LaTeX(대략). AI가 미리보기와 맞춰 고친다."""
    s = script.replace('`', ' ').replace('~', ' ').replace('\n', ' ')
    s = re.sub(r'\b(rm|it|bold)\b', ' ', s)
    return _eq_top(_eq_inner(s))


def _eq_inner(s):
    """{…} 안쪽부터 바꾼다(sqrt {a over b} 같은 겹침)"""
    out, i = [], 0
    while i < len(s):
        if s[i] == '{':
            depth = 0
            for j in range(i, len(s)):
                depth += {'{': 1, '}': -1}.get(s[j], 0)
                if depth == 0:
                    break
            out.append('{' + _eq_top(_eq_inner(s[i + 1:j])) + '}')
            i = j + 1
        else:
            out.append(s[i])
            i += 1
    return ''.join(out)


def _eq_top(s):
    for _ in range(40):   # 안쪽부터: root a of b, sqrt a, a over b
        m = re.search(r'(?<![\\A-Za-z])root\b', s)
        if m:
            n, e = brace(s, m.end())
            of = re.match(r'\s*of', s[e:])
            if of:
                x, e2 = brace(s, e + of.end())
                s = f'{s[:m.start()]}\\sqrt[{n}]{{{x}}}{s[e2:]}'
                continue
        m = re.search(r'(?<![\\A-Za-z])sqrt\b', s)
        if m:
            x, e = brace(s, m.end())
            s = f'{s[:m.start()]}\\sqrt{{{x}}}{s[e:]}'
            continue
        m = re.search(r'(?<![\\A-Za-z])over\b', s)
        if m:
            left = s[:m.start()].rstrip()
            if left.endswith('}'):
                depth, j = 0, len(left) - 1
                for j in range(len(left) - 1, -1, -1):
                    depth += {'}': 1, '{': -1}.get(left[j], 0)
                    if depth == 0:
                        break
                a, pre = left[j + 1:-1], left[:j]
            else:
                mm = re.search(r'(\S+)$', left)
                a, pre = (mm.group(1), left[:mm.start()]) if mm else ('', left)
            b, e = brace(s, m.end())
            s = f'{pre}\\frac{{{a}}}{{{b}}}{s[e:]}'
            continue
        break
    s = re.sub(r'(?<![\\A-Za-z])([A-Za-z]+|->)(?![A-Za-z])', lambda m: HWP_EQ.get(m.group(1), m.group(1)), s)
    return re.sub(r'\s+', ' ', s).strip()


def extract_hwpx(src, out):
    out.manifest['kind'] = 'hwpx'
    z = zipfile.ZipFile(src)
    names = z.namelist()
    secs = sorted([n for n in names if re.match(r'Contents/section\d+\.xml$', n)], key=lambda n: int(re.findall(r'\d+', n)[-1]))
    bins = {Path(n).stem: n for n in names if n.startswith('BinData/')}
    page = {'n': 1, 'blocks': [], 'images': [], 'preview': None}
    kk = 0

    def local(tag):
        return tag.rsplit('}', 1)[-1]

    def para(p):
        txt = []
        for el in p.iter():
            t = local(el.tag)
            if t == 't' and el.text:
                txt.append(el.text)
            elif t == 'equation':
                sc = next((c.text for c in el.iter() if local(c.tag) == 'script'), '') or ''
                txt.append(f'${hwp_eq_to_latex(sc)}$⟦한글수식: {sc.strip()}⟧')
            elif t == 'tab':
                txt.append('\t')
            elif t == 'lineBreak':
                txt.append('\n')
        return ''.join(txt)

    def walk(node):
        nonlocal kk
        for el in node:
            t = local(el.tag)
            if t == 'p':
                inner_tbl = [c for c in el.iter() if local(c.tag) == 'tbl']
                pics = [c for c in el.iter() if local(c.tag) == 'pic']
                if inner_tbl:
                    tbl = inner_tbl[0]
                    rows = []
                    for tr in [c for c in tbl if local(c.tag) == 'tr']:
                        row = []
                        for tc in [c for c in tr if local(c.tag) == 'tc']:
                            cell = ' '.join(para(p) for p in tc.iter() if local(p.tag) == 'p' and not any(local(x.tag) == 'p' for x in p if x is not p)).strip()
                            span = next((c for c in tc if local(c.tag) == 'cellSpan'), None)
                            if span is not None and (span.get('colSpan', '1') != '1' or span.get('rowSpan', '1') != '1'):
                                row.append({'text': cell, 'gridSpan': int(span.get('colSpan', 1)), 'rowSpan': int(span.get('rowSpan', 1))})
                            else:
                                row.append(cell)
                        rows.append(row)
                    page['blocks'].append({'type': 'table', 'rows': rows})
                    continue
                for pic in pics:
                    ref = next((c.get('binaryItemIDRef') for c in pic.iter() if c.get('binaryItemIDRef')), None)
                    if ref and ref in bins:
                        kk += 1
                        ext = bins[ref].rsplit('.', 1)[-1].lower()
                        f = out.save_media(f'1-{kk}.{ext}', z.read(bins[ref]))
                        page['images'].append({'id': f'1-{kk}', 'file': f})
                        page['blocks'].append({'type': 'image', 'id': f'1-{kk}', 'file': f})
                text = para(el)
                if text.strip():
                    page['blocks'].append({'type': 'p', 'text': text})
            else:
                walk(el)

    for s in secs:
        walk(ET.fromstring(z.read(s)))
    prv = next((n for n in names if n.lower().startswith('preview/prvimage')), None)
    if prv:
        page['preview'] = out.save_media('preview-' + Path(prv).name, z.read(prv))
    out.manifest['pages'].append(page)
    out.manifest['notes'].append('HWPX는 쪽 나눔과 배치 정보가 없어 문단 순서(blocks)로만 읽었어요. 같은 문서를 PDF로도 저장해 함께 주면 모양을 맞추기 쉬워요.')
    out.manifest['notes'].append('수식은 한글 수식을 LaTeX로 대략 바꾼 것($…$)과 원문(⟦한글수식: …⟧)을 함께 적었어요. 원문을 보고 확인하세요.')


# ---------------- HWP(바이너리) ----------------
def extract_hwp(src, out):
    import olefile
    out.manifest['kind'] = 'hwp'
    page = {'n': 1, 'blocks': [], 'images': [], 'preview': None}
    with olefile.OleFileIO(str(src)) as ole:
        if ole.exists('PrvText'):
            text = ole.openstream('PrvText').read().decode('utf-16-le', 'replace')
            page['blocks'] = [{'type': 'p', 'text': t.strip('<>')} for t in re.split(r'\r?\n', text) if t.strip()]
        if ole.exists('PrvImage'):
            data = ole.openstream('PrvImage').read()
            ext = 'png' if data[:4] == b'\x89PNG' else 'gif' if data[:3] == b'GIF' else 'bmp'
            page['preview'] = out.save_media(f'preview.{ext}', data)
    out.manifest['pages'].append(page)
    out.manifest['notes'].append('.hwp는 미리보기 글(앞부분)과 첫 쪽 미리보기만 읽을 수 있어요. 한글에서 「다른 이름으로 저장 → HWPX 또는 PDF」로 저장해 다시 넣어 주세요.')


# ---------------- 그림 ----------------
def extract_images(files, out):
    out.manifest['kind'] = 'images'
    for n, f in enumerate(files, 1):
        f = Path(f)
        page = {'n': n, 'texts': [], 'images': [], 'preview': f'pages/p{n:02d}{f.suffix.lower()}', 'hint': '캡처 그림. 읽어서 글·수식을 다시 쓴다.'}
        shutil.copy(f, out.dir / page['preview'])
        page['images'].append({'id': f'{n}-1', 'file': out.save_media(f'{n}-1{f.suffix.lower()}', f.read_bytes())})
        out.manifest['pages'].append(page)


IMG_EXT = {'.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'}


def extract(src, out_root):
    src = Path(src)
    out = Out(src, out_root)
    ext = src.suffix.lower()
    if src.is_dir():
        files = sorted([f for f in src.iterdir() if f.suffix.lower() in IMG_EXT], key=lambda f: [int(x) if x.isdigit() else x for x in re.split(r'(\d+)', f.name)])
        extract_images(files, out)
    elif ext == '.pptx':
        extract_pptx(src, out)
    elif ext == '.pdf':
        extract_pdf(src, out)
    elif ext == '.hwpx':
        extract_hwpx(src, out)
    elif ext == '.hwp':
        extract_hwp(src, out)
    elif ext in IMG_EXT:
        extract_images([src], out)
    elif ext == '.ppt':
        raise SystemExit('.ppt(옛 형식)는 PowerPoint에서 .pptx로 저장해 주세요')
    else:
        raise SystemExit(f'모르는 형식이에요: {src.name} (pptx, pdf, hwpx, hwp, 그림 파일·폴더)')
    return out.write()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('src', nargs='+', help='PPTX·PDF·HWPX·HWP 파일, 그림 파일, 그림 폴더')
    ap.add_argument('-o', '--out', default=str(Path(__file__).resolve().parent.parent / 'lessons' / 'work'), help='결과 폴더(기본 lessons/work/)')
    a = ap.parse_args()
    for s in a.src:
        extract(s, a.out)


if __name__ == '__main__':
    sys.exit(main())
