/* ============ 大屏展示层：浮在 PPT 全屏之上的结果 / 倒计时 ============
 * 独立透明点击穿透窗口加载 stage.html。内容由悬浮球通过 stage_show（存档 + 事件）下发：
 *   - type: 'draw'      → 抽中姓名（单人超大 / 多人并排）+ 签文 + 本轮剩余，5 秒后自动收起
 *   - type: 'countdown' → 大号倒计时环 + 场景 / 任务名；运行中靠 diandao-stage-tick 更新，
 *                        归零后显示「时间到」，4 秒后自行收起
 * 本页面不写任何本地数据，也不接收鼠标事件。
 */
const STAGE_RING_C = 2 * Math.PI * 45; // 与 stage.css 里 viewBox 100、r=45 的进度环对应
const STAGE_RARITY_LABEL = { common: '普通签', rare: '稀有签', legend: '传说签' };

const Stage = {
  els: {},
  payload: null,
  hideTimer: 0,
  doneTimer: 0,

  init() {
    this.els = {
      root: $('#stage'),
      brandClass: $('#st-class'),
      eyebrow: $('#st-eyebrow'),
      names: $('#st-names'),
      sign: $('#st-sign'),
      meta: $('#st-meta'),
      time: $('#st-time'),
      tlabel: $('#st-tlabel'),
      ringBar: $('#st-ring-bar'),
      closeBtn: $('#st-close'),
    };
    // 大屏层固定用深色玻璃底（stage.css），不跟随应用主题
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.dataset.motion = 'full';
    DesktopBridge.onEvent('diandao-stage', (p) => this.show(p));
    DesktopBridge.onEvent('diandao-stage-tick', (p) => this.tick(p));
    DesktopBridge.stageReady().then((p) => { if (p) this.show(p); }).catch(() => { /* 非桌面环境 */ });
    // 抽人结果可关闭：点关闭按钮、点任意处、或按 Esc
    this.els.closeBtn.addEventListener('click', (e) => { e.stopPropagation(); this.close(); });
    this.els.root.addEventListener('click', () => {
      if (this.els.root.classList.contains('draw-mode') && this.els.root.classList.contains('on')) this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.els.root.classList.contains('on')) this.close();
    });
  },

  /* 立即收起并通知 Rust 隐藏大屏层 */
  close() {
    this.clearTimers();
    const root = this.els.root;
    root.classList.remove('on', 'draw-mode', 'timer-mode', 'urgent', 'done');
    this.payload = null;
    DesktopBridge.stageHide();
  },

  clearTimers() {
    clearTimeout(this.hideTimer);
    clearTimeout(this.doneTimer);
  },

  show(p) {
    if (!p || !p.type) return;
    this.payload = p;
    this.clearTimers();
    if (p.type === 'draw') this.showDraw(p);
    else if (p.type === 'countdown') this.showCountdown(p);
  },

  /* ---------- 抽人结果 ---------- */
  showDraw(p) {
    const e = this.els;
    const root = e.root;
    root.classList.remove('timer-mode', 'urgent', 'done');
    root.classList.add('draw-mode', 'on');
    e.brandClass.textContent = p.classLabel || '';
    e.eyebrow.textContent = p.multi ? '天选之子们已就位' : '本轮天选之子';

    e.names.innerHTML = '';
    const names = Array.isArray(p.names) ? p.names : [];
    names.forEach((name) => {
      const span = document.createElement('span');
      span.className = 'st-name ' + (p.multi ? 'multi' : 'big');
      span.textContent = name;
      e.names.appendChild(span);
    });

    if (p.sign) {
      const label = STAGE_RARITY_LABEL[p.rarity] || '签';
      e.sign.dataset.rarity = p.rarity || 'common';
      e.sign.textContent = `${label} · ${p.sign}`;
    } else {
      e.sign.removeAttribute('data-rarity');
      e.sign.textContent = '';
    }

    if (p.noRepeat === false) {
      e.meta.textContent = p.multi ? `本次抽中 ${names.length} 人` : '';
    } else {
      e.meta.textContent = `本轮剩余 ${p.remaining} / ${p.total} 人`;
    }

    this.hideTimer = setTimeout(() => this.close(), 5200);
  },

  /* ---------- 大号倒计时 ---------- */
  showCountdown(p) {
    const e = this.els;
    const root = e.root;
    root.classList.remove('draw-mode', 'done');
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
