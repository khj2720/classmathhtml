"""수업 HTML을 '칠판용 한 파일'로 만든다(혼자 쓰는 고친 엔진을 파일 안에 넣는다).
사용: py -3 make_board.py 수업.html [수업2.html ...]
- 이 폴더 위의 engine/ (고친 엔진)을 파일 안에 넣는다. 인터넷 주소의 엔진은 쓰지 않는다.
- <html>에 칠판 설정이 없으면 넣는다: 아래 툴바, 실시간 끄기, 펜으로 시작.
- 결과: 이 폴더에 '원래이름-칠판용.html'.
"""
import re, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
BUNDLE = ROOT / 'skills' / 'exploragram' / 'scripts' / 'bundle.py'
ENGINE = ROOT / 'engine'
DEFAULTS = {'data-toolbar': 'bottom', 'data-live': 'off', 'data-tool': 'pen'}


def add_defaults(html):
    m = re.search(r'<html\b[^>]*>', html, re.I)
    if not m:
        return html
    tag = m.group(0)
    extra = ''.join(f' {k}="{v}"' for k, v in DEFAULTS.items() if not re.search(rf'\s{k}\s*=', tag))
    return html[:m.end() - 1] + extra + html[m.end() - 1:]


def make(src):
    src = Path(src).resolve()
    html = add_defaults(src.read_text(encoding='utf-8'))
    out = HERE / f'{src.stem}-칠판용.html'
    # 그림(media/…)을 찾을 수 있게 원래 파일 옆에 잠깐 만든다
    with tempfile.NamedTemporaryFile('w', encoding='utf-8', suffix='.html', dir=src.parent, delete=False) as t:
        t.write(html)
        tmp = Path(t.name)
    try:
        r = subprocess.run([sys.executable, str(BUNDLE), str(tmp), '-o', str(out), '--offline', '--engine', str(ENGINE)])
    finally:
        tmp.unlink(missing_ok=True)
    print(('완료: ' if r.returncode == 0 and out.exists() else '실패: ') + str(out))


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print('수업 HTML 파일을 「칠판용으로 만들기」 아이콘 위에 끌어다 놓으세요.')
    for f in sys.argv[1:]:
        make(f)
