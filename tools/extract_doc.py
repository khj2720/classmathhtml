"""PDF·HWPX·HWP 원본을 읽어 기본 변환에 쓸 재료를 만든다. (PPT는 skills/exploragram/scripts/extract_pptx.py)
사용: py -3 extract_doc.py 원본.pdf|원본.hwpx|원본.hwp [-o 작업폴더]
결과(작업폴더, 기본은 원본 이름 폴더):
  outline.md  쪽별 글. 수식은 [수식: …], 표는 | 칸 | 줄, 그림은 [그림: media/…]
  media/      원본 속 그림
  pages/      (PDF) 쪽 전체 그림. 수식·빈칸은 이 그림으로 확인한다
"""
import argparse
import re
import sys
import zipfile
from pathlib import Path
import xml.etree.ElementTree as ET


# ---------------- HWPX ----------------
def local(tag):
    return tag.rsplit('}', 1)[-1]


def hwpx(src, out):
    media = out / 'media'
    media.mkdir(parents=True, exist_ok=True)
    z = zipfile.ZipFile(src)
    names = z.namelist()
    # 그림 id → 파일 (Contents/content.hpf의 manifest)
    bins = {}
    hpf = next((n for n in names if n.lower().endswith('content.hpf')), None)
    if hpf:
        for el in ET.fromstring(z.read(hpf)).iter():
            if local(el.tag) == 'item' and el.get('href', '').startswith('BinData/'):
                bins[el.get('id')] = el.get('href')
    for n in names:
        if n.startswith('BinData/'):
            bins.setdefault(Path(n).stem, n)
    saved = {}

    def pic(ref):
        href = bins.get(ref)
        if not href or href not in names:
            return f'[그림: {ref} (찾지 못함)]'
        if href not in saved:
            name = Path(href).name
            (media / name).write_bytes(z.read(href))
            saved[href] = f'media/{name}'
        return f'[그림: {saved[href]}]'

    lines = ['# ' + src.name, '', '## 1쪽', '']
    page = [1]

    def para_text(p):
        """문단 하나의 글. 수식·그림·표는 표시로 바꾼다."""
        parts = []
        for el in p.iter():
            t = local(el.tag)
            if t == 't' and el.text:
                parts.append(el.text)
            if t == 't':
                for c in el:   # 탭·줄바꿈 표시 뒤 글
                    if local(c.tag) == 'tab':
                        parts.append('\t')
                    if c.tail:
                        parts.append(c.tail)
            elif t == 'equation':
                script = next((c.text for c in el.iter() if local(c.tag) == 'script' and c.text), '')
                parts.append(f' [수식: {script.strip()}] ')
            elif t == 'pic':
                ref = next((c.get('binaryItemIDRef') for c in el.iter() if c.get('binaryItemIDRef')), None)
                if ref:
                    parts.append(' ' + pic(ref) + ' ')
        return re.sub(r'[ \u00a0]{2,}', ' ', ''.join(parts)).strip()

    def walk(container):
        for p in container:
            if local(p.tag) != 'p':
                continue
            if p.get('pageBreak') == '1' and len(lines) > 4:
                page[0] += 1
                lines.extend(['', f'## {page[0]}쪽', ''])
            # 표는 문단 안(run 안)에 들어 있다. 표 칸 글은 따로 적는다
            tables = [el for el in p.iter() if local(el.tag) == 'tbl']
            inner = set()
            for tb in tables:
                for el in tb.iter():
                    inner.add(el)
            body = []
            for run in p:
                for el in run.iter():
                    if el in inner:
                        continue
                    t = local(el.tag)
                    if t == 't' and el.text:
                        body.append(el.text)
                    if t == 't':
                        for c in el:
                            if c.tail:
                                body.append(c.tail)
                    elif t == 'equation' and el not in inner:
                        script = next((c.text for c in el.iter() if local(c.tag) == 'script' and c.text), '')
                        body.append(f' [수식: {script.strip()}] ')
                    elif t == 'pic' and el not in inner:
                        ref = next((c.get('binaryItemIDRef') for c in el.iter() if c.get('binaryItemIDRef')), None)
                        if ref:
                            body.append(' ' + pic(ref) + ' ')
            text = re.sub(r'[ \u00a0]{2,}', ' ', ''.join(body)).strip()
            if text:
                lines.append(text)
            for tb in tables:
                if any(tb in set(o.iter()) and o is not tb for o in tables):
                    continue   # 표 안의 표는 바깥 표에서 적는다
                lines.append('')
                for tr in (el for el in tb.iter() if local(el.tag) == 'tr'):
                    cells = []
                    for tc in (el for el in tr if local(el.tag) == 'tc'):
                        ps = [el for el in tc.iter() if local(el.tag) == 'p']
                        cells.append(' / '.join(x for x in (para_text(q) for q in ps) if x) or ' ')
                    lines.append('| ' + ' | '.join(cells) + ' |')
                lines.append('')

    sections = sorted((n for n in names if re.match(r'Contents/section\d+\.xml$', n)), key=lambda n: int(re.findall(r'\d+', n)[-1]))
    for i, n in enumerate(sections):
        if i:
            page[0] += 1
            lines.extend(['', f'## {page[0]}쪽', ''])
        walk(ET.fromstring(z.read(n)))
    lines += ['', '> 수식은 한글 수식 문법이다. LaTeX로 바꿔 $…$로 쓴다. 쪽 나눔은 원본의 쪽 나누기 표시를 따른 것이라 실제 쪽과 다를 수 있다.']
    return lines, len(saved)


# ---------------- PDF ----------------
def pdf(src, out, dpi):
    import logging
    logging.getLogger('pdfminer').setLevel(logging.ERROR)   # 글꼴 경고는 결과와 상관없다
    try:
        import pdfplumber
    except ImportError:
        sys.exit('pdfplumber가 필요합니다: py -3 -m pip install pdfplumber')
    pages_dir = out / 'pages'
    media = out / 'media'
    pages_dir.mkdir(parents=True, exist_ok=True)
    media.mkdir(parents=True, exist_ok=True)
    lines = ['# ' + src.name, '']
    count = 0
    with pdfplumber.open(src) as doc:
        for no, page in enumerate(doc.pages, 1):
            lines += [f'## {no}쪽', '', f'[쪽 그림: pages/p{no:02d}.png]', '']
            img = page.to_image(resolution=dpi)
            img.save(pages_dir / f'p{no:02d}.png')
            text = page.extract_text(layout=False) or ''
            if not text.strip():
                lines.append('(글을 읽지 못했습니다. 스캔 쪽이면 쪽 그림을 보고 옮깁니다)')
            else:
                lines.append(text)
            for t in page.extract_tables():
                lines.append('')
                for row in t:
                    lines.append('| ' + ' | '.join((c or ' ').replace('\n', ' / ') for c in row) + ' |')
            # 쪽 속 그림은 쪽 그림에서 그 자리를 잘라 둔다
            k = 0
            for im in page.images:
                x0, top, x1, bottom = (max(0, im['x0']), max(0, im['top']), min(page.width, im['x1']), min(page.height, im['bottom']))
                if (x1 - x0) < 30 or (bottom - top) < 30:
                    continue
                k += 1
                name = f'p{no:02d}-{k}.png'
                page.crop((x0, top, x1, bottom)).to_image(resolution=dpi).save(media / name)
                lines.append(f'[그림: media/{name} (쪽 위치 x {x0:.0f}~{x1:.0f}, y {top:.0f}~{bottom:.0f}pt)]')
                count += 1
            lines.append('')
    lines += ['> PDF 글은 수식(지수, 분수, 근호)이 깨져 나올 수 있다. 수식과 빈칸은 쪽 그림(pages/)을 열어 확인하고 옮긴다.',
              '> 그래프·도형이 선으로 그려진 경우 그림으로 잡히지 않는다. 쪽 그림에서 잘라 media/에 넣는다.']
    return lines, count


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('src')
    ap.add_argument('-o', '--out')
    ap.add_argument('--dpi', type=int, default=110, help='PDF 쪽 그림 해상도(기본 110)')
    a = ap.parse_args()
    src = Path(a.src).resolve()
    out = Path(a.out).resolve() if a.out else src.with_suffix('')
    out.mkdir(parents=True, exist_ok=True)
    ext = src.suffix.lower()
    if ext == '.hwpx':
        lines, n = hwpx(src, out)
    elif ext == '.pdf':
        lines, n = pdf(src, out, a.dpi)
    elif ext == '.hwp':
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'app'))
        from hwp5 import hwp, HwpError   # 옛 한글 파일(HWP 5.0) 읽기
        try:
            lines, n = hwp(src, out)
        except HwpError as e:
            sys.exit(str(e))
    else:
        sys.exit('PDF·HWPX·HWP만 읽습니다. PPT는 extract_pptx.py를 쓰세요.')
    (out / 'outline.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(f'완료: {out / "outline.md"} (그림 {n}개)')


if __name__ == '__main__':
    main()
