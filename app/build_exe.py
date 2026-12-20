"""수업HTML변환기.exe 만들기: py -3 app/build_exe.py
결과: dist/수업HTML변환기.exe (파일 하나. 다른 컴퓨터에 복사해 바로 쓴다. 파이썬 설치 필요 없음)
엔진을 고쳤으면 먼저 node tools/build.mjs 로 engine/exploragram.* 을 다시 만든 뒤 이 스크립트를 돌린다."""
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / 'app'
SEP = ';' if sys.platform == 'win32' else ':'


def data(src, dest):
    return ['--add-data', f'{ROOT / src}{SEP}{dest}']


def main():
    console = '--console' in sys.argv          # 오류를 보려면: py -3 app/build_exe.py --console
    dist = ROOT / 'dist'
    for a in sys.argv[1:]:
        if a.startswith('--dist='):
            dist = Path(a[7:])
    work = Path(tempfile.mkdtemp(prefix='suup_build_'))
    cmd = [sys.executable, '-m', 'PyInstaller', '--noconfirm', '--onefile', '--console' if console else '--windowed',
           '--name', '수업HTML변환기',
           '--distpath', str(dist), '--workpath', str(work), '--specpath', str(work),
           '--paths', str(ROOT / 'tools'), '--paths', str(ROOT / 'skills/exploragram/scripts'), '--paths', str(APP),
           '--hidden-import', 'pdfplumber', '--collect-all', 'pypdfium2', '--collect-all', 'pypdfium2_raw',
           *data('engine/exploragram.css', 'engine'), *data('engine/exploragram.js', 'engine'),
           *data('guide/plain-guide.md', 'guide'), *data('guide/exploragram-guide.md', 'guide'),
           str(APP / 'main.py')]
    try:
        subprocess.run(cmd, check=True, cwd=str(work))
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print('완료:', dist / '수업HTML변환기.exe')


if __name__ == '__main__':
    main()
