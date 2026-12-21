#!/usr/bin/env python3
"""독립 프로그램: 자료 하나 → 수업 HTML (Claude API, 그림 읽기)

  tools/.venv/bin/python tools/compose_api.py lessons/원본/1.지수.pptx --title "거듭제곱근 · 지수" --deck math-exp-1
  → lessons/work/1.지수.pptx/ (추출) → lessons/src/1.지수.html (원본) → lessons/out/1.지수.html (편집용) → lessons/out/1.지수-칠판용.html

인증: `ant auth login`(브라우저 로그인, Claude Console 계정) 또는 환경 변수 ANTHROPIC_API_KEY. 변환마다 API 요금이 든다.
쪽을 몇 장씩 묶어(기본 4) 보내고, 규칙 문서(guide/AUTHORING.md)는 프롬프트 캐시로 한 번만 값을 낸다.
"""
import argparse
import base64
import io
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import anthropic

ROOT = Path(__file__).resolve().parent.parent
LESSONS = ROOT / 'lessons'   # 수업 저장소(비공개): 원본/ src/ out/ work/
sys.path.insert(0, str(ROOT / 'tools'))
import extract as extractor  # noqa: E402

MODEL = 'claude-opus-5-5'
SKELETON_HEAD = '''<!doctype html>
<html lang="ko" data-deck="{deck}" data-mode="plain" data-toolbar="bottom" data-live="off" data-tool="pen">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@2/engine/exploragram.css">
<script defer src="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@2/engine/exploragram.js"></script>
<style>
  :root, body {{ --accent: {accent}; }}
  .cols {{ display: grid; grid-template-columns: 1fr 1fr; gap: 0 48px; align-items: start; }}
  .frame {{ border: 2px solid #B8C4DE; border-radius: 14px; padding: 10px 24px 4px; margin: 0 0 10px; }}
  .key {{ font-weight: 800; }}
  .center {{ text-align: center; }}
{extra_css}</style>
</head>
<body data-theme="ppt">

'''

TASK = '''아래는 수업 자료의 {first}~{last}쪽이다(전체 {total}쪽). 쪽마다 미리보기 그림과 추출 정보(JSON)를 준다.
규칙 문서대로 이 쪽들을 수업 장(<section class="slide">)으로 옮겨라.

- id는 p{next_id}부터 차례로. 원본 한 쪽이 두 장이 되면 다음 번호를 쓴다.
- 앞 묶음까지 쓴 data-sec(소단원) 이름: {secs}. 같은 소단원이면 같은 이름을 그대로 쓴다.
- 원본 그림을 그대로 쓸 때는 추출 정보의 file 값(예: media/3-1.png)을 src에 쓴다.
- 이 수업에만 필요한 CSS가 있으면 맨 앞에 <style data-add>…</style> 하나로(뼈대 <style>에 이미 .cols .frame .key .center가 있다).
- 결과는 ```html 코드 블록 하나에 <style data-add>(있으면)와 <section>들만. 설명 글은 쓰지 않는다.'''


def image_block(path, max_side=1600):
    """미리보기를 긴 변 1600px 이하 PNG로(그림 읽기에 충분하고 토큰을 아낀다)"""
    from PIL import Image
    im = Image.open(path)
    k = min(1, max_side / max(im.size))
    if k < 1:
        im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    buf = io.BytesIO()
    im.convert('RGB').save(buf, 'PNG', optimize=True)
    return {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': base64.standard_b64encode(buf.getvalue()).decode()}}


def page_preview(work, page):
    for key in ('preview',):
        p = page.get(key)
        if p and (work / p).exists():
            return work / p
    return None


def ask(client, guide, content, effort):
    with client.beta.messages.stream(
        model=MODEL,
        max_tokens=64000,
        betas=['server-side-fallback-2026-07-01'],
        fallbacks='default',   # 안전 분류기가 거절하면 서버가 알맞은 모델로 다시 돌린다
        thinking={'type': 'adaptive'},
        output_config={'effort': effort},
        system=[{'type': 'text', 'text': guide, 'cache_control': {'type': 'ephemeral'}}],
        messages=[{'role': 'user', 'content': content}],
    ) as stream:
        msg = stream.get_final_message()
    if msg.stop_reason == 'refusal':
        raise SystemExit(f'모델이 이 자료를 처리하지 않았어요: {getattr(msg.stop_details, "category", None)}')
    if msg.stop_reason == 'max_tokens':
        print('  ! 답이 길이 한도에서 끊겼어요. --batch를 줄여 다시 해 보세요.', file=sys.stderr)
    text = ''.join(b.text for b in msg.content if b.type == 'text')
    u = msg.usage
    print(f'  토큰: 입력 {u.input_tokens} (캐시 읽음 {u.cache_read_input_tokens or 0}), 출력 {u.output_tokens}')
    return text


def parse(text):
    m = re.search(r'```html\s*\n(.*?)```', text, re.S)
    body = m.group(1) if m else text
    css = ''.join(re.findall(r'<style data-add>(.*?)</style>', body, re.S))
    sections = re.findall(r'<section\b.*?</section>', body, re.S)
    if not sections:
        raise SystemExit('답에서 <section>을 찾지 못했어요:\n' + text[:800])
    return css, sections


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('src', help='PPTX·PDF·HWPX·HWP 파일, 그림 파일·폴더')
    ap.add_argument('--title', help='수업 제목(브라우저 탭). 기본: 파일 이름')
    ap.add_argument('--deck', help='판서 저장 열쇠(영문·숫자·하이픈). 기본: 파일 이름에서')
    ap.add_argument('--accent', default='#1F3A6E', help='강조색(기본 남색)')
    ap.add_argument('--batch', type=int, default=4, help='한 번에 보낼 쪽 수(기본 4)')
    ap.add_argument('--effort', default='high', choices=['low', 'medium', 'high', 'xhigh', 'max'])
    ap.add_argument('--name', help='결과 파일 이름(확장자 빼고). 기본: 자료 파일 이름')
    ap.add_argument('--no-build', action='store_true', help='lessons/src/만 만들고 빌드·칠판용 내보내기는 하지 않음')
    a = ap.parse_args()

    src = Path(a.src)
    name = a.name or src.stem
    work = extractor.extract(src, LESSONS / 'work')
    manifest = json.loads((work / 'manifest.json').read_text(encoding='utf-8'))
    pages = manifest['pages']
    guide = (ROOT / 'guide' / 'AUTHORING.md').read_text(encoding='utf-8')
    client = anthropic.Anthropic()

    css_parts, sections, secs = [], [], []
    for i in range(0, len(pages), a.batch):
        chunk = pages[i:i + a.batch]
        print(f'{chunk[0]["n"]}~{chunk[-1]["n"]}쪽 보내는 중…')
        content = [{'type': 'text', 'text': TASK.format(first=chunk[0]['n'], last=chunk[-1]['n'], total=len(pages), next_id=len(sections) + 1,
                                                       secs=', '.join(dict.fromkeys(secs)) or '(아직 없음)')}]
        if manifest.get('notes'):
            content.append({'type': 'text', 'text': '추출 참고: ' + ' / '.join(manifest['notes'])})
        for p in chunk:
            info = {k: v for k, v in p.items() if k != 'preview'}
            content.append({'type': 'text', 'text': f'--- {p["n"]}쪽 추출 정보 ---\n{json.dumps(info, ensure_ascii=False)}'})
            pv = page_preview(work, p)
            if pv:
                content.append({'type': 'text', 'text': f'{p["n"]}쪽 미리보기:'})
                content.append(image_block(pv))
        css, secs_html = parse(ask(client, guide, content, a.effort))
        css_parts.append(css)
        sections += secs_html
        secs += re.findall(r'data-sec="([^"]+)"', '\n'.join(secs_html))

    # 그림: work/…/media/S-K.png → src/media/<이름>/S-K.png
    out_src = LESSONS / 'src'
    mdir = out_src / 'media' / name
    html_body = '\n\n'.join(sections)
    used = sorted(set(re.findall(r'src="media/([^"]+)"', html_body)))
    if used:
        mdir.mkdir(parents=True, exist_ok=True)
        for f in used:
            if (work / 'media' / f).exists():
                shutil.copy(work / 'media' / f, mdir / f)
        html_body = re.sub(r'src="media/', f'src="media/{name}/', html_body)
    deck = a.deck or re.sub(r'[^a-z0-9-]+', '-', name.lower()).strip('-') or 'lesson'
    head = SKELETON_HEAD.format(deck=deck, title=a.title or name, accent=a.accent, extra_css=''.join(css_parts))
    out_src.mkdir(exist_ok=True)
    src_file = out_src / f'{name}.html'
    src_file.write_text(head + html_body + '\n\n</body>\n</html>\n', encoding='utf-8')
    print(f'원본: {src_file} (장 {len(sections)}개, 그림 {len(used)}개)')
    if a.no_build:
        return
    subprocess.run([sys.executable, str(ROOT / 'tools' / 'build.py'), str(src_file)], check=True)
    built = LESSONS / 'out' / src_file.name
    subprocess.run(['node', str(ROOT / 'tools' / 'check.mjs'), str(built)], check=False)
    subprocess.run(['node', str(ROOT / 'tools' / 'board.mjs'), str(built)], check=True)


if __name__ == '__main__':
    try:
        main()
    except anthropic.AuthenticationError:
        sys.exit('인증 실패: 터미널에서 `ant auth login`을 하거나 ANTHROPIC_API_KEY를 설정하세요.')
    except anthropic.RateLimitError:
        sys.exit('요청이 많아 잠시 막혔어요. 조금 뒤 다시 해 주세요.')
    except anthropic.APIStatusError as e:
        sys.exit(f'API 오류({e.status_code}): {e.message}')
    except anthropic.APIConnectionError:
        sys.exit('인터넷 연결을 확인해 주세요.')
