/* ============ 贴边悬浮球：收起半圆 → 悬停展开圆形遥控器 ============
 * 独立透明小窗加载 orb.html，与主窗口共用 localStorage 里的同一份数据。
 * 展开后只有两个入口：左侧「抽 1 人」（圆盘内先滚动姓名动效，再把结果交给大屏层展示）、
 * 右侧「中控台」（调用 focus_main 回到主窗口并收回半圆）。
 * 点名进度沿用 FateDraw 的存储结构（toolStates['fate-draw'][classId]），
 * 抽人算法、签文、多人 batchId 整批撤回与主窗口完全一致。
 * 窗口尺寸 / 贴边位置由 Rust 的 orb_layout 控制；拖动松手后 Rust 吸附并广播 orb-snapped。
 * 悬停 / 移出除了 DOM 事件外，还用 Rust 的 orb_pointer_inside 轮询真实鼠标位置，
 * 避免某些情况下收不到 mouseleave 导致圆盘一直展开不收回。
 */
const ORB_PREFS_KEY = 'diandao.orb.v1';
const ORB_HOVER_IN_MS = 60;           // 鼠标移入把手后多久展开
const ORB_HOVER_OUT_MS = 460;         // 鼠标移出圆盘后多久收回
const ORB_HOVER_GUARD_MS = 520;       // 刚展开时的保护期：窗口改尺寸可能触发一次假 mouseleave
const ORB_POINTER_POLL_MS = 120;      // 轮询真实鼠标位置的间隔
const ORB_ROLL_MS = 1150;             // 抽人滚动动效时长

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
  rolling: false,
  toastTimer: 0,
  hoverIn: 0,
  hoverOut: 0,
  hoverGuardUntil: 0,
  _dragGuardUntil: 0,
  _pointerOutsideSince: 0,
  _polling: false,
  _watchTimer: 0,
  _rollTimer: 0,
  _rollEnd: 0,
  _syncTimer: 0,

  init() {
    this.els = {
      root: $('#orb'),
      handle: $('#orb-handle'),
      panel: $('#orb-panel'),
      draw: $('#orb-draw'),
      drawLabel: $('#orb-draw .orb-lbl'),
      home: $('#orb-home'),
      rollName: $('#orb-roll-name'),
      toast: $('#orb-toast'),
    };
    const prefs = this.readPrefs();
    this.edge = prefs.edge === 'left' ? 'left' : 'right';
    this.centerY = typeof prefs.centerY === 'number' && isFinite(prefs.centerY) ? prefs.centerY : null;
    document.body.dataset.edge = this.edge;
    Store.load();
    this.applyTheme();
    this.loadFate();
    this.renderFate();
    this.bind();
    DesktopBridge.onSync((info) => this.onPeerSync(info));
    DesktopBridge.onEvent('orb-snapped', (p) => this.onSnapped(p));
    this.applyLayout(false).then((res) => {
      if (res && typeof res.centerY === 'number') { this.centerY = res.centerY; this.savePrefs(); }
    });
    this.startPointerWatch();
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
    // 在圆盘外圈 / 细缝按下表示要拖动：拖动期间不要因为鼠标离开而收起
    this.els.panel.addEventListener('mousedown', (e) => {
      if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-tauri-drag-region')) {
        this._dragGuardUntil = Date.now() + 2500;
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.expanded) this.collapse();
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

  /* 轮询真实鼠标是否还在悬浮球窗口内：mouseleave 丢失时也能自动收回，hover 也能可靠展开 */
  startPointerWatch() {
    clearInterval(this._watchTimer);
    this._watchTimer = setInterval(async () => {
      if (this._polling) return;
      this._polling = true;
      try {
        const inside = await DesktopBridge.orbPointerInside();
        if (typeof inside === 'boolean') this.onPointerState(inside);
      } finally {
        this._polling = false;
      }
    }, ORB_POINTER_POLL_MS);
  },

  onPointerState(inside) {
    if (inside) {
      this._pointerOutsideSince = 0;
      if (!this.expanded && !this.hoverIn) {
        this.hoverIn = setTimeout(() => { this.hoverIn = 0; this.expand(); }, ORB_HOVER_IN_MS);
      }
    } else {
      clearTimeout(this.hoverIn);
      this.hoverIn = 0;
      if (!this.expanded) return;
      const now = Date.now();
      if (!this._pointerOutsideSince) this._pointerOutsideSince = now;
      if (now - this._pointerOutsideSince >= ORB_HOVER_OUT_MS) this.tryCollapse();
    }
  },

  tryCollapse() {
    if (!this.expanded) return;
    if (this.rolling) { this.hoverOut = setTimeout(() => this.tryCollapse(), 200); return; }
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
    this.hoverIn = 0;
    clearTimeout(this.hoverOut);
    this.hoverGuardUntil = Date.now() + ORB_HOVER_GUARD_MS;
    this._pointerOutsideSince = 0;
    this.expanded = true;
    this.els.root.classList.add('expanded');
    this.refreshFromStore();
    await this.applyLayout(true);
  },

  async collapse() {
    if (!this.expanded) return;
    clearTimeout(this.hoverIn);
    this.hoverIn = 0;
    clearTimeout(this.hoverOut);
    this.expanded = false;
    this.els.root.classList.remove('expanded');
    await this.applyLayout(false);
  },

  refreshFromStore() {
    Store.load();
    this.applyTheme();
    this.loadFate();
    this.renderFate();
  },

  /* ---------- 随便点：读取本班进度 ---------- */
  loadFate() {
    const cls = Store.currentClass();
    this.classId = cls ? cls.id : null;
    this.students = cls ? Store.presentStudents(cls.id) : [];
    if (!cls) {
      this.drawn = []; this.undoStack = []; this.recent = [];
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

  renderFate() {
    const e = this.els;
    const cls = Store.currentClass();
    const total = this.students.length;
    const pool = this.pool();
    const count = this.settings.count;
    const exhausted = this.settings.noRepeat && total > 0 && pool.length === 0;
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

  /* 圆盘中央短暂提示（出错提醒等），结束后自动消失 */
  toastCenter(text, tone, ms = 1800) {
    const t = this.els.toast;
    if (!t) return;
    clearTimeout(this.toastTimer);
    t.className = 'orb-toast' + (tone === 'purple' ? ' purple' : tone === 'warn' ? ' warn' : '');
    t.textContent = text;
    void t.offsetWidth;
    t.classList.add('on');
    this.toastTimer = setTimeout(() => t.classList.remove('on'), ms);
  },

  /* ---------- 抽人：圆盘内滚动动效 → 真正抽取 → 大屏展示 ---------- */
  startDraw() {
    if (this.rolling) return;
    Store.load();
    this.applyTheme();
    this.loadFate();
    this.renderFate();
    const cls = Store.currentClass();
    if (!cls) { this.toastCenter('先建班级', 'warn'); return; }
    if (!this.students.length) { this.toastCenter('还没有学生', 'warn'); return; }
    if (this.settings.noRepeat && this.pool().length === 0) {
      this.resetRound();
      this.toastCenter('已重置本轮');
      return;
    }
    const names = this.pool().map(s => FateDraw.displayInfo(s).main);
    if (!names.length) return;

    this.rolling = true;
    this.els.root.classList.add('rolling');
    let idx = secureRandomInt(names.length);
    const rollName = this.els.rollName;
    const step = () => {
      rollName.textContent = names[idx % names.length];
      idx += 1 + secureRandomInt(Math.max(1, names.length - 1));
    };
    step();
    clearInterval(this._rollTimer);
    clearTimeout(this._rollEnd);
    this._rollTimer = setInterval(step, 70);
    const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const dur = reduce ? 480 : ORB_ROLL_MS;
    this._rollEnd = setTimeout(() => {
      clearInterval(this._rollTimer);
      this.rolling = false;
      this.els.root.classList.remove('rolling');
      this.performDraw();
      // 结果已经在大屏上展示，圆盘收回半圆
      this._rollEnd = setTimeout(() => { if (this.expanded) this.collapse(); }, 180);
    }, dur);
  },

  performDraw() {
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
      if (i === 0 && signsOn && roll.sign) firstSign = roll;
    });
    const single = picks.length === 1;
    this.persistFate();
    this.renderFate();

    // 大屏展示：抽中姓名 + 签文
    const remain = this.pool().length;
    const total = this.students.length;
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

  resetRound() {
    Store.load();
    this.loadFate();
    this.drawn = []; this.undoStack = [];
    this.roundId = uid();
    this.persistFate();
    this.renderFate();
    DesktopBridge.stageHide();
  },

  /* ---------- 进入主控台 ---------- */
  async goHome() {
    await DesktopBridge.focusMain();
    this.collapse();
  },

  /* ---------- 跨窗口同步 ---------- */
  onPeerSync(info) {
    if (!info || info.from === 'orb') return;
    clearTimeout(this._syncTimer);
    this._syncTimer = setTimeout(() => {
      if (this.rolling) return;
      this.refreshFromStore();
    }, 50);
  },

  bind() {
    const e = this.els;
    this.bindHover();
    e.draw.addEventListener('click', () => this.startDraw());
    e.home.addEventListener('click', () => this.goHome());
  },
};
