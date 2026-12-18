/* ============ 随机分组：公平洗牌 · 两种分法 · 卡片结果 ============ */

const GROUP_MODES = [
  { id: 'count', label: '按组数' },
  { id: 'size', label: '按人数' },
];

const GroupTool = {
  mode: 'count',
  value: 4,
  groups: [],
  leaders: [],
  lastPairs: null,
  ctx: null,
  root: null,
  quickStart: 0, // 主控台快捷入口：进入工具后直接按指定组数生成

  mount(root, ctx) {
    this.root = root; this.ctx = ctx;
    const quick = GroupTool.quickStart;
    GroupTool.quickStart = 0;
    const saved = Store.state.toolStates?.group || {};
    this.mode = saved.mode === 'size' ? 'size' : 'count';
    this.value = clamp(+saved.value || 4, 2, 20);
    this.groups = [];
    this.leaders = [];
    this._gridSig = '';
    this.lastPairs = null;
    this.loadSavedResult();

    const stage = el('div', { class: 'gp-stage' });

    // 控制条：分组方式 + 数值步进 + 生成/复制
    const bar = el('div', { class: 'gp-bar' });
    const left = el('div', { class: 'gp-bar-left' });
    const seg = el('div', { class: 'gp-seg' });
    GROUP_MODES.forEach(m => {
      seg.appendChild(el('button', {
        class: 'gp-mode' + (m.id === this.mode ? ' on' : ''),
        text: m.label,
        onclick: () => this.setMode(m.id),
      }));
    });
    left.appendChild(seg);

    const stepper = el('div', { class: 'gp-stepper' });
    stepper.appendChild(el('button', { class: 'gp-step', text: '−', title: '减少', onclick: () => this.step(-1) }));
    this.valueEl = el('div', { class: 'gp-value', text: String(this.value) });
    stepper.appendChild(this.valueEl);
    stepper.appendChild(el('button', { class: 'gp-step', text: '+', title: '增加', onclick: () => this.step(1) }));
    left.appendChild(stepper);
    this.unitEl = el('span', { class: 'gp-unit', text: this.mode === 'count' ? '组' : '人/组' });
    left.appendChild(this.unitEl);
    bar.appendChild(left);

    const right = el('div', { class: 'gp-bar-right' });
    right.appendChild(el('button', { class: 'btn primary gp-gen', text: '开始组队', onclick: () => this.generate() }));
    this.copyBtn = el('button', { class: 'btn gp-copy', text: '复制结果', onclick: () => this.copyResult() });
    right.appendChild(this.copyBtn);
    bar.appendChild(right);
    stage.appendChild(bar);

    this.summaryEl = el('div', { class: 'gp-summary' });
    stage.appendChild(this.summaryEl);
    this.gridEl = el('div', { class: 'gp-grid' });
    // 事件委托：点组内成员设为组长，再点一次取消
    this.gridEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.gp-member');
      if (!btn) return;
      this.toggleLeader(Number(btn.dataset.gi), btn.dataset.sid);
    });
    stage.appendChild(this.gridEl);

    root.appendChild(stage);
    this.stageEl = stage;
    this.render();
    if (quick >= 2 && quick <= 20) {
      this.value = quick;
      this.generate();
    }
  },

  unmount() {
    if (this.root) this.root.innerHTML = '';
    this.root = null; this.ctx = null;
  },

  setMode(id) {
    if (this.mode === id) return;
    this.mode = id;
    this.value = id === 'size' ? 4 : Math.max(2, Math.min(20, this.value));
    this.groups = [];
    this.leaders = [];
    this._gridSig = '';
    this.lastPairs = null;
    this.saveSettings();
    this.saveResult();
    this.render();
  },

  step(delta) {
    this.value = clamp(this.value + delta, 2, 20);
    this.saveSettings();
    this.render();
  },

  saveSettings() {
    Store.state.toolStates.group = { mode: this.mode, value: this.value };
    Store.save();
  },

  studentList() {
    const c = this.ctx?.currentClass?.() || Store.currentClass();
    return this.ctx?.students?.(c?.id) || Store.studentsOf(c?.id);
  },

  /* Fisher-Yates：返回新数组，不改原名单；与点名一样走密码学随机源，保证分组公平 */
  shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = secureRandomInt(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  },

  /* 上次同组的学生对，用于连续分组时尽量打散 */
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

  split(list) {
    if (this.mode === 'count') {
      // 按组数：轮流发牌，各组人数尽量均等
      const k = Math.min(this.value, list.length);
      const out = Array.from({ length: k }, () => []);
      list.forEach((s, i) => out[i % k].push(s));
      return out;
    }
    // 按人数：顺序切块，末组可不足
    const out = [];
    for (let i = 0; i < list.length; i += this.value) out.push(list.slice(i, i + this.value));
    return out;
  },

  generate() {
    const list = this.studentList();
    if (!list.length) {
      this.ctx?.toast?.('当前班级还没有学生，请先到名单管理添加');
      return;
    }

    // 多洗几次，挑与上次分组重合最少的一组，避免老同桌反复碰面
    let best = null, bestPairs = null, bestScore = Infinity;
    for (let n = 0; n < 24; n++) {
      const groups = this.split(this.shuffle(list));
      const pairs = this.pairSet(groups);
      let score = 0;
      if (this.lastPairs) for (const p of pairs) if (this.lastPairs.has(p)) score++;
      if (score < bestScore) { bestScore = score; best = groups; bestPairs = pairs; }
      if (score === 0) break;
    }
    this.groups = best;
    this.leaders = [];
    this._gridSig = '';
    this.lastPairs = bestPairs;
    this.saveResult();

    if (this.mode === 'count' && list.length < this.value) {
      this.ctx?.toast?.(`人数不足，已改为 ${this.groups.length} 组`);
    }
    this.saveSettings();
    this.render();
  },

  copyResult() {
    if (!this.groups.length) { this.ctx?.toast?.('还没分组呢，先点「开始组队」'); return; }
    const text = this.groups.map((g, i) => {
      const names = g.map(s => {
        const d = Store.displayName(s, Store.state.settings.showNo);
        return d.sub ? `${d.main}（${d.sub}）` : d.main;
      });
      const leader = g.find(s => s.id === this.leaders[i]);
      const leaderText = leader ? ` · 组长：${Store.displayName(leader, Store.state.settings.showNo).main}` : '';
      return `第 ${i + 1} 组（${g.length} 人）${leaderText}\n${names.join('、')}`;
    }).join('\n\n');
    const done = () => this.ctx?.toast?.('分组已复制，快去通知各队');
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => this.legacyCopy(text, done));
    } else this.legacyCopy(text, done);
  },

  legacyCopy(text, done) {
    try {
      const ta = el('textarea', { value: text });
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove(); done();
    } catch (e) { this.ctx?.toast?.('复制失败，请手动选择结果'); }
  },

  /* 点击成员设为组长；再点当前组长则取消 */
  toggleLeader(gi, sid) {
    const g = this.groups[gi];
    if (!g) return;
    const s = g.find(x => x.id === sid);
    if (!s) return;
    if (this.leaders[gi] === sid) {
      this.leaders[gi] = null;
      this.ctx?.toast?.(`已取消第 ${gi + 1} 组组长`);
    } else {
      this.leaders[gi] = sid;
      const d = Store.displayName(s, Store.state.settings.showNo);
      this.ctx?.toast?.(`第 ${gi + 1} 组组长：${d.main}`);
    }
    this.saveResult();
    // 只更新这一组的组长样式，不重建网格，避免重播入场动效
    this.syncLeaderDom(gi);
  },

  /* ---------- 分组结果持久化（供悬浮球生成结果、主窗口刷新与跨窗口同步） ---------- */
  loadSavedResult() {
    const c = Store.currentClass();
    const saved = Store.getToolState('group-result', '__global__');
    if (!saved || !c || saved.classId !== c.id || !Array.isArray(saved.groups)) {
      this.groups = []; this.leaders = []; this.lastPairs = null;
      return;
    }
    const groups = saved.groups
      .map(ids => (ids || []).map(id => Store.getStudent(id)).filter(Boolean))
      .filter(g => g.length);
    this.groups = groups;
    this.leaders = Array.isArray(saved.leaders) ? saved.leaders.slice() : [];
    this.lastPairs = groups.length ? this.pairSet(groups) : null;
  },

  saveResult() {
    const c = Store.currentClass();
    if (!c) return;
    Store.setToolState('group-result', '__global__', {
      classId: c.id,
      mode: this.mode,
      value: this.value,
      groups: this.groups.map(g => g.map(s => s.id)),
      leaders: this.leaders.slice(),
      savedAt: Date.now(),
    });
  },

  /* 悬浮球等其他窗口改了分组结果后，重新读取并刷新（跳过入场动效） */
  syncFromStorage() {
    if (!this.root || !this.stageEl) return;
    this.loadSavedResult();
    this._gridSig = '';
    this.render();
  },

  syncLeaderDom(gi) {
    const card = this.gridEl.querySelectorAll('.gp-card')[gi];
    if (!card) return;
    const leaderId = this.leaders[gi] || null;
    card.querySelectorAll('.gp-member').forEach(btn => {
      const isLeader = btn.dataset.sid === leaderId;
      btn.classList.toggle('leader', isLeader);
      btn.setAttribute('aria-pressed', String(isLeader));
      btn.title = isLeader ? '点击取消组长' : '点击设为组长';
      const tag = btn.querySelector('.gp-leader-tag');
      if (isLeader && !tag) btn.appendChild(el('span', { class: 'gp-leader-tag', text: '组长' }));
      if (!isLeader && tag) tag.remove();
    });
  },

  render() {
    this.valueEl.textContent = String(this.value);
    this.unitEl.textContent = this.mode === 'count' ? '组' : '人/组';
    this.stageEl.querySelectorAll('.gp-mode').forEach(b => b.classList.toggle('on', b.textContent === (this.mode === 'count' ? '按组数' : '按人数')));
    this.copyBtn.disabled = this.groups.length === 0;

    if (!this.groups.length) {
      const c = this.ctx?.currentClass?.() || Store.currentClass();
      const n = this.studentList().length;
      this.summaryEl.innerHTML = `<span class="gp-dot"></span>${c ? escapeHtml(c.name) : '未选择班级'} · 出勤 ${n} 人`;
      this.gridEl.innerHTML = `<div class="gp-empty"><div class="gp-empty-icon">${UI_ICONS.group}</div><h2>${n ? '谁和谁一队，交给缘分' : '还没有学生'}</h2><p>${n ? '选好方式点「开始组队」，缘分立刻安排。' : '先到「名单管理」导入或添加学生，再回来分组。'}</p></div>`;
      this._gridSig = '';
      return;
    }

    const total = this.groups.reduce((a, g) => a + g.length, 0);
    this.summaryEl.innerHTML = `<span class="gp-dot"></span>缘分已定：<b>${this.groups.length}</b> 组 · 共 <b>${total}</b> 人<span class="gp-hint">点组员名字可设为组长</span>`;
    // 名单没变时不重建卡片，避免调整数值等操作重播入场动效；组长状态单独同步
    const sig = this.groups.map(g => g.map(s => s.id).join(',')).join('|');
    if (sig === this._gridSig && this.gridEl.querySelector('.gp-card')) {
      this.groups.forEach((_, i) => this.syncLeaderDom(i));
      return;
    }
    this._gridSig = sig;
    this.gridEl.innerHTML = this.groups.map((g, i) => `
      <div class="gp-card" style="--i:${i}">
        <div class="gp-card-head">
          <span class="gp-no">第 ${i + 1} 组</span>
          <span class="gp-count">${g.length} 人</span>
        </div>
        <div class="gp-members">
          ${g.map((s, j) => {
            const d = Store.displayName(s, Store.state.settings.showNo);
            const suffix = d.sub ? `<span class="gp-sub">${escapeHtml(d.sub)}</span>` : '';
            const isLeader = this.leaders[i] === s.id;
            return `<button type="button" class="gp-member${isLeader ? ' leader' : ''}" data-gi="${i}" data-sid="${escapeHtml(s.id)}" aria-pressed="${isLeader}" title="${isLeader ? '点击取消组长' : '点击设为组长'}"><span class="gp-idx">${j + 1}</span><span class="gp-name">${escapeHtml(d.main)}${suffix}</span>${isLeader ? '<span class="gp-leader-tag">组长</span>' : ''}</button>`;
          }).join('')}
        </div>
      </div>`).join('');
  },
};
