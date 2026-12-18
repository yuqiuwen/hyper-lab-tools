/* ============ 课堂主控台：任务驱动 + 名字墙 ============ */

const SIGN_WEIGHTS = { common: 0.8, rare: 0.15, legend: 0.05 };
const SIGN_LABELS = { common: '普通', rare: '稀有', legend: '传说' };
const ATT_NEXT = { present: 'absent', absent: 'leave', leave: 'present' };
const TASK_TIMES = [[0, '不关联计时'], [60, '1 分钟'], [180, '3 分钟'], [300, '5 分钟'], [600, '10 分钟'], [1200, '20 分钟']];
const STATUS_FILTERS = [['all', '全部'], ['present', '出勤'], ['absent', '缺勤'], ['leave', '请假']];
const dayStamp = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const ConsoleTool = {
  root: null,
  classId: null,
  batch: false,
  selected: new Set(),
  query: '',
  filter: 'all',
  visibleIds: [],

  /* ---------- 生命周期 ---------- */
  mount(view) {
    const c = Store.currentClass();
    this.classId = c?.id || null;
    this.batch = false;
    this.selected.clear();
    this.query = '';
    this.filter = 'all';

    const wrap = el('div', { class: 'console' });
    wrap.appendChild(this.buildAgenda());
    const right = el('div', { class: 'console-right' });
    right.appendChild(this.buildMiniTools());
    wrap.appendChild(right);
    wrap.appendChild(this.buildFoot());
    view.appendChild(wrap);
    this.root = wrap;
    // 考勤名单不占页面版面：固定在右边缘的 Dock，点标签才浮出
    document.body.appendChild(this.buildDock());
    this.refresh();
  },

  unmount() {
    if (this._dockOutside) { document.removeEventListener('click', this._dockOutside); this._dockOutside = null; }
    if (this._dockEsc) { document.removeEventListener('keydown', this._dockEsc); this._dockEsc = null; }
    this.dockEl?.remove();
    this.dockEl = null; this.dockTabEl = null; this.dockCountEl = null;
    if (this.root) this.root.innerHTML = '';
    this.root = null;
    this.selected.clear();
  },

  refresh() {
    if (!this.root) return;
    // 便签正在输入时不覆盖，避免光标跳动；内容已由 saveNote 实时保存
    if (this.noteEl && document.activeElement !== this.noteEl) this.noteEl.value = Store.getNote(this.classId);
    this.renderAgenda();
    this.renderWall();
  },

  tasks() { return Store.getAgenda(this.classId); },
  saveTasks(tasks) {
    Store.setAgenda(this.classId, tasks);
    this.renderAgenda();
  },

  /* ---------- 左侧：任务提纲 ---------- */
  buildAgenda() {
    const panel = el('section', { class: 'agenda-panel' });
    const head = el('div', { class: 'ap-head' });
    head.appendChild(el('h2', { text: '本堂任务' }));
    const apActs = el('div', { class: 'ap-actions' });
    apActs.appendChild(el('button', {
      class: 'ap-expand', html: UI_ICONS.expand, title: '放大显示任务清单', 'aria-label': '放大显示任务清单',
      onclick: () => this.openAgendaExpand(),
    }));
    const addBtn = el('button', { class: 'agenda-add', text: '+ 任务' });
    addBtn.addEventListener('click', () => this.openAddRow());
    apActs.appendChild(addBtn);
    head.appendChild(apActs);
    panel.appendChild(head);

    this.agendaListEl = el('div', { class: 'agenda-list' });
    panel.appendChild(this.agendaListEl);

    this.addRowEl = el('div', { class: 'agenda-add-row hidden' });
    this.newInput = el('input', { class: 'input', type: 'text', placeholder: '输入任务内容，回车添加' });
    this.newTime = el('select', { class: 'ag-time-select' });
    TASK_TIMES.forEach(([sec, label]) => this.newTime.appendChild(el('option', { value: String(sec), text: label })));
    const ok = el('button', { class: 'btn primary sm', text: '添加' });
    ok.addEventListener('click', () => this.commitAdd());
    const cancel = el('button', { class: 'btn ghost sm', text: '取消', onclick: () => this.closeAddRow() });
    this.newInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.commitAdd(); }
      if (e.key === 'Escape') { e.preventDefault(); this.closeAddRow(); }
    });
    this.addRowEl.appendChild(this.newInput);
    this.addRowEl.appendChild(this.newTime);
    this.addRowEl.appendChild(ok);
    this.addRowEl.appendChild(cancel);
    // 输入行挂在列表末尾，永远紧跟最后一项任务，而不是沉在面板底部
    this.agendaListEl.appendChild(this.addRowEl);

    // 已完成统计沉底
    this.agFootEl = el('div', { class: 'ag-foot' });
    panel.appendChild(this.agFootEl);
    return panel;
  },

  saveNote(value) {
    if (!this.classId) return;
    const text = value == null ? this.noteEl.value : value;
    Store.setNote(this.classId, text);
    if (this.noteEl && this.noteEl.value !== text) this.noteEl.value = text;
    if (this.noteSavedEl) {
      this.noteSavedEl.textContent = '已保存';
      clearTimeout(this._noteTimer);
      this._noteTimer = setTimeout(() => { if (this.noteSavedEl) this.noteSavedEl.textContent = '自动保存'; }, 1200);
    }
  },

  /* ---------- 放大显示：本堂任务 ---------- */
  openAgendaExpand() {
    if (!this.classId) { toast('请先创建或导入一个班级'); return; }
    const box = el('div', { class: 'ex-agenda' });
    let modalRef = null;
    const render = () => {
      const tasks = this.tasks();
      const done = tasks.filter(t => t.done).length;
      box.innerHTML = '';
      if (!tasks.length) {
        box.appendChild(el('div', { class: 'ex-empty', text: '还没有任务，关闭后点「+ 任务」添加。' }));
        return;
      }
      box.appendChild(el('div', { class: 'ex-agenda-meta', text: `共 ${tasks.length} 项，已完成 ${done} 项` }));
      tasks.forEach((task) => {
        const row = el('div', { class: 'ex-row' + (task.done ? ' done' : '') });
        row.appendChild(el('button', {
          class: 'ex-check',
          html: task.done
            ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'
            : '',
          title: task.done ? '标记为未完成' : '标记为已完成',
          onclick: () => {
            const list = this.tasks();
            const t = list.find(x => x.id === task.id);
            if (!t) return;
            t.done = !t.done;
            Store.setAgenda(this.classId, list);
            this.renderAgenda();
            render();
          },
        }));
        const body = el('div', { class: 'ex-body' });
        body.appendChild(el('span', { class: 'ex-text', text: task.text }));
        if (task.seconds) {
          body.appendChild(el('button', {
            class: 'ex-time', html: `${UI_ICONS.clock}<span>${task.seconds / 60} 分钟</span>`,
            title: '按这个时间开始计时',
            onclick: () => { modalRef?.close(); this.quickCountdown(task.seconds, task.text); },
          }));
        }
        row.appendChild(body);
        box.appendChild(row);
      });
    };
    render();
    const m = showModal({ title: '本堂任务', body: box, buttons: [{ label: '关闭', cls: 'ghost' }] });
    modalRef = m;
    m.modal.classList.add('expand-modal', 'expand-agenda-modal');
  },

  /* ---------- 放大显示：课堂便签 ---------- */
  openNoteExpand() {
    if (!this.classId) { toast('请先创建或导入一个班级'); return; }
    const wrap = el('div', { class: 'ex-note' });
    const ta = el('textarea', {
      class: 'ex-note-area', placeholder: '临时提醒、分组说明、板书补充…', spellcheck: 'false',
    });
    ta.value = Store.getNote(this.classId);
    ta.addEventListener('input', () => this.saveNote(ta.value));
    wrap.appendChild(ta);
    wrap.appendChild(el('div', { class: 'ex-note-hint', text: '输入内容会自动保存，关闭后便签卡同步更新。' }));
    const m = showModal({ title: '课堂便签', body: wrap, buttons: [{ label: '关闭', cls: 'ghost' }] });
    m.modal.classList.add('expand-modal', 'expand-note-modal');
    setTimeout(() => { ta.focus(); const len = ta.value.length; ta.setSelectionRange(len, len); }, 40);
  },

  openAddRow() {
    if (!this.classId) { toast('请先创建或导入一个班级'); return; }
    this.addRowEl.classList.remove('hidden');
    this.newInput.value = '';
    this.newTime.value = '0';
    setTimeout(() => this.newInput.focus(), 30);
  },

  closeAddRow() { this.addRowEl.classList.add('hidden'); },

  commitAdd() {
    const text = String(this.newInput.value || '').trim();
    if (!text) { this.newInput.focus(); return; }
    const sec = Number(this.newTime.value) || 0;
    const tasks = this.tasks();
    tasks.push({ id: uid(), text, done: false, seconds: sec });
    this.saveTasks(tasks);
    this.closeAddRow();
    toast(sec ? `任务已添加，点时间标签即可开始 ${sec / 60} 分钟计时` : '任务已添加');
  },

  renderAgenda() {
    if (!this.agendaListEl) return;
    const tasks = this.tasks();
    this.agendaListEl.innerHTML = '';
    if (!this.classId) {
      this.agendaListEl.appendChild(el('div', { class: 'agenda-empty', text: '还没有班级名单，先导入或新建一个班级，就能在这里写下本节课的任务。' }));
      this.agFootEl.innerHTML = '';
      return;
    }
    if (!tasks.length) {
      this.agendaListEl.appendChild(el('div', { class: 'agenda-empty', text: '这节课还没安排？点右上角「+ 任务」记下来。' }));
    }
    tasks.forEach((task) => {
      const row = el('div', { class: 'agenda-row' + (task.done ? ' done' : ''), 'data-id': task.id });
      const check = el('button', {
        class: 'ag-check',
        html: task.done
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'
          : '',
        title: task.done ? '标记为未完成' : '标记为已完成',
        onclick: () => this.toggleTask(task.id),
      });
      row.appendChild(check);

      const body = el('div', { class: 'ag-body' });
      const textEl = el('span', { class: 'ag-text', text: task.text });
      body.appendChild(textEl);
      if (task.seconds) {
        body.appendChild(el('button', {
          class: 'ag-time', html: `${UI_ICONS.clock}<span>${task.seconds / 60} 分钟</span>`,
          title: '按这个时间开始计时',
          onclick: () => this.quickCountdown(task.seconds, task.text),
        }));
      }
      row.appendChild(body);

      const tools = el('div', { class: 'ag-tools' });
      tools.appendChild(el('button', {
        class: 'ag-edit', html: UI_ICONS.pencil, title: '编辑任务', 'aria-label': '编辑任务',
        onclick: () => this.editTask(task.id, row, textEl),
      }));
      tools.appendChild(el('button', {
        class: 'ag-del', html: UI_ICONS.trash, title: '删除任务', 'aria-label': '删除任务',
        onclick: () => this.removeTask(task.id),
      }));
      row.appendChild(tools);
      this.agendaListEl.appendChild(row);
    });
    this.agendaListEl.appendChild(this.addRowEl);

    const done = tasks.filter(t => t.done).length;
    this.agFootEl.innerHTML = `已完成 <b>${done}</b> / ${tasks.length}`;
    if (done) {
      const clear = el('button', { class: 'ag-clear', text: '清除已完成' });
      clear.addEventListener('click', () => {
        confirmDialog('清除已完成任务', `将移除 ${done} 个已完成任务，未完成的任务不受影响。`, () => {
          this.saveTasks(this.tasks().filter(t => !t.done));
          toast('已完成的任务清掉了');
        }, { yesLabel: '清除' });
      });
      this.agFootEl.appendChild(clear);
    }
  },

  toggleTask(id) {
    const tasks = this.tasks();
    const t = tasks.find(x => x.id === id); if (!t) return;
    t.done = !t.done;
    this.saveTasks(tasks);
  },

  removeTask(id) {
    const tasks = this.tasks();
    const idx = tasks.findIndex(x => x.id === id);
    if (idx < 0) return;
    const [removed] = tasks.splice(idx, 1);
    this.saveTasks(tasks);
    // 误点删除时可一键恢复，不必重新输入
    toast('任务删掉了', 3200, {
      label: '撤销',
      onClick: () => {
        const cur = this.tasks();
        cur.splice(Math.min(idx, cur.length), 0, removed);
        this.saveTasks(cur);
        toast('任务回来了');
      },
    });
  },

  editTask(id, row, textEl) {
    const task = this.tasks().find(x => x.id === id); if (!task) return;
    const body = textEl.parentNode;
    const input = el('input', { class: 'ag-edit-input', type: 'text', value: task.text });
    const sel = el('select', { class: 'ag-time-select ag-edit-time', title: '关联计时的时长' });
    TASK_TIMES.forEach(([sec, label]) => sel.appendChild(el('option', { value: String(sec), text: label })));
    sel.value = String(task.seconds || 0);
    body.replaceChildren(input, sel);
    setTimeout(() => { input.focus(); input.select(); }, 20);
    let saved = false;
    const commit = () => {
      if (saved) return;
      saved = true;
      const v = String(input.value || '').trim();
      if (v) {
        const tasks = this.tasks();
        const t = tasks.find(x => x.id === id);
        if (t) { t.text = v; t.seconds = Number(sel.value) || 0; this.saveTasks(tasks); }
      }
      this.renderAgenda();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      if (e.key === 'Escape') { e.preventDefault(); saved = true; this.renderAgenda(); }
    });
    // 改时长立即保存并退出编辑态，老师选完就能看到时长标签
    sel.addEventListener('change', commit);
    // 失焦时若焦点仍在编辑块内（如从文本点到下拉），不要提交
    input.addEventListener('blur', () => setTimeout(() => {
      if (!body.contains(document.activeElement)) commit();
    }, 0));
  },

  buildMiniTools() {
    const box = el('section', { class: 'mini-tools' });
    const grid = el('div', { class: 'mt-grid' });
    const hasClass = !!Store.currentClass();
    const presentCount = hasClass ? Store.presentStudents(this.classId).length : 0;
    const iconOf = (id) => TOOLS.find(t => t.id === id)?.icon || '';

    // 三张面板按参考图的三色系区分：橙（点名）/ 蓝（计时）/ 紫（分组）
    const headOf = (iconId, title, tone, desc) => {
      const head = el('div', { class: `mt-head tone-${tone}` });
      head.appendChild(el('span', { class: 'mt-icon', html: iconOf(iconId) }));
      const text = el('div', { class: 'mt-headtext' });
      text.appendChild(el('span', { class: 'mt-name', text: title }));
      text.appendChild(el('span', { class: 'mt-desc', text: desc }));
      head.appendChild(text);
      return head;
    };

    // 随便点
    const fate = el('div', { class: 'mt-card tone-orange' + (hasClass ? '' : ' disabled') });
    fate.appendChild(headOf('fate-draw', '随便点', 'orange',
      hasClass ? `从 ${presentCount} 位出勤同学里抽一位幸运儿` : '先导入名单，才能开始抽人'));
    const fateAct = el('div', { class: 'mt-actions' });
    fateAct.appendChild(el('button', { class: 'mt-primary', text: '马上开抽 1 人', onclick: () => this.quickDraw() }));
    fate.appendChild(fateAct);
    fate.appendChild(el('button', { class: 'mt-sub', html: `全屏点名${UI_ICONS.arrowRight}`, onclick: () => this.gotoTool('fate-draw') }));
    grid.appendChild(fate);

    // 倒计时
    const cd = el('div', { class: 'mt-card tone-blue' });
    cd.appendChild(headOf('countdown', '课堂计时', 'blue', '选个时长，马上开始倒数'));
    const cdAct = el('div', { class: 'mt-actions' });
    const pills = el('div', { class: 'mt-pills' });
    [[180, '3 分钟'], [300, '5 分钟'], [600, '10 分钟']].forEach(([sec, label]) => {
      pills.appendChild(el('button', { class: 'mt-pill' + (sec === 300 ? ' featured blue' : ''), text: label, title: `立即开始 ${label}计时`, onclick: () => this.quickCountdown(sec) }));
    });
    cdAct.appendChild(pills);
    cd.appendChild(cdAct);
    cd.appendChild(el('button', { class: 'mt-sub', html: `自定义时间${UI_ICONS.arrowRight}`, onclick: () => this.gotoTool('countdown') }));
    grid.appendChild(cd);

    // 分组
    const gp = el('div', { class: 'mt-card tone-purple' + (hasClass ? '' : ' disabled') });
    gp.appendChild(headOf('group', '随机分组', 'purple',
      hasClass ? `把 ${presentCount} 位同学随机编队` : '先导入名单，才能开始组队'));
    const gpAct = el('div', { class: 'mt-actions' });
    const gpPills = el('div', { class: 'mt-pills' });
    [[4, '4 组'], [6, '6 组']].forEach(([n, label]) => {
      gpPills.appendChild(el('button', { class: 'mt-pill' + (n === 4 ? ' featured purple' : ''), text: label, title: `立即分成 ${label}`, onclick: () => this.quickGroup(n) }));
    });
    gpAct.appendChild(gpPills);
    gp.appendChild(gpAct);
    gp.appendChild(el('button', { class: 'mt-sub', html: `自定义分组${UI_ICONS.arrowRight}`, onclick: () => this.gotoTool('group') }));
    grid.appendChild(gp);

    // 课堂便签：第四块磁贴，可写临时提醒 / 分组说明 / 板书补充，按班级保存
    const note = el('div', { class: 'mt-card tone-note note-card' });
    const noteHead = el('div', { class: 'mt-head tone-note' });
    noteHead.appendChild(el('span', { class: 'mt-icon', html: UI_ICONS.note }));
    const noteText = el('div', { class: 'mt-headtext' });
    noteText.appendChild(el('span', { class: 'mt-name', text: '课堂便签' }));
    this.noteSavedEl = el('span', { class: 'mt-desc note-saved', text: '自动保存' });
    noteText.appendChild(this.noteSavedEl);
    noteHead.appendChild(noteText);
    noteHead.appendChild(el('button', {
      class: 'note-expand', html: UI_ICONS.expand, title: '放大显示便签', 'aria-label': '放大显示便签',
      onclick: () => this.openNoteExpand(),
    }));
    note.appendChild(noteHead);
    this.noteEl = el('textarea', {
      class: 'note-area', placeholder: '临时提醒、分组说明、板书补充…', spellcheck: 'false',
    });
    this.noteEl.addEventListener('input', () => this.saveNote());
    note.appendChild(this.noteEl);
    grid.appendChild(note);

    box.appendChild(grid);
    return box;
  },

  /* ---------- 底部：常用快捷键 + 备份提醒 ---------- */
  buildFoot() {
    const foot = el('footer', { class: 'console-foot' });
    const keys = el('div', { class: 'cf-keys' });
    [['空格', '点名 / 跳过'], ['回车', '下一位'], ['F', '全屏'],
      ['Esc', '关闭'], ['Ctrl+Z', '撤销'], ['?', '帮助']].forEach(([k, label]) => {
      const item = el('span', { class: 'cf-key' });
      item.appendChild(el('kbd', { text: k }));
      item.appendChild(el('span', { text: label }));
      keys.appendChild(item);
    });
    foot.appendChild(keys);
    const footActions = el('div', { class: 'cf-actions' });
    this.exportBtn = el('button', {
      class: 'cf-export',
      html: `${UI_ICONS.download}<span>一键导出</span>`,
      title: '把本班考勤、点名记录、随堂任务与课堂便签导出为一个 Excel 表格',
      onclick: () => this.exportClassSession(),
    });
    footActions.appendChild(this.exportBtn);
    this.initBtn = el('button', {
      class: 'cf-init',
      html: `${UI_ICONS.reset}<span>一键初始化</span>`,
      title: '清空本班课堂任务、便签、考勤与点名记录，名单保留',
      onclick: () => this.confirmInitSession(),
    });
    footActions.appendChild(this.initBtn);
    this.backupSlotEl = el('div', { class: 'cf-backup-slot' });
    footActions.appendChild(this.backupSlotEl);
    foot.appendChild(footActions);
    return foot;
  },

  /* ---------- 一键初始化：下一位老师直接开始新课 ---------- */
  confirmInitSession() {
    const c = Store.currentClass();
    if (!c) { toast('还没有班级，无需初始化'); return; }
    const tasks = this.tasks().length;
    const note = Store.getNote(this.classId);
    const stats = Store.attendanceStats(this.classId);
    const state = Store.getToolState('fate-draw', this.classId);
    const drawn = state?.drawnIds?.length || 0;
    const recent = state?.recent?.length || 0;
    const box = el('div', { class: 'init-confirm' });
    box.innerHTML = `
      <div class="init-lead">为下一堂课清空本班课堂状态，名单会完整保留：</div>
      <div class="init-list">
        <div><span class="init-k">将清空</span><span class="init-v">本堂任务${tasks ? `（${tasks} 条）` : ''}、课堂便签${note.trim() ? '' : '（当前为空）'}</span></div>
        <div><span class="init-k">将清空</span><span class="init-v">点名进度${drawn ? `（已抽 ${drawn} 人）` : ''}、点名记录${recent ? `（${recent} 条）` : ''}</span></div>
        <div><span class="init-k">将清空</span><span class="init-v">考勤状态${stats.absent + stats.leave ? `（缺勤 ${stats.absent} 人、请假 ${stats.leave} 人将恢复出勤）` : '（当前全员出勤）'}、课堂计时与分组设置</span></div>
        <div><span class="init-k keep">将保留</span><span class="init-v">班级「${escapeHtml(c.name)}」的 ${Store.studentsOf(this.classId, true).length} 名学生名单（含学号、区分名、停用状态）</span></div>
        <div><span class="init-k keep">将保留</span><span class="init-v">应用设置、主题、命运签内容，以及其他班级的数据</span></div>
      </div>
      <div class="init-warn">如需留存本堂记录，请先点「一键导出」或备份；此操作不可撤销。</div>`;
    showModal({
      title: '一键初始化',
      body: box,
      buttons: [
        { label: '取消', cls: 'ghost' },
        { label: '确认初始化', cls: 'danger', onClick: () => {
          Store.resetClassSession(this.classId);
          App.routeChange();
          toast('已初始化，可以开始新的一堂课');
        } },
      ],
    });
  },

  gotoTool(id) {
    if ((id === 'fate-draw' || id === 'group') && !Store.currentClass()) { toast('请先创建或导入一个班级'); return; }
    App.navigate(`#/tool/${id}`);
  },

  /* ---------- 右边缘 Dock：常驻标签 + 弹性浮出的考勤面板 ---------- */
  buildDock() {
    const dock = el('div', { class: 'att-dock' });
    const tab = el('button', {
      class: 'att-tab', title: '展开学生考勤', 'aria-label': '展开学生考勤', 'aria-expanded': 'false',
      html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>'
        + '<span class="att-tab-text">学生考勤</span><span class="att-tab-count hidden"></span>',
    });
    this.dockCountEl = tab.querySelector('.att-tab-count');
    tab.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setDock(!dock.classList.contains('open'));
    });
    const panel = this.buildWall();
    panel.classList.add('att-flyout');
    dock.appendChild(panel);
    dock.appendChild(tab);
    this.dockEl = dock;
    this.dockTabEl = tab;
    this._dockOutside = (e) => {
      // 名牌点击会重建 DOM，e.target 冒泡时可能已脱离文档；用事件路径判断才不会误关面板
      const inside = (e.composedPath?.() || []).includes(dock);
      if (dock.classList.contains('open') && !inside) this.setDock(false);
    };
    this._dockEsc = (e) => {
      if (e.key === 'Escape' && dock.classList.contains('open')) this.setDock(false);
    };
    document.addEventListener('click', this._dockOutside);
    document.addEventListener('keydown', this._dockEsc);
    return dock;
  },

  setDock(open) {
    if (!this.dockEl) return;
    this.dockEl.classList.toggle('open', open);
    this.dockTabEl.setAttribute('aria-expanded', String(open));
    this.dockTabEl.setAttribute('aria-label', open ? '收起学生考勤' : '展开学生考勤');
  },

  /* ---------- Dock 面板内容：状态筛选 + 检索 + 名字墙 ---------- */
  buildWall() {
    const panel = el('section', { class: 'nw-panel' });
    const head = el('div', { class: 'nw-head' });
    this.nwTitleEl = el('div', { class: 'nw-title' });
    head.appendChild(this.nwTitleEl);

    const actions = el('div', { class: 'nw-actions' });
    this.batchBtn = el('button', { class: 'nw-btn', text: '快速考勤', onclick: () => this.toggleBatch() });
    const allBtn = el('button', { class: 'nw-btn', text: '全勤', onclick: () => this.allPresent() });
    const exportBtn = el('button', { class: 'nw-btn', text: '导出考勤', title: '导出当前班级考勤名单（Excel 表格）', onclick: () => this.exportAttendance() });
    actions.appendChild(this.batchBtn);
    actions.appendChild(allBtn);
    actions.appendChild(exportBtn);
    head.appendChild(actions);
    panel.appendChild(head);

    // 检索 + 状态筛选合并为一行，避免面板顶部堆成三行控件
    const tools = el('div', { class: 'nw-tools' });
    this.searchEl = el('input', { class: 'nw-search', type: 'search', placeholder: '查找同学…', 'aria-label': '查找同学' });
    this.searchEl.addEventListener('input', () => {
      this.query = String(this.searchEl.value || '').trim().toLowerCase();
      this.renderWall();
    });
    tools.appendChild(this.searchEl);

    const filters = el('div', { class: 'nw-filters' });
    this.filterBtns = {};
    STATUS_FILTERS.forEach(([key, label]) => {
      const btn = el('button', {
        class: 'nw-filter' + (key === this.filter ? ' on' : ''),
        text: label,
        onclick: () => { this.filter = key; this.syncFilterUI(); this.renderWall(); },
      });
      this.filterBtns[key] = btn;
      filters.appendChild(btn);
    });
    tools.appendChild(filters);
    panel.appendChild(tools);

    this.batchBar = el('div', { class: 'nw-batchbar hidden' });
    this.batchCountEl = el('span', { class: 'count', text: '已选 0 人' });
    this.batchBar.appendChild(this.batchCountEl);
    [['present', '出勤'], ['absent', '缺勤'], ['leave', '请假']].forEach(([status, label]) => {
      this.batchBar.appendChild(el('button', { class: 'nw-btn', text: `设为${label}`, onclick: () => this.applyBatch(status) }));
    });
    this.batchBar.appendChild(el('button', { class: 'nw-btn', text: '全选', onclick: () => this.selectAll(true) }));
    this.batchBar.appendChild(el('button', { class: 'nw-btn', text: '清空', onclick: () => this.selectAll(false) }));
    this.batchBar.appendChild(el('button', { class: 'nw-btn', text: '完成', onclick: () => this.toggleBatch() }));
    panel.appendChild(this.batchBar);

    this.wallEl = el('div', { class: 'name-wall' });
    panel.appendChild(this.wallEl);
    return panel;
  },

  syncFilterUI() {
    Object.entries(this.filterBtns || {}).forEach(([key, btn]) => btn.classList.toggle('on', key === this.filter));
  },

  renderWall() {
    if (!this.wallEl) return;
    if (this.batchCountEl) this.batchCountEl.textContent = `已选 ${this.selected.size} 人`;
    const markDock = (n) => {
      if (!this.dockCountEl) return;
      this.dockCountEl.textContent = n ? String(n) : '';
      this.dockCountEl.classList.toggle('hidden', !n);
    };

    const c = Store.currentClass();
    if (!c) {
      this.nwTitleEl.textContent = '还没有班级';
      this.wallEl.innerHTML = '<div class="nw-empty">导入或新建班级后，全班同学会显示在这里。</div>';
      markDock(0);
      return;
    }
    const stats = Store.attendanceStats(this.classId);
    markDock(stats.absent + stats.leave);
    this.nwTitleEl.innerHTML = `全班同学 <span>(${stats.present}/${stats.total})</span>`
      + (stats.absent ? `<span class="nw-stat absent">缺勤 <b>${stats.absent}</b> 人</span>` : '')
      + (stats.leave ? `<span class="nw-stat leave">请假 <b>${stats.leave}</b> 人</span>` : '');

    let list = Store.studentsOf(this.classId);
    if (this.filter !== 'all') list = list.filter(s => Store.attendanceOf(s) === this.filter);
    if (this.query) {
      list = list.filter(s => {
        const d = Store.displayName(s);
        return [d.main, d.sub, s.studentNo, s.name, s.alias]
          .some(v => String(v ?? '').toLowerCase().includes(this.query));
      });
    }
    this.visibleIds = list.map(s => s.id);
    this.wallEl.innerHTML = '';
    if (!list.length) {
      const empty = this.query ? '没有找到匹配的同学'
        : this.filter !== 'all' ? '这个状态下暂时没有同学'
          : '本班还没有学生，请到「名单」添加。';
      this.wallEl.appendChild(el('div', { class: 'nw-empty', text: empty }));
      return;
    }
    list.forEach(s => {
      const status = Store.attendanceOf(s);
      const d = Store.displayName(s);
      const item = el('button', {
        class: 'nw-student' + (this.selected.has(s.id) ? ' selected' : ''),
        'data-id': s.id, 'data-status': status,
        title: `${d.main} · ${status === 'present' ? '出勤' : status === 'absent' ? '缺勤' : '请假'}`,
      });
      // 2 字姓名加字距，视觉宽度逼近 3 字，网格排版更整齐
      item.appendChild(el('span', { class: 'nw-name' + ([...d.main].length === 2 ? ' two' : ''), text: d.main }));
      if (d.sub && Store.state.settings.showNo !== 'never') item.appendChild(el('span', { class: 'nw-sub', text: d.sub }));
      if (status !== 'present') item.appendChild(el('span', { class: 'nw-mark', text: status === 'absent' ? '缺' : '假' }));
      item.addEventListener('click', () => {
        if (this.batch) {
          if (this.selected.has(s.id)) this.selected.delete(s.id); else this.selected.add(s.id);
          this.renderWall();
        } else {
          Store.setAttendance(s.id, ATT_NEXT[status]);
          this.refresh();
        }
      });
      this.wallEl.appendChild(item);
    });
  },

  toggleBatch() {
    this.batch = !this.batch;
    this.selected.clear();
    this.batchBtn.textContent = this.batch ? '退出考勤' : '快速考勤';
    this.batchBtn.classList.toggle('on', this.batch);
    this.batchBar.classList.toggle('hidden', !this.batch);
    this.renderWall();
  },

  /* ---------- 导出考勤名单（xlsx） ---------- */
  exportAttendance() {
    const c = Store.currentClass();
    if (!c) { toast('还没有班级，无法导出考勤'); return; }
    const students = Store.studentsOf(this.classId);
    if (!students.length) { toast('本班还没有学生，无法导出考勤'); return; }
    const statusLabel = { present: '出勤', absent: '缺勤', leave: '请假' };
    const rows = [['学号', '姓名', '区分名', '考勤状态']];
    for (const s of students) rows.push([s.studentNo || '', s.name || '', s.alias || '', statusLabel[Store.attendanceOf(s)]]);
    const blob = toXLSX(rows, { sheetName: '考勤', colWidths: [14, 14, 18, 12] });
    downloadFile(`${c.name}-考勤-${dayStamp()}.xlsx`, blob, XLSX_MIME);
    toast(`已导出考勤名单（${students.length} 人）`);
  },

  /* ---------- 一键导出：考勤 + 点名记录 + 随堂任务 + 课堂便签（单个 xlsx） ---------- */
  exportClassSession() {
    const c = Store.currentClass();
    if (!c) { toast('还没有班级，无法导出'); return; }
    const students = Store.studentsOf(this.classId);
    const tasks = this.tasks();
    const note = Store.getNote(this.classId);
    const state = Store.getToolState('fate-draw', this.classId);
    const recent = Array.isArray(state?.recent) ? state.recent : [];
    if (!students.length && !tasks.length && !note.trim() && !recent.length) {
      toast('本班还没有可导出的课堂内容');
      return;
    }
    const statusLabel = { present: '出勤', absent: '缺勤', leave: '请假' };
    const rarityLabel = { common: '普通', rare: '稀有', legend: '传说' };
    const resultLabel = { drawn: '已抽', undone: '已撤销' };
    const modeLabel = { auto: '自动', manual: '手动' };
    const stats = Store.attendanceStats(this.classId);
    const p = n => String(n).padStart(2, '0');
    const d = new Date();
    const stamp = dayStamp(d);
    const fmtDT = (ts) => { const x = new Date(ts); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())} ${p(x.getHours())}:${p(x.getMinutes())}`; };

    // 1. 课堂概览
    const doneCount = tasks.filter(t => t.done).length;
    const overviewRows = [
      ['项目', '内容'],
      ['班级', c.name],
      ['导出时间', fmtDT(d.getTime())],
      ['学生人数', students.length],
      ['出勤人数', stats.present],
      ['缺勤人数', stats.absent],
      ['请假人数', stats.leave],
      ['点名记录', recent.length],
      ['随堂任务', `${tasks.length} 条（已完成 ${doneCount} 条）`],
      ['课堂便签', note.trim() ? `已填写（${note.trim().length} 字）` : '未填写'],
    ];

    // 2. 考勤
    const attRows = [['学号', '姓名', '区分名', '考勤状态']];
    for (const s of students) attRows.push([s.studentNo || '', s.name || '', s.alias || '', statusLabel[Store.attendanceOf(s)]]);

    // 3. 点名记录（按时间先后排列；字段口径与点名工具内导出一致，值转为可读中文）
    const recRows = [['时间', '姓名', '学号', '签的类型', '命运签', '状态', '方式']];
    if (recent.length) {
      [...recent].reverse().forEach(r => {
        recRows.push([
          fmtDT(r.time), r.nameSnapshot || '', r.noSnapshot || '',
          rarityLabel[r.rarity] || r.rarity || '', r.sign || '',
          resultLabel[r.result] || r.result || '', modeLabel[r.mode] || r.mode || '',
        ]);
      });
    } else {
      recRows.push(['（本堂课没有点名记录）']);
    }

    // 4. 本堂任务
    const taskRows = [['序号', '任务内容', '状态', '关联时长（分钟）']];
    if (tasks.length) {
      tasks.forEach((t, i) => taskRows.push([i + 1, t.text || '', t.done ? '已完成' : '未完成', t.seconds ? Math.round(t.seconds / 60) : '']));
    } else {
      taskRows.push(['', '（本堂课没有设置随堂任务）', '', '']);
    }

    // 5. 课堂便签（按行铺开，方便直接阅读）
    const noteLines = note.trim() ? note.replace(/\r/g, '').split('\n') : [];
    const noteRows = [['课堂便签']];
    if (noteLines.length) noteLines.forEach(line => noteRows.push([line]));
    else noteRows.push(['（本堂课没有填写便签）']);

    const blob = toXLSX([
      { name: '课堂概览', rows: overviewRows, colWidths: [16, 34] },
      { name: '考勤', rows: attRows, colWidths: [14, 14, 18, 12] },
      { name: '点名记录', rows: recRows, colWidths: [20, 12, 14, 10, 40, 10, 8] },
      { name: '本堂任务', rows: taskRows, colWidths: [8, 46, 12, 16] },
      { name: '课堂便签', rows: noteRows, colWidths: [72] },
    ]);
    downloadFile(`${c.name}-课堂记录-${stamp}.xlsx`, blob, XLSX_MIME);
    toast(`已导出本班课堂记录（考勤 ${students.length} 人 · 点名 ${recent.length} 条 · 任务 ${tasks.length} 条）`);
  },

  selectAll(on) {
    this.selected.clear();
    if (on) this.visibleIds.forEach(id => this.selected.add(id));
    this.renderWall();
  },

  applyBatch(status) {
    if (!this.selected.size) { toast('请先点选要标记的同学'); return; }
    const n = Store.setStudentsAttendance([...this.selected], status);
    this.selected.clear();
    toast(`已将 ${n} 位同学设为${status === 'present' ? '出勤' : status === 'absent' ? '缺勤' : '请假'}`);
    this.refresh();
  },

  allPresent() {
    const n = Store.setAllPresent(this.classId);
    toast(n ? `已将 ${n} 位同学设为出勤` : '全员到齐，一个不少');
    this.refresh();
  },

  /* ---------- 快捷操作 ---------- */
  drawSign() {
    if (!Store.settings().signsEnabled) return null;
    const all = Store.settings().signs || {};
    const active = ['common', 'rare', 'legend'].filter(k => Array.isArray(all[k]) && all[k].length);
    if (!active.length) return null;
    const total = active.reduce((a, k) => a + SIGN_WEIGHTS[k], 0);
    let roll = secureRandom() * total;
    let rarity = active[active.length - 1];
    for (const k of active) {
      roll -= SIGN_WEIGHTS[k];
      if (roll < 0) { rarity = k; break; }
    }
    const arr = all[rarity];
    return { rarity, text: arr[secureRandomInt(arr.length)] };
  },

  quickDraw() {
    const pool = Store.presentStudents(this.classId);
    if (!pool.length) { toast('没有出勤学生可被抽取'); return; }
    // 进入点名工具界面并自动播放抽取动效，不使用浏览器真全屏
    FateDraw.quickStart = true;
    App.navigate('#/tool/fate-draw');
  },

  quickCountdown(sec, taskText = '') {
    Store.setToolState('countdown', '__global__', {
      scene: 'think', total: sec, remain: sec,
      endsAt: Date.now() + sec * 1000, state: 'running',
      customSec: sec, taskLabel: taskText || '', savedAt: Date.now(),
    });
    App.navigate('#/tool/countdown');
    toast(taskText ? `已开始 ${sec / 60} 分钟：${taskText}` : `计时开始，${sec / 60} 分钟后见分晓`);
  },

  quickGroup(count) {
    if (Store.presentStudents(this.classId).length < 2) { toast('出勤学生不足 2 人，无法分组'); return; }
    GroupTool.quickStart = count;
    App.navigate('#/tool/group');
  },
};

window.ConsoleTool = ConsoleTool;
