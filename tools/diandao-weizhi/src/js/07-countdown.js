/* ============ 倒计时：能量光环 · 课堂场景 · 禅定沉浸 ============ */

const SCENES = [
  { id: 'think', label: '自主思考', seconds: 90, hint: '建议 1~2 分钟' },
  { id: 'pair', label: '同桌交流', seconds: 150, hint: '建议 2~3 分钟' },
  { id: 'group', label: '小组协作', seconds: 240, hint: '建议 3~5 分钟' },
  { id: 'speech', label: '限时演讲 / 答题', seconds: 60, hint: '建议 1 分钟' },
];
const PRESETS = [60, 120, 180, 300, 600];

const Countdown = {
  state: 'idle', // idle | running | paused | done
  total: 120,
  remain: 120,
  endsAt: 0,
  scene: 'think',
  taskLabel: '', // 由主控台任务计时带入；有值时顶部标签显示任务名
  raf: 0,
  timer: null,
  idleTimer: null,
  zen: false,
  ctx: null,
  root: null,

  mount(root, ctx) {
    this.root = root; this.ctx = ctx;
    const stage = el('div', { class: 'cd-stage' });

    // 场景标签（顶部居中）
    const sceneWrap = el('div', { class: 'cd-scene-wrap cd-fade' });
    this.sceneBtn = el('button', { class: 'cd-scene', 'aria-expanded': 'false',
      html: `${UI_ICONS.clock}<span class="cd-scene-label">自主思考</span><span class="cd-caret">${UI_ICONS.chevronDown}</span>` });
    this.sceneMenu = el('div', { class: 'cd-scene-menu' });
    SCENES.forEach(sc => {
      this.sceneMenu.appendChild(el('div', {
        class: 'cd-scene-item' + (sc.id === this.scene ? ' on' : ''),
        html: `<span>${sc.label}</span><small>${sc.hint}</small>`,
        onclick: () => this.chooseScene(sc.id),
      }));
    });
    this.sceneBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = sceneWrap.classList.contains('open');
      sceneWrap.classList.toggle('open', !open);
      this.sceneBtn.setAttribute('aria-expanded', String(!open));
    });
    if (!this._menuBound) {
      document.addEventListener('click', (e) => {
        if (!e.target.closest('.cd-scene-wrap')) {
          const w = document.querySelector('.cd-scene-wrap.open');
          if (w) { w.classList.remove('open'); w.querySelector('.cd-scene')?.setAttribute('aria-expanded', 'false'); }
        }
        if (!e.target.closest('.cd-custom-wrap')) this.closeCustom();
      });
      this._menuBound = true;
    }
    sceneWrap.appendChild(this.sceneBtn); sceneWrap.appendChild(this.sceneMenu);
    stage.appendChild(sceneWrap);

    // 能量光环 + 巨型时间
    const core = el('div', { class: 'cd-core' });
    const ring = el('div', { class: 'cd-ring' });
    ring.innerHTML = `
      <svg class="cd-ring-svg" viewBox="0 0 240 240" aria-hidden="true">
        <circle class="cd-track" cx="120" cy="120" r="108" />
        <circle class="cd-arc" cx="120" cy="120" r="108" />
        <g class="cd-head-group">
          <circle class="cd-head-halo" cx="0" cy="0" r="13" />
          <circle class="cd-head" cx="0" cy="0" r="6" />
        </g>
      </svg>
      <div class="cd-ring-glow"></div>`;
    this.arcEl = ring.querySelector('.cd-arc');
    this.headGroupEl = ring.querySelector('.cd-head-group');
    this.headEl = ring.querySelector('.cd-head');
    this.ringEl = ring;
    core.appendChild(ring);
    this.timeEl = el('div', { class: 'cd-time', text: '02:00' });
    core.appendChild(this.timeEl);
    this.waveEl = el('div', { class: 'cd-wave' });
    core.appendChild(this.waveEl);
    stage.appendChild(core);

    // 控制区：预设 + 自定义 + 续时 + 主按钮
    const controls = el('div', { class: 'cd-controls cd-fade' });
    const presets = el('div', { class: 'cd-presets' });
    PRESETS.forEach(sec => {
      presets.appendChild(el('button', {
        class: 'cd-pill' + (sec === 120 ? ' on' : ''),
        text: sec < 60 ? `${sec}秒` : `${sec / 60}分钟`,
        'data-sec': String(sec),
        onclick: () => this.setDuration(sec, false, 'preset'),
      }));
    });

    // 自定义时长：展开面板，分/秒可键盘输入也可点击步进
    const customWrap = el('div', { class: 'cd-custom-wrap' });
    this.customWrapEl = customWrap;
    this.customBtn = el('button', {
      class: 'cd-pill cd-custom',
      html: `自定义 <span class="cd-caret">${UI_ICONS.chevronDown}</span>`,
      'aria-expanded': 'false',
      onclick: (e) => {
        e.stopPropagation();
        const open = !customWrap.classList.contains('open');
        customWrap.classList.toggle('open', open);
        this.customBtn.setAttribute('aria-expanded', String(open));
        if (open) {
          // 矮屏时下方空间不足，翻到按钮上方展开，避免面板底部被视口裁掉
          const rect = this.customBtn.getBoundingClientRect();
          const needFlip = window.innerHeight - rect.bottom < customPanel.offsetHeight + 16;
          customWrap.classList.toggle('flip', needFlip);
          // 水平方向夹进视口：靠右时向左收，靠左时向右收，避免面板溢出屏幕
          const wrapRect = customWrap.getBoundingClientRect();
          const pw = customPanel.offsetWidth;
          const pad = 12;
          const minLeft = pad - wrapRect.left;
          const maxLeft = window.innerWidth - pad - pw - wrapRect.left;
          const left = Math.min(0, Math.max(maxLeft, minLeft));
          customPanel.style.left = `${Math.round(left)}px`;
          this.syncCustomInputs();
        }
      },
    });
    const customPanel = el('div', { class: 'cd-custom-panel' });
    customPanel.appendChild(el('div', { class: 'cd-custom-title', text: '自定义时长' }));
    const fields = el('div', { class: 'cd-custom-fields' });
    const makeField = (label, unit, max) => {
      const field = el('div', { class: 'cd-field' });
      field.appendChild(el('span', { text: label }));
      field.appendChild(el('button', { class: 'cd-step', text: '−', title: `减 1 ${label}`, onclick: () => this.stepCustom(unit, -1) }));
      const input = el('input', {
        class: `cd-input cd-${unit === 'm' ? 'min' : 'sec'}`, type: 'number', min: '0', max: String(max),
        inputmode: 'numeric', value: unit === 'm' ? '3' : '0',
      });
      field.appendChild(input);
      field.appendChild(el('button', { class: 'cd-step', text: '+', title: `加 1 ${label}`, onclick: () => this.stepCustom(unit, 1) }));
      if (unit === 'm') this.customMinEl = input; else this.customSecEl = input;
      return field;
    };
    fields.appendChild(makeField('分', 'm', 180));
    fields.appendChild(makeField('秒', 's', 59));
    customPanel.appendChild(fields);
    customPanel.appendChild(el('button', { class: 'cd-custom-apply', text: '应用到计时', onclick: () => this.applyCustom() }));
    customPanel.addEventListener('click', (e) => e.stopPropagation());
    customPanel.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.applyCustom(); }
    });
    customWrap.appendChild(this.customBtn);
    customWrap.appendChild(customPanel);
    presets.appendChild(customWrap);
    controls.appendChild(presets);

    const actions = el('div', { class: 'cd-actions' });
    this.plusBtn = el('button', { class: 'cd-plus', html: '<b>+1</b><span>分钟</span>', title: '续命 1 分钟', onclick: () => this.addTime(60) });
    this.mainBtn = el('button', { class: 'cd-main', text: '开始计时', onclick: () => this.toggle() });
    this.resetBtn = el('button', { class: 'cd-reset', text: '重置', onclick: () => this.reset() });
    actions.appendChild(this.plusBtn); actions.appendChild(this.mainBtn); actions.appendChild(this.resetBtn);
    controls.appendChild(actions);
    stage.appendChild(controls);

    root.appendChild(stage);
    this.stageEl = stage;
    this.bindActivity();
    // 刷新/离开再回来时恢复上次状态；没有记录才用默认场景
    if (!this.restore()) this.chooseScene('think', true);
    this.render();
  },

  unmount() {
    this.stop();
    clearTimeout(this.idleTimer); this.idleTimer = null;
    if (this._onActivity && this.stageEl) {
      this.stageEl.ownerDocument.removeEventListener('mousemove', this._onActivity);
    }
    this._onActivity = null;
    if (this.root) this.root.innerHTML = '';
    this.root = null; this.ctx = null;
  },

  /* ---------- 刷新恢复：倒计时不因刷新而复位 ---------- */
  /* 用固定 key 存全局状态：倒计时不需要班级，换班级也不该丢 */
  persist() {
    try {
      Store.setToolState('countdown', '__global__', {
        scene: this.scene,
        taskLabel: this.taskLabel,
        total: this.total,
        remain: this.remain,
        endsAt: this.endsAt,
        state: this.state,
        customSec: this.customSec,
        savedAt: Date.now(),
      });
    } catch (e) { console.warn('倒计时状态保存失败', e); }
  },

  restore() {
    try {
      const s = Store.getToolState('countdown', '__global__');
      if (!s || typeof s.total !== 'number' || s.total <= 0) return false;
      this.scene = SCENES.some(x => x.id === s.scene) ? s.scene : 'think';
      this.taskLabel = typeof s.taskLabel === 'string' ? s.taskLabel : '';
      this.total = s.total;
      this.remain = typeof s.remain === 'number' ? s.remain : s.total;
      this.endsAt = s.endsAt || 0;
      this.customSec = s.customSec;
      const savedState = ['idle', 'running', 'paused', 'done'].includes(s.state) ? s.state : 'idle';
      this.syncSceneUI();
      this.syncDurationUI();

      if (savedState === 'running') {
        // 用绝对结束时间续算：刷新期间经过的时间照样扣除
        this.remain = this.endsAt ? Math.max(0, (this.endsAt - Date.now()) / 1000) : this.remain;
        if (this.remain <= 0) { this.finish(true); return true; }
        this.state = 'running';
        this.mainBtn.textContent = '暂停';
        this.stageEl.classList.remove('done');
        this.headGroupEl.style.opacity = '';
        this.wake();
        this.tick();
        this.timer = setInterval(() => this.tick(), 200);
      } else if (savedState === 'paused') {
        this.state = 'paused'; this.mainBtn.textContent = '继续';
        this.stageEl.classList.remove('done');
      } else if (savedState === 'done') {
        this.state = 'done'; this.remain = 0;
        this.finish(true); // 静默恢复结束态，不重复响铃
        return true;
      } else {
        this.state = 'idle'; this.mainBtn.textContent = '开始计时';
        this.stageEl.classList.remove('done');
      }
      this.render();
      return true;
    } catch (e) { console.warn('倒计时状态恢复失败', e); return false; }
  },

  /* 悬浮条等其他窗口改动了计时状态后，主窗口重新读取并续算（绝对结束时间） */
  syncFromStorage() {
    if (!this.stageEl) return;
    let s = null;
    try { s = Store.getToolState('countdown', '__global__'); } catch (e) { return; }
    if (!s || typeof s.total !== 'number' || s.total <= 0) return;
    this.stop();
    this.scene = SCENES.some(x => x.id === s.scene) ? s.scene : 'think';
    this.taskLabel = typeof s.taskLabel === 'string' ? s.taskLabel : '';
    this.total = s.total;
    this.remain = typeof s.remain === 'number' ? s.remain : s.total;
    this.endsAt = s.endsAt || 0;
    this.customSec = s.customSec;
    const savedState = ['idle', 'running', 'paused', 'done'].includes(s.state) ? s.state : 'idle';
    this.syncSceneUI();
    this.syncDurationUI();
    this.stageEl.classList.remove('done', 'urgent', 'zen');
    this.zen = false;
    if (savedState === 'running') {
      this.remain = this.endsAt ? Math.max(0, (this.endsAt - Date.now()) / 1000) : this.remain;
      if (this.remain <= 0) { this.finish(true); return; }
      this.state = 'running';
      this.mainBtn.textContent = '暂停';
      this.headGroupEl.style.opacity = '';
      this.timer = setInterval(() => this.tick(), 200);
      this.tick();
    } else if (savedState === 'paused') {
      this.state = 'paused'; this.mainBtn.textContent = '继续'; this.render();
    } else if (savedState === 'done') {
      this.state = 'done'; this.remain = 0; this.finish(true);
    } else {
      this.state = 'idle'; this.mainBtn.textContent = '开始计时'; this.render();
    }
  },

  syncSceneUI() {
    const sc = SCENES.find(x => x.id === this.scene) || SCENES[0];
    // 任务计时来自主控台任务，和场景标签同一层级：沿用同一颗按钮，只换文案与配色
    this.sceneBtn.querySelector('.cd-scene-label').textContent = this.taskLabel || sc.label;
    this.sceneBtn.classList.toggle('task', !!this.taskLabel);
    this.sceneBtn.title = this.taskLabel ? `任务计时：${this.taskLabel}` : '选择课堂场景';
    this.sceneMenu.querySelectorAll('.cd-scene-item').forEach((x, i) => x.classList.toggle('on', SCENES[i].id === sc.id));
  },

  syncDurationUI() {
    this.stageEl.querySelectorAll('.cd-pill[data-sec]').forEach(p => p.classList.toggle('on', +p.dataset.sec === this.total));
    const known = PRESETS.includes(this.total) || SCENES.some(s => s.seconds === this.total);
    this.customBtn?.classList.toggle('on', !known);
  },

  bindActivity() {
    // 禅定模式：开始后 3 秒无鼠标移动则淡出控制，鼠标一动立刻浮现
    this._onActivity = () => this.wake();
    document.addEventListener('mousemove', this._onActivity);
  },

  wake() {
    clearTimeout(this.idleTimer);
    if (this.zen) { this.stageEl.classList.remove('zen'); this.zen = false; }
    if (this.state === 'running') {
      this.idleTimer = setTimeout(() => {
        if (this.state === 'running') { this.stageEl.classList.add('zen'); this.zen = true; }
      }, 3000);
    }
  },

  /* ---------- 场景 / 时长 ---------- */
  chooseScene(id, silent = false) {
    const sc = SCENES.find(x => x.id === id); if (!sc) return;
    this.scene = id;
    // 手动改场景 = 退出任务计时标签，回到普通场景标签
    if (!silent) this.taskLabel = '';
    this.syncSceneUI();
    document.querySelector('.cd-scene-wrap')?.classList.remove('open');
    this.sceneBtn.setAttribute('aria-expanded', 'false');
    if (!silent) this.setDuration(sc.seconds);
    else this.setDuration(sc.seconds, true);
  },

  setDuration(sec, silent = false, source = '') {
    // 手动切换预设 / 自定义时长时退出任务标签，避免标签与时长不符
    if (source === 'preset' || source === 'custom') {
      this.taskLabel = '';
      this.syncSceneUI();
    }
    if (this.state === 'running') this.stop();
    this.total = sec; this.remain = sec; this.state = 'idle';
    // 手动输入的时长一律高亮「自定义」；只有走预设/场景入口才按已知值判断
    const known = source !== 'custom' && (PRESETS.includes(sec) || SCENES.some(s => s.seconds === sec));
    if (!known) this.customSec = sec;
    this.syncDurationUI();
    this.render();
    if (!silent) this.mainBtn.textContent = '开始计时';
    this.persist();
  },

  /* ---------- 自定义时长 ---------- */
  closeCustom() {
    this.customWrapEl?.classList.remove('open');
    this.customBtn?.setAttribute('aria-expanded', 'false');
  },

  syncCustomInputs() {
    const sec = this.customSec || 180;
    this.customMinEl.value = String(Math.floor(sec / 60));
    this.customSecEl.value = String(sec % 60);
  },

  stepCustom(unit, delta) {
    const input = unit === 'm' ? this.customMinEl : this.customSecEl;
    let v = parseInt(input.value, 10);
    if (!Number.isFinite(v)) v = 0;
    const max = unit === 'm' ? 180 : 59;
    input.value = String(Math.max(0, Math.min(max, v + delta)));
  },

  applyCustom() {
    let m = parseInt(this.customMinEl.value, 10);
    let s = parseInt(this.customSecEl.value, 10);
    if (!Number.isFinite(m)) m = 0;
    if (!Number.isFinite(s)) s = 0;
    m = Math.max(0, Math.min(180, m));
    s = Math.max(0, Math.min(59, s));
    const sec = m * 60 + s;
    if (sec < 1) { this.ctx?.toast?.('至少给 1 秒吧'); return; }
    this.customSec = sec;
    this.setDuration(sec, false, 'custom');
    this.closeCustom();
    this.ctx?.toast?.(`已设为 ${m} 分${s ? ` ${s} 秒` : ''}`);
  },

  addTime(sec) {
    if (this.state === 'done') { this.setDuration(this.total + sec); return; }
    this.total += sec; this.remain += sec;
    // 运行中倒计时按绝对结束时间续算：必须把新增时长同步进 endsAt，
    // 否则下一次 tick 会用旧 endsAt 覆盖 remain，圆环立刻缩回去、时间也不认这 1 分钟
    if (this.state === 'running') this.endsAt += sec * 1000;
    if (this.state === 'idle') this.start();
    this.syncDurationUI();
    this.render();
    this.persist();
    this.ctx?.toast?.(`已续命 ${sec / 60} 分钟`);
  },

  /* ---------- 计时 ---------- */
  toggle() { this.state === 'running' ? this.pause() : this.start(); },

  start() {
    if (this.state === 'done') { this.reset(); }
    this.state = 'running';
    this.endsAt = Date.now() + this.remain * 1000;
    this.mainBtn.textContent = '暂停';
    this.stageEl.classList.remove('done');
    this.headGroupEl.style.opacity = '';
    this.wake();
    this.tick();
    this.timer = setInterval(() => this.tick(), 200);
    this.persist();
  },

  pause() {
    this.remain = Math.max(0, Math.round((this.endsAt - Date.now()) / 1000));
    this.stop(); this.state = 'paused';
    this.mainBtn.textContent = '继续';
    this.render();
    this.persist();
  },

  stop() { clearInterval(this.timer); this.timer = null; cancelAnimationFrame(this.raf); this.raf = 0; },

  reset() {
    this.stop(); this.state = 'idle'; this.remain = this.total;
    this.stageEl.classList.remove('done', 'urgent', 'zen');
    this.headGroupEl.style.opacity = '';
    this.zen = false; this.mainBtn.textContent = '开始计时';
    this.render();
    this.persist();
  },

  tick() {
    if (this.state !== 'running') return;
    this.remain = Math.max(0, (this.endsAt - Date.now()) / 1000);
    this.render();
    if (this.remain <= 0) this.finish();
  },

  finish(silent = false) {
    this.stop(); this.state = 'done'; this.remain = 0;
    this.zen = false; this.stageEl.classList.remove('zen');
    this.stageEl.classList.add('done');
    this.mainBtn.textContent = '再战一轮';
    // 光环闭合为一整圈：覆盖 render 的“空弧”，光核收进环内
    this.arcEl.style.strokeDashoffset = '0';
    this.headGroupEl.style.opacity = '0';
    this.timeEl.textContent = '00:00';
    if (!silent) {
      this.playChime();
      this.waveEl.classList.remove('go'); void this.waveEl.offsetWidth; this.waveEl.classList.add('go');
    }
    this.persist();
  },

  /* ---------- 渲染 ---------- */
  render() {
    const r = Math.max(0, this.remain);
    // 显示剩余整秒：最后 0.x 秒仍显示 00:01，避免归零音效响起前就先出现 00:00
    const shown = Math.ceil(r);
    const mm = Math.floor(shown / 60), ss = shown % 60;
    this.timeEl.textContent = `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;

    const ratio = this.total > 0 ? Math.min(1, Math.max(0, r / this.total)) : 0;
    const C = 2 * Math.PI * 108;
    this.arcEl.style.strokeDasharray = `${C}`;
    this.arcEl.style.strokeDashoffset = `${C * (1 - ratio)}`;
    // 光核必须贴在光弧末端。SVG 整体 rotate(-90deg) 后，内部坐标里
    // 圆从 3 点方向（0°）起画，弧末端角度就是 360 * ratio —— 用同一套角度，
    // 不能再叠加 -90°（旧算法让光核偏了 90°，飘在弧外像个无意义的小圈）。
    const angle = 360 * ratio;
    const hx = 120 + 108 * Math.cos(angle * Math.PI / 180);
    const hy = 120 + 108 * Math.sin(angle * Math.PI / 180);
    this.headGroupEl.setAttribute('transform', `translate(${hx.toFixed(2)} ${hy.toFixed(2)})`);
    this.ringEl.style.setProperty('--ratio', String(ratio));

    this.stageEl.classList.toggle('urgent', this.state === 'running' && r <= 10 && r > 0);
  },

  /* ---------- Web Audio：空灵编钟音，零体积离线 ---------- */
  playChime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ac = this._ac || (this._ac = new AC());
      if (ac.state === 'suspended') ac.resume();
      const now = ac.currentTime;
      [880, 1320].forEach((freq, i) => {
        const osc = ac.createOscillator(), gain = ac.createGain();
        osc.type = 'sine'; osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(i ? 0.06 : 0.16, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);
        osc.connect(gain); gain.connect(ac.destination);
        osc.start(now); osc.stop(now + 2.3);
      });
    } catch (e) { /* 音频不可用时静默降级 */ }
  },
};
