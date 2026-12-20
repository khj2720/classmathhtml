"""AI 연결: Claude API(Anthropic) 또는 베이즈(BAZE) API 게이트웨이.

- Claude API: 공식 anthropic SDK, https://api.anthropic.com
- 베이즈: https://api.baze.co/v1/gateway
    - claude-* 모델 → Anthropic 형식 게이트웨이(/claude), 같은 SDK에 base_url만 바꾼다
    - 그 밖의 모델(GPT·Gemini 등) → OpenAI 호환 /chat/completions/ (requests로 직접 호출)
"""
import base64
import json
import time

import requests

ANTHROPIC_BASE = 'https://api.anthropic.com'
BAZE_BASE = 'https://api.baze.co/v1/gateway'

PROVIDERS = {
    'anthropic': 'Claude API (Anthropic)',
    'baze': '베이즈 (BAZE)',
}
DEFAULT_MODELS = {
    'anthropic': ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
    'baze': ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-5.5', 'gemini-3.1-pro-preview'],
}
FALLBACK_MODELS = ('claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-fable-5-2')


class LLMError(Exception):
    pass


def _img_b64(data):
    return base64.b64encode(data).decode('ascii')


def _supports_effort(model):
    m = model.lower()
    return not any(x in m for x in ('haiku-4', '-4-5', '-3-'))


class Client:
    def __init__(self, provider, api_key, model, effort='medium', log=print):
        if not api_key:
            raise LLMError('API 키를 넣어 주세요.')
        self.provider = provider
        self.key = api_key.strip()
        self.model = model.strip()
        self.effort = effort
        self.log = log
        self.claude = self.model.lower().startswith('claude')
        if provider == 'baze' and not self.claude:
            self.sdk = None
        else:
            import anthropic
            base = ANTHROPIC_BASE if provider == 'anthropic' else BAZE_BASE + '/claude'
            self.sdk = anthropic.Anthropic(api_key=self.key, base_url=base, max_retries=3, timeout=900)

    # ---------- 모델 목록 ----------
    def list_models(self):
        if self.provider == 'anthropic':
            return sorted(m.id for m in self.sdk.models.list(limit=100))
        r = requests.get(f'{BAZE_BASE}/models/', params={'type': 'llm'},
                         headers={'Authorization': f'Bearer {self.key}'}, timeout=30)
        if r.status_code != 200:
            raise LLMError(f'모델 목록을 받지 못했습니다 ({r.status_code}): {r.text[:300]}')
        return sorted(m['id'] for m in r.json().get('data', []))

    # ---------- 한 번 묻기 ----------
    def ask(self, system, parts, max_tokens=32000):
        """parts: [('text', str) | ('image', bytes, 'image/png')] → 답 글(str)"""
        if self.sdk is not None:
            return self._ask_claude(system, parts, max_tokens)
        return self._ask_openai(system, parts, max_tokens)

    def _ask_claude(self, system, parts, max_tokens):
        import anthropic
        content = []
        for p in parts:
            if p[0] == 'text':
                content.append({'type': 'text', 'text': p[1]})
            else:
                content.append({'type': 'image', 'source': {'type': 'base64', 'media_type': p[2], 'data': _img_b64(p[1])}})
        kw = dict(
            model=self.model,
            max_tokens=max_tokens,
            # 지침(긴 system)은 매 장 같으므로 캐시해 비용을 줄인다
            system=[{'type': 'text', 'text': system, 'cache_control': {'type': 'ephemeral'}}],
            messages=[{'role': 'user', 'content': content}],
        )
        if _supports_effort(self.model):
            kw['output_config'] = {'effort': self.effort}
        use_fallback = self.provider == 'anthropic' and self.model in FALLBACK_MODELS
        try:
            if use_fallback:
                with self.sdk.beta.messages.stream(betas=['server-side-fallback-2026-07-01'], fallbacks='default', **kw) as s:
                    msg = s.get_final_message()
            else:
                with self.sdk.messages.stream(**kw) as s:
                    msg = s.get_final_message()
        except anthropic.AuthenticationError:
            raise LLMError('API 키가 맞지 않습니다(401). 키를 확인해 주세요.')
        except anthropic.PermissionDeniedError as e:
            raise LLMError(f'이 키로 쓸 수 없는 모델이거나 권한이 없습니다(403): {e.message}')
        except anthropic.NotFoundError:
            raise LLMError(f'모델 「{self.model}」을 찾지 못했습니다. 모델 목록을 다시 불러와 고르세요.')
        except anthropic.RateLimitError:
            raise LLMError('요청이 너무 많습니다(429). 잠시 뒤 다시 해 주세요.')
        except anthropic.BadRequestError as e:
            raise LLMError(f'요청 오류(400): {e.message}')
        except anthropic.APIStatusError as e:
            raise LLMError(f'API 오류({e.status_code}): {e.message}')
        except anthropic.APIConnectionError:
            raise LLMError('인터넷 연결 또는 API 주소에 닿지 못했습니다.')
        if msg.stop_reason == 'refusal':
            raise LLMError('모델이 이 부분의 변환을 거절했습니다.')
        text = ''.join(b.text for b in msg.content if getattr(b, 'type', '') == 'text')
        if msg.stop_reason == 'max_tokens':
            self.log('  주의: 답이 길어 끝이 잘렸을 수 있습니다.')
        return text

    def _ask_openai(self, system, parts, max_tokens):
        content = []
        for p in parts:
            if p[0] == 'text':
                content.append({'type': 'text', 'text': p[1]})
            else:
                content.append({'type': 'image_url', 'image_url': {'url': f'data:{p[2]};base64,{_img_b64(p[1])}'}})
        body = {
            'model': self.model,
            'messages': [{'role': 'system', 'content': system}, {'role': 'user', 'content': content}],
            'max_tokens': max(max_tokens, 16000),
            'stream': True,
        }
        headers = {'Authorization': f'Bearer {self.key}', 'Content-Type': 'application/json'}
        for attempt in range(4):
            try:
                r = requests.post(f'{BAZE_BASE}/chat/completions/', json=body, headers=headers, stream=True, timeout=(30, 600))
            except requests.RequestException:
                if attempt == 3:
                    raise LLMError('인터넷 연결 또는 베이즈 API 주소에 닿지 못했습니다.')
                time.sleep(2 ** attempt)
                continue
            if r.status_code in (429, 500, 502, 503, 504, 529) and attempt < 3:
                time.sleep(3 * (attempt + 1))
                continue
            if r.status_code != 200:
                msg = r.text[:400]
                if r.status_code == 401:
                    raise LLMError('API 키가 맞지 않습니다(401).')
                raise LLMError(f'베이즈 API 오류({r.status_code}): {msg}')
            out = []
            r.encoding = 'utf-8'
            for line in r.iter_lines(decode_unicode=True):
                if not line or not line.startswith('data:'):
                    continue
                data = line[5:].strip()
                if data == '[DONE]':
                    break
                try:
                    ev = json.loads(data)
                except ValueError:
                    continue
                for ch in ev.get('choices') or []:
                    piece = (ch.get('delta') or {}).get('content')
                    if piece:
                        out.append(piece)
            return ''.join(out)
        raise LLMError('베이즈 API가 계속 바쁩니다. 잠시 뒤 다시 해 주세요.')
