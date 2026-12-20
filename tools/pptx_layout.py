"""PPT를 '배치 그대로' 기본 변환 수업 HTML로 옮긴다(판서 보조용). 표준 라이브러리만 쓴다.
사용: py -3 pptx_layout.py 수업.pptx [-o 출력.html]
- 장 안의 글상자·그림·표·빈 도형·선을 PPT의 자리와 크기 그대로(px, 1280×720 무대) 놓는다. 글자 크기·색·굵기도 그대로.
- 빈 도형(글 없는 네모·둥근 네모·원), ___ 밑줄, 밑줄 그은 빈칸은 빈칸 그대로 남는다(___ → <span class="gap">).
- 그림은 출력 파일 옆 media/에 저장한다(「칠판용으로 만들기」가 파일 안에 넣는다).
- 같은 규칙을 PPT변환기(변환기/converter.src.html의 layoutOf)도 쓴다. 둘을 함께 고친다.
노트: [빼기] 그 장 빼기, [세로 +2] 아래로 2화면 늘리기(풀이 공간).

캡처 그림: 끝에 그림 목록(자리, 배율, 글자 크기 추정)을 찍는다. 글·수식·표를 캡처한 그림은
같은 자리의 글상자(.pp-t)로 타이핑해 바꾸고(지침 1-1절), 그래프·도형 그림만 그림으로 둔다.
섞인 그림에서 그림 부분만 잘라 쓰려면:
  py -3 pptx_layout.py --crop media/4-1.png 0 150 430 400 -o media/4-1-graph.png   (그림 픽셀 좌표 x0 y0 x1 y1)
"""
import argparse
import colorsys
import html
import math
import posixpath
import re
import sys
import zipfile
from pathlib import Path
import xml.etree.ElementTree as ET

A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PR = 'http://schemas.openxmlformats.org/package/2006/relationships'
PH_POS = {'title': (0.06, 0.04, 0.88, 0.16), 'ctrTitle': (0.1, 0.3, 0.8, 0.2), 'subTitle': (0.15, 0.52, 0.7, 0.2), 'body': (0.06, 0.22, 0.88, 0.7)}
PH_PT = {'title': 40, 'ctrTitle': 44, 'subTitle': 24, 'body': 24}
THEME_ALIAS = {'tx1': 'dk1', 'tx2': 'dk2', 'bg1': 'lt1', 'bg2': 'lt2'}
ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x']
NUM_FMT = {
    'arabicPeriod': lambda n: f'{n}.', 'arabicParenR': lambda n: f'{n})', 'arabicParenBoth': lambda n: f'({n})', 'arabicPlain': lambda n: f'{n}',
    'circleNumDbPlain': lambda n: '①②③④⑤⑥⑦⑧⑨⑩'[n - 1] if n <= 10 else f'{n}.', 'alphaLcPeriod': lambda n: f'{chr(96 + n)}.',
    'alphaUcPeriod': lambda n: f'{chr(64 + n)}.', 'alphaLcParenR': lambda n: f'{chr(96 + n)})', 'romanLcPeriod': lambda n: f'{ROMAN[n - 1] if n <= 10 else n}.',
}
MIME_EXT = {'png', 'jpg', 'jpeg', 'jfif', 'gif', 'bmp', 'webp', 'svg'}


def ln(el):
    return el.tag.rsplit('}', 1)[-1]


def kid(el, name):
    if el is None:
        return None
    return next((c for c in el if ln(c) == name), None)


def kids(el, name):
    return [c for c in el if ln(c) == name] if el is not None else []


def desc(el, ns, name):
    return [] if el is None else list(el.iter(f'{{{ns}}}{name}'))


def esc(s):
    return html.escape(str(s), quote=True)


def num(v):
    return round(v * 10) / 10


def fmt(v):
    v = num(v)
    return str(int(v)) if v == int(v) else str(v)


class Pkg:
    def __init__(self, path):
        self.z = zipfile.ZipFile(path)
        self.names = set(self.z.namelist())
        self._xml = {}

    def xml(self, name):
        if name not in self._xml:
            self._xml[name] = ET.fromstring(self.z.read(name)) if name in self.names else None
        return self._xml[name]

    def rels(self, part):
        d, f = posixpath.split(part)
        doc = self.xml(f'{d}/_rels/{f}.rels')
        out = {}
        if doc is None:
            return out
        for r in doc.iter(f'{{{PR}}}Relationship'):
            ext = r.get('TargetMode') == 'External'
            t = r.get('Target')
            tgt = t if ext else (t[1:] if t.startswith('/') else posixpath.normpath(posixpath.join(d, t)))
            out[r.get('Id')] = {'type': r.get('Type', ''), 'target': tgt, 'ext': ext}
        return out


def rel_of(rels, suffix):
    return next((r for r in rels.values() if r['type'].endswith('/' + suffix)), None)


def pos_of(el):
    holder = kid(el, 'spPr')
    if holder is None:
        holder = kid(el, 'grpSpPr')
    x = kid(holder, 'xfrm') if holder is not None else None
    if x is None:
        x = kid(el, 'xfrm')
    if x is None:
        return None
    off, ext, choff, chext = kid(x, 'off'), kid(x, 'ext'), kid(x, 'chOff'), kid(x, 'chExt')
    n = lambda e, a: float(e.get(a) or 0) if e is not None else 0.0
    return {
        'x': n(off, 'x'), 'y': n(off, 'y'), 'cx': n(ext, 'cx'), 'cy': n(ext, 'cy'),
        'rot': float(x.get('rot') or 0) / 60000, 'flipH': x.get('flipH') == '1', 'flipV': x.get('flipV') == '1',
        'chx': n(choff, 'x'), 'chy': n(choff, 'y'), 'chcx': n(chext, 'cx'), 'chcy': n(chext, 'cy'),
    }


def hex_lum(hexv, mod, off):
    r, g, b = (int(hexv[i:i + 2], 16) / 255 for i in (1, 3, 5))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    l = max(0.0, min(1.0, l * mod + off))
    r, g, b = colorsys.hls_to_rgb(h, l, s)
    return '#' + ''.join(f'{round(v * 255):02x}' for v in (r, g, b))


def color_in(node, theme):
    if node is None:
        return None
    c = next((x for x in node if ln(x) in ('srgbClr', 'schemeClr', 'sysClr', 'prstClr')), None)
    if c is None:
        return None
    t = ln(c)
    if t == 'srgbClr':
        hexv = '#' + (c.get('val') or '000000')
    elif t == 'sysClr':
        hexv = '#' + (c.get('lastClr') or '000000')
    elif t == 'schemeClr':
        v = c.get('val')
        hexv = theme.get(THEME_ALIAS.get(v, v))
    else:
        hexv = {'black': '#000000', 'white': '#ffffff', 'red': '#ff0000', 'blue': '#0000ff', 'green': '#008000', 'yellow': '#ffff00', 'gray': '#808080'}.get(c.get('val'))
    if not hexv or not re.fullmatch(r'#[0-9a-fA-F]{6}', hexv):
        return None
    mod, off, shade, tint = kid(c, 'lumMod'), kid(c, 'lumOff'), kid(c, 'shade'), kid(c, 'tint')
    if mod is not None or off is not None:
        hexv = hex_lum(hexv, int(mod.get('val')) / 100000 if mod is not None else 1, int(off.get('val')) / 100000 if off is not None else 0)
    if shade is not None:
        hexv = hex_lum(hexv, int(shade.get('val')) / 100000, 0)
    if tint is not None:
        tv = int(tint.get('val')) / 100000
        hexv = hex_lum(hexv, tv, 1 - tv)
    alpha = kid(c, 'alpha')
    if alpha is not None and int(alpha.get('val')) < 100000:
        a = int(alpha.get('val')) / 100000
        return f'rgba({int(hexv[1:3], 16)}, {int(hexv[3:5], 16)}, {int(hexv[5:7], 16)}, {a:.2f})'
    return hexv.upper() if hexv.startswith('#') else hexv


def fill_line(el, theme):
    sp_pr, style = kid(el, 'spPr'), kid(el, 'style')
    fill = line = None
    fill_set = line_set = False
    lw = 0
    if sp_pr is not None:
        if kid(sp_pr, 'noFill') is not None:
            fill, fill_set = 'none', True
        elif kid(sp_pr, 'solidFill') is not None:
            fill, fill_set = color_in(kid(sp_pr, 'solidFill'), theme), True
        elif kid(sp_pr, 'gradFill') is not None:
            gs = desc(kid(sp_pr, 'gradFill'), A, 'gs')
            fill, fill_set = (color_in(gs[0], theme) if gs else None), True
        lnode = kid(sp_pr, 'ln')
        if lnode is not None:
            lw = float(lnode.get('w') or 0)
            if kid(lnode, 'noFill') is not None:
                line, line_set = 'none', True
            elif kid(lnode, 'solidFill') is not None:
                line, line_set = color_in(kid(lnode, 'solidFill'), theme), True
    if style is not None:
        fr, lr = kid(style, 'fillRef'), kid(style, 'lnRef')
        if not fill_set and fr is not None and int(fr.get('idx') or 0) > 0:
            fill = color_in(fr, theme)
        if not line_set and lr is not None and int(lr.get('idx') or 0) > 0:
            line = color_in(lr, theme)
    return {'fill': None if fill in (None, 'none') else fill, 'line': None if line in (None, 'none') else line, 'lw': lw or 12700}


def gaps_in(t, underlined):
    if underlined and not t.strip():
        return f'<span class="gap" style="--w:{fmt(max(2, round(len(t) * 0.5 * 2) / 2))}em"></span>'
    out = esc(t)
    return re.sub(r'_{3,}|＿{2,}', lambda m: f'<span class="gap" style="--w:{fmt(max(2, round(len(m.group(0)) * (0.5 if m.group(0)[0] == "_" else 1) * 2) / 2))}em"></span>', out)


def para_layout(p, ctx, lvl_pt=None):
    ppr = kid(p, 'pPr')
    lvl = int(ppr.get('lvl') or 0) if ppr is not None else 0
    pt0 = (lvl_pt[lvl] if lvl_pt and lvl < len(lvl_pt) and lvl_pt[lvl] else None) or ctx['pt']
    end = kid(p, 'endParaRPr')
    px = lambda pt: num(pt * 12700 * ctx['k'] * ctx['scale'])
    out, first = '', None
    for c in p:
        t = ln(c)
        if t == 'br':
            out += '<br>'
            continue
        if t in ('AlternateContent', 'm', 'oMath', 'oMathPara'):
            out += esc(''.join(c.itertext()))
            continue
        if t not in ('r', 'fld'):
            continue
        txt = ''.join(x.text or '' for x in c if ln(x) == 't')
        if not txt:
            continue
        rpr = kid(c, 'rPr')
        sz = int(rpr.get('sz')) / 100 if rpr is not None and rpr.get('sz') else pt0
        if first is None:
            first = sz
        u = rpr is not None and rpr.get('u') not in (None, 'none')
        h = gaps_in(txt, u)
        st = []
        if sz != first:
            st.append(f'font-size:{fmt(px(sz))}px')
        col = color_in(kid(rpr, 'solidFill'), ctx['theme']) if rpr is not None else None
        if col:
            st.append(f'color:{col}')
        if rpr is not None and rpr.get('b') in ('1', 'true'):
            st.append('font-weight:700')
        if rpr is not None and rpr.get('i') in ('1', 'true'):
            st.append('font-style:italic')
        if u and txt.strip():
            st.append('text-decoration:underline')
        if st:
            h = f'<span style="{";".join(st)}">{h}</span>'
        base = int(rpr.get('baseline') or 0) if rpr is not None else 0
        if base > 0:
            h = f'<sup>{h}</sup>'
        elif base < 0:
            h = f'<sub>{h}</sub>'
        out += h
    size = first if first is not None else (int(end.get('sz')) / 100 if end is not None and end.get('sz') else pt0)
    lead = ''
    if ppr is not None and out:
        an, ch = kid(ppr, 'buAutoNum'), kid(ppr, 'buChar')
        if an is not None:
            ctx['num'][lvl] = (ctx['num'].get(lvl) or int(an.get('startAt') or 1) - 1) + 1
            lead = NUM_FMT.get(an.get('type'), NUM_FMT['arabicPeriod'])(ctx['num'][lvl]) + ' '
        elif ch is not None:
            lead = (ch.get('char') or '•') + ' '
        if an is None:
            ctx['num'][lvl] = 0
    st = [f'font-size:{fmt(px(size))}px']
    algn = ppr.get('algn') if ppr is not None else None
    if algn and algn != 'l':
        st.append('text-align:' + {'ctr': 'center', 'r': 'right', 'just': 'justify', 'dist': 'justify'}.get(algn, 'left'))
    elif not algn and ctx.get('center'):
        st.append('text-align:center')
    marl = int(ppr.get('marL') or 0) if ppr is not None else 0
    if marl:
        st.append(f'padding-left:{round(marl * ctx["k"])}px')
    if ppr is not None:
        ls = desc(kid(ppr, 'lnSpc'), A, 'spcPct')
        if ls:
            st.append(f'line-height:{int(ls[0].get("val")) / 100000 * 1.2:.2f}')
        sb = desc(kid(ppr, 'spcBef'), A, 'spcPts')
        if sb:
            st.append(f'margin-top:{round(int(sb[0].get("val")) / 100 * 12700 * ctx["k"])}px')
    return f'<p style="{";".join(st)}">{esc(lead) if lead else ""}{out or "<br>"}</p>'


def master_sizes(mdoc):
    out = {'title': None, 'body': [], 'other': None}
    if mdoc is None:
        return out
    tx = next(iter(desc(mdoc, P, 'txStyles')), None)

    def sz(style, lv):
        lvl = kid(style, f'lvl{lv}pPr') if style is not None else None
        d = next(iter(desc(lvl, A, 'defRPr')), None) if lvl is not None else None
        return int(d.get('sz')) / 100 if d is not None and d.get('sz') else None
    if tx is not None:
        out['title'] = sz(kid(tx, 'titleStyle'), 1)
        out['body'] = [sz(kid(tx, 'bodyStyle'), i) for i in range(1, 10)]
        out['other'] = sz(kid(tx, 'otherStyle'), 1)
    return out


def ph_positions(doc):
    m = {}
    if doc is None:
        return m
    for sp in desc(doc, P, 'sp'):
        ph = next(iter(desc(sp, P, 'ph')), None)
        g = pos_of(sp) if ph is not None else None
        if not g:
            continue
        typ, idx = ph.get('type') or 'body', ph.get('idx') or ''
        for key in (f'{typ}|{idx}', typ, f'|{idx}' if idx else None):
            if key and key not in m:
                m[key] = g
    return m


def layout_of(doc, o):
    W, H = o['W'], o['H']
    k = min(1280 / W, 720 / H)
    ox, oy = (1280 - W * k) / 2, (720 - H * k) / 2
    ph_maps = [ph_positions(d) for d in (o['layout'], o['master']) if d is not None]
    ms = master_sizes(o['master'])
    items = []

    def box(g):
        return f'left:{fmt(ox + g["x"] * k)}px;top:{fmt(oy + g["y"] * k)}px;width:{fmt(g["cx"] * k)}px;height:{fmt(g["cy"] * k)}px'

    def rot(g):
        if not (g.get('rot') or g.get('flipH') or g.get('flipV')):
            return ''
        return ';transform:' + ' '.join(x for x in (f'rotate({fmt(g["rot"])}deg)' if g.get('rot') else '', 'scaleX(-1)' if g.get('flipH') else '', 'scaleY(-1)' if g.get('flipV') else '') if x)

    def walk(tree, T):
        for el in tree:
            t = ln(el)
            if t == 'AlternateContent':
                ch = kid(el, 'Choice')
                if ch is None:
                    ch = kid(el, 'Fallback')
                if ch is not None:
                    walk(ch, T)
                continue
            g = pos_of(el)
            if t == 'grpSp':
                if not g:
                    walk(el, T)
                    continue
                sx = g['cx'] / g['chcx'] if g['chcx'] else 1
                sy = g['cy'] / g['chcy'] if g['chcy'] else 1
                walk(el, lambda c, g=g, sx=sx, sy=sy, T=T: T({**c, 'x': g['x'] + (c['x'] - g['chx']) * sx, 'y': g['y'] + (c['y'] - g['chy']) * sy, 'cx': c['cx'] * sx, 'cy': c['cy'] * sy}))
                continue
            ph = next(iter(desc(el, P, 'ph')), None) if t == 'sp' else None
            typ = (ph.get('type') or 'body') if ph is not None else None
            if typ in ('dt', 'ftr', 'sldNum', 'hdr'):
                continue
            if not g and ph is not None:
                idx = ph.get('idx') or ''
                for m in ph_maps:
                    g = m.get(f'{typ}|{idx}') or m.get(typ) or (m.get(f'|{idx}') if idx else None)
                    if g:
                        break
                if not g:
                    d = PH_POS.get(typ, PH_POS['body'])
                    g = {'x': d[0] * W, 'y': d[1] * H, 'cx': d[2] * W, 'cy': d[3] * H}
            if not g:
                continue
            g = T(g)
            sp_pr = kid(el, 'spPr')
            if t == 'pic' or (t == 'sp' and desc(sp_pr, A, 'blip')):
                blip = next(iter(desc(el, A, 'blip')), None)
                if blip is None:
                    continue
                nv = next(iter(desc(el, P, 'cNvPr')), None)
                src = o['pic'](blip)
                if not src:
                    items.append(f'<!-- 옮기지 못한 그림(EMF 등) ({round(ox + g["x"] * k)}, {round(oy + g["y"] * k)}) -->')
                    continue
                items.append(f'<img class="pp-img" src="{src}" alt="{esc((nv.get("descr") if nv is not None else "") or "그림")}" style="{box(g)}{rot(g)}">')
                continue
            if t == 'graphicFrame':
                tbl = next(iter(desc(el, A, 'tbl')), None)
                if tbl is None:
                    items.append(f'<!-- 차트·SmartArt는 옮기지 못했습니다 ({round(ox + g["x"] * k)}, {round(oy + g["y"] * k)}) -->')
                    continue
                cols = [fmt(float(c.get('w')) * k) for c in desc(kid(tbl, 'tblGrid'), A, 'gridCol')]
                ctx = {'k': k, 'pt': ms['other'] or 18, 'scale': 1, 'theme': o['theme'], 'num': {}}
                rows = ''
                for tr in kids(tbl, 'tr'):
                    cells = ''
                    for tc in kids(tr, 'tc'):
                        if tc.get('hMerge') == '1' or tc.get('vMerge') == '1':
                            continue
                        tb = kid(tc, 'txBody')
                        ps = kids(tb, 'p')
                        inner = ''.join(para_layout(p, ctx) for p in ps) if any(''.join(p.itertext()).strip() for p in ps) else ''
                        tcpr = kid(tc, 'tcPr')
                        bg = color_in(kid(tcpr, 'solidFill'), o['theme']) if tcpr is not None else None
                        at = (f' colspan="{tc.get("gridSpan")}"' if int(tc.get('gridSpan') or 1) > 1 else '') + (f' rowspan="{tc.get("rowSpan")}"' if int(tc.get('rowSpan') or 1) > 1 else '')
                        cells += f'<td{at}{f" style=\"background:{bg}\"" if bg else ""}>{inner}</td>'
                    rows += f'<tr style="height:{fmt(float(tr.get("h") or 0) * k)}px">{cells}</tr>'
                b = re.sub(r';height:[^;]+', '', box(g))
                items.append(f'<div class="pp-tbl" style="{b}"><table><colgroup>{"".join(f"<col style=\"width:{w}px\">" for w in cols)}</colgroup>{rows}</table></div>')
                continue
            if t not in ('sp', 'cxnSp'):
                continue
            geom = next(iter(desc(sp_pr, A, 'prstGeom')), None)
            prst = geom.get('prst') if geom is not None else ('line' if t == 'cxnSp' else 'rect')
            fl = fill_line(el, o['theme'])
            if t == 'cxnSp' or re.fullmatch(r'line|straightConnector1|bentConnector\d|curvedConnector\d', prst or ''):
                if not fl['line'] and t != 'cxnSp' and kid(el, 'style') is None:
                    continue
                x1, y1 = ox + g['x'] * k, oy + g['y'] * k
                x2, y2 = x1 + g['cx'] * k, y1 + g['cy'] * k
                if g.get('flipH'):
                    x1, x2 = x2, x1
                if g.get('flipV'):
                    y1, y2 = y2, y1
                length, ang = math.hypot(x2 - x1, y2 - y1), math.degrees(math.atan2(y2 - y1, x2 - x1))
                w = max(1, num(fl['lw'] * k))
                items.append(f'<div class="pp-line" style="left:{fmt(x1)}px;top:{fmt(y1 - w / 2)}px;width:{fmt(length)}px;border-top:{fmt(w)}px solid {fl["line"] or "#000000"}{f";transform:rotate({fmt(ang)}deg)" if num(ang) else ""}"></div>')
                continue
            tx = kid(el, 'txBody')
            has_text = tx is not None and ''.join(tx.itertext()).strip()
            radius = '50%' if prst == 'ellipse' else (f'{fmt(min(g["cx"], g["cy"]) * k * 0.16)}px' if re.fullmatch(r'roundRect|round\dSameRect|snipRoundRect', prst or '') else '')
            deco = ';'.join(x for x in (f'background:{fl["fill"]}' if fl['fill'] else '', f'border:{fmt(max(1, num(fl["lw"] * k)))}px solid {fl["line"]}' if fl['line'] else '', f'border-radius:{radius}' if radius else '') if x)
            if not has_text:
                if deco:
                    items.append(f'<div class="pp-shape" style="{box(g)};{deco}{rot(g)}"></div>')
                continue
            bp = kid(tx, 'bodyPr')
            ins = lambda a, d: (float(bp.get(a)) if bp is not None and bp.get(a) is not None else d) * k
            anchor = (bp.get('anchor') if bp is not None else None) or ('ctr' if typ in ('title', 'ctrTitle') else 't')
            fit = next(iter(desc(bp, A, 'normAutofit')), None) if bp is not None else None
            scale = int(fit.get('fontScale')) / 100000 if fit is not None and fit.get('fontScale') else 1
            is_title = typ in ('title', 'ctrTitle')
            lvl_pt = None if is_title or not typ else ms['body']
            pt = (ms['title'] or PH_PT[typ]) if is_title else PH_PT['subTitle'] if typ == 'subTitle' else ((ms['body'][0] if ms['body'] else None) or PH_PT['body']) if typ else (ms['other'] or 18)
            ctx = {'k': k, 'pt': pt, 'scale': scale, 'theme': o['theme'], 'num': {}, 'center': typ in ('ctrTitle', 'subTitle')}
            paras = ''.join(para_layout(p, ctx, lvl_pt) for p in kids(tx, 'p'))
            just = {'ctr': 'center', 'b': 'flex-end'}.get(anchor, 'flex-start')
            st = f'{box(g)};padding:{fmt(ins("tIns", 45720))}px {fmt(ins("rIns", 91440))}px {fmt(ins("bIns", 45720))}px {fmt(ins("lIns", 91440))}px;justify-content:{just}{";" + deco if deco else ""}{rot(g)}'
            items.append(f'<div class="pp-t" style="{st}">{paras}</div>')

    tree = next(iter(desc(doc, P, 'spTree')), None)
    if tree is not None:
        walk(tree, lambda g: g)
    bgpr = next(iter(desc(next(iter(desc(doc, P, 'bg')), None), P, 'bgPr')), None)
    bg = color_in(kid(bgpr, 'solidFill'), o['theme']) if bgpr is not None else None
    return items, bg


def title_of(doc):
    for sp in desc(doc, P, 'sp'):
        ph = next(iter(desc(sp, P, 'ph')), None)
        if ph is not None and ph.get('type') in ('title', 'ctrTitle'):
            t = ' '.join(''.join(x.itertext()).strip() for x in desc(sp, A, 'p')).strip()
            if t:
                return t
    return None


def notes_of(pkg, srels):
    nr = rel_of(srels, 'notesSlide')
    ndoc = pkg.xml(nr['target']) if nr else None
    if ndoc is None:
        return ''
    for sp in desc(ndoc, P, 'sp'):
        ph = next(iter(desc(sp, P, 'ph')), None)
        if ph is not None and (ph.get('type') or 'body') == 'body':
            return '\n'.join(''.join(p.itertext()) for p in desc(sp, A, 'p')).strip()
    return ''


def slug(name):
    a = re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')
    h = 0
    for ch in name:
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    base36 = ''
    while True:
        h, r = divmod(h, 36)
        base36 = '0123456789abcdefghijklmnopqrstuvwxyz'[r] + base36
        if not h:
            break
    return (a[:24] + '-' if a else 'deck-') + base36


def convert(src, out):
    pkg = Pkg(src)
    pres = pkg.xml('ppt/presentation.xml')
    if pres is None:
        sys.exit('presentation.xml이 없습니다. PPTX 파일이 맞나요?')
    prels = pkg.rels('ppt/presentation.xml')
    sz = next(iter(desc(pres, P, 'sldSz')), None)
    W, H = (float(sz.get('cx')), float(sz.get('cy'))) if sz is not None else (12192000.0, 6858000.0)
    theme = {}
    tr = rel_of(prels, 'theme')
    tdoc = pkg.xml(tr['target']) if tr else None
    scheme = next(iter(desc(tdoc, A, 'clrScheme')), None) if tdoc is not None else None
    if scheme is not None:
        for c in scheme:
            v = next(iter(c), None)
            if v is not None:
                theme[ln(c)] = '#' + (v.get('val') if ln(v) == 'srgbClr' else v.get('lastClr') or '000000')
    media_dir = out.parent / 'media'
    sections, doc_title = [], src.stem
    for si, sid in enumerate(desc(pres, P, 'sldId'), 1):
        rel = prels.get(sid.get(f'{{{R}}}id'))
        if not rel:
            continue
        doc = pkg.xml(rel['target'])
        if doc is None:
            continue
        srels = pkg.rels(rel['target'])
        notes = notes_of(pkg, srels)
        if re.search(r'\[\s*빼기\s*\]', notes):
            continue
        lay = rel_of(srels, 'slideLayout')
        ldoc = pkg.xml(lay['target']) if lay else None
        mr = rel_of(pkg.rels(lay['target']), 'slideMaster') if lay else None
        mdoc = pkg.xml(mr['target']) if mr else None
        blips = desc(doc, A, 'blip')
        order = {id(b): i + 1 for i, b in enumerate(blips)}

        def pic(blip, si=si, srels=srels, order=order):
            r = srels.get(blip.get(f'{{{R}}}embed'))
            if not r or r['ext']:
                return None
            ext = r['target'].rsplit('.', 1)[-1].lower()
            if ext not in MIME_EXT or r['target'] not in pkg.names:
                return None
            name = f'{si}-{order[id(blip)]}.{"jpg" if ext in ("jpeg", "jfif") else ext}'
            media_dir.mkdir(parents=True, exist_ok=True)
            (media_dir / name).write_bytes(pkg.z.read(r['target']))
            return f'media/{name}'
        items, bg = layout_of(doc, {'W': W, 'H': H, 'theme': theme, 'layout': ldoc, 'master': mdoc, 'pic': pic})
        title = title_of(doc)
        if si == 1 and title:
            doc_title = title
        m = re.search(r'\[\s*세로\s*(\+?)\s*(\d+)\s*(?:배|화면|쪽|장)?\s*\]', notes)
        size = f' data-size="h{min(12, int(m.group(2)) + (1 if m.group(1) else 0))}"' if m else ''
        note = re.sub(r'\[[^\]]*\]', '', notes).strip()
        note_html = f'\n  <!-- 노트: {esc(note.replace("--", "—")).replace(chr(10), " / ")} -->' if note else ''
        bg_attr = f' style="background:{bg}"' if bg else ''
        sections.append(f'<section class="slide pp" id="s{si}"{size} data-title="{esc(title or f"{si}쪽")}"{bg_attr}>{note_html}\n  ' + '\n  '.join(items) + '\n</section>')
    page = f'''<!doctype html>
<html lang="ko" data-deck="{slug(src.stem)}" data-mode="plain" data-toolbar="bottom" data-live="off" data-tool="pen">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(doc_title)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@1/engine/exploragram.css">
<script defer src="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@1/engine/exploragram.js"></script>
</head>
<body data-theme="ppt">

{chr(10).join(sections)}

</body>
</html>
'''
    out.write_text(page, encoding='utf-8')
    return len(sections)


def image_report(out):
    """출력 HTML의 그림 목록: 파일, 자리, 그림 픽셀 크기, 가로세로 비율을 바꿔 붙였는지."""
    page = out.read_text(encoding='utf-8')
    rows = []
    for m in re.finditer(r'<img class="pp-img" src="([^"]+)"[^>]*style="left:([\d.]+)px;top:([\d.]+)px;width:([\d.]+)px;height:([\d.]+)px', page):
        src, l, t, w, h = m.group(1), *map(float, m.groups()[1:])
        f = out.parent / src
        size = None
        try:
            from PIL import Image
            with Image.open(f) as im:
                size = im.size
        except Exception:
            pass
        stretched = bool(size) and abs(w / size[0] - h / size[1]) > h / size[1] * 0.1
        rows.append((src, l, t, w, h, size, stretched))
    return rows


def crop(args):
    from PIL import Image
    src, x0, y0, x1, y1 = args.crop
    out = Path(args.out) if args.out else Path(src).with_name(Path(src).stem + '-crop.png')
    with Image.open(src) as im:
        im.crop(tuple(int(float(v)) for v in (x0, y0, x1, y1))).save(out)
    print(f'잘랐습니다: {out}')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('src', nargs='?')
    ap.add_argument('-o', '--out')
    ap.add_argument('--crop', nargs=5, metavar=('그림', 'x0', 'y0', 'x1', 'y1'), help='그림의 일부(그림 픽셀 좌표)를 잘라 저장')
    a = ap.parse_args()
    try:
        sys.stdout.reconfigure(errors='replace')   # 한국어 윈도 콘솔(cp949)에서 못 찍는 글자 때문에 멈추지 않게
    except Exception:
        pass
    if a.crop:
        return crop(a)
    if not a.src:
        ap.error('PPTX 파일을 주세요')
    src = Path(a.src).resolve()
    if src.suffix.lower() != '.pptx':
        sys.exit('.pptx만 읽습니다(.ppt는 PowerPoint에서 .pptx로 다시 저장해 주세요).')
    out = Path(a.out).resolve() if a.out else src.with_suffix('.html')
    out.parent.mkdir(parents=True, exist_ok=True)
    n = convert(src, out)
    print(f'완료: {out} ({n}장)')
    rows = image_report(out)
    if rows:
        print(f'\n그림 {len(rows)}개. 하나씩 열어 보고, 글·수식·표를 캡처한 그림이면 같은 자리의 글상자로 타이핑해 바꾸세요(지침 1-1절).')
        print('그래프·좌표평면·도형·사진만 그림으로 둡니다. 글자 크기는 상자 높이 ÷ (그림 속 줄 수 × 1.6), 20px 이상.')
        for src_, l, t, w, h, size, stretched in rows:
            sz = f'{size[0]}×{size[1]}' if size else '?'
            st = ' · 가로세로 비율을 바꿔 붙인 그림' if stretched else ''
            print(f'  {src_}  left {fmt(l)} top {fmt(t)} · 상자 {fmt(w)}×{fmt(h)}px · 그림 {sz}{st}')


if __name__ == '__main__':
    main()
