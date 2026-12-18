/* ============ 贴边悬浮球：收起把手 → 悬停展开胶囊条 ============
 * 独立透明小窗加载 orb.html，与主窗口共用 localStorage 里的同一份数据。
 * 收起态是贴边的竖向把手，展开后是一条横向胶囊：拖动握把 + 橙色「抽 N 人」主按钮（没有单独的中控台按钮）。
 * 在把手或胶囊上点右键弹出选项菜单：「进入中控台」（调用 focus_main 回主窗口并收回）/「关闭悬浮球」
 * （调用 hide_orb 隐藏，需要时点主窗口顶栏的悬浮球图标重新唤出）。
 * 点「抽 N 人」把抽取交给大屏层播放与主界面「随便点」完全一致的 FateDraw 解码动效，抽完自动收回；
 * 按钮文案与奖池判断沿用 FateDraw 的存储结构（toolStates['fate-draw'][classId]），
 * 真正的抽取、解码动效、翻牌揭晓与点名记录写入都在大屏层的 FateDraw 里完成。
 * 窗口尺寸 / 贴边位置由 Rust 的 orb_layout 控制（收起 44×76 / 展开 212×76 / 右键菜单 356×76）；
 * 拖动松手后 Rust 吸附并广播 orb-snapped。
 * 悬停 / 移出除了 DOM 事件外，还用 Rust 的 orb_pointer_inside 轮询真实鼠标位置，
 * 避免某些情况下收不到 mouseleave 导致悬浮条一直展开不收回。
 */
const ORB_PREFS_KEY = 'diandao.orb.v1';
const ORB_HOVER_IN_MS = 60;           // 鼠标移入把手后多久展开
const ORB_HOVER_OUT_MS = 460;         // 鼠标移出窗口后多久收回
const ORB_HOVER_GUARD_MS = 520;       // 刚展开 / 打开菜单时的保护期：窗口改尺寸可能触发一次假 mouseleave
const ORB_POINTER_POLL_MS = 120;      // 轮询真实鼠标位置的间隔

const Orb = {
  els: {},
  edge: 'right',
  centerY: null,
  expanded: false,
  menuOpen: false,
  classId: null,
  students: [],
  drawn: [],
  undoStack: [],
  recent: [],
  roundId: '',
  settings: { noRepeat: true, showSign: true, count: 1, multiCount: 2 },
  toastTimer: 0,
  hoverIn: 0,
  hoverOut: 0,
  hoverGuardUntil: 0,
  _dragGuardUntil: 0,
  _pointerOutsideSince: 0,
  _polling: false,
  _watchTimer: 0,
  _syncTimer: 0,

  init() {
    this.els = {
      root: $('#orb'),
      handle: $('#orb-handle'),
      panel: $('#orb-panel'),
      grip: $('#orb-grip'),
      draw: $('#orb-draw'),
      drawLabel: $('#orb-draw .orb-lbl'),
      menu: $('#orb-menu'),
      home: $('#orb-home'),
      closeBtn: $('#orb-close'),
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

  async applyLayout(expanded, menu) {
    const res = await DesktopBridge.orbLayout(expanded, this.edge, this.centerY, !!menu);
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
    // 在握把上按下表示要拖动：拖动期间不要因为鼠标离开而收起
    this.els.grip.addEventListener('mousedown', () => { this._dragGuardUntil = Date.now() + 2500; });
    // 右键任意位置弹出选项菜单（代替原来的中控台按钮）
    root.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.onContextMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.menuOpen) this.closeMenu();
      else if (this.expanded) this.collapse();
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
    await this.applyLayout(true, this.menuOpen);
  },

  async collapse() {
    if (!this.expanded) return;
    clearTimeout(this.hoverIn);
    this.hoverIn = 0;
    clearTimeout(this.hoverOut);
    this.expanded = false;
    this.menuOpen = false;
    this.els.root.classList.remove('expanded', 'menu-open');
    await this.applyLayout(false, false);
  },

  /* ---------- 右键菜单：进入中控台 / 关闭悬浮球 ---------- */
  async onContextMenu() {
    if (!this.expanded) {
      await this.expand();
      await this.openMenu();
      return;
    }
    if (this.menuOpen) await this.closeMenu();
    else await this.openMenu();
  },

  async openMenu() {
    if (this.menuOpen) return;
    this.menuOpen = true;
    this.hoverGuardUntil = Date.now() + ORB_HOVER_GUARD_MS;
    this._pointerOutsideSince = 0;
    this.els.root.classList.add('menu-open');
    await this.applyLayout(true, true);
  },

  async closeMenu(relayout = true) {
    if (!this.menuOpen) return;
    this.menuOpen = false;
    this.els.root.classList.remove('menu-open');
    if (relayout && this.expanded) await this.applyLayout(true, false);
  },

  refreshFromStore() {
    Store.load();
    this.applyTheme();
    this.loadFate();
    this.renderFate();
  },

  /* ---------- 随便点：读取本班进度（只用于按钮文案与是否已抽完的判断） ---------- */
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

  /* 胶囊中央短暂提示（出错提醒等），结束后自动消失 */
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

  /* ---------- 抽人：交给大屏层的 FateDraw 舞台播放完整解码动效 ---------- */
  startDraw() {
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
    // 大屏层收到后会挂载主界面同一套 FateDraw：解码动效 → 翻牌揭晓 → 写入点名记录
    DesktopBridge.stageShow({ type: 'draw', animate: true, classId: this.classId, ts: Date.now() });
    if (this.expanded) this.collapse();
  },

  /* 本轮全员已抽完：清空本轮进度（保留名单、设置与历史记录），并收起可能还开着的大屏 */
  resetRound() {
    Store.load();
    const cls = Store.currentClass();
    if (!cls) return;
    const saved = Store.getToolState('fate-draw', cls.id);
    const prev = saved && saved.classId === cls.id ? saved : {};
    Store.setToolState('fate-draw', cls.id, {
      classId: cls.id,
      savedAt: Date.now(),
      roundId: uid(),
      drawnIds: [],
      undoStack: [],
      recent: (prev.recent || []).slice(0, 100),
      settings: Object.assign({ noRepeat: true, showSign: true, count: 1, multiCount: 2 }, prev.settings || this.settings),
    });
    this.loadFate();
    this.renderFate();
    DesktopBridge.stageHide();
  },

  /* ---------- 右键菜单项：进入中控台 / 关闭悬浮球 ---------- */
  async goHome() {
    await DesktopBridge.focusMain();
    await this.collapse();
  },

  /* 关闭悬浮球：隐藏窗口并把布局复位成收起态，然后回到主控台（唤出悬浮球时主窗口被最小化收起来了） */
  async closeOrb() {
    clearTimeout(this.hoverIn);
    clearTimeout(this.hoverOut);
    this.hoverIn = 0;
    this.hoverOut = 0;
    this.expanded = false;
    this.menuOpen = false;
    this.els.root.classList.remove('expanded', 'menu-open');
    await DesktopBridge.hideOrb();
    await this.applyLayout(false, false);
    await DesktopBridge.focusMain();
  },

  /* ---------- 跨窗口同步 ---------- */
  onPeerSync(info) {
    if (!info || info.from === 'orb') return;
    clearTimeout(this._syncTimer);
    this._syncTimer = setTimeout(() => this.refreshFromStore(), 50);
  },

  bind() {
    const e = this.els;
    this.bindHover();
    e.draw.addEventListener('click', () => this.startDraw());
    e.home.addEventListener('click', () => this.goHome());
    e.closeBtn.addEventListener('click', () => this.closeOrb());
  },
};
