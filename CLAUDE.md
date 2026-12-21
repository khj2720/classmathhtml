# CLAUDE.md

@AGENTS.md

## Claude Code 메모
- 수업 만들기 요청은 `/make-lesson` 스킬(`.claude/skills/make-lesson/SKILL.md`)로 한다.
- 파이썬 도구: 추출은 `tools/.venv/bin/python`, build.py는 `python3`(Pillow만 필요).
- WSL에서 Chromium 라이브러리가 없으면 `tools/browser.mjs`가 `~/.local/share/chromium-libs/`를 쓴다(WORKFLOW.md 「처음 준비」).
- 스크린샷·미리보기 PNG는 Read 도구로 직접 열어 확인한다.
