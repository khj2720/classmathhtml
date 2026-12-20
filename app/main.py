"""수업 HTML 변환기 — PPT·PDF·HWP·HWPX·그림을 전자칠판용 수학 수업 HTML로 바꾼다.
파일을 exe 아이콘에 끌어다 놓아도 된다."""
import os
import queue
import sys
import threading
import tkinter as tk
import webbrowser
from pathlib import Path
from tkinter import filedialog, messagebox, ttk

import pipeline
import settings
from llm import DEFAULT_MODELS, PROVIDERS, Client, LLMError

APP_TITLE = '수업 HTML 변환기 (수학 · 칠판용)'
FILETYPES = [('수업 자료', '*.pptx *.pdf *.hwp *.hwpx *.png *.jpg *.jpeg *.bmp *.webp'), ('모든 파일', '*.*')]


class App(tk.Tk):
    def __init__(self, files):
        super().__init__()
        self.title(APP_TITLE)
        self.geometry('860x760')
        self.minsize(720, 620)
        self.option_add('*Font', ('맑은 고딕', 10))
        self.cfg = settings.load()
        self.q = queue.Queue()
        self.cancel = threading.Event()
        self.worker = None
        self.last_out = None
        self._build()
        for f in files:
            self._add(f)
        self.after(100, self._pump)
        self.protocol('WM_DELETE_WINDOW', self._close)

    # ---------- 화면 ----------
    def _build(self):
        pad = dict(padx=8, pady=4)
        root = ttk.Frame(self, padding=10)
        root.pack(fill='both', expand=True)

        conn = ttk.LabelFrame(root, text=' AI 연결 ', padding=8)
        conn.pack(fill='x')
        ttk.Label(conn, text='서비스').grid(row=0, column=0, sticky='w', **pad)
        self.provider = tk.StringVar(value=PROVIDERS[self.cfg['provider']])
        cb = ttk.Combobox(conn, textvariable=self.provider, values=list(PROVIDERS.values()), state='readonly', width=24)
        cb.grid(row=0, column=1, sticky='w', **pad)
        cb.bind('<<ComboboxSelected>>', lambda e: self._provider_changed())
        ttk.Label(conn, text='API 키').grid(row=1, column=0, sticky='w', **pad)
        self.key = tk.StringVar(value=self.cfg['keys'].get(self.cfg['provider'], ''))
        self.key_entry = ttk.Entry(conn, textvariable=self.key, show='•', width=56)
        self.key_entry.grid(row=1, column=1, columnspan=2, sticky='we', **pad)
        self.show_key = tk.BooleanVar(value=False)
        ttk.Checkbutton(conn, text='보기', variable=self.show_key,
                        command=lambda: self.key_entry.config(show='' if self.show_key.get() else '•')).grid(row=1, column=3, sticky='w')
        ttk.Label(conn, text='모델').grid(row=2, column=0, sticky='w', **pad)
        self.model = tk.StringVar(value=self.cfg['models'].get(self.cfg['provider'], ''))
        self.model_cb = ttk.Combobox(conn, textvariable=self.model, values=DEFAULT_MODELS[self.cfg['provider']], width=32)
        self.model_cb.grid(row=2, column=1, sticky='w', **pad)
        ttk.Button(conn, text='모델 목록 불러오기', command=self._load_models).grid(row=2, column=2, sticky='w', **pad)
        ttk.Label(conn, text='생각 깊이').grid(row=3, column=0, sticky='w', **pad)
        self.effort = tk.StringVar(value=self.cfg.get('effort', 'medium'))
        ttk.Combobox(conn, textvariable=self.effort, values=['low', 'medium', 'high'], state='readonly', width=10).grid(row=3, column=1, sticky='w', **pad)
        self.hint = ttk.Label(conn, foreground='#666')
        self.hint.grid(row=4, column=0, columnspan=4, sticky='w', padx=8)
        conn.columnconfigure(2, weight=1)
        self._update_hint()

        files = ttk.LabelFrame(root, text=' 원본 파일 (PPTX · PDF · HWP · HWPX · 그림) ', padding=8)
        files.pack(fill='x', pady=(8, 0))
        self.listbox = tk.Listbox(files, height=5, selectmode='extended')
        self.listbox.pack(side='left', fill='both', expand=True)
        fb = ttk.Frame(files)
        fb.pack(side='left', fill='y', padx=(8, 0))
        ttk.Button(fb, text='파일 추가…', command=self._pick).pack(fill='x')
        ttk.Button(fb, text='선택 빼기', command=self._remove).pack(fill='x', pady=4)
        ttk.Button(fb, text='모두 비우기', command=lambda: self.listbox.delete(0, 'end')).pack(fill='x')

        opt = ttk.LabelFrame(root, text=' 만들기 설정 ', padding=8)
        opt.pack(fill='x', pady=(8, 0))
        self.relayout = tk.BooleanVar(value=False)
        ttk.Label(opt, text='PPT 배치').grid(row=0, column=0, sticky='w', **pad)
        ttk.Radiobutton(opt, text='원본 배치 그대로 (기본)', variable=self.relayout, value=False).grid(row=0, column=1, sticky='w')
        ttk.Radiobutton(opt, text='판서용으로 다시 배치', variable=self.relayout, value=True).grid(row=0, column=2, sticky='w')
        self.explora = tk.BooleanVar(value=False)
        ttk.Checkbutton(opt, text='익스플로라그램(움직이는 그림·슬라이더) 넣기 — 요청할 때만 켜세요',
                        variable=self.explora).grid(row=1, column=0, columnspan=3, sticky='w', **pad)
        ttk.Label(opt, text='추가 요청').grid(row=2, column=0, sticky='nw', **pad)
        self.request = tk.Text(opt, height=3, width=70, wrap='word')
        self.request.grid(row=2, column=1, columnspan=3, sticky='we', **pad)
        ttk.Label(opt, text='결과 폴더', font=('맑은 고딕', 10, 'bold')).grid(row=3, column=0, sticky='w', **pad)
        self.out_dir = tk.StringVar(value=self.cfg.get('out_dir', ''))
        ttk.Entry(opt, textvariable=self.out_dir).grid(row=3, column=1, columnspan=2, sticky='we', **pad)
        dirs = ttk.Frame(opt)
        dirs.grid(row=3, column=3, sticky='w')
        ttk.Button(dirs, text='폴더 고르기…', command=self._pick_dir).pack(side='left')
        ttk.Button(dirs, text='원본 옆', command=lambda: self.out_dir.set('')).pack(side='left', padx=4)
        ttk.Label(opt, text='결과는 이 폴더에 「원본이름-칠판용.html」로 저장됩니다(비우면 원본 옆). 고른 폴더는 다음에도 기억합니다.', foreground='#666').grid(row=4, column=1, columnspan=3, sticky='w', padx=8)
        opt.columnconfigure(2, weight=1)

        act = ttk.Frame(root)
        act.pack(fill='x', pady=8)
        self.start_btn = ttk.Button(act, text='▶ 변환 시작', command=self._start)
        self.start_btn.pack(side='left')
        self.stop_btn = ttk.Button(act, text='멈추기', command=self._stop, state='disabled')
        self.stop_btn.pack(side='left', padx=6)
        self.open_btn = ttk.Button(act, text='결과 열기', command=self._open_result, state='disabled')
        self.open_btn.pack(side='left')
        self.folder_btn = ttk.Button(act, text='결과 폴더 열기', command=self._open_folder)
        self.folder_btn.pack(side='left', padx=6)
        self.status = ttk.Label(act, text='')
        self.status.pack(side='right')
        self.bar = ttk.Progressbar(root, mode='determinate')
        self.bar.pack(fill='x')

        logf = ttk.Frame(root)
        logf.pack(fill='both', expand=True, pady=(8, 0))
        self.log_text = tk.Text(logf, height=12, wrap='word', state='disabled', background='#fafafa')
        sb = ttk.Scrollbar(logf, command=self.log_text.yview)
        self.log_text.config(yscrollcommand=sb.set)
        self.log_text.pack(side='left', fill='both', expand=True)
        sb.pack(side='right', fill='y')
        self._log('파일을 추가하고 「변환 시작」을 누르세요. 파일을 exe 아이콘 위에 끌어다 놓아도 됩니다.')

    def _pid(self):
        return next(k for k, v in PROVIDERS.items() if v == self.provider.get())

    def _update_hint(self):
        if self._pid() == 'anthropic':
            self.hint.config(text='Claude API 키(sk-ant-…)는 platform.claude.com의 API Keys에서 만듭니다.')
        else:
            self.hint.config(text='베이즈 API 키는 팩트챗(factchat.kr)의 API 게이트웨이 화면에서 만듭니다. claude-* 외에 GPT·Gemini 모델도 고를 수 있습니다.')

    def _provider_changed(self):
        self._remember()
        p = self._pid()
        self.key.set(self.cfg['keys'].get(p, ''))
        self.model.set(self.cfg['models'].get(p) or DEFAULT_MODELS[p][0])
        self.model_cb.config(values=DEFAULT_MODELS[p])
        self._update_hint()

    def _remember(self):
        # 서비스를 바꾸기 직전 값(이전 서비스)을 저장
        prev = self.cfg['provider']
        self.cfg['keys'][prev] = self.key.get().strip()
        self.cfg['models'][prev] = self.model.get().strip()
        self.cfg['provider'] = self._pid()
        self.cfg['effort'] = self.effort.get()
        self.cfg['out_dir'] = self.out_dir.get().strip()

    def _save_cfg(self):
        p = self._pid()
        self.cfg['provider'] = p
        self.cfg['keys'][p] = self.key.get().strip()
        self.cfg['models'][p] = self.model.get().strip()
        self.cfg['effort'] = self.effort.get()
        self.cfg['out_dir'] = self.out_dir.get().strip()
        try:
            settings.save(self.cfg)
        except OSError as e:
            self._log(f'설정을 저장하지 못했습니다: {e}')

    # ---------- 파일 ----------
    def _add(self, f):
        f = str(Path(f))
        if f not in self.listbox.get(0, 'end'):
            self.listbox.insert('end', f)

    def _pick(self):
        for f in filedialog.askopenfilenames(title='수업 자료 고르기', filetypes=FILETYPES):
            self._add(f)

    def _remove(self):
        for i in reversed(self.listbox.curselection()):
            self.listbox.delete(i)

    def _pick_dir(self):
        d = filedialog.askdirectory(title='결과 폴더 고르기', initialdir=self.out_dir.get() or None)
        if d:
            self.out_dir.set(str(Path(d)))
            self._save_cfg()

    # ---------- 실행 ----------
    def _client(self):
        return Client(self._pid(), self.key.get(), self.model.get(), self.effort.get(), log=self._log_threadsafe)

    def _load_models(self):
        try:
            c = self._client()
        except LLMError as e:
            messagebox.showwarning(APP_TITLE, str(e))
            return
        self._log('모델 목록을 불러오는 중…')

        def run():
            try:
                ids = c.list_models()
                self.q.put(('models', ids))
            except Exception as e:
                self.q.put(('log', f'모델 목록을 받지 못했습니다: {e}'))
        threading.Thread(target=run, daemon=True).start()

    def _start(self):
        files = list(self.listbox.get(0, 'end'))
        if not files:
            messagebox.showinfo(APP_TITLE, '먼저 원본 파일을 추가하세요.')
            return
        try:
            client = self._client()
        except LLMError as e:
            messagebox.showwarning(APP_TITLE, str(e))
            return
        self._save_cfg()
        opts = {
            'relayout': self.relayout.get(),
            'exploragram': self.explora.get(),
            'request': self.request.get('1.0', 'end').strip(),
            'out_dir': self.out_dir.get().strip() or None,
            'workers': self.cfg.get('workers', 4),
        }
        self.cancel.clear()
        self.start_btn.config(state='disabled')
        self.stop_btn.config(state='normal')
        self.worker = threading.Thread(target=self._run, args=(files, client, opts), daemon=True)
        self.worker.start()

    def _run(self, files, client, opts):
        ok = 0
        for k, f in enumerate(files, 1):
            if self.cancel.is_set():
                break
            self.q.put(('status', f'{k}/{len(files)} · {Path(f).name}'))
            self._log_threadsafe(f'\n=== {Path(f).name} ({client.model}) ===')
            try:
                out = pipeline.convert(f, client, opts, log=self._log_threadsafe,
                                       progress=lambda d, t: self.q.put(('progress', d, t)), cancel=self.cancel)
                self.q.put(('done_file', str(out)))
                ok += 1
            except Exception as e:
                self._log_threadsafe(f'실패: {e}')
        self.q.put(('finished', ok, len(files)))

    def _stop(self):
        self.cancel.set()
        self._log('멈추는 중… (지금 처리 중인 장은 끝까지 받습니다)')

    def _open_result(self):
        if self.last_out:
            webbrowser.open(Path(self.last_out).as_uri())

    def _open_folder(self):
        d = Path(self.last_out).parent if self.last_out else (Path(self.out_dir.get()) if self.out_dir.get().strip() else None)
        if d and d.is_dir():
            os.startfile(d)
        else:
            messagebox.showinfo(APP_TITLE, '결과 폴더를 고르거나 변환을 먼저 해 주세요.')

    # ---------- 기록 ----------
    def _log_threadsafe(self, msg):
        self.q.put(('log', msg))

    def _log(self, msg):
        self.log_text.config(state='normal')
        self.log_text.insert('end', msg + '\n')
        self.log_text.see('end')
        self.log_text.config(state='disabled')

    def _pump(self):
        try:
            while True:
                item = self.q.get_nowait()
                kind = item[0]
                if kind == 'log':
                    self._log(item[1])
                elif kind == 'status':
                    self.status.config(text=item[1])
                elif kind == 'progress':
                    self.bar.config(maximum=max(item[2], 1), value=item[1])
                elif kind == 'models':
                    self.model_cb.config(values=item[1])
                    self._log(f'모델 {len(item[1])}개를 불러왔습니다. 목록에서 고르세요.')
                elif kind == 'done_file':
                    self.last_out = item[1]
                    self.open_btn.config(state='normal')
                    self.folder_btn.config(state='normal')
                elif kind == 'finished':
                    self.start_btn.config(state='normal')
                    self.stop_btn.config(state='disabled')
                    self.status.config(text=f'끝: {item[1]}/{item[2]}개 완료')
        except queue.Empty:
            pass
        self.after(100, self._pump)

    def _close(self):
        self._save_cfg()
        self.destroy()


if __name__ == '__main__':
    App([a for a in sys.argv[1:] if Path(a).is_file()]).mainloop()
