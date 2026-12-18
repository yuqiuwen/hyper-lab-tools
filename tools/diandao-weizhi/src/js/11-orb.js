/* ============ 贴边悬浮球：收起半圆 → 悬停展开圆形遥控器 ============
 * 独立透明小窗加载 orb.html，与主窗口共用 localStorage 里的同一份数据：
 * 点名进度沿用 FateDraw 的存储结构（toolStates['fate-draw'][classId]），
 * 计时沿用 Countdown 的全局存储（toolStates.countdown.__global__），
 * 分组沿用 GroupTool 的设置（toolStates.group）并把结果写入 toolStates['group-result']。
 * 窗口尺寸 / 贴边位置由 Rust 的 orb_layout 控制；拖动松手后 Rust 吸附并广播 orb-snapped。
 * 抽人结果与倒计时通过 stage_show 交给大屏层（stage.html）展示。
 */
const ORB_PREFS_KEY = 'diandao.orb.v1';
const ORB_RING_C = 2 * Math.PI * 100; // 与 orb.css 里 r=100 的进度环对应
const ORB_HOVER_IN_MS = 60;           // 鼠标移入把手后多久展开
const ORB_HOVER_OUT_MS = 460;         // 鼠标移出圆盘后多久收回
const ORB_HOVER_GUARD_MS = 520;       // 刚展开时的保护期：窗口改尺寸可能触发一次假 mouseleave

const Orb = {
  els: {},
  edge: 'right',
  centerY: null,
  expanded: false,
  classId: null,
  students: [],
  drawn: [],
  undoStack: [],
  recent: [],
  roundId: '',
  settings: { noRepeat: true, showSign: true, count: 1, multiCount: 2 },
  lastResult: null,
  timer: { scene: 'think', taskLabel: '', total: 90, remain: 90, endsAt: 0, state: 'idle', customSec: undefined },
  overlayVisible: false,
  drawOverlayVisible: false,
  tickHandle: 0,
  hoverIn: 0,
  hoverOut: 0,
  toastTimer: 0,
  hoverGuardUntil: 0,
  _dragGuardUntil: 0,
  _applyingRemote: false,
  _syncTimer: 0,
  _lastTickSec: -1,

  init() {
    this.els = {
      root: $('#orb'),
      handle: $('#orb-handle'),
      panel: $('#orb-panel'),
      draw: $('#orb-draw'),
      drawLabel: $('#orb-draw .orb-lbl'),
      undo: $('#orb-undo'),
      timerBtn: $('#orb-timer'),
      group: $('#orb-group'),
      home: $('#orb-home'),
      toast: $('#orb-toast'),
      ringBar: $('#orb-ring-bar'),
    };
    const prefs = this.readPrefs();
    this.edge = prefs.edge === 'left' ? 'left' : 'right';
    this.centerY = typeof prefs.centerY === 'number' && isFinite(prefs.centerY) ? prefs.centerY : null;
    document.body.dataset.edge = this.edge;
    Store.load();
    this.applyTheme();
    this.loadFate();
    this.loadTimerFromStore(true);
    this.renderAll();
    this.bind();
    DesktopBridge.onSync((info) => this.onPeerSync(info));
    DesktopBridge.onEvent('orb-snapped', (p) => this.onSnapped(p));
    this.applyLayout(false).then((res) => {
      if (res && typeof res.centerY === 'number') { this.centerY = res.centerY; this.savePrefs(); }
    });
    this.tickHandle = setInterval(() => this.tick(), 200);
  },

  /* ---------- 位置偏好 ---------- */
  readPrefs() {
    try { return JSON.parse(localStorage.getItem(ORB_PREFS_KEY) || '{}') || {}; } catch (e) { return {}; }
  },
  savePrefs() {
    try { localStorage.setItem(ORB_PREFS_KEY, JSON.stringify({ edge: this.edge, centerY: this.centerY })); } catch (e) { /* ignore */ }
  },

  applyTheme() {
    const theme = Store.settings().theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
  },

  async applyLayout(expanded) {
    const res = await DesktopBridge.orbLayout(expanded, this.edge, this.centerY);
    if (res && typeof res === 'object') {
      if (res.edge === 'left' || res.edge === 'right') { this.edge = res.edge; document.body.dataset.edge = this.edge; }
      if (typeof res.centerY === 'number') this.centerY = res.centerY;
      this.savePrefs();
    }
    return res;
  },

  /* Rust 吸附完成：更新边缘与竖直位置并记住 */
  onSnapped(p) {
    if (!p) return;
    this._dragGuardUntil = 0;
    if (p.edge === 'left' || p.edge === 'right') { this.edge = p.edge; document.body.dataset.edge = this.edge; }
    if (typeof p.centerY === 'number' && isFinite(p.centerY)) this.centerY = p.centerY;
    this.savePrefs();
  },

  /* ---------- 悬停 / 点击展开与收起 ---------- */
  bindHover() {
    const root = this.els.root;
    root.addEventListener('mouseenter', () => this.onHover(true));
    root.addEventListener('mouseleave', () => this.onHover(false));
    // pointerdown 比 click 更早响应：面板未激活 / 第一次点击时也能立刻展开
    const handle = this.els.handle;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button === 0 || e.pointerType === 'touch') this.expand();
    });
    handle.addEventListener('click', () => this.expand());
    // 在圆盘空白处按下表示要拖动：拖动期间不要因为鼠标离开而收起
    this.els.panel.addEventListener('mousedown', (e) => {
      if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-tauri-drag-region')) {
        this._dragGuardUntil = Date.now() + 2500;
      }
    });
  },

  onHover(inside) {
    clearTimeout(this.hoverIn);
    clearTimeout(this.hoverOut);
    if (inside) {
      if (this.expanded) return;
      this.hoverIn = setTimeout(() => this.expand(), ORB_HOVER_IN_MS);
    } else if (this.expanded) {
      this.hoverOut = setTimeout(() => this.tryCollapse(), ORB_HOVER_OUT_MS);
    }
  },

  tryCollapse() {
    if (!this.expanded) return;
    const wait = Math.max(this.hoverGuardUntil, this._dragGuardUntil) - Date.now();
    if (wait > 0) {
      this.hoverOut = setTimeout(() => this.tryCollapse(), wait + 30);
      return;
    }
    this.collapse();
  },

  async expand() {
    if (this.expanded) return;
    clearTimeout(this.hoverIn);
    clearTimeout(this.hoverOut);
    this.hoverGuardUntil = Date.now() + ORB_HOVER_GUARD_MS;
    this.expanded = true;
    this.els.root.classList.add('expanded');
    this.refreshFromStore();
    await this.applyLayout(true);
  },

  async collapse() {
    if (!this.expanded) return;
    clearTimeout(this.hoverIn);
    clearTimeout(this.hoverOut);
    this.expanded = false;
    this.els.root.classList.remove('expanded');
    await this.applyLayout(false);
  },

  refreshFromStore() {
    Store.load();
    this.applyTheme();
    this.loadFate();
    this.loadTimerFromStore(true);
    this.renderAll();
    // 主窗口暂停 / 重置了正在大屏上展示的内容时，把大屏一并收起
    if (this.overlayVisible && this.timer.state !== 'running') this.hideCountdownOverlay();
    if (this.drawOverlayVisible && !this.lastResult) {
      this.drawOverlayVisible = false;
      DesktopBridge.stageHide();
    }
  },

  renderAll() {
    this.renderFate();
    this.renderTimer();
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
    // 在主窗口抽的人，悬浮球上也显示同一位（本轮最近一次仍有效的抽取）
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
    const cls = Store.currentClass();
    if (!this.classId || !cls) { this.renderFate(); return; }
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
    const single = picks.length === 1;
    this.lastResult = {
      names, recIds,
      sign: single && firstSign ? firstSign.sign : '',
      rarity: single && firstSign ? firstSign.rarity : '',
      multi: !single,
    };
    this.persistFate();
    this.renderFate();

    // 大屏展示：抽中姓名 + 签文
    const remain = this.pool().length;
    const total = this.students.length;
    this.drawOverlayVisible = true;
    DesktopBridge.stageShow({
      type: 'draw',
      names,
      sign: single && firstSign ? firstSign.sign : '',
      rarity: single && firstSign ? firstSign.rarity : '',
      multi: !single,
      remaining: remain,
      total,
      noRepeat: !!this.settings.noRepeat,
      classLabel: cls.name || '',
      ts: Date.now(),
    });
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
    // 撤回的正是大屏上展示的这批人时，把大屏也收起来
    if (this.drawOverlayVisible) {
      this.drawOverlayVisible = false;
      DesktopBridge.stageHide();
    }
  },

  resetRound() {
    Store.load();
    this.loadFate();
    this.drawn = []; this.undoStack = [];
    this.roundId = uid();
    this.lastResult = null;
    this.persistFate();
    this.renderFate();
    if (this.drawOverlayVisible) {
      this.drawOverlayVisible = false;
      DesktopBridge.stageHide();
    }
  },

  renderFate() {
    const e = this.els;
    const cls = Store.currentClass();
    const total = this.students.length;
    const pool = this.pool();
    const count = this.settings.count;
    const exhausted = this.settings.noRepeat && total > 0 && pool.length === 0;
    e.undo.disabled = this.undoStack.length === 0;
    e.draw.classList.remove('reset');
    if (!cls || total === 0) {
      e.draw.disabled = true;
      e.drawLabel.textContent = '抽 1 人';
      e.draw.title = cls ? '本班还没有出勤学生' : '请先在主窗口创建班级';
      return;
    }
    if (exhausted) {
      e.draw.disabled = false;
      e.draw.classList.add('reset');
      e.drawLabel.textContent = '重置本轮';
      e.draw.title = '本轮全员已抽完，点一下重新开始';
      return;
    }
    const n = Math.min(count, Math.max(1, pool.length));
    e.draw.disabled = pool.length === 0;
    e.drawLabel.textContent = count > 1 ? `抽 ${n} 人` : '抽 1 人';
    e.draw.title = `奖池剩余 ${pool.length} / ${total} 人`;
  },

  /* 圆盘中央短暂提示（分组结果 / 出错提醒），结束后自动消失 */
  toastCenter(text, tone, ms = 1800) {
    const t = this.els.toast;
    if (!t) return;
    clearTimeout(this.toastTimer);
    t.className = 'orb-toast' + (tone === 'purple' ? ' purple' : tone === 'warn' ? ' warn' : '');
    t.textContent = text;
    // 先让浏览器应用基础样式，再加 on 触发过渡
    void t.offsetWidth;
    t.classList.add('on');
    this.toastTimer = setTimeout(() => t.classList.remove('on'), ms);
  },

  /* ---------- 随机分组：按主窗口设置立即分组，结果写入共享存储 ---------- */
  pairSet(groups) {
    const set = new Set();
    for (const g of groups) {
      for (let i = 0; i < g.length; i++) {
        for (let j = i + 1; j < g.length; j++) {
          set.add([g[i].id, g[j].id].sort().join('|'));
        }
      }
    }
    return set;
  },

  runGroup() {
    Store.load();
    const cls = Store.currentClass();
    if (!cls) { this.toastCenter('先建班级', 'warn'); return; }
    const list = Store.presentStudents(cls.id);
    if (!list.length) { this.toastCenter('还没有学生', 'warn'); return; }
    const saved = Store.state.toolStates?.group || {};
    const mode = saved.mode === 'size' ? 'size' : 'count';
    const value = clamp(Math.round(Number(saved.value) || 4), 2, 20);

    // 上一次分组结果（同班）用于尽量打散老搭档，与 GroupTool 的算法一致
    let lastPairs = null;
    const prev = Store.getToolState('group-result', '__global__');
    if (prev && prev.classId === cls.id && Array.isArray(prev.groups)) {
      const pg = prev.groups.map(ids => (ids || []).map(id => Store.getStudent(id)).filter(Boolean)).filter(g => g.length);
      if (pg.length) lastPairs = this.pairSet(pg);
    }
    const shuffle = (arr) => {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = secureRandomInt(i + 1);
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    const split = (arr) => {
      if (mode === 'count') {
        const k = Math.min(value, arr.length);
        const out = Array.from({ length: k }, () => []);
        arr.forEach((s, i) => out[i % k].push(s));
        return out;
      }
      const out = [];
      for (let i = 0; i < arr.length; i += value) out.push(arr.slice(i, i + value));
      return out;
    };

    let best = null;
    let bestScore = Infinity;
    for (let n = 0; n < 24; n++) {
      const groups = split(shuffle(list));
      const pairs = this.pairSet(groups);
      let score = 0;
      if (lastPairs) for (const p of pairs) if (lastPairs.has(p)) score++;
      if (score < bestScore) { bestScore = score; best = groups; }
      if (score === 0) break;
    }
    Store.setToolState('group-result', '__global__', {
      classId: cls.id,
      mode,
      value,
      groups: best.map(g => g.map(s => s.id)),
      leaders: [],
      savedAt: Date.now(),
    });
    this.toastCenter(`已分 ${best.length} 组`, 'purple', 2000);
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
    if (t.state === 'running') this.showCountdownOverlay();
    else this.hideCountdownOverlay();
  },

  showCountdownOverlay() {
    const t = this.timer;
    const sc = SCENES.find(x => x.id === t.scene) || SCENES[0];
    this.overlayVisible = true;
    this._lastTickSec = -1;
    this.drawOverlayVisible = false;
    DesktopBridge.stageShow({
      type: 'countdown',
      sceneLabel: sc.label,
      taskLabel: t.taskLabel || '',
      total: t.total,
      remain: t.remain,
      state: t.state,
      done: false,
      ts: Date.now(),
    });
  },

  hideCountdownOverlay() {
    if (!this.overlayVisible) return;
    this.overlayVisible = false;
    DesktopBridge.stageHide();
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
      if (this.overlayVisible) {
        this.overlayVisible = false;
        // 大屏切到「时间到」，4 秒后由 stage 页面自行收起
        DesktopBridge.emitEvent('diandao-stage-tick', {
          type: 'countdown', state: 'done', remain: 0, total: done.total, ts: Date.now(),
        });
      }
      return;
    }
    this.renderTimer();
    if (this.overlayVisible) {
      const sec = Math.ceil(remain);
      if (sec !== this._lastTickSec) {
        this._lastTickSec = sec;
        DesktopBridge.emitEvent('diandao-stage-tick', {
          type: 'countdown', state: 'running', remain, total: t.total, ts: Date.now(),
        });
      }
    }
  },

  renderTimer() {
    const e = this.els;
    const t = this.timer;
    const r = Math.max(0, t.remain);
    const urgent = t.state === 'running' && r <= 10 && r > 0;
    const running = t.state === 'running';
    const paused = t.state === 'paused';
    document.body.dataset.timer = running ? (urgent ? 'urgent' : 'running') : (paused ? 'paused' : 'idle');
    const root = e.root;
    root.classList.toggle('timer-on', running || paused);
    root.classList.toggle('urgent', urgent);
    root.classList.toggle('paused', paused);
    const prog = t.total > 0 ? clamp(r / t.total, 0, 1) : 0;
    if (e.ringBar) e.ringBar.style.strokeDashoffset = String(ORB_RING_C * (1 - prog));
    e.timerBtn.title = running ? '暂停计时并收起大屏倒计时' : (paused ? '继续计时并显示大屏倒计时' : '开始课堂计时并显示大屏倒计时');
    e.timerBtn.setAttribute('aria-pressed', running ? 'true' : 'false');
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
    if (!info || info.from === 'orb') return;
    clearTimeout(this._syncTimer);
    this._syncTimer = setTimeout(() => {
      this._applyingRemote = true;
      try {
        this.refreshFromStore();
      } finally {
        this._applyingRemote = false;
      }
    }, 50);
  },

  /* ---------- 进入主控台 ---------- */
  async goHome() {
    await DesktopBridge.focusMain();
    this.collapse();
  },

  bind() {
    const e = this.els;
    this.bindHover();
    e.home.addEventListener('click', () => this.goHome());
    e.draw.addEventListener('click', () => {
      if (e.draw.classList.contains('reset')) this.resetRound();
      else this.draw();
    });
    e.undo.addEventListener('click', () => this.undo());
    e.group.addEventListener('click', () => this.runGroup());
    e.timerBtn.addEventListener('click', () => this.toggleTimer());
  },
};
