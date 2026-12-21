// Chromium 띄우기. 관리자 권한 없이 받아 둔 라이브러리(~/.local/share/chromium-libs)가 있으면 그 경로를 더한다.
// (WSL·리눅스에서 libnss3 등이 없을 때: tools/README.md의 「리눅스 준비」 참고)
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function launch(opts = {}) {
  const lib = join(homedir(), '.local/share/chromium-libs/root/usr/lib/x86_64-linux-gnu');
  const env = { ...process.env };
  if (existsSync(lib)) env.LD_LIBRARY_PATH = [lib, env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  return chromium.launch({ env, ...opts });
}
