/* ============ 随便点：光点聚合 · 揭晓姓名 ============
 * 状态：idle → decoding → revealed → idle
 *
 * 视觉由 Anime.js 驱动解码进度，Canvas 把模糊线条聚合成姓名笔画。
 * 抽取目标在开始前已由安全随机数确定，解码过程只是悬念表演。
 */
const ROUND_TTL_MS = 2 * 60 * 60 * 1000; // 本轮抽取 2 小时后主动过期
const DECODE_CHARS = '0123456789ABCDEF/\\|<>#$%+=*';

const FateDraw = {
  quickStart: false, // 主控台「马上开抽 1 人」：进入后自动播放一次抽取动效（强制只抽 1 人）
  quickSingle: false,
  ctx: null,
  root: null,
  stageEl: null,
  decodeStageEl: null,
  canvas: null,
  cctx: null,
  noiseEl: null,
  coreEl: null,
  nameEl: null,
  subEl: null,
  gridEl: null,
  eyebrowTextEl: null,
  hudStateEl: null,
  cardEl: null,
  hintEl: null,
  capsuleEl: null,
  signEl: null,
  actionsEl: null,
  finishedEl: null,
  mainBtn: null,
  undoBtn: null,
  noRepeatBtn: null,
  modeSegEl: null,
  singleModeBtn: null,
  multiModeBtn: null,
  stepEl: null,
  minusBtn: null,
  plusBtn: null,
  countInput: null,
  againBtn: null,
  remainingPill: null,

  state: 'boot',
  classId: null,
  students: [],
  drawn: [],
  undoStack: [],
  recent: [],
  roundSettings: { noRepeat: true, showSign: true, count: 1, multiCount: 2 },
  target: null,
  targets: [],
  timers: [],
  motion: 'full',
  fastReveal: false, // 跳过解码：多人卡牌直接全部落位，不再逐个翻牌
  onReveal: null,    // 揭晓完成回调（桌面版大屏层用来切换提示文案）
  _onMotion: null,

  // 解码运行时
  animeInst: null,
  noiseTimer: null,
  decode: null,
  cssW: 0,
  cssH: 0,

  /* ---------- 生命周期 ---------- */
  mount(root, ctx) {
    this.root = root; this.ctx = ctx;
    this.motion = Store.settings().motion || 'full';
    this.classId = ctx.currentClass()?.id;
    this.targets = [];
    this.quickSingle = false;

    const saved = ctx.storage.get();
    const expired = !!(saved && saved.savedAt && Date.now() - saved.savedAt > ROUND_TTL_MS);
    if (saved && saved.classId === this.classId && !expired) {
      this.drawn = (saved.drawnIds || []).filter(id => ctx.getStudent(id));
      this.undoStack = (saved.undoStack || []).slice(-20);
      this.recent = (saved.recent || []).slice(0, 100);
      this.roundSettings = Object.assign({ noRepeat: true, showSign: true, count: 1, multiCount: 2 }, saved.settings || {});
      this.roundSettings.roundId = saved.roundId || uid();
    } else {
      this.drawn = []; this.undoStack = [];
      this.recent = saved && saved.classId === this.classId ? (saved.recent || []).slice(0, 100) : [];
      this.roundSettings = { noRepeat: true, showSign: true, count: 1, multiCount: 2, roundId: uid() };
      if (expired) {
        this.persist();
        setTimeout(() => toast('距上次抽取已超过 2 小时，已自动开始新一轮'), 600);
      }
    }
    this.roundSettings.count = clamp(Math.round(Number(this.roundSettings.count) || 1), 1, 6);
    this.roundSettings.multiCount = clamp(Math.round(Number(this.roundSettings.multiCount) || 2), 2, 6);
    if (this.roundSettings.count > 1 && !(saved && saved.settings && saved.settings.multiCount)) {
      this.roundSettings.multiCount = this.roundSettings.count;
    }

    this.rebuildPool();
    this.buildDOM();
    this.state = 'idle';
    this.renderStatus();
    this.bindEvents();

    this._onMotion = () => { this.motion = Store.settings().motion || 'full'; };
    window.addEventListener('motionchange', this._onMotion);
    if (!ctx.getSetting('hintCount')) ctx.noteUse();

    if (FateDraw.quickStart) {
      FateDraw.quickStart = false;
      this.quickSingle = true; // 首页「马上开抽 1 人」固定只抽 1 人，不改动已保存的多人设置
      // 等 DOM 和 Canvas 就绪再起动画；顶栏由外层工具页隐藏
      this.schedule(() => { if (this.state === 'idle') this.autoDraw(); }, this.motion === 'off' ? 80 : 360);
    }
  },

  unmount() {
    this.stopDecode();
    this.timers.forEach(clearTimeout); this.timers = [];
    if (this._onMotion) window.removeEventListener('motionchange', this._onMotion);
    this._onMotion = null;
    if (this._onResize) window.removeEventListener('resize', this._onResize);
    this._onResize = null;
    this._sampleCanvas = null;
    this._sampleCtx = null;
    this.root && (this.root.innerHTML = '');
    this.root = null;
    this.state = 'boot';
  },

  schedule(fn, ms) { this.timers.push(setTimeout(fn, ms)); },

  persist() {
    this.ctx.storage.set({
      classId: this.classId,
      savedAt: Date.now(),
      roundId: this.roundSettings.roundId || (this.roundSettings.roundId = uid()),
      drawnIds: this.drawn,
      undoStack: this.undoStack.slice(-20),
      recent: this.recent.slice(0, 100),
      settings: {
        noRepeat: this.roundSettings.noRepeat,
        showSign: this.roundSettings.showSign,
        count: this.roundSettings.count,
        multiCount: this.roundSettings.multiCount,
      },
    });
  },

  /* 悬浮条等其他窗口改动了同一份点名进度后，主窗口重新读取并刷新状态 */
  syncFromStorage() {
    if (!this.ctx || !this.coreEl) return;
    if (this.state === 'decoding') return;
    const saved = this.ctx.storage.get();
    const expired = !!(saved && saved.savedAt && Date.now() - saved.savedAt > ROUND_TTL_MS);
    if (saved && saved.classId === this.classId && !expired) {
      this.drawn = (saved.drawnIds || []).filter(id => this.ctx.getStudent(id));
      this.undoStack = (saved.undoStack || []).slice(-20);
      this.recent = (saved.recent || []).slice(0, 100);
      this.roundSettings = Object.assign({ noRepeat: true, showSign: true, count: 1, multiCount: 2 }, saved.settings || {});
      this.roundSettings.roundId = saved.roundId || uid();
    } else {
      this.drawn = []; this.undoStack = [];
      this.recent = saved && saved.classId === this.classId ? (saved.recent || []).slice(0, 100) : [];
      this.roundSettings = { noRepeat: true, showSign: true, count: 1, multiCount: 2, roundId: uid() };
    }
    this.roundSettings.count = clamp(Math.round(Number(this.roundSettings.count) || 1), 1, 6);
    this.roundSettings.multiCount = clamp(Math.round(Number(this.roundSettings.multiCount) || 2), 2, 6);
    this.rebuildPool();
    this.renderStatus();
  },

  /* ---------- 牌池 ---------- */
  rebuildPool() {
    this.students = this.ctx.students(this.classId).filter(s => s.active);
  },
  poolAvailable() {
    if (!this.roundSettings.noRepeat) return this.students.slice();
    const set = new Set(this.drawn);
    return this.students.filter(s => !set.has(s.id));
  },

  /* ---------- DOM ---------- */
  buildDOM() {
    const root = this.root;
    root.innerHTML = '';
    const stage = el('div', { class: 'fate-stage' });

    // 顶部
    const head = el('div', { class: 'stage-head' });
    const headRight = el('div', { class: 'stage-head-right' });
    this.remainingPill = el('button', { class: 'remaining-pill', title: '点击重置本轮' });
    this.remainingPill.appendChild(el('span', { text: '本轮奖池' }));
    this.remainingPill.appendChild(el('b', { id: 'rem-num', text: '0' }));
    this.remainingPill.appendChild(el('span', { id: 'rem-total-suffix', text: '/ 0 人' }));
    this.remainingPill.addEventListener('click', () => this.reshuffleDialog());
    headRight.appendChild(this.remainingPill);
    headRight.appendChild(el('button', { class: 'btn sm', html: `${UI_ICONS.reset}<span>重置本轮</span>`, onclick: () => this.reshuffleDialog() }));
    headRight.appendChild(el('button', { class: 'btn sm', html: `${UI_ICONS.list}<span>点名记录</span>`, onclick: () => this.openRecords() }));
    headRight.appendChild(el('button', { class: 'btn sm', html: `${UI_ICONS.sliders}<span>本轮设置</span>`, title: '本轮不重复、命运签显示、本轮进度、手动指定', onclick: () => this.openToolSettings() }));
    head.appendChild(headRight);
    stage.appendChild(head);

    // 解码舞台
    const decodeStage = el('div', { class: 'decode-stage' });
    this.decodeStageEl = decodeStage;
    this.canvas = el('canvas', { class: 'decode-canvas' });
    decodeStage.appendChild(this.canvas);
    this.noiseEl = el('div', { class: 'decode-noise' });
    decodeStage.appendChild(this.noiseEl);
    this.floatLayerEl = el('div', { class: 'decode-float' });
    decodeStage.appendChild(this.floatLayerEl);

    // 抽中态是一张暖珊瑚签牌：眉标 + 学号 / 姓名 / 细线 / 命运签
    const card = el('div', { class: 'reveal-frame result-card' });
    this.cardEl = card;
    card.appendChild(el('div', { class: 'card-arc' }));
    const inner = el('div', { class: 'card-inner' });
    const top = el('div', { class: 'card-top' });
    const eyebrow = el('div', { class: 'card-eyebrow' });
    eyebrow.innerHTML = `${UI_ICONS.spark}<span>本轮天选之子</span>`;
    this.eyebrowTextEl = eyebrow.querySelector('span');
    this.subEl = el('div', { class: 'decode-sub' });
    top.appendChild(eyebrow);
    top.appendChild(this.subEl);
    const core = el('div', { class: 'decode-core' });
    this.nameEl = el('div', { class: 'decode-name' });
    core.appendChild(this.nameEl);
    this.coreEl = core;
    const divider = el('div', { class: 'card-divider' });
    divider.innerHTML = `<span></span>${UI_ICONS.spark}<span></span>`;
    const signBox = el('div', { class: 'card-sign' });
    inner.appendChild(top);
    inner.appendChild(core);
    inner.appendChild(divider);
    inner.appendChild(signBox);
    card.appendChild(inner);
    decodeStage.appendChild(card);

    // 多人结果：每位天选之子一张独立卡牌，按人数排成网格
    this.gridEl = el('div', { class: 'result-grid' });
    decodeStage.appendChild(this.gridEl);

    const hud = el('div', { class: 'decode-hud' });
    this.hudStateEl = el('span', { class: 'hud-state', text: '盲盒待拆' });
    hud.appendChild(this.hudStateEl);
    decodeStage.appendChild(hud);

    this.hintEl = el('div', { class: 'decode-hint', text: '点下面按钮，拆开今日盲盒' });
    decodeStage.appendChild(this.hintEl);
    stage.appendChild(decodeStage);

    // 底部胶囊
    const capsule = el('div', { class: 'capsule' });
    this.undoBtn = el('button', { class: 'cap-second', text: '撤销' });
    this.undoBtn.addEventListener('click', () => this.undo());
    capsule.appendChild(this.undoBtn);
    this.mainBtn = el('button', { class: 'cap-main', text: '开抽！' });
    this.mainBtn.addEventListener('click', () => this.autoDraw());
    capsule.appendChild(this.mainBtn);

    // 人数模式：单人 / 多人一键切换；多人时出现 − 数字 + 步进器（最多 6 人）
    this.modeSegEl = el('div', { class: 'cap-mode', role: 'group', 'aria-label': '抽取人数模式' });
    this.singleModeBtn = el('button', { class: 'cap-mode-btn', text: '单人', title: '一次抽 1 人', 'aria-pressed': 'true' });
    this.multiModeBtn = el('button', { class: 'cap-mode-btn', text: '多人', title: '一次抽多位同学（最多 6 人）', 'aria-pressed': 'false' });
    this.singleModeBtn.addEventListener('click', () => this.setMode('single'));
    this.multiModeBtn.addEventListener('click', () => this.setMode('multi'));
    this.modeSegEl.appendChild(this.singleModeBtn);
    this.modeSegEl.appendChild(this.multiModeBtn);
    capsule.appendChild(this.modeSegEl);

    this.stepEl = el('div', { class: 'cap-step hidden' });
    this.minusBtn = el('button', { class: 'cap-step-btn', text: '−', title: '减少人数', 'aria-label': '减少人数' });
    this.plusBtn = el('button', { class: 'cap-step-btn', text: '+', title: '增加人数', 'aria-label': '增加人数' });
    this.countInput = el('input', { class: 'cap-count-input', type: 'text', inputmode: 'numeric', maxlength: '1', 'aria-label': '抽取人数', value: '2' });
    this.minusBtn.addEventListener('click', () => this.setCount(this.roundSettings.count - 1));
    this.plusBtn.addEventListener('click', () => this.setCount(this.roundSettings.count + 1));
    this.countInput.addEventListener('input', () => {
      let v = this.countInput.value.replace(/\D/g, '').slice(0, 1);
      if (v === '') { this.countInput.value = ''; return; }
      let n = Number(v);
      if (n > 6) n = 6;
      this.countInput.value = String(n);
      // 输入 2–6 立即生效；输入 0/1 先不落库，失焦时校正到 2
      if (n >= 2) this.setCount(n, { fromInput: true });
    });
    this.countInput.addEventListener('blur', () => {
      let v = parseInt(this.countInput.value, 10);
      if (!Number.isFinite(v) || v < 2) v = 2;
      if (v > 6) v = 6;
      this.setCount(v);
    });
    this.countInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.countInput.blur(); }
      else if (e.key === 'Escape') { this.countInput.value = String(this.roundSettings.count); this.countInput.blur(); }
    });
    this.stepEl.appendChild(this.minusBtn);
    this.stepEl.appendChild(this.countInput);
    this.stepEl.appendChild(el('span', { class: 'cap-step-unit', text: '人' }));
    this.stepEl.appendChild(this.plusBtn);
    capsule.appendChild(this.stepEl);

    this.noRepeatBtn = el('button', { class: 'cap-second', text: '本轮不重复：开' });
    this.noRepeatBtn.addEventListener('click', () => {
      this.roundSettings.noRepeat = !this.roundSettings.noRepeat;
      this.persist();
      this.renderStatus();
      toast(this.roundSettings.noRepeat ? '本轮不重复：开' : '本轮不重复：关');
    });
    capsule.appendChild(this.noRepeatBtn);
    stage.appendChild(capsule);
    this.capsuleEl = capsule;

    // 结果面板（命运签 + 三个按钮）
    const panel = el('div', { class: 'result-panel' });
    this.signEl = el('div', { class: 'sign-strip' });
    signBox.appendChild(this.signEl);
    this.actionsEl = el('div', { class: 'result-actions' });
    [
      ['这次不算', () => this.undo(), 'ghost'],
      ['收下结果', () => this.collect(), ''],
      [`${UI_ICONS.spark}<span>再抽一位</span>`, () => this.drawAgain(), 'primary'],
    ].forEach(([label, fn, cls]) => {
      const b = el('button', { class: 'btn ' + cls, html: label, onclick: fn });
      if (cls === 'primary') this.againBtn = b;
      this.actionsEl.appendChild(b);
    });
    panel.appendChild(this.actionsEl);
    decodeStage.appendChild(panel);
    this.resultPanelEl = panel;

    // 本轮结束
    this.finishedEl = el('div', { class: 'finished-overlay hidden' });
    this.finishedEl.innerHTML = `<div><div class="fin-title">全员中奖，一个没落下</div><div class="fin-sub">全班都被命运翻过牌了</div><button class="btn primary" id="reshuffle-btn">再来一轮</button></div>`;
    this.finishedEl.querySelector('#reshuffle-btn').addEventListener('click', () => this.reshuffle());
    stage.appendChild(this.finishedEl);

    root.appendChild(stage);
    this.stageEl = stage;
    this.setupCanvas();
    this.renderNoiseRows();
    this.noiseEl.classList.add('idle');
  },

  bindEvents() {
    this._onResize = () => {
      if (this.state === 'decoding') return;
      this.setupCanvas();
    };
    window.addEventListener('resize', this._onResize);
  },

  /* ---------- 展示信息 ---------- */
  displayInfo(student) {
    const showNo = Store.settings().showNo;
    const info = Store.displayName(student, showNo);
    const no = String(student.studentNo ?? '').trim();
    let sub = info.sub || '';
    if (showNo === 'always' && no && !sub) sub = no;
    return { main: info.main, sub, no };
  },

  /* ---------- 状态渲染 ---------- */
  isMulti() { return this.roundSettings.count > 1; },
  effectiveCount() {
    const want = Math.max(1, Math.min(6, this.roundSettings.count || 1));
    const remain = this.poolAvailable().length;
    return remain ? Math.min(want, remain) : want;
  },
  setMode(mode) {
    if (mode === 'multi') {
      if (this.roundSettings.count > 1) return;
      this.roundSettings.count = clamp(this.roundSettings.multiCount || 2, 2, 6);
    } else {
      if (this.roundSettings.count === 1) return;
      this.roundSettings.multiCount = this.roundSettings.count;
      this.roundSettings.count = 1;
    }
    this.persist();
    this.renderStatus();
  },
  setCount(n, opts = {}) {
    const v = clamp(Math.round(Number(n) || 2), 2, 6);
    const changed = v !== this.roundSettings.count;
    this.roundSettings.count = v;
    this.roundSettings.multiCount = v;
    if (changed) this.persist();
    this.renderStatus();
    if (opts.fromInput) return;
  },
  renderCountUI() {
    if (!this.modeSegEl) return;
    const multi = this.isMulti();
    this.modeSegEl.classList.toggle('multi', multi);
    this.singleModeBtn.classList.toggle('on', !multi);
    this.multiModeBtn.classList.toggle('on', multi);
    this.singleModeBtn.setAttribute('aria-pressed', String(!multi));
    this.multiModeBtn.setAttribute('aria-pressed', String(multi));
    this.stepEl.classList.toggle('hidden', !multi);
    if (document.activeElement !== this.countInput) {
      this.countInput.value = String(multi ? this.roundSettings.count : this.roundSettings.multiCount);
    }
    this.minusBtn.disabled = !multi || this.roundSettings.count <= 2;
    this.plusBtn.disabled = !multi || this.roundSettings.count >= 6;
  },
  renderStatus() {
    const total = this.students.length;
    const remain = this.poolAvailable().length;
    const n = $('#rem-num', this.root); if (n) n.textContent = String(remain);
    const suf = $('#rem-total-suffix', this.root); if (suf) suf.textContent = `/ ${total} 人`;
    this.mainBtn.disabled = remain === 0 || this.state !== 'idle';
    // 已经点过名就变成「再抽一位」，让按钮始终描述下一步动作；多人模式带上人数
    const multi = this.isMulti();
    const want = this.effectiveCount();
    const hasDrawn = this.drawn.length > 0 || this.undoStack.length > 0;
    if (multi) {
      this.mainBtn.textContent = hasDrawn ? `再抽 ${want} 位` : `开抽 ${want} 位！`;
    } else {
      this.mainBtn.textContent = hasDrawn ? '再抽一位' : '开抽！';
    }
    if (this.againBtn) {
      const label = this.againBtn.querySelector('span');
      if (label) label.textContent = multi ? `再抽 ${want} 位` : '再抽一位';
    }
    this.undoBtn.disabled = this.undoStack.length === 0;
    this.noRepeatBtn.textContent = `本轮不重复：${this.roundSettings.noRepeat ? '开' : '关'}`;
    this.noRepeatBtn.classList.toggle('on', this.roundSettings.noRepeat);
    this.renderCountUI();
    const finished = this.roundSettings.noRepeat && total > 0 && remain === 0 && this.state === 'idle';
    this.finishedEl.classList.toggle('hidden', !finished);
  },

  /* ---------- Canvas 尺寸 ---------- */
  setupCanvas() {
    if (!this.decodeStageEl || !this.canvas) return;
    const rect = this.decodeStageEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cssW = rect.width;
    this.cssH = rect.height;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.canvas.style.width = rect.width + 'px';
    this.canvas.style.height = rect.height + 'px';
    this.cctx = this.canvas.getContext('2d');
    this.cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  },

  /* ---------- 抽取核心 ---------- */
  rollSign() {
    // 只从有签文的档位抽；清空的档位彻底退出，概率在剩余档位间重新分配。总开关关闭则完全不出签
    const weights = { common: 0.8, rare: 0.15, legend: 0.05 };
    const allSigns = Store.settings().signs || {};
    const enabled = Store.settings().signsEnabled !== false;
    const active = enabled ? ['common', 'rare', 'legend'].filter(k => Array.isArray(allSigns[k]) && allSigns[k].length) : [];
    let rarity = '', sign = '';
    if (active.length) {
      const total = active.reduce((a, k) => a + weights[k], 0);
      let roll = secureRandom() * total;
      rarity = active[active.length - 1];
      for (const k of active) {
        roll -= weights[k];
        if (roll < 0) { rarity = k; break; }
      }
      const arr = allSigns[rarity];
      sign = arr[secureRandomInt(arr.length)];
    }
    return { rarity, sign };
  },
  makeTarget(s, mode) {
    return Object.assign({ studentId: s.id, mode }, this.rollSign());
  },
  chooseTarget(forcedId = null) {
    const pool = this.poolAvailable();
    if (!pool.length) return null;
    const s = forcedId ? pool.find(x => x.id === forcedId) : pool[secureRandomInt(pool.length)];
    if (!s) return null;
    return this.makeTarget(s, forcedId ? 'manual' : 'auto');
  },
  pickTargets(n) {
    const pool = this.poolAvailable();
    const count = Math.min(Math.max(1, n), pool.length);
    if (!count) return [];
    const arr = pool.slice();
    const out = [];
    for (let i = 0; i < count; i++) {
      const j = i + secureRandomInt(arr.length - i);
      [arr[i], arr[j]] = [arr[j], arr[i]];
      out.push(this.makeTarget(arr[i], 'auto'));
    }
    return out;
  },

  autoDraw() {
    if (this.state !== 'idle') return;
    this.beginDraw(null);
  },
  manualDraw(studentId) {
    if (this.state !== 'idle') return;
    this.beginDraw(studentId);
  },

  beginDraw(forcedId) {
    const pool = this.poolAvailable();
    if (!pool.length) { toast('这轮抽完啦，先重置本轮再开抽'); return; }
    const quick = this.quickSingle; this.quickSingle = false;
    const want = forcedId ? 1 : (quick ? 1 : (this.isMulti() ? clamp(this.roundSettings.count, 2, 6) : 1));
    const targets = forcedId
      ? [this.chooseTarget(forcedId)].filter(Boolean)
      : this.pickTargets(want);
    if (!targets.length) { toast('这轮抽完啦，先重置本轮再开抽'); return; }
    if (!forcedId && targets.length < want) {
      toast(this.roundSettings.noRepeat
        ? `本轮只剩 ${targets.length} 人，已全部抽出`
        : `全班只有 ${targets.length} 人，已全部抽出`);
    }
    this.targets = targets;
    // 关闭「本轮不重复」期间抽取只作记录，不累计进本轮已抽名单；重新打开开关后奖池恢复到关闭前的进度
    targets.forEach(t => { t.inDrawn = !!this.roundSettings.noRepeat; });
    this.target = targets[0];
    this.state = 'decoding';
    this.renderStatus();

    if (targets.length > 1) {
      // 多人不再把「N 位」当文字去解码，只留游离字悬念，揭晓时逐个翻牌
      this.startDecode(null);
    } else {
      const s = this.ctx.getStudent(targets[0].studentId);
      const { main } = this.displayInfo(s);
      this.startDecode(main);
    }
  },

  readyHudText() {
    return (this.targets && this.targets.length > 1) ? '天选之子们已就位' : '天选之子已就位';
  },

  /* ---------- 解码：多人信号浮现 → 单字游离 → 字符锁定 ---------- */
  /* 与 CSS 中 .decode-name 的 clamp 字号保持一致，保证光点聚合出的字与揭晓文字同大 */
  revealFontSize(len) {
    const vw = window.innerWidth || this.cssW || 1280;
    const clamp = (min, pref, max) => Math.max(min, Math.min(pref * vw / 100, max));
    if (len <= 2) return clamp(72, 11, 150);
    if (len === 3) return clamp(60, 9, 120);
    if (len === 4) return clamp(48, 7, 96);
    return clamp(36, 5, 72);
  },
  /* 同一批光点在不同字形之间迁徙，制造“信号还不稳定”的悬念。 */
  sampleText(text, fontSize, cx, cy, targetCount = 900) {
    const w = this.cssW, h = this.cssH;
    if (!w || !h || !text) return [];
    if (!this._sampleCanvas) {
      this._sampleCanvas = document.createElement('canvas');
      this._sampleCtx = this._sampleCanvas.getContext('2d', { willReadFrequently: true });
    }
    const scale = 0.5;
    const cw = Math.max(1, Math.floor(w * scale));
    const chh = Math.max(1, Math.floor(h * scale));
    const off = this._sampleCanvas, o = this._sampleCtx;
    off.width = cw; off.height = chh;
    o.clearRect(0, 0, cw, chh);
    o.font = `800 ${fontSize * scale}px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
    o.textAlign = 'center'; o.textBaseline = 'middle';
    o.fillStyle = '#fff';
    o.fillText(text, cx * scale, cy * scale);
    let data;
    try { data = o.getImageData(0, 0, cw, chh).data; } catch (e) { return []; }
    // 过采样到足够点数，再随机抽稀：网格抽稀会留下规则空档，随机分布更接近笔画的实感
    let pts = [];
    for (let step = 1; step <= 7; step++) {
      pts = [];
      for (let y = 0; y < chh; y += step) {
        for (let x = 0; x < cw; x += step) {
          if (data[(y * cw + x) * 4 + 3] > 128) pts.push([x / scale, y / scale]);
        }
      }
      if (pts.length >= targetCount) break;
    }
    if (pts.length > targetCount) {
      for (let i = pts.length - 1; i > 0; i--) {
        const j = secureRandomInt(i + 1);
        [pts[i], pts[j]] = [pts[j], pts[i]];
      }
      pts.length = targetCount;
    }
    return pts;
  },

  initParticles(count) {
    const w = this.cssW, h = this.cssH;
    const ps = [];
    for (let i = 0; i < count; i++) {
      const a = secureRandom() * Math.PI * 2;
      const r = Math.max(w, h) * (0.3 + secureRandom() * 0.42);
      const x = w / 2 + Math.cos(a) * r;
      const y = h / 2 + Math.sin(a) * r * 0.8;
      ps.push({
        x, y, sx: x, sy: y, tx: x, ty: y,
        a0: secureRandom() * Math.PI * 2,
        a1: (secureRandom() < .5 ? 0 : Math.PI / 2) + (secureRandom() - .5) * .22,
        len0: 10 + secureRandom() * 24,
        phase: secureRandom() * Math.PI * 2,
      });
    }
    return ps;
  },

  scatterTargets(count) {
    const w = this.cssW, h = this.cssH;
    const pts = [];
    for (let i = 0; i < count; i++) pts.push([secureRandom() * w, secureRandom() * h]);
    return pts;
  },

  setMorphTarget(pts) {
    if (!pts || !pts.length || !this.decode) return;
    const shuffled = pts.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = secureRandomInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    this.decode.particles.forEach((p, i) => {
      p.sx = p.x; p.sy = p.y;
      const t = shuffled[i % shuffled.length];
      p.tx = t[0]; p.ty = t[1];
      p.char = t[2] || 0;   // [x, y, 字序号] —— 取第 3 位，写错成 t[3] 会让所有字共用第一个窗口
      // 模糊字影：先聚到目标附近一圈松散的落点，再逐字收成笔画。
      // 多数粒子贴近字形、少数甩得更远，形成「中心实、边缘虚」的模糊感
      const spread = secureRandom() < 0.6 ? 5 : 12;
      p.bx = t[0] + (secureRandom() - .5) * spread;
      p.by = t[1] + (secureRandom() - .5) * spread;
    });
  },

  setDecodeHud(pct) {
    // 顶部不再显示百分比，这里只保留噪点随收束衰减
    this.noiseEl.style.opacity = String(0.72 * (1 - pct / 100 * pct / 100));
  },

  startDecode(name) {
    this.stopDecode();
    this.setupCanvas();
    const w = this.cssW, h = this.cssH;
    this.decode = { particles: [], progress: 0 };
    this.nameEl.textContent = '';
    this.subEl.textContent = '';
    this.coreEl.classList.remove('show');
    this.coreEl.style.opacity = '0';
    this.hintEl.classList.add('hidden');
    this.hudStateEl.textContent = '盲盒开奖中…';
    this.resultPanelEl.classList.remove('show');
    this.cardEl.classList.remove('on', 'flow', 'no-sign', 'multi');
    this.cardEl.removeAttribute('data-count');
    this.clearGrid();
    this.signEl.className = 'sign-strip';
    this.signEl.innerHTML = '';
    this.actionsEl.classList.remove('show');
    this.canvas.classList.add('on');
    this.noiseEl.classList.add('on');
    this.startNoise();
    this.fastReveal = false;

    if (this.motion === 'off') { this.reveal(); return; }

    const targets = (this.targets && this.targets.length) ? this.targets : [this.target];
    if (targets.length > 1) { this.startMultiDecode(targets); return; }

    // 最终姓名按字采样，逐字落位
    const chars = Array.from(name);
    // 字号与揭晓后的姓名完全一致，避免揭晓瞬间出现“重影/缩放跳变”
    const finalFs = this.revealFontSize(chars.length);
    const gapX = finalFs * 1.08;   // 与 .decode-name 的 letter-spacing:.08em 对齐，揭晓瞬间不跳字距
    const startX = w / 2 - (chars.length - 1) * gapX / 2;
    const finalPts = [];
    // 采样密度跟着字号走：字越小需要的点数越少，否则会糊成一团实心块
    const perChar = Math.max(140, Math.round(finalFs * finalFs * 0.02));
    chars.forEach((ch, i) => {
      const pts = this.sampleText(ch, finalFs, startX + i * gapX, h / 2, perChar);
      // [x, y, 字序号] —— 逐字清晰靠这个序号排时间窗
      pts.forEach(p => finalPts.push([p[0], p[1], i]));
    });
    if (!finalPts.length) { this.reveal(); return; }
    this.decode.chars = chars;
    this.decode.finalFs = finalFs;
    this.decode.gapX = gapX;
    this.decode.startX = startX;
    // 粒子数与目标点数一一对应，既不重叠成块，也不会空出大洞
    this.decode.particles = this.initParticles(Math.max(520, Math.min(2400, finalPts.length)));

    // 游离字池：其他同学的名字作噪声，但保证锁定人至少 2 个字混进浮现集合，
    // 制造「好像看到了又不敢确定」的悬念（名字不足 2 字时按实际长度）。
    const picked = new Set(targets.map(t => t.studentId));
    const others = this.poolAvailable().filter(s => !picked.has(s.id));
    const noisePool = [];
    others.forEach(s => Array.from(this.displayInfo(s).main).forEach(c => noisePool.push(c)));
    if (!noisePool.length) chars.forEach(c => noisePool.push(c));
    const seedCount = Math.min(2, chars.length);
    const seedIdx = chars.map((_, i) => i);
    for (let i = seedIdx.length - 1; i > 0; i--) {
      const j = secureRandomInt(i + 1);
      [seedIdx[i], seedIdx[j]] = [seedIdx[j], seedIdx[i]];
    }
    const seeds = seedIdx.slice(0, seedCount).map(i => chars[i]);
    this.decode.floatChars = this.buildFloatChars(seeds, noisePool, 7);

    const self = this;
    const k = this.motion === 'reduced' ? 0.62 : 1;
    // 显现节奏：3 字以内逐字，超过 3 字每批 2 字；每批约 620ms，末尾留 260ms 锁定停顿
    const groupSize = chars.length <= 3 ? 1 : 2;
    const groups = Math.ceil(chars.length / groupSize);
    const pauseMs = 260;
    const lockMs = Math.round((groups * 620 + pauseMs) * k);
    this.decode.groupSize = groupSize;
    this.decode.groups = groups;
    this.decode.T1 = 0.06;
    this.decode.T2 = 1 - pauseMs / lockMs;
    const cursor = { p: 0 };
    const tl = anime.createTimeline({ autoplay: true });

    // ① 单字游离：汉字缓慢浮现、漂移、淡出，不代表已选中
    this.spawnFloatChars(this.decode.floatChars, k);
    tl.add(cursor, {
      p: [0, 0.001], duration: Math.round(2300 * k), ease: 'linear',
      onUpdate: () => self.setDecodeHud(Math.round(tl.progress * 100)),
    });

    // ② 最终锁定：整段用一条连续曲线收束，不做分段拼接，避免接缝处的速度突变
    tl.add({
      duration: 1,
      onBegin: () => { self.setMorphTarget(finalPts); },
    });
    tl.add(cursor, {
      p: [0, 1], duration: lockMs,
      // 单段贝塞尔收束：起点快、末端极缓但仍有余速，位置与速度全程连续，没有接缝
      ease: anime.cubicBezier(0.3, 0.28, 0.7, 0.72),
      onUpdate: () => {
        self.renderMorph(cursor.p);
        self.setDecodeHud(Math.round(tl.progress * 100));
        if (cursor.p > 0.86 && self.hudStateEl.textContent !== '马上开奖…') {
          self.hudStateEl.textContent = '马上开奖…';
        }
      },
      onComplete: () => { self.hudStateEl.textContent = self.readyHudText(); self.reveal(); },
    });

    this.animeInst = tl;
    this._decodeTimeline = () => tl;
  },

  /* 多人悬念阶段：只浮现单字，不做文字锁定；随后由 reveal() 按抽中顺序逐个翻牌 */
  startMultiDecode(targets) {
    const self = this;
    const k = this.motion === 'reduced' ? 0.62 : 1;
    const picked = new Set(targets.map(t => t.studentId));
    const others = this.poolAvailable().filter(s => !picked.has(s.id));
    const noisePool = [];
    others.forEach(s => Array.from(this.displayInfo(s).main).forEach(c => noisePool.push(c)));
    const pool = [];
    targets.forEach(t => {
      const st = this.ctx.getStudent(t.studentId);
      if (st) Array.from(this.displayInfo(st).main).forEach(c => pool.push(c));
    });
    if (!noisePool.length) noisePool.push(...pool);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = secureRandomInt(i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    let seeds = pool.slice(0, 7);
    if (!seeds.length) seeds = noisePool.slice(0, 2);
    this.decode.particles = [];
    this.decode.floatChars = this.buildFloatChars(seeds, noisePool, 7);

    const cursor = { p: 0 };
    const tl = anime.createTimeline({ autoplay: true });
    // 浮字节奏压紧，保证悬念结束、第一组卡牌翻入前全部淡出
    this.spawnFloatChars(this.decode.floatChars, k * 0.62);
    tl.add(cursor, {
      p: [0, 1], duration: Math.round(1900 * k), ease: 'linear',
      onUpdate: () => {
        self.setDecodeHud(Math.round(tl.progress * 100));
        if (cursor.p > 0.72 && self.hudStateEl.textContent !== '马上开奖…') {
          self.hudStateEl.textContent = '马上开奖…';
        }
      },
      onComplete: () => { self.hudStateEl.textContent = self.readyHudText(); self.reveal(); },
    });
    this.animeInst = tl;
    this._decodeTimeline = () => tl;
  },

  /* 组装浮现字：至少包含种子（目标字的保底数量），其余用噪声字填满并打乱 */
  buildFloatChars(seeds, noisePool, count) {
    const out = seeds.slice(0, count);
    let guard = 0;
    while (out.length < count && noisePool.length && guard++ < count * 8) {
      const c = noisePool[secureRandomInt(noisePool.length)];
      if (!out.includes(c) || noisePool.length <= count) out.push(c);
    }
    while (out.length < count) out.push(seeds[secureRandomInt(seeds.length)] || '·');
    // Fisher-Yates 打乱，避免目标字总在同一批出现
    for (let i = out.length - 1; i > 0; i--) {
      const j = secureRandomInt(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  },

  /* 游离单字：大小、亮度、停留时间各不相同，缓慢漂移后淡出 */
  spawnFloatChars(pool, k = 1) {
    const layer = this.floatLayerEl;
    if (!layer || !this.cssW || !this.cssH || !pool.length) return;
    layer.innerHTML = '';
    const w = this.cssW, h = this.cssH;
    const count = pool.length;
    for (let i = 0; i < count; i++) {
      const ch = pool[i];
      const fs = 54 + secureRandom() * 116;
      const x = w * (0.12 + secureRandom() * 0.76);
      const y = h * (0.16 + secureRandom() * 0.66);
      const dx = (secureRandom() - .5) * 110;
      const dy = (secureRandom() - .5) * 84;
      const peak = 0.16 + secureRandom() * 0.36;
      const wrap = el('span', { class: 'float-char' });
      wrap.style.left = x + 'px';
      wrap.style.top = y + 'px';
      const inner = el('span', { class: 'fc-inner', text: ch });
      inner.style.fontSize = fs + 'px';
      wrap.appendChild(inner);
      layer.appendChild(wrap);
      anime.animate(inner, {
        opacity: [0, peak, 0],
        translateX: [0, dx],
        translateY: [0, dy],
        scale: [0.94, 1],
        delay: (i * 150 + secureRandom() * 100) * k,
        duration: (1500 + secureRandom() * 500) * k,
        ease: 'inOutSine',
        onComplete: () => wrap.remove(),
      });
    }
  },

  renderMorph(prog) {
    if (!this.cctx || !this.decode) return;
    const ctx = this.cctx, w = this.cssW, h = this.cssH;
    ctx.clearRect(0, 0, w, h);
    const cs = getComputedStyle(document.documentElement);
    const ink = cs.getPropertyValue('--ink').trim() || '#111';
    const accent = cs.getPropertyValue('--accent').trim() || '#ff6b5b';
    const now = performance.now();
    // 打字机式收束：按批成形（≤3 字逐字，>3 字每批两字），批内先聚成模糊影、再收清笔画
    const nChar = this.decode.chars ? this.decode.chars.length : 1;
    const T1 = this.decode.T1 ?? 0.06;
    const T2 = this.decode.T2 ?? 0.84;
    const groupSize = this.decode.groupSize || 1;
    const groups = this.decode.groups || nChar;
    const per = (T2 - T1) / groups;        // 每批分到的时间窗
    // 收束末段的“蓄力”：0 → 1 → 0，用来做呼吸光晕和微颤，避免画面看起来卡住
    const tenseStart = T2 - 0.2;
    const tension = prog > tenseStart ? Math.sin((prog - tenseStart) / (1 - tenseStart) * Math.PI) : 0;
    // 全清之后的「锁定」动作：线段再收紧、整体提亮，让停顿读作蓄力而不是卡住
    const lock = prog > T2 ? clamp((prog - T2) / (1 - T2), 0, 1) : 0;
    const FLY = 0.4;                       // 批内：前 40% 飞入成影，后 60% 收清
    const blurOf = [], clar = [];
    for (let i = 0; i < nChar; i++) {
      const s0 = T1 + Math.floor(i / groupSize) * per;
      const win = Math.min(per, Math.max(0.02, 1 - s0));
      const cp = clamp((prog - s0) / win, 0, 1);
      blurOf.push(clamp(cp / FLY, 0, 1));
      clar.push(clamp((cp - FLY) / (1 - FLY), 0, 1));
    }

    // 中央暖光核：随聚拢增强，蓄力时轻微呼吸
    const grd = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.26);
    grd.addColorStop(0, `rgba(255,214,170,${0.06 + 0.05 * prog + 0.16 * tension})`);
    grd.addColorStop(1, 'rgba(255,170,110,0)');
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(w / 2, h / 2, Math.max(w, h) * 0.26, 0, Math.PI * 2); ctx.fill();

    // 蓄力内核：一圈随呼吸收缩的暖光，让“停顿”看起来是在憋气而不是卡住
    if (tension > 0.01) {
      const coreR = Math.max(w, h) * (0.10 + 0.035 * tension);
      const core = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, coreR);
      core.addColorStop(0, `rgba(255,196,140,${0.12 * tension})`);
      core.addColorStop(1, 'rgba(255,170,110,0)');
      ctx.fillStyle = core;
      ctx.beginPath(); ctx.arc(w / 2, h / 2, coreR, 0, Math.PI * 2); ctx.fill();
    }

    // 底衬字形也逐字显影：模糊阶段只有松散光点，轮到某个字清晰时它才浮出来
    if (this.decode.chars) {
      ctx.save();
      ctx.fillStyle = ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 ${this.decode.finalFs}px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
      this.decode.chars.forEach((ch, i) => {
        const g = clar[i];
        if (g <= 0.001) return;
        ctx.globalAlpha = 0.26 * g * g;
        ctx.fillText(ch, this.decode.startX + i * this.decode.gapX, h / 2);
      });
      ctx.restore();
    }

    for (const pt of this.decode.particles) {
      const ci = pt.char || 0;
      const b = blurOf[ci] || 0;
      const e = clar[ci] || 0;
      // 还没轮到的字留在空中当浮尘，不提前显形，否则就不像打字机了
      const idle = b <= 0.001;
      const bx = pt.bx === undefined ? pt.tx : pt.bx;
      const by = pt.by === undefined ? pt.ty : pt.by;
      const x0 = pt.sx + (bx - pt.sx) * b;
      const y0 = pt.sy + (by - pt.sy) * b;
      const x = x0 + (pt.tx - x0) * e;
      const y = y0 + (pt.ty - y0) * e;
      // 蓄力时保留一点微颤，笔画“活着”而不是凝固
      const jitter = (1 - e) * 6 + tension * 2.4;
      let px = x + Math.sin(now * .006 + pt.phase) * jitter;
      let py = y + Math.cos(now * .005 + pt.phase) * jitter;
      if (idle) {
        // 浮尘缓慢漂移，画面不至于冻住
        px += Math.sin(now * .0008 + pt.phase * 1.7) * 3.2;
        py += Math.cos(now * .0007 + pt.phase * 1.3) * 3.2;
      }
      const ang = pt.a0 + (pt.a1 - pt.a0) * e;
      // 模糊时线段拉长、角度随意；清晰时收短并对齐笔画方向
      const len = (idle ? 6 : 9 + (3 - 9) * e) - 1.1 * lock;
      const dx = Math.cos(ang) * len / 2;
      const dy = Math.sin(ang) * len / 2;
      const alpha = idle ? 0.1 : (0.1 + 0.22 * b + 0.62 * e) * (1 + 0.22 * tension + 0.18 * lock);

      // 暖色拖影随清晰化连续淡出，不用硬阈值，避免所有粒子在同一帧一起“掉一层光”
      const trail = 1 - e;
      if (trail > 0.002) {
        ctx.globalAlpha = alpha * 0.26 * trail;
        ctx.strokeStyle = accent;
        ctx.lineWidth = 5.5 * trail + 1.6;
        ctx.beginPath(); ctx.moveTo(px - dx, py - dy); ctx.lineTo(px + dx, py + dy); ctx.stroke();
      }
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.15 + 1.15 * (1 - e);
      ctx.beginPath(); ctx.moveTo(px - dx, py - dy); ctx.lineTo(px + dx, py + dy); ctx.stroke();

      pt.x = px; pt.y = py;
    }
    ctx.globalAlpha = 1;
  },

  /* 等宽字符流：解码感的辅助层 */
  renderNoiseRows() {
    const line = () => Array.from({ length: 46 }, () => DECODE_CHARS[secureRandomInt(DECODE_CHARS.length)]).join(' ');
    const rows = Array.from({ length: 9 }, () => el('div', { class: 'noise-row', text: line() }));
    this.noiseEl.innerHTML = '';
    rows.forEach(r => this.noiseEl.appendChild(r));
    return rows;
  },

  startNoise() {
    this.stopNoise();
    const rows = this.renderNoiseRows();
    this.noiseEl.classList.remove('idle');
    this.noiseEl.classList.add('on');
    this.noiseEl.style.opacity = '';
    this.noiseTimer = setInterval(() => {
      rows.forEach(r => {
        const chars = r.textContent.split(' ');
        for (let k = 0; k < 6; k++) chars[secureRandomInt(chars.length)] = DECODE_CHARS[secureRandomInt(DECODE_CHARS.length)];
        r.textContent = chars.join(' ');
      });
    }, 90);
  },

  stopNoise() {
    if (this.noiseTimer) clearInterval(this.noiseTimer);
    this.noiseTimer = null;
    if (this.noiseEl) {
      this.noiseEl.classList.remove('on');
      this.noiseEl.classList.add('idle');
      this.noiseEl.style.opacity = '';
    }
  },

  skipDecode() {
    if (this.state !== 'decoding') return;
    this.fastReveal = true;
    if (this.animeInst) {
      try {
        const tl = this._decodeTimeline ? this._decodeTimeline() : this.animeInst;
        tl.seek(tl.duration);
        tl.pause();
      } catch (e) {}
    }
    if (this.state === 'decoding') this.reveal();
  },

  stopDecode() {
    if (this.animeInst) { try { this.animeInst.pause(); } catch (e) {} }
    this.animeInst = null;
    this._decodeTimeline = null;
    this.stopNoise();
    if (this.cctx && this.cssW) this.cctx.clearRect(0, 0, this.cssW, this.cssH);
    if (this.floatLayerEl) this.floatLayerEl.innerHTML = '';
    if (this.canvas) this.canvas.classList.remove('on');
    if (this.noiseEl) this.noiseEl.classList.remove('on');
    this.decode = null;
  },

  reveal() {
    if (this.state !== 'decoding') return;
    this.animeInst = null;
    this.stopNoise();
    this.canvas.classList.remove('on');
    this.noiseEl.classList.remove('on');
    this.stageEl.classList.add('has-result');
    this.state = 'revealed';
    // 桌面版大屏层复用本舞台时用它切换提示文案；主界面不设置，保持 undefined
    if (typeof this.onReveal === 'function') { try { this.onReveal(); } catch (e) { console.warn(e); } }

    const targets = (this.targets && this.targets.length) ? this.targets : [this.target];
    const multi = targets.length > 1;

    if (multi) {
      // 多人：每位同学一张独立卡牌（白瓷牌面 + 学号 + 命运签），按人数排成网格；
      // 翻牌按抽中顺序逐个落位（--i 由 CSS 换算成延迟，间隔与下面 REVEAL_STEP 一致），跳过解码则直接全部落位
      const fast = this.fastReveal;
      this.fastReveal = false;
      this.cardEl.classList.remove('on', 'flow', 'no-sign', 'multi');
      this.cardEl.removeAttribute('data-count');
      this.nameEl.textContent = '';
      this.subEl.textContent = '';
      this.gridEl.dataset.count = String(targets.length);
      this.gridEl.innerHTML = targets.map((t, i) => {
        const st = this.ctx.getStudent(t.studentId);
        const { main, sub } = this.displayInfo(st);
        const len = Array.from(main).length;
        const hasSign = !!(this.roundSettings.showSign && t.sign);
        return `<div class="result-card mini flow${hasSign ? '' : ' no-sign'}" style="--i:${i}" data-len="${len}">
          <div class="card-arc"></div>
          <div class="card-inner">
            <div class="card-top"><div class="card-eyebrow">${UI_ICONS.spark}<span>天选之子</span></div></div>
            <div class="mini-core">
              <div class="mini-name">${escapeHtml(main)}</div>
              ${sub ? `<div class="mini-sub">№ ${escapeHtml(String(sub).padStart(3, '0'))}</div>` : ''}
            </div>
            ${hasSign ? `<div class="mini-sign">${escapeHtml(t.sign)}</div>` : ''}
          </div>
        </div>`;
      }).join('');
      this.decodeStageEl.classList.add('grid-result');
      this.gridEl.classList.remove('on');
      this.gridEl.classList.toggle('instant', fast);
      void this.gridEl.offsetWidth;
      this.gridEl.classList.add('on');
      this.hudStateEl.textContent = this.readyHudText();
      // 等最后一张卡牌翻完再露出结果按钮（延迟与 CSS 的逐个翻牌节奏一致）
      const revealMs = (targets.length - 1) * 680 + 900 + 160;
      if (fast) this.resultPanelEl.classList.add('show');
      else {
        const delay = this.motion === 'off' ? 170 : this.motion === 'reduced' ? 420 : revealMs;
        this.schedule(() => this.resultPanelEl.classList.add('show'), delay);
      }
      this.commitDraw();
      this.renderStatus();
      return;
    }

    this.cardEl.classList.remove('multi');
    this.cardEl.removeAttribute('data-count');
    this.clearGrid();
    this.eyebrowTextEl.textContent = '本轮天选之子';
    const s = this.ctx.getStudent(targets[0].studentId);
    const { main, sub } = this.displayInfo(s);
    this.nameEl.textContent = main;
    this.subEl.textContent = sub ? '№ ' + String(sub).padStart(3, '0') : '';
    const len = Array.from(main).length;

    // 完整揭晓：横版卡牌翻入，一束暖白流光沿边框持续循环
    this.cardEl.dataset.len = String(len);
    this.cardEl.classList.toggle('no-sign', !(this.roundSettings.showSign && targets[0].sign));
    // 大屏跟着放大：以字数基准宽度和视口占比取大者，兼顾超宽屏不溢出
    const baseW = len * 132 + 190;
    const fluidW = Math.round((len * 9 + 12) * 10) / 10; // vw 系数，3 字约 39vw
    this.cardEl.style.width = `clamp(360px, max(${baseW}px, ${fluidW}vw), 92vw)`;
    this.cardEl.classList.remove('on', 'flow');
    void this.cardEl.offsetWidth;
    this.cardEl.classList.add('on', 'flow');

    // 字号交给卡牌上的 data-len 与 CSS 变量，矮屏可整体压小而不必改 JS
    this.cardEl.style.removeProperty('--name-fs');
    this.coreEl.classList.add('show');
    this.nameEl.classList.remove('ignite');
    void this.nameEl.offsetWidth;
    if (this.motion !== 'off') this.nameEl.classList.add('ignite');
    // v4 起 anime 是命名空间对象（anime.animate），不再是可直接调用的函数
    if (this.motion !== 'off' && typeof anime === 'object' && typeof anime.animate === 'function') {
      anime.animate(this.coreEl, { opacity: [0, 1], translateY: [16, 0], duration: 520, ease: 'outQuad' });
    } else {
      this.coreEl.style.opacity = '1';
    }

    this.hudStateEl.textContent = this.readyHudText();
    if (this.roundSettings.showSign && targets[0].sign) {
      const rarity = targets[0].rarity === 'legend' ? ' · 传说' : targets[0].rarity === 'rare' ? ' · 稀有' : '';
      this.signEl.innerHTML = `<span class="sign-heading">命运签${rarity}</span><span class="sign-text">${escapeHtml(targets[0].sign)}</span>`;
      this.signEl.className = 'sign-strip show';
    }
    // 等底部胶囊先淡出，再露出结果面板，避免两组按钮叠在一起
    this.schedule(() => this.resultPanelEl.classList.add('show'), 170);
    this.commitDraw();
    this.renderStatus();
  },

  commitDraw() {
    const targets = (this.targets && this.targets.length) ? this.targets : [this.target];
    const batchId = targets.length > 1 ? uid() : null;
    const now = Date.now();
    targets.forEach((t, i) => {
      const s = this.ctx.getStudent(t.studentId);
      const { main, sub, no } = this.displayInfo(s);
      const rec = {
        id: uid(), time: now + i, studentId: s.id,
        nameSnapshot: sub ? `${main}（${sub}）` : main,
        noSnapshot: no || undefined,
        rarity: t.rarity, sign: t.sign,
        result: 'drawn', mode: t.mode,
        inDrawn: t.inDrawn !== false,
      };
      if (batchId) rec.batchId = batchId;
      t.record = rec;
      if (rec.inDrawn) this.drawn.push(s.id);
      this.undoStack.push(rec);
      if (this.undoStack.length > 20) this.undoStack.shift();
      this.recent.unshift(rec);
      if (this.recent.length > 100) this.recent.pop();
    });
    this.persist();
  },

  /* ---------- 揭晓后操作 ---------- */
  clearGrid() {
    if (!this.gridEl) return;
    this.gridEl.classList.remove('on', 'instant');
    this.gridEl.innerHTML = '';
    this.gridEl.removeAttribute('data-count');
    if (this.decodeStageEl) this.decodeStageEl.classList.remove('grid-result');
  },

  hideResult() {
    this.stopDecode();
    this.fastReveal = false;
    // 清掉还没触发的延时（如多人翻牌结束后才露出按钮的定时器），避免旧定时器污染下一次结果
    this.timers.forEach(clearTimeout); this.timers = [];
    this.coreEl.classList.remove('show');
    this.coreEl.style.opacity = '';
    this.nameEl.textContent = '';
    this.nameEl.classList.remove('ignite');
    this.subEl.textContent = '';
    this.clearGrid();
    this.eyebrowTextEl.textContent = '本轮天选之子';
    this.cardEl.classList.remove('on', 'flow', 'multi');
    this.cardEl.removeAttribute('data-count');
    this.resultPanelEl.classList.remove('show');
    this.signEl.className = 'sign-strip';
    this.signEl.innerHTML = '';
    this.actionsEl.classList.remove('show');
    this.hudStateEl.textContent = '盲盒待拆';
    this.hintEl.classList.remove('hidden');
    this.stageEl.classList.remove('has-result');
    this.targets = [];
    this.renderStatus();
  },

  collect() {
    if (!['revealed', 'decoding'].includes(this.state)) return;
    this.hideResult();
    this.state = 'idle';
    this.renderStatus();
  },

  drawAgain() {
    if (this.state !== 'revealed') return;
    this.hideResult();
    this.state = 'idle';
    this.renderStatus();
    this.schedule(() => this.autoDraw(), this.motion === 'off' ? 60 : 220);
  },

  undo() {
    if (!this.undoStack.length) { toast('还没抽人，没什么可撤的'); return; }
    this.stopDecode();
    this.timers.forEach(clearTimeout); this.timers = [];
    this.hideResult();
    this.state = 'idle';
    const first = this.undoStack.pop();
    if (!first) return;
    // 多人一次抽取的整批记录一起撤回（同 batchId）
    const recs = [first];
    if (first.batchId) {
      while (this.undoStack.length && this.undoStack[this.undoStack.length - 1].batchId === first.batchId) {
        recs.push(this.undoStack.pop());
      }
    }
    recs.forEach(rec => {
      if (rec.inDrawn !== false) {
        const idx = this.drawn.indexOf(rec.studentId);
        if (idx >= 0) this.drawn.splice(idx, 1);
      }
      const hist = this.recent.find(r => r.id === rec.id);
      if (hist) hist.result = 'undone';
    });
    this.persist(); this.renderStatus();
    if (recs.length > 1) {
      const names = recs.slice().reverse().map(r => r.nameSnapshot).join('、');
      toast(`已撤回 ${recs.length} 位：${names}（当没抽过）`);
    } else {
      toast(`已撤回：${first.nameSnapshot}（当没抽过）`);
    }
  },

  reshuffleDialog() {
    confirmDialog('重置本轮', '所有同学重新进入候选池，本轮点名进度与撤销记录将清空。确定吗？', () => this.reshuffle(), { yesLabel: '重置本轮' });
  },
  reshuffle() {
    this.stopDecode();
    this.timers.forEach(clearTimeout); this.timers = [];
    this.hideResult();
    this.drawn = []; this.undoStack = [];
    this.roundSettings.roundId = uid();
    this.state = 'idle';
    this.rebuildPool();
    this.persist(); this.renderStatus();
    toast('本轮已重置，全班重新进入奖池');
  },

  /* ---------- 抽屉 ---------- */
  openManualRoster() {
    const box = el('div');
    if (this.isMulti()) box.appendChild(el('div', { class: 'field-hint', text: '手动指定一次只抽 1 人。', style: 'margin-bottom:10px' }));
    const pool = this.poolAvailable();
    if (!pool.length) box.appendChild(el('div', { class: 'table-empty', text: '这轮抽完啦，先重置本轮再开抽' }));
    else {
      const list = el('div', { class: 'manual-list' });
      pool.forEach(s => {
        const { main, sub } = this.displayInfo(s);
        const item = el('button', { class: 'manual-item' });
        item.appendChild(el('span', { class: 'mi-name', text: main }));
        if (sub) item.appendChild(el('span', { class: 'mi-sub', text: sub }));
        item.addEventListener('click', () => { closeDrawer(); this.manualDraw(s.id); });
        list.appendChild(item);
      });
      box.appendChild(list);
    }
    openDrawer('手动指定', box);
  },

  openToolSettings() {
    const box = el('div');
    const mkSeg = (label, value, options, onChange) => {
      const f = el('div', { class: 'field' });
      f.appendChild(el('div', { class: 'field-label', text: label }));
      const seg = el('div', { class: 'seg' });
      options.forEach(([v, text]) => {
        const b = el('button', { text, class: value() === v ? 'on' : '' });
        b.addEventListener('click', () => {
          $$('button', seg).forEach(x => x.classList.remove('on'));
          b.classList.add('on'); onChange(v);
        });
        seg.appendChild(b);
      });
      f.appendChild(seg);
      box.appendChild(f);
    };
    mkSeg('本轮不重复', () => this.roundSettings.noRepeat, [[true, '开'], [false, '关']], v => {
      this.roundSettings.noRepeat = v; this.persist(); this.renderStatus();
    });
    mkSeg('显示命运签', () => this.roundSettings.showSign, [[true, '开'], [false, '关']], v => {
      this.roundSettings.showSign = v; this.persist();
    });
    box.appendChild(el('div', { class: 'divider' }));
    const round = el('div', { class: 'field' });
    round.appendChild(el('div', { class: 'field-label', text: '本轮进度' }));
    round.appendChild(el('div', { class: 'field-hint', text: `已抽 ${this.drawn.length} 人。超过 2 小时未点名将自动开启新一轮，点名记录会保留。` }));
    round.appendChild(el('button', { class: 'btn', text: '重置本轮', style: 'margin-top:10px', onclick: () => { closeDrawer(); this.reshuffleDialog(); } }));
    box.appendChild(round);
    box.appendChild(el('div', { class: 'divider' }));
    box.appendChild(el('button', { class: 'btn', text: '手动指定', onclick: () => this.openManualRoster() }));
    box.appendChild(el('div', { class: 'field-hint', text: '主题、动画、显示学号、命运签内容与备份，在顶栏「设置」里。', style: 'margin-top:12px' }));
    openDrawer('本轮设置', box);
  },

  openRecords() {
    const box = el('div');
    if (!this.recent.length) box.appendChild(el('div', { class: 'table-empty', text: '还没开过奖，记录是空的' }));
    else {
      const list = el('div', { class: 'record-list' });
      this.recent.forEach(r => {
        const item = el('div', { class: 'record-item' });
        item.appendChild(el('div', { class: `ri-rarity rarity-${r.rarity}` }));
        const main = el('div', { class: 'ri-main' });
        main.appendChild(el('div', { class: 'ri-name', text: r.nameSnapshot }));
        main.appendChild(el('div', { class: 'ri-meta', text: `${fmtTime(r.time)} · ${r.mode === 'auto' ? '自动' : '手动'} · ${r.sign || ''}` }));
        item.appendChild(main);
        item.appendChild(el('span', { class: 'badge ' + (r.result === 'undone' ? 'mute' : 'ok'), text: r.result === 'undone' ? '已撤销' : '已抽' }));
        item.appendChild(el('button', {
          class: 'ri-del', type: 'button', title: '删除这条记录', 'aria-label': `删除 ${r.nameSnapshot} 的记录`,
          html: UI_ICONS.trash, onclick: () => this.deleteRecord(r.id),
        }));
        list.appendChild(item);
      });
      box.appendChild(list);
      box.appendChild(el('button', { class: 'btn sm', text: '导出点名记录', style: 'margin-top:14px', onclick: () => {
        const rarityLabel = { common: '普通', rare: '稀有', legend: '传说' };
        const resultLabel = { drawn: '已抽', undone: '已撤销' };
        const modeLabel = { auto: '自动', manual: '手动' };
        const rows = [['时间', '姓名', '学号', '签的类型', '命运签', '状态', '方式']];
        this.recent.forEach(r => rows.push([
          new Date(r.time).toLocaleString(), r.nameSnapshot, r.noSnapshot || '',
          rarityLabel[r.rarity] || r.rarity || '', r.sign || '',
          resultLabel[r.result] || r.result || '', modeLabel[r.mode] || r.mode || '',
        ]));
        downloadFile('点名记录.csv', toCSV(rows), 'text/csv;charset=utf-8');
      } }));
    }
    openDrawer('点名记录', box);
  },

  /* 删除单条点名记录（可撤销）：本轮还在撤销栈里的记录，删掉等于撤回这次抽取，
   * 同学重新回到奖池，也不会再被 Ctrl+Z 撤回；历史记录只从列表移除 */
  deleteRecord(id) {
    const idx = this.recent.findIndex(r => r.id === id);
    if (idx < 0) return;
    const rec = this.recent[idx];
    const undoIdx = this.undoStack.findIndex(x => x.id === id);
    const inRound = undoIdx >= 0;
    const roundId = this.roundSettings.roundId;
    const drawnIdx = (inRound && rec.result !== 'undone' && rec.inDrawn !== false) ? this.drawn.lastIndexOf(rec.studentId) : -1;
    this.recent.splice(idx, 1);
    if (inRound) {
      this.undoStack.splice(undoIdx, 1);
      if (drawnIdx >= 0) this.drawn.splice(drawnIdx, 1);
    }
    this.persist();
    this.renderStatus();
    this.refreshRecordsDrawer();
    toast(`已删除「${rec.nameSnapshot}」的记录`, 3400, {
      label: '撤销',
      onClick: () => {
        if (this.recent.some(r => r.id === rec.id)) return;
        this.recent.splice(Math.min(idx, this.recent.length), 0, rec);
        // 撤销期间如果已经重置过本轮（roundId 变了），只把记录放回列表，不再动新回合的进度
        const sameRound = inRound && this.roundSettings.roundId === roundId;
        if (sameRound && !this.undoStack.some(x => x.id === rec.id)) {
          this.undoStack.splice(Math.min(undoIdx, this.undoStack.length), 0, rec);
        }
        if (sameRound && drawnIdx >= 0) this.drawn.splice(Math.min(drawnIdx, this.drawn.length), 0, rec.studentId);
        this.persist();
        this.renderStatus();
        this.refreshRecordsDrawer();
        toast('记录恢复了');
      },
    });
  },

  /* 点名记录抽屉开着时，删除 / 恢复后原地刷新列表 */
  refreshRecordsDrawer() {
    const drawer = $('#drawer');
    const title = $('#drawer-title');
    if (drawer && drawer.classList.contains('open') && title && title.textContent === '点名记录') this.openRecords();
  },

  /* ---------- 键盘 ---------- */
  onSpace() {
    if (this.state === 'idle') this.autoDraw();
    else if (this.state === 'decoding') this.skipDecode();
    else if (this.state === 'revealed') this.collect();
  },
  onEnter() {
    if (this.state === 'idle') this.autoDraw();
    else if (this.state === 'decoding') this.skipDecode();
    else if (this.state === 'revealed') this.drawAgain();
  },
  handleEsc() {
    if (['decoding', 'revealed'].includes(this.state)) {
      this.timers.forEach(clearTimeout); this.timers = [];
      this.hideResult();
      this.state = 'idle';
      this.renderStatus();
      return true;
    }
    return false;
  },
};

window.FateDraw = FateDraw;
window.openSettingsDrawer = openSettingsDrawer;
window.openBackupDrawer = openBackupDrawer;
