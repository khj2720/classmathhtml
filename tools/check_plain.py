"""기본 변환(판서 보조) 수업 HTML 점검.
사용: py -3 check_plain.py 수업.html [수업2.html ...]
- 넣지 말아야 할 것(슬라이더, 단계 공개, 답 숨김, 퀴즈 등 부품, 직접 짠 스크립트, 작은 글자, <sup> 수식)을 찾는다.
- 장 수, 문제 수, 빈칸 수(글 속·상자·수식 안·빈 표 칸), 풀이 공간이 없는 문제를 센다.
문제가 있으면 끝 코드 1.
"""
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

FORBID_CLASS = {
    'step': '단계 공개(.step)', 'blank': '답을 숨긴 빈칸(.blank)', 'answer': '정답 상자(.answer)',
    'calc': '계산 상자(.calc)', 'quiz': '퀴즈', 'sort': '분류 카드', 'labeling': '라벨 붙이기',
    'order': '순서 배열', 'particles': '입자 상자', 'plot': '그래프 부품', 'poll': '투표', 'timer': '타이머',
    'stepper': '단계 막대', 'reveal': '단계 공개(.reveal)', 'switch': '전환 단추(.switch)',
}
FORBID_ATTR = {'data-expr': '계산식(data-expr)', 'data-activity': '활동 표시(data-activity)', 'data-play': '재생(data-play)'}
ENGINE_SRC = re.compile(r'exploragram(\.min)?\.js|katex')


class Scan(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.problems = []
        self.html_attrs = {}
        self.slides = []          # [id, title, size]
        self.in_pp = False        # PPT 배치 그대로 옮긴 장(.slide.pp): 글자 크기는 PPT 그대로 둔다
        self.pp_slides = 0
        self.pp_boxes = 0
        self.pp_imgs = []
        self.probs = 0
        self.probs_no_space = []
        self.gaps = 0
        self.empty_cells = 0
        self.sup = 0
        self.script_inline = 0
        self.stack = []           # 열린 요소: (tag, classes, info)
        self.cell_text = None
        self.in_script = False
        self.in_style = False
        self.style_text = ''
        self.text = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = set((a.get('class') or '').split())
        if tag == 'html':
            self.html_attrs = a
        if tag == 'section' and 'slide' in cls:
            self.slides.append([a.get('id', '?'), a.get('data-title', ''), a.get('data-size', '')])
            self.in_pp = 'pp' in cls
            self.pp_slides += self.in_pp
        if tag == 'img' and 'pp-img' in cls:
            self.pp_imgs.append(a.get('src', '?')[:60])
        if 'pp-shape' in cls and 'border' in (a.get('style') or ''):
            self.pp_boxes += 1
        for c in cls & FORBID_CLASS.keys():
            self.problems.append(f'넣지 않는 것: {FORBID_CLASS[c]} <{tag} class="{a.get("class")}">')
        for k in FORBID_ATTR.keys() & a.keys():
            self.problems.append(f'넣지 않는 것: {FORBID_ATTR[k]} <{tag} {k}="{a[k]}">')
        if tag == 'input' and a.get('type') in ('range', 'number', 'text', 'checkbox', 'radio'):
            self.problems.append(f'넣지 않는 것: 입력칸·슬라이더 <input type="{a.get("type")}">')
        if tag in ('button', 'select', 'textarea'):
            self.problems.append(f'넣지 않는 것: <{tag}>')
        if tag == 'script':
            self.in_script = True
            if not ENGINE_SRC.search(a.get('src') or ''):
                self.script_inline += 1
        if tag == 'style':
            self.in_style = True
        if tag in ('sup', 'sub'):
            self.sup += 1
        if 'gap' in cls:
            self.gaps += 1
        if self.cell_text is not None and ('gap' in cls or tag == 'img'):
            self.cell_text += '■'   # 빈칸·그림이 든 칸은 빈 표 칸으로 세지 않는다
        if 'font-size' in (a.get('style') or '') and not self.in_pp:
            m = re.search(r'font-size\s*:\s*([\d.]+)px', a['style'])
            if m and float(m.group(1)) < 20:
                self.problems.append(f'20px보다 작은 글자: <{tag} style="{a["style"]}">')
        info = {'space': False} if 'prob' in cls else None
        if info is not None:
            self.probs += 1
        if 'space' in cls:
            for t, c, inf in reversed(self.stack):
                if inf is not None:
                    inf['space'] = True
                    break
        if tag in ('td', 'th'):
            self.cell_text = ''
        if tag not in ('br', 'img', 'hr', 'meta', 'link', 'input', 'source', 'col', 'wbr'):
            self.stack.append((tag, cls, info if info is not None else None))
            if info is not None:
                info['label'] = a.get('data-n', '?')
                info['slide'] = self.slides[-1][0] if self.slides else '?'

    def handle_endtag(self, tag):
        if tag == 'script':
            self.in_script = False
        if tag == 'style':
            self.in_style = False
        if tag in ('td', 'th') and self.cell_text is not None:
            if not self.cell_text.strip():
                self.empty_cells += 1
            self.cell_text = None
        while self.stack:
            t, c, inf = self.stack.pop()
            if inf is not None and not inf['space']:
                self.probs_no_space.append(f'{inf["slide"]} 장 {inf["label"]}번')
            if t == tag:
                break

    def handle_data(self, data):
        if self.in_script:
            return
        if self.in_style:
            self.style_text += data
            return
        if self.cell_text is not None:
            self.cell_text += data
        self.text.append(data)


def check(path):
    src = Path(path).read_text(encoding='utf-8')
    s = Scan()
    s.feed(src)
    text = ''.join(s.text)
    tex_gaps = len(re.findall(r'\\boxed\{\\phantom|\\underline\{\\hspace', text))
    probs = list(s.problems)
    warns = []
    if s.html_attrs.get('data-mode') != 'plain':
        probs.append('<html>에 data-mode="plain"이 없습니다')
    if s.script_inline:
        probs.append(f'엔진 말고 직접 쓴 <script>가 {s.script_inline}개 있습니다')
    for m in re.finditer(r'font-size\s*:\s*([\d.]+)px', s.style_text):
        if float(m.group(1)) < 20:
            probs.append(f'<style> 안 20px보다 작은 글자: {m.group(0)}')
    if s.sup:
        warns.append(f'<sup>/<sub>가 {s.sup}개 있습니다. 수식이면 $…$로 바꾸세요(편집 모드에서 수식 고치기가 됩니다)')
    if s.probs_no_space and not s.pp_slides:
        warns.append('풀이 공간(.space)이 없는 문제: ' + ', '.join(s.probs_no_space))
    for m in re.finditer(r'--h\s*:\s*([\d.]+)px', src):
        if float(m.group(1)) < 140:
            warns.append(f'풀이 공간이 140px보다 작습니다: {m.group(0)}')
    if s.pp_imgs:
        warns.append(f'그림 {len(s.pp_imgs)}개가 그림으로 남아 있습니다. 글·수식·표를 캡처한 그림이면 같은 자리 글상자로 타이핑하세요'
                     f'(그래프·도형 그림이면 그대로): ' + ', '.join(s.pp_imgs))
    if '.blank' in s.style_text or 'answer' in s.style_text:
        warns.append('<style>에 답 숨김(.blank/.answer) 규칙이 있습니다')

    print(f'== {path}')
    print(f'장 {len(s.slides)}개 (긴 종이 {sum(1 for x in s.slides if x[2])}개) · 문제 {s.probs}개')
    print(f'빈칸 {s.gaps + tex_gaps + s.empty_cells}개 = 글 속·상자 {s.gaps} + 수식 안 {tex_gaps} + 빈 표 칸 {s.empty_cells}'
          + (f' · PPT 배치 그대로 {s.pp_slides}장(테두리 있는 빈 도형 {s.pp_boxes}개)' if s.pp_slides else ''))
    for p in probs:
        print('  [고칠 것] ' + p)
    for w in warns:
        print('  [살펴볼 것] ' + w)
    if not probs and not warns:
        print('  통과')
    return not probs


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    ok = all([check(f) for f in sys.argv[1:]])
    sys.exit(0 if ok else 1)
