"""설정 저장: %APPDATA%\\수업HTML변환기\\config.json
API 키는 윈도 DPAPI로 암호화해 둔다(같은 윈도 계정에서만 풀린다)."""
import base64
import ctypes
import ctypes.wintypes as wt
import json

from pipeline import APPDIR

CONFIG = APPDIR / 'config.json'


class _Blob(ctypes.Structure):
    _fields_ = [('cbData', wt.DWORD), ('pbData', ctypes.POINTER(ctypes.c_char))]


def _dpapi(data, protect):
    try:
        crypt = ctypes.windll.crypt32
        kernel = ctypes.windll.kernel32
    except AttributeError:
        return None
    inp = _Blob(len(data), ctypes.cast(ctypes.create_string_buffer(data, len(data)), ctypes.POINTER(ctypes.c_char)))
    out = _Blob()
    fn = crypt.CryptProtectData if protect else crypt.CryptUnprotectData
    if not fn(ctypes.byref(inp), None, None, None, None, 0, ctypes.byref(out)):
        return None
    try:
        return ctypes.string_at(out.pbData, out.cbData)
    finally:
        kernel.LocalFree(out.pbData)


def _enc(text):
    if not text:
        return ''
    raw = _dpapi(text.encode('utf-8'), True)
    return 'dpapi:' + base64.b64encode(raw).decode() if raw else ''


def _dec(text):
    if not text or not text.startswith('dpapi:'):
        return ''
    raw = _dpapi(base64.b64decode(text[6:]), False)
    return raw.decode('utf-8') if raw else ''


DEFAULTS = {
    'provider': 'anthropic',
    'models': {'anthropic': 'claude-opus-5-5', 'baze': 'claude-opus-5-5'},
    'effort': 'medium',
    'out_dir': '',
    'workers': 4,
}


def load():
    cfg = json.loads(json.dumps(DEFAULTS))
    try:
        saved = json.loads(CONFIG.read_text(encoding='utf-8'))
        cfg.update({k: v for k, v in saved.items() if k != 'keys'})
        cfg['keys'] = {p: _dec(v) for p, v in saved.get('keys', {}).items()}
    except (OSError, ValueError):
        cfg['keys'] = {}
    return cfg


def save(cfg):
    APPDIR.mkdir(parents=True, exist_ok=True)
    data = dict(cfg)
    data['keys'] = {p: _enc(v) for p, v in cfg.get('keys', {}).items() if v}
    CONFIG.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
