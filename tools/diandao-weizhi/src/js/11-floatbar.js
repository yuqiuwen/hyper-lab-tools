/* ============ 悬浮条：置顶小窗（讲 PPT 全屏时也能点名 / 计时） ============
 * 独立窗口加载 bar.html，与主窗口共用 localStorage 里的同一份数据：
 * 点名进度沿用 FateDraw 的存储结构（toolStates['fate-draw'][classId]），
 * 计时沿用 Countdown 的全局存储（toolStates.countdown.__global__），
 * 主窗口打开对应工具时会看到完全一致的状态。
 */
const FloatBar = {
  els: {},
  classId: null,
  students: [],
  drawn: [],
  undoStack: [],
  recent: [],
  roundId: '',
  settings: { noRepeat: true, showSign: true, count: 1, multiCount: 2 },
  lastResult: null,
  timer: { scene: 'think', taskLabel: '', total: 90, remain: 90, endsAt: 0, state: 'idle', customSec: undefined },
  tickHandle: 0,
  _applyingRemote: false,
  _syncTimer: 0,

  init() {
    this.els = {
      cls: $('#fb-class'),
      close: $('#fb-close'),
      draw: $('#fb-draw'),
      undo: $('#fb-undo'),
      resetRound: $('#fb-reset-round'),
      name: $('#fb-name'),
      sub: $('#fb-sub'),
      timerCard: $('#fb-timer'),
      time: $('#fb-time'),
      toggle: $('#fb-toggle'),
      plus: $('#fb-plus'),
      resetTimer: $('#fb-reset-timer'),
      timerLabel: $('#fb-timer-label'),
    };
    Store.load();
    this.applyTheme();
    this.loadFate();
    this.loadTimerFromStore(true);
    this.renderFate();
    this.renderTimer();
    this.bind();
    DesktopBridge.onSync((info) => this.onPeerSync(info));
    this.tickHandle = setInterval(() => this.tick(), 200);
  },

  applyTheme() {
    const theme = Store.settings().theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
  },

  /* ---------- 随便点 ---------- */
  loadFate() {
    const cls = Store.currentClass();
    this.classId = cls ? cls.id : null;
    this.students = cls ? Store.presentStudents(cls.id) : [];
    if (!cls) {
      this.drawn = []; this.undoStack = []; this.recent = []; this.lastResult = null;
      return;
    }
    const saved = Store.getToolState('fate-draw', cls.id);
    const expired = !!(saved && saved.savedAt && Date.now() - saved.savedAt > ROUND_TTL_MS);
    if (saved && saved.classId === cls.id && !expired) {
      this.drawn = (saved.drawnIds || []).filter(id => Store.getStudent(id));
      this.undoStack = (saved.undoStack || []).slice(-20);
      this.recent = (saved.recent || []).slice(0, 100);
      this.roundId = saved.roundId || '';
      this.settings = Object.assign({ noRepeat: true, showSign: true, count: 1, multiCount: 2 }, saved.settings || {});
    } else {
      this.drawn = []; this.undoStack = [];
      this.recent = saved && saved.classId === cls.id ? (saved.recent || []).slice(0, 100) : [];
      this.roundId = '';
      this.settings = { noRepeat: true, showSign: true, count: 1, multiCount: 2 };
    }
    this.settings.count = clamp(Math.round(Number(this.settings.count) || 1), 1, 6);
    this.settings.multiCount = clamp(Math.round(Number(this.settings.multiCount) || 2), 2, 6);
    // 主窗口撤销或重置后，旧的结果展示不再可信
    if (this.lastResult && this.lastResult.recIds && !this.lastResult.recIds.every(id => this.undoStack.some(r => r.id === id))) {
      this.lastResult = null;
    }
    // 在主窗口抽的人，悬浮条上也显示同一位（本轮最近一次仍有效的抽取）
    if (!this.lastResult) this.lastResult = this.deriveLastResult();
  },

  /* 从本轮仍有效的抽取记录（undoStack 末尾）还原最近一次结果 */
  deriveLastResult() {
    if (!this.undoStack.length) return null;
    const last = this.undoStack[this.undoStack.length - 1];
    if (!last || last.result !== 'drawn') return null;
    const recs = [last];
    if (last.batchId) {
      for (let i = this.undoStack.length - 2; i >= 0; i--) {
        if (this.undoStack[i].batchId === last.batchId) recs.unshift(this.undoStack[i]);
        else break;
      }
    }
    const names = recs.map(rec => {
      const st = Store.getStudent(rec.studentId);
      return st ? FateDraw.displayInfo(st).main : (rec.nameSnapshot || '');
    }).filter(Boolean);
    if (!names.length) return null;
    const single = recs.length === 1;
    return {
      names,
      recIds: recs.map(r => r.id),
      sign: single && last.sign ? last.sign : '',
      rarity: single && last.sign ? last.rarity : '',
      multi: !single,
    };
  },

  pool() {
    if (!this.settings.noRepeat) return this.students.slice();
    const set = new Set(this.drawn);
    return this.students.filter(s => !set.has(s.id));
  },

  persistFate() {
    if (!this.classId) return;
    Store.setToolState('fate-draw', this.classId, {
      classId: this.classId,
      savedAt: Date.now(),
      roundId: this.roundId || (this.roundId = uid()),
      drawnIds: this.drawn,
      undoStack: this.undoStack.slice(-20),
      recent: this.recent.slice(0, 100),
      settings: {
        noRepeat: this.settings.noRepeat,
        showSign: this.settings.showSign,
        count: this.settings.count,
        multiCount: this.settings.multiCount,
      },
    });
  },

  draw() {
    Store.load();
    this.loadFate();
    if (!this.classId) { this.renderFate(); return; }
    const pool = this.pool();
    const count = Math.min(this.settings.count, pool.length);
    if (!count) { this.renderFate(); return; }
    // 与主窗口 pickTargets 相同的洗牌式安全随机
    const arr = pool.slice();
    const picks = [];
    for (let i = 0; i < count; i++) {
      const j = i + secureRandomInt(arr.length - i);
      [arr[i], arr[j]] = [arr[j], arr[i]];
      picks.push(arr[i]);
    }
    const signsOn = this.settings.showSign && Store.settings().signsEnabled !== false;
    const now = Date.now();
    const batchId = picks.length > 1 ? uid() : null;
    const names = [];
    const recIds = [];
    let firstSign = null;
    picks.forEach((s, i) => {
      const info = FateDraw.displayInfo(s);
      const roll = FateDraw.rollSign();
      const rec = {
        id: uid(), time: now + i, studentId: s.id,
        nameSnapshot: info.sub ? `${info.main}（${info.sub}）` : info.main,
        noSnapshot: info.no || undefined,
        rarity: signsOn ? roll.rarity : '', sign: signsOn ? roll.sign : '',
        result: 'drawn', mode: 'auto',
      };
      if (batchId) rec.batchId = batchId;
      this.drawn.push(s.id);
      this.undoStack.push(rec);
      if (this.undoStack.length > 20) this.undoStack.shift();
      this.recent.unshift(rec);
      if (this.recent.length > 100) this.recent.pop();
      names.push(info.main);
      recIds.push(rec.id);
      if (i === 0 && signsOn && roll.sign) firstSign = roll;
    });
    this.lastResult = {
      names, recIds,
      sign: picks.length === 1 && firstSign ? firstSign.sign : '',
      rarity: picks.length === 1 && firstSign ? firstSign.rarity : '',
      multi: picks.length > 1,
    };
    this.persistFate();
    this.renderFate();
  },

  undo() {
    Store.load();
    this.loadFate();
    if (!this.undoStack.length) { this.renderFate(); return; }
    const first = this.undoStack.pop();
    const recs = [first];
    if (first.batchId) {
      while (this.undoStack.length && this.undoStack[this.undoStack.length - 1].batchId === first.batchId) {
        recs.push(this.undoStack.pop());
      }
    }
    recs.forEach(rec => {
      const idx = this.drawn.indexOf(rec.studentId);
      if (idx >= 0) this.drawn.splice(idx, 1);
      const hist = this.recent.find(r => r.id === rec.id);
      if (hist) hist.result = 'undone';
    });
    this.lastResult = null;
    this.persistFate();
    this.renderFate();
  },

  resetRound() {
    Store.load();
    this.loadFate();
    this.drawn = []; this.undoStack = [];
    this.roundId = uid();
    this.lastResult = null;
    this.persistFate();
    this.renderFate();
  },

  renderFate() {
    const e = this.els;
    const cls = Store.currentClass();
    e.cls.textContent = cls ? `${cls.name} · ${Store.studentsOf(cls.id).length}人` : '未选择班级';
    e.cls.title = e.cls.textContent;
    if (!cls) {
      e.draw.disabled = true;
      e.draw.textContent = '开抽';
      e.undo.disabled = true;
      e.resetRound.classList.add('hidden');
      e.name.className = 'fb-name fb-empty';
      e.name.textContent = '请先在主窗口创建班级';
      e.sub.className = 'fb-sub';
      e.sub.textContent = '';
      return;
    }
    const pool = this.pool();
    const total = this.students.length;
    const count = this.settings.count;
    const exhausted = this.settings.noRepeat && total > 0 && pool.length === 0;
    const want = Math.min(count, Math.max(1, pool.length));
    e.draw.disabled = pool.length === 0;
    e.draw.textContent = exhausted
      ? '全员已抽完'
      : (this.drawn.length ? (count > 1 ? `再抽 ${want} 位` : '再抽一位') : (count > 1 ? `开抽 ${want} 位` : '开抽'));
    e.undo.disabled = this.undoStack.length === 0;
    e.resetRound.classList.toggle('hidden', !exhausted);

    const r = this.lastResult;
    if (r) {
      e.name.className = 'fb-name';
      e.name.textContent = r.names.join('、');
      e.name.title = r.names.join('、');
      if (r.sign) {
        const rl = { common: '普通签', rare: '稀有签', legend: '传说签' }[r.rarity] || '签';
        e.sub.className = 'fb-sub sign';
        e.sub.textContent = `${rl}：${r.sign}`;
      } else {
        e.sub.className = 'fb-sub';
        e.sub.textContent = r.multi
          ? `已抽 ${r.names.length} 位 · 本轮剩余 ${pool.length} / ${total} 人`
          : `本轮剩余 ${pool.length} / ${total} 人`;
      }
      e.sub.title = e.sub.textContent;
      return;
    }
    e.name.className = 'fb-name fb-empty';
    e.name.textContent = total
      ? (exhausted ? '本轮全员已抽完，点「重置本轮」再来' : `奖池剩余 ${pool.length} / ${total} 人`)
      : '本班还没有出勤学生';
    e.name.title = '';
    e.sub.className = 'fb-sub';
    e.sub.textContent = total && !exhausted
      ? (count > 1 ? `点「开抽」随机点 ${want} 位` : '点「开抽」随机点一位')
      : '';
    e.sub.title = '';
  },

  /* ---------- 课堂计时 ---------- */
  loadTimerFromStore(applyToDom = true) {
    const s = Store.getToolState('countdown', '__global__');
    if (s && typeof s.total === 'number' && s.total > 0) {
      this.timer = {
        scene: SCENES.some(x => x.id === s.scene) ? s.scene : 'think',
        taskLabel: typeof s.taskLabel === 'string' ? s.taskLabel : '',
        total: s.total,
        remain: typeof s.remain === 'number' ? s.remain : s.total,
        endsAt: s.endsAt || 0,
        state: ['idle', 'running', 'paused', 'done'].includes(s.state) ? s.state : 'idle',
        customSec: s.customSec,
      };
    } else if (!this.timer || typeof this.timer.total !== 'number') {
      const think = SCENES.find(x => x.id === 'think') || SCENES[0];
      this.timer = { scene: think.id, taskLabel: '', total: think.seconds, remain: think.seconds, endsAt: 0, state: 'idle' };
    }
    const t = this.timer;
    if (t.state === 'running') {
      t.remain = t.endsAt ? Math.max(0, (t.endsAt - Date.now()) / 1000) : t.remain;
      if (t.remain <= 0) {
        t.state = 'done'; t.remain = 0; t.endsAt = 0;
        if (!this._applyingRemote) this.persistTimer();
      }
    }
    if (applyToDom) this.renderTimer();
  },

  persistTimer() {
    const t = this.timer;
    Store.setToolState('countdown', '__global__', {
      scene: t.scene,
      taskLabel: t.taskLabel,
      total: t.total,
      remain: t.remain,
      endsAt: t.endsAt,
      state: t.state,
      customSec: t.customSec,
      savedAt: Date.now(),
    });
  },

  toggleTimer() {
    Store.load();
    this.loadTimerFromStore(false);
    const t = this.timer;
    const now = Date.now();
    if (t.state === 'running') {
      t.remain = t.endsAt ? Math.max(0, Math.round((t.endsAt - now) / 1000)) : t.remain;
      t.state = 'paused'; t.endsAt = 0;
    } else if (t.state === 'done') {
      t.state = 'running';
      t.total = t.total > 0 ? t.total : 90;
      t.remain = t.total;
      t.endsAt = now + t.total * 1000;
    } else if (t.state === 'paused') {
      t.state = 'running';
      if (t.remain <= 0) t.remain = t.total;
      t.endsAt = now + t.remain * 1000;
    } else {
      t.state = 'running';
      if (t.remain <= 0) t.remain = t.total;
      t.endsAt = now + t.remain * 1000;
    }
    this.persistTimer();
    this.renderTimer();
  },

  addMinute() {
    Store.load();
    this.loadTimerFromStore(false);
    const t = this.timer;
    const now = Date.now();
    if (t.state === 'done') {
      t.total += 60; t.remain = t.total; t.state = 'idle'; t.endsAt = 0;
    } else {
      t.total += 60; t.remain += 60;
      if (t.state === 'running') t.endsAt += 60 * 1000;
      if (t.state === 'idle') { t.state = 'running'; t.endsAt = now + t.remain * 1000; }
    }
    this.persistTimer();
    this.renderTimer();
  },

  resetTimer() {
    Store.load();
    this.loadTimerFromStore(false);
    const t = this.timer;
    t.state = 'idle'; t.remain = t.total; t.endsAt = 0;
    this.persistTimer();
    this.renderTimer();
  },

  tick() {
    const t = this.timer;
    if (!t || t.state !== 'running') return;
    const remain = t.endsAt ? Math.max(0, (t.endsAt - Date.now()) / 1000) : t.remain;
    t.remain = remain;
    if (remain <= 0) {
      const done = Object.assign({}, t, { state: 'done', remain: 0, endsAt: 0 });
      Store.load();               // 先取最新存储，避免覆盖主窗口的其他改动
      this.timer = done;
      this.persistTimer();
      this.renderTimer();
      this.playChime();
      return;
    }
    this.renderTimer();
  },

  renderTimer() {
    const e = this.els;
    const t = this.timer;
    const r = Math.max(0, t.remain);
    const shown = Math.ceil(r);
    const mm = Math.floor(shown / 60), ss = shown % 60;
    e.time.textContent = `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
    const sc = SCENES.find(x => x.id === t.scene) || SCENES[0];
    e.timerLabel.textContent = t.taskLabel || sc.label;
    e.timerLabel.parentElement.title = t.taskLabel ? `任务计时：${t.taskLabel}` : '课堂计时';
    e.timerCard.classList.toggle('running', t.state === 'running');
    e.timerCard.classList.toggle('done', t.state === 'done');
    e.timerCard.classList.toggle('urgent', t.state === 'running' && r <= 10 && r > 0);
    e.toggle.textContent = t.state === 'running' ? '暂停'
      : t.state === 'paused' ? '继续'
      : t.state === 'done' ? '再战一轮' : '开始';
  },

  playChime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ac = new AC();
      const now = ac.currentTime;
      [880, 1174.66, 1318.51].forEach((freq, i) => {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = 'sine'; o.frequency.value = freq;
        const at = now + i * 0.18;
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 1.2);
        o.connect(g); g.connect(ac.destination);
        o.start(at); o.stop(at + 1.3);
      });
      setTimeout(() => { try { ac.close(); } catch (err) { /* ignore */ } }, 2600);
    } catch (err) { /* 音频不可用时静默 */ }
  },

  /* ---------- 跨窗口同步 ---------- */
  onPeerSync(info) {
    if (!info || info.from === 'bar') return;
    clearTimeout(this._syncTimer);
    this._syncTimer = setTimeout(() => {
      this._applyingRemote = true;
      try {
        Store.load();
        this.applyTheme();
        this.loadFate();
        this.loadTimerFromStore(false);
        this.renderFate();
        this.renderTimer();
      } finally {
        this._applyingRemote = false;
      }
    }, 50);
  },

  bind() {
    const e = this.els;
    e.draw.addEventListener('click', () => this.draw());
    e.undo.addEventListener('click', () => this.undo());
    e.resetRound.addEventListener('click', () => this.resetRound());
    e.toggle.addEventListener('click', () => this.toggleTimer());
    e.plus.addEventListener('click', () => this.addMinute());
    e.resetTimer.addEventListener('click', () => this.resetTimer());
    e.close.addEventListener('click', () => DesktopBridge.hideBar());
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') DesktopBridge.hideBar();
    });
  },
};
