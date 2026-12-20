"""옛 한글 파일(.hwp, HWP 5.0 바이너리)에서 글·수식·표·그림을 꺼낸다.
extract_doc.py의 HWPX 결과와 같은 모양(outline 줄 목록, media/)으로 낸다.
  글 → 그대로, 수식 → [수식: 한글 수식 문법], 표 → | 칸 | 줄, 그림 → [그림: media/…]
배포용 문서(암호화)는 읽지 못한다.
"""
import re
import struct
import zlib
from pathlib import Path

import olefile

PARA_HEADER, PARA_TEXT, CTRL_HEADER, LIST_HEADER = 66, 67, 71, 72
TABLE, SHAPE_PICTURE, EQEDIT = 77, 85, 88
EXT_CTRL = {1, 2, 3, 11, 12, 14, 15, 16, 17, 18, 21, 22, 23}     # 8글자 크기, CTRL_HEADER가 따라온다
INLINE_CTRL = {4, 5, 6, 7, 8, 9, 19, 20}                          # 8글자 크기


class HwpError(Exception):
    pass


def _records(data):
    i, out = 0, []
    while i + 4 <= len(data):
        h = struct.unpack_from('<I', data, i)[0]
        i += 4
        tag, level, size = h & 0x3FF, (h >> 10) & 0x3FF, (h >> 20) & 0xFFF
        if size == 0xFFF:
            size = struct.unpack_from('<I', data, i)[0]
            i += 4
        out.append([tag, level, data[i:i + size], []])
        i += size
    return out


def _tree(recs):
    root = [None, -1, b'', []]
    stack = [root]
    for r in recs:
        while stack[-1][1] >= r[1]:
            stack.pop()
        stack[-1][3].append(r)
        stack.append(r)
    return root


def _para_text(data):
    """PARA_TEXT → (글, 확장 컨트롤 자리 목록). 확장 컨트롤 자리는 '\\x00{n}\\x00'로 남긴다."""
    out, i, n = [], 0, 0
    while i + 1 < len(data):
        c = struct.unpack_from('<H', data, i)[0]
        if c in EXT_CTRL:
            out.append(f'\x00{n}\x00')
            n += 1
            i += 16
        elif c in INLINE_CTRL:
            if c == 9:
                out.append('\t')
            i += 16
        elif c < 32:
            if c == 10:
                out.append('\n')
            i += 2
        else:
            out.append(chr(c))
            i += 2
    return ''.join(out)


class Reader:
    def __init__(self, src, out):
        self.ole = olefile.OleFileIO(str(src))
        self.media = out / 'media'
        hdr = self.ole.openstream('FileHeader').read()
        if hdr[:17] != b'HWP Document File':
            raise HwpError('한글(HWP) 파일이 아닙니다.')
        prop = struct.unpack_from('<I', hdr, 36)[0]
        self.compressed = bool(prop & 1)
        if prop & 2:
            raise HwpError('암호가 걸린 한글 파일입니다. 암호를 풀고 저장해 주세요.')
        if prop & 4:
            raise HwpError('배포용 한글 파일은 읽을 수 없습니다. 한글에서 HWPX 또는 PDF로 저장해 주세요.')
        self.bins = {}
        for entry in self.ole.listdir():
            if len(entry) == 2 and entry[0] == 'BinData':
                m = re.match(r'BIN([0-9A-Fa-f]{4})\.(\w+)', entry[1])
                if m:
                    self.bins[int(m.group(1), 16)] = entry
        self.saved = {}
        self.n_pics = 0

    def _stream(self, path):
        data = self.ole.openstream(path).read()
        if self.compressed:
            try:
                data = zlib.decompress(data, -15)
            except zlib.error:
                pass
        return data

    def _pic(self, bin_id):
        entry = self.bins.get(bin_id)
        if not entry:
            return f'[그림: {bin_id} (찾지 못함)]'
        if bin_id not in self.saved:
            data = self.ole.openstream(entry).read()
            try:
                data = zlib.decompress(data, -15)
            except zlib.error:
                pass
            self.media.mkdir(parents=True, exist_ok=True)
            name = entry[1].lower()
            (self.media / name).write_bytes(data)
            self.saved[bin_id] = f'media/{name}'
            self.n_pics += 1
        return f'[그림: {self.saved[bin_id]}]'

    # ---- 컨트롤 하나를 글로 ----
    def _ctrl(self, node, tables):
        cid = node[2][:4][::-1].decode('latin-1', 'replace') if len(node[2]) >= 4 else ''
        if cid == 'eqed':
            for r in self._walk(node):
                if r[0] == EQEDIT and len(r[2]) >= 6:
                    ln = struct.unpack_from('<H', r[2], 4)[0]
                    script = r[2][6:6 + ln * 2].decode('utf-16-le', 'replace')
                    return f' [수식: {script.strip()}] '
            return ''
        if cid == 'tbl ':
            tables.append(self._table(node))
            return ' [표] '
        if cid == 'gso ':
            for r in self._walk(node):
                if r[0] == SHAPE_PICTURE and len(r[2]) >= 73:
                    return ' ' + self._pic(struct.unpack_from('<H', r[2], 71)[0]) + ' '
            # 글상자 같은 그리기 개체: 안의 문단 글을 꺼낸다
            texts = [self._para(p, tables)[0] for p in self._walk(node) if p[0] == PARA_HEADER]
            t = '\n'.join(x for x in texts if x)
            return f'\n{t}\n' if t else ''
        return ''   # 머리말·꼬리말·쪽 번호 등은 넣지 않는다

    def _walk(self, node):
        for c in node[3]:
            yield c
            yield from self._walk(c)

    def _table(self, node):
        rows = cols = 0
        cells, cur = [], None
        for c in node[3]:
            if c[0] == TABLE and len(c[2]) >= 8:
                rows, cols = struct.unpack_from('<HH', c[2], 4)
            elif c[0] == LIST_HEADER:
                d = c[2]
                col = row = None
                if len(d) >= 16:
                    col, row = struct.unpack_from('<HH', d, 8)
                cur = {'row': row, 'col': col, 'text': []}
                cells.append(cur)
            elif c[0] == PARA_HEADER and cur is not None:
                t, _ = self._para(c, [])
                cur['text'].append(t)
        if not cells:
            return []
        ok = rows and cols and all(x['row'] is not None and x['row'] < rows and x['col'] < cols for x in cells)
        grid = {}
        for k, x in enumerate(cells):
            r, cc = (x['row'], x['col']) if ok else (k // max(cols, 1), k % max(cols, 1))
            grid[(r, cc)] = ' '.join(t for t in x['text'] if t).replace('|', '｜') or ' '
        nr = max(r for r, _ in grid) + 1
        nc = max(c for _, c in grid) + 1
        return ['| ' + ' | '.join(grid.get((r, c), ' ') for c in range(nc)) + ' |' for r in range(nr)]

    def _para(self, node, tables):
        """문단 하나 → (글, 쪽 나눔 여부)"""
        brk = False
        if len(node[2]) >= 12:
            brk = bool(node[2][11] & 0x04)
        text = ''
        ctrls = [c for c in node[3] if c[0] == CTRL_HEADER]
        for c in node[3]:
            if c[0] == PARA_TEXT:
                text = _para_text(c[2])
        def fill(m):
            k = int(m.group(1))
            return self._ctrl(ctrls[k], tables) if k < len(ctrls) else ''
        text = re.sub(r'\x00(\d+)\x00', fill, text)
        text = re.sub(r'[ \u00a0]{2,}', ' ', text)
        text = re.sub(r' *\n[ \n]*', '\n', text)
        return text.strip(), brk

    def outline(self, name):
        lines = ['# ' + name, '', '## 1쪽', '']
        page = 1
        k = 0
        while self.ole.exists(f'BodyText/Section{k}'):
            root = _tree(_records(self._stream(f'BodyText/Section{k}')))
            for p in root[3]:
                if p[0] != PARA_HEADER:
                    continue
                tables = []
                text, brk = self._para(p, tables)
                if brk and len(lines) > 4:
                    page += 1
                    lines.extend(['', f'## {page}쪽', ''])
                if text:
                    lines.append(text)
                for tb in tables:
                    lines.append('')
                    lines.extend(tb)
                    lines.append('')
            k += 1
        if k == 0:
            raise HwpError('본문(BodyText)을 찾지 못했습니다.')
        return lines


def hwp(src, out):
    """extract_doc.hwpx와 같은 꼴: (outline 줄 목록, 그림 수)"""
    r = Reader(Path(src), Path(out))
    try:
        lines = r.outline(Path(src).name)
    finally:
        r.ole.close()
    return lines, r.n_pics
