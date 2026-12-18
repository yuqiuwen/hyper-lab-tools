/* ============ 大屏展示层：浮在 PPT 全屏之上的抽人动效 / 倒计时 ============
 * 独立透明覆盖窗加载 stage.html，内容由悬浮球通过 stage_show（存档 + 事件）下发：
 *   - type: 'draw'      → 直接挂载主界面「随便点」的 FateDraw 解码舞台，播放与 HTML 版完全一致的
 *                        动效（光点聚合姓名笔画 / 字符噪声 / 游离字 / 翻牌揭晓 + 命运签），
 *                        抽取、进度、记录都走 FateDraw 自己的流程；揭晓后同样保留点名界面底部那排
 *                        结果按钮（这次不算 / 收下结果 / 再抽一位）：再抽一位留在当前大屏继续抽，
 *                        这次不算撤回后自动重抽，收下结果直接收起；点空白处、关闭按钮或 Esc 收起，
 *                        8 秒无操作也会自动收起
 *   - type: 'countdown' → 大号倒计时环 + 场景 / 任务名；运行中靠 diandao-stage-tick 更新，
 *                        归零后显示「时间到」，4 秒后自行收起
 * 收起由 stage_hide 通知 Rust 隐藏窗口；主窗口按 Esc 收起时 Rust 会广播 diandao-stage-hide，
 * 本页面收到后停止动效并清理舞台，避免隐藏中的窗口继续跑动画。
 */
const STAGE_RING_C = 2 * Math.PI * 45; // 与 stage.css 里 viewBox 100、r=45 的进度环对应
const STAGE_HINT_WAIT = '按 Esc 取消开奖';
const STAGE_HINT_DONE = '点空白处或按 Esc 关闭，8 秒后自动收起';
const STAGE_RESULT_AUTO_CLOSE_MS = 8000; // 结果揭晓后 8 秒自动收起

const Stage = {
  els: {},
  payload: null,
  hideTimer: 0,
  doneTimer: 0,
  autoCloseTimer: 0,
  fateMounted: false,
  fateTimer: 0,

  init() {
    this.els = {
      root: $('#stage'),
      brandClass: $('#st-class'),
      fate: $('#st-fate'),
      hint: $('#st-hint'),
      time: $('#st-time'),
      tlabel: $('#st-tlabel'),
      ringBar: $('#st-ring-bar'),
      closeBtn: $('#st-close'),
    };
    // 倒计时固定用深色玻璃底；抽人动效开始时会切到应用主题（与主界面点名页一致）
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.dataset.motion = 'full';
    DesktopBridge.onEvent('diandao-stage', (p) => this.show(p));
    DesktopBridge.onEvent('diandao-stage-tick', (p) => this.tick(p));
    // 主窗口按 Esc / 悬浮球重置本轮时由 Rust 广播：只清理本页，不再回调 stage_hide
    DesktopBridge.onEvent('diandao-stage-hide', () => this.close(true));
    DesktopBridge.stageReady().then((p) => { if (p) this.show(p); }).catch(() => { /* 非桌面环境 */ });
    // 抽人结果可关闭：点关闭按钮、点空白处（揭晓后）、或按 Esc；结果按钮区交给 FateDraw 自己处理
    this.els.closeBtn.addEventListener('click', (e) => { e.stopPropagation(); this.close(); });
    this.els.root.addEventListener('click', (e) => {
      const root = this.els.root;
      if (!root.classList.contains('on')) return;
      if (root.classList.contains('fate-mode')) {
        // 结果按钮区（这次不算 / 收下结果 / 再抽一位）只响应按钮本身，点面板空隙不关闭大屏
        if (e.target.closest && e.target.closest('.result-panel')) return;
        // 解码动效进行中不响应点击，避免误触打断；揭晓后点空白处关闭
        if (window.FateDraw && FateDraw.state === 'revealed') this.close();
        return;
      }
      if (root.classList.contains('timer-mode')) return;
      this.close();
    });
    // 结果按钮：FateDraw 自己的 onclick 已执行完（冒泡到这里），再按大屏场景收尾
    this.els.fate.addEventListener('click', (e) => this.onResultClick(e));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.els.root.classList.contains('on')) this.close();
    });
  },

  /* 立即收起并通知 Rust 隐藏大屏层；fromRust=true 表示是 Rust 广播的收起，只做本地清理 */
  close(fromRust = false) {
    this.clearTimers();
    this.unmountFate();
    const root = this.els.root;
    root.classList.remove('on', 'draw-mode', 'fate-mode', 'timer-mode', 'urgent', 'done');
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.dataset.motion = 'full';
    this.payload = null;
    if (fromRust !== true) DesktopBridge.stageHide();
  },

  clearTimers() {
    clearTimeout(this.hideTimer);
    clearTimeout(this.doneTimer);
    clearTimeout(this.autoCloseTimer);
    clearTimeout(this.fateTimer);
    this.fateTimer = 0;
    this.autoCloseTimer = 0;
  },

  unmountFate() {
    clearTimeout(this.fateTimer);
    this.fateTimer = 0;
    if (window.FateDraw) {
      FateDraw.onReveal = null;
      if (this.fateMounted) {
        try { FateDraw.unmount(); } catch (e) { console.warn(e); }
      }
    }
    this.fateMounted = false;
  },

  show(p) {
    if (!p || !p.type) return;
    this.payload = p;
    this.clearTimers();
    if (p.type === 'draw') this.startDraw(p);
    else if (p.type === 'countdown') this.showCountdown(p);
  },

  /* ---------- 抽人：挂载 FateDraw，自动开抽，完整播放主界面同一套解码动效 ---------- */
  startDraw() {
    const e = this.els;
    const root = e.root;
    // 每次抽人都重新挂载：从「盲盒待拆」开始，按当前班级进度与设置（单人 / 多人）重新走一遍 FateDraw
    this.unmountFate();
    root.classList.remove('timer-mode', 'urgent', 'done');
    root.classList.add('draw-mode', 'fate-mode', 'on');
    Store.load();
    const s = Store.settings();
    document.documentElement.dataset.theme = s.theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.motion = s.motion || 'full';
    const cls = Store.currentClass();
    e.brandClass.textContent = cls ? cls.name || '' : '';
    e.hint.textContent = STAGE_HINT_WAIT;

    FateDraw.onReveal = () => {
      e.hint.textContent = STAGE_HINT_DONE;
      // 结果揭晓后 8 秒自动收起（期间点任意处 / 关闭按钮 / Esc 会提前收起并清掉这个定时器）
      clearTimeout(this.autoCloseTimer);
      this.autoCloseTimer = setTimeout(() => { this.autoCloseTimer = 0; this.close(); }, STAGE_RESULT_AUTO_CLOSE_MS);
    };
    FateDraw.quickStart = false;
    FateDraw.quickSingle = false;
    FateDraw.mount(e.fate, this.makeFateCtx());
    this.fateMounted = true;

    // 与主界面进入随便点后点「开抽」完全同一条路径：autoDraw → 解码动效 → 翻牌揭晓并写入点名记录
    const delay = FateDraw.motion === 'off' ? 60 : 360;
    this.fateTimer = setTimeout(() => {
      this.fateTimer = 0;
      if (!this.fateMounted || FateDraw.state !== 'idle') return;
      if (!FateDraw.poolAvailable().length) { this.close(); return; }
      FateDraw.autoDraw();
      // 奖池为空等没抽成的情况：FateDraw 会保持 idle 并 toast，大屏层直接收起
      if (FateDraw.state === 'idle') this.close();
    }, delay);
  },

  /* 大屏里点结果按钮（这次不算 / 收下结果 / 再抽一位）：
   * FateDraw 的 onclick 已执行完并更新了状态，这里只做「大屏没有底部胶囊」的收尾 */
  onResultClick(e) {
    const btn = e.target.closest ? e.target.closest('.result-actions .btn') : null;
    if (!btn || !this.fateMounted || !window.FateDraw) return;
    const e2 = this.els;
    // 新动作开始前先停掉旧的 8 秒自动收起；下一次揭晓时 onReveal 会重新计时
    clearTimeout(this.autoCloseTimer);
    this.autoCloseTimer = 0;
    if (btn.classList.contains('primary')) {
      // 再抽一位：FateDraw.drawAgain() 已排好下一次 autoDraw；奖池抽空时直接收起大屏
      if (!FateDraw.poolAvailable().length) { this.close(); return; }
      e2.hint.textContent = STAGE_HINT_WAIT;
      return;
    }
    if (btn.classList.contains('ghost')) {
      // 这次不算：FateDraw.undo() 已撤回并回到 idle；大屏没有底部胶囊，稍后自动重新开抽
      if (!FateDraw.poolAvailable().length) { this.close(); return; }
      e2.hint.textContent = STAGE_HINT_WAIT;
      const delay = FateDraw.motion === 'off' ? 80 : 320;
      clearTimeout(this.fateTimer);
      this.fateTimer = setTimeout(() => {
        this.fateTimer = 0;
        if (!this.fateMounted || FateDraw.state !== 'idle') return;
        FateDraw.autoDraw();
        if (FateDraw.state === 'idle') this.close();
      }, delay);
      return;
    }
    // 收下结果：FateDraw.collect() 已收起结果，大屏直接关闭
    this.close();
  },

  /* 与主界面 App.makeToolContext('fate-draw') 同形的上下文；大屏层只读数据、不记使用次数 */
  makeFateCtx() {
    return {
      toolId: 'fate-draw',
      currentClass: () => Store.currentClass(),
      students: (classId) => Store.presentStudents(classId),
      settings: Store.settings(),
      random: secureRandom,
      storage: {
        get: () => Store.getToolState('fate-draw', Store.state.currentClassId),
        set: (v) => Store.setToolState('fate-draw', Store.state.currentClassId, v),
      },
      toast: () => {},
      navigate: () => {},
      allStudents: (classId) => Store.studentsOf(classId, true),
      getStudent: (id) => Store.getStudent(id),
      getSetting: (k) => Store.settings()[k],
      setSetting: (k, v) => Store.setSetting(k, v),
      noteUse: () => {},
    };
  },

  /* ---------- 大号倒计时 ---------- */
  showCountdown(p) {
    const e = this.els;
    const root = e.root;
    this.unmountFate();
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.dataset.motion = 'full';
    root.classList.remove('draw-mode', 'fate-mode', 'done');
    root.classList.add('timer-mode', 'on');
    e.brandClass.textContent = p.classLabel || '';
    e.tlabel.textContent = p.taskLabel || p.sceneLabel || '课堂计时';
    this.renderCountdown(typeof p.remain === 'number' ? p.remain : p.total, p.total, p.state || 'running');
  },

  tick(p) {
    if (!p || p.type !== 'countdown') return;
    if (!this.payload || this.payload.type !== 'countdown') return;
    if (p.state === 'done') {
      clearTimeout(this.hideTimer);
      this.renderCountdown(0, p.total, 'done');
      clearTimeout(this.doneTimer);
      this.doneTimer = setTimeout(() => this.close(), 4000);
      return;
    }
    this.renderCountdown(p.remain, p.total, p.state || 'running');
  },

  renderCountdown(remain, total, state) {
    const e = this.els;
    const root = e.root;
    const r = Math.max(0, remain);
    const done = state === 'done';
    const urgent = !done && state === 'running' && r <= 10 && r > 0;
    root.classList.toggle('done', done);
    root.classList.toggle('urgent', urgent);
    if (done) {
      e.time.textContent = '时间到';
      e.tlabel.textContent = '时间到啦，收一收思路';
      if (e.ringBar) e.ringBar.style.strokeDashoffset = '0';
      return;
    }
    const shown = Math.ceil(r);
    const mm = Math.floor(shown / 60);
    const ss = shown % 60;
    e.time.textContent = `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
    const prog = total > 0 ? clamp(r / total, 0, 1) : 0;
    if (e.ringBar) e.ringBar.style.strokeDashoffset = String(STAGE_RING_C * (1 - prog));
  },
};
