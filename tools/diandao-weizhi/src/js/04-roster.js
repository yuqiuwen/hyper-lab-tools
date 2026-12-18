/* ============ 名单管理页 ============ */
const Roster = {
  search: '',
  filter: 'all', // all | warn
  selected: new Set(), // 多选学生 id

  render(view) {
    const classId = Store.state.currentClassId;
    if (!classId) { this.renderNoClass(view); return; }
    const c = Store.currentClass();
    const all = Store.studentsOf(classId, true);
    const active = all.filter(s => s.active);
    const warned = all.filter(s => s.active && Store.dupWarning(s));

    const page = el('div', { class: 'roster-page' });
    const head = el('div', { class: 'page-head' });
    // 顶栏已显示「名单管理」，这里不再重复大标题，只留班级摘要与关键数字
    head.appendChild(el('div', { class: 'page-desc roster-intro', text: c.name }));
    // 关键数字收成一行轻量胶囊：已停用 / 同名提醒为 0 时不占位，把版面让给名单表
    const stats = el('div', { class: 'stat-row' });
    stats.appendChild(this.stat(active.length, '在册'));
    const offCount = all.filter(s => !s.active).length;
    if (offCount) stats.appendChild(this.stat(offCount, '已停用'));
    if (warned.length) stats.appendChild(this.stat(warned.length, '同名提醒', true));
    head.appendChild(stats);
    head.appendChild(el('div', { class: 'spacer' }));
    const acts = el('div', { class: 'head-actions' });
    acts.appendChild(el('button', { class: 'btn sm', text: '导入名单', onclick: () => App.navigate('#/import') }));
    acts.appendChild(el('button', { class: 'btn sm', text: '导出名单', onclick: () => this.exportCSV() }));

    // 四个班级操作收进一个「班级设置」下拉，与学生操作同处顶部一行
    const clsWrap = el('div', { class: 'class-settings' });
    const clsBtn = el('button', { class: 'btn sm class-settings-btn', 'aria-expanded': 'false' },
      '班级设置', el('span', { class: 'cs-caret', html: UI_ICONS.chevronDown }));
    const clsMenu = el('div', { class: 'class-settings-menu' });
    const closeMenu = () => { clsWrap.classList.remove('open'); clsBtn.setAttribute('aria-expanded', 'false'); };
    const menuItem = (label, fn, cls = '') => {
      clsMenu.appendChild(el('div', { class: 'class-menu-item ' + cls, text: label, onclick: () => { closeMenu(); fn(); } }));
    };
    menuItem('新建班级', () => openClassDialog());
    menuItem('重命名当前班级', () => openClassDialog(c));
    menuItem('复制班级（仅名单）', () => {
      const name = c.name + '（副本）';
      const r = Store.createClass(name, { copyFrom: c.id });
      if (r.error) toast(r.error); else { App.routeChange(); toast('已复制班级名单'); }
    });
    clsMenu.appendChild(el('div', { class: 'class-menu-sep' }));
    menuItem(c.archived ? '恢复班级' : '归档班级', () => {
      confirmDialog(c.archived ? '恢复班级' : '归档班级', c.archived ? '恢复后该班级可正常使用。' : '有记录的班级不能删除，只能归档。归档后不影响历史记录。', () => {
        Store.setClassArchived(c.id, !c.archived); App.routeChange(); toast(c.archived ? '已恢复' : '已归档');
      }, { yesLabel: '确定' });
    }, 'cs-danger');
    clsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = clsWrap.classList.contains('open');
      $$('.class-settings.open').forEach(x => { x.classList.remove('open'); x.querySelector('.class-settings-btn')?.setAttribute('aria-expanded', 'false'); });
      if (!open) { clsWrap.classList.add('open'); clsBtn.setAttribute('aria-expanded', 'true'); }
    });
    if (!this._clsMenuBound) {
      document.addEventListener('click', (e) => {
        if (!e.target.closest('.class-settings')) $$('.class-settings.open').forEach(x => { x.classList.remove('open'); x.querySelector('.class-settings-btn')?.setAttribute('aria-expanded', 'false'); });
      });
      this._clsMenuBound = true;
    }
    clsWrap.appendChild(clsBtn); clsWrap.appendChild(clsMenu);
    acts.appendChild(clsWrap);

    acts.appendChild(el('button', { class: 'btn sm primary', text: '新增学生', onclick: () => this.studentDialog() }));
    head.appendChild(acts);
    page.appendChild(head);

    const toolbar = el('div', { class: 'toolbar' });
    const searchWrap = el('div', { class: 'search-wrap' });
    searchWrap.innerHTML = `<span class="search-ico">${UI_ICONS.search}</span>`;
    const search = el('input', { class: 'input', placeholder: '搜索姓名或学号…', value: this.search });
    search.addEventListener('input', () => { this.search = search.value; this.renderTable(tableHost); });
    searchWrap.appendChild(search); toolbar.appendChild(searchWrap);
    const filters = [['all', '全部']];
    if (warned.length) filters.push(['warn', '同名提醒']);
    if (offCount) filters.push(['off', '已停用']);
    if (!filters.some(([v]) => v === this.filter)) this.filter = 'all';
    filters.forEach(([v, label]) => {
      const chip = el('button', { class: 'chip' + (this.filter === v ? ' on' : ''), text: label });
      chip.addEventListener('click', () => {
        this.filter = v;
        $$('.toolbar .chip', page).forEach(x => x.classList.remove('on'));
        chip.classList.add('on');
        this.renderTable(tableHost);
      });
      toolbar.appendChild(chip);
    });
    page.appendChild(toolbar);

    const tableHost = el('div');
    page.appendChild(tableHost);
    this.renderTable(tableHost);

    const archived = Store.classes().filter(x => x.archived);
    if (archived.length) {
      page.appendChild(el('div', { class: 'field-hint', text: `已归档：${archived.map(x => x.name).join('、')}（在顶栏班级切换中可恢复使用）` }));
    }

    view.appendChild(page);
  },

  renderNoClass(view) {
    const page = el('div', { class: 'roster-page' });
    page.appendChild(el('h1', { class: 'page-title', text: '名单管理' }));
    const box = el('div', { class: 'empty-card', style: 'margin-top:32px' });
    box.innerHTML = `<h3>还没有班级</h3><p>先新建一个班级，或直接导入带「班级」列的名单。</p>
      <button class="btn primary" id="roster-new-class">新建班级</button>
      <button class="btn" id="roster-import" style="margin-left:10px">导入名单</button>`;
    box.querySelector('#roster-new-class').addEventListener('click', () => openClassDialog());
    box.querySelector('#roster-import').addEventListener('click', () => App.navigate('#/import'));
    page.appendChild(box);
    view.appendChild(page);
  },

  stat(n, label, warn = false) {
    const d = el('div', { class: 'stat' + (warn ? ' warn' : '') });
    d.appendChild(el('span', { class: 's-label', text: label }));
    d.appendChild(el('b', { class: 's-num', text: String(n) }));
    d.appendChild(el('span', { class: 's-unit', text: '人' }));
    return d;
  },

  renderTable(host) {
    host.innerHTML = '';
    const classId = Store.state.currentClassId;
    const allStudents = Store.studentsOf(classId, true);
    // 区分名整列都没填时隐藏，避免满屏「—」；一旦有人填了区分名再出现
    const hasAlias = allStudents.some(s => s.alias);
    let list = allStudents;
    const q = this.search.trim().toLowerCase();
    if (q) list = list.filter(s => s.name.toLowerCase().includes(q) || String(s.studentNo).includes(q) || (s.alias || '').includes(q));
    if (this.filter === 'warn') list = list.filter(s => s.active && Store.dupWarning(s));
    if (this.filter === 'off') list = list.filter(s => !s.active);

    // 筛选变化后剔除已不可见的选择，防止批量操作误伤被筛掉的学生
    const visibleIds = new Set(list.map(s => s.id));
    for (const id of Array.from(this.selected)) if (!visibleIds.has(id)) this.selected.delete(id);

    const wrap = el('div', { class: 'table-wrap' });
    const table = el('table', { class: 'data' });
    const cols = hasAlias ? 6 : 5;
    table.innerHTML = `<thead><tr>
      <th class="cell-check"><input type="checkbox" class="row-check" aria-label="全选当前结果"></th>
      <th>学号</th><th>姓名</th>${hasAlias ? '<th>区分名</th>' : ''}<th>状态</th><th style="text-align:right">操作</th>
    </tr></thead>`;
    const tbody = el('tbody');
    if (!list.length) {
      const tr = el('tr'); const td = el('td', { colspan: cols, class: 'table-empty' });
      td.appendChild(el('div', { text: '没有符合条件的学生' }));
      if (this.search.trim() || this.filter !== 'all') {
        td.appendChild(el('button', {
          class: 'btn sm', text: '清空筛选', style: 'margin-top:12px',
          onclick: () => { this.search = ''; this.filter = 'all'; App.routeChange(); },
        }));
      }
      tr.appendChild(td); tbody.appendChild(tr);
    }
    for (const s of list) {
      const warning = Store.dupWarning(s);
      const tr = el('tr', { class: (warning ? 'row-warn ' : '') + (!s.active ? 'row-off' : '') + (this.selected.has(s.id) ? ' row-selected' : '') });

      const checkTd = el('td', { class: 'cell-check' });
      const cb = el('input', { type: 'checkbox', class: 'row-check', 'aria-label': `选择 ${s.name}` });
      cb.checked = this.selected.has(s.id);
      cb.addEventListener('change', () => {
        if (cb.checked) this.selected.add(s.id); else this.selected.delete(s.id);
        this.renderTable(host);
      });
      checkTd.appendChild(cb); tr.appendChild(checkTd);

      tr.appendChild(el('td', { class: 'cell-no', text: s.studentNo || '—' }));
      const nameTd = el('td', { class: 'cell-name' });
      nameTd.appendChild(document.createTextNode(s.name));
      if (warning) nameTd.appendChild(el('span', { class: 'badge warn warn-mark', text: '同名', title: warning, style: 'margin-left:6px' }));
      tr.appendChild(nameTd);
      if (hasAlias) tr.appendChild(el('td', { class: 'cell-alias', text: s.alias || '—' }));
      const statusTd = el('td');
      statusTd.appendChild(el('span', { class: s.active ? 'badge ok' : 'badge mute', text: s.active ? '在册' : '已停用' }));
      tr.appendChild(statusTd);

      const opTd = el('td'); const ops = el('div', { class: 'row-actions' });
      ops.appendChild(el('button', { class: 'mini-btn', text: '编辑', onclick: () => this.studentDialog(s) }));
      if (s.active) {
        const del = el('button', { class: 'mini-btn danger', text: '停用' });
        del.addEventListener('click', () => confirmDialog('停用学生', `停用「${escapeHtml(Store.fullDisplayLabel(s))}」？抽到过的学生不能彻底删除，只能停用。`, () => {
          Store.deactivateStudent(s.id); App.routeChange(); toast('已停用');
        }, { danger: true, yesLabel: '停用' }));
        ops.appendChild(del);
      } else {
        const restore = el('button', { class: 'mini-btn', text: '启用' });
        restore.addEventListener('click', () => confirmDialog('启用学生', `重新启用「${escapeHtml(Store.fullDisplayLabel(s))}」？该生会重新进入随机点名范围。`, () => {
          Store.activateStudent(s.id); App.routeChange(); toast('已启用');
        }, { yesLabel: '启用' }));
        ops.appendChild(restore);
      }
      opTd.appendChild(ops); tr.appendChild(opTd);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody); wrap.appendChild(table); host.appendChild(wrap);

    // 全选状态（只针对当前筛选结果）
    const headAll = table.querySelector('.cell-check .row-check');
    headAll.checked = list.length > 0 && list.every(s => this.selected.has(s.id));
    headAll.indeterminate = !headAll.checked && list.some(s => this.selected.has(s.id));
    headAll.addEventListener('change', () => {
      for (const s of list) { if (headAll.checked) this.selected.add(s.id); else this.selected.delete(s.id); }
      this.renderTable(host);
    });

    // 批量操作条：有选择时才浮出
    if (this.selected.size) {
      const bar = el('div', { class: 'batch-bar' });
      bar.appendChild(el('span', { class: 'batch-count', text: `已选 ${this.selected.size} 人` }));
      const deact = el('button', { class: 'mini-btn danger', text: '批量停用' });
      deact.addEventListener('click', () => confirmDialog('批量停用', `将选中的 ${this.selected.size} 名学生设为停用？停用后不再进入点名范围。`, () => {
        const n = Store.setStudentsActive(Array.from(this.selected), false);
        this.selected.clear(); App.routeChange(); toast(`已停用 ${n} 人`);
      }, { danger: true, yesLabel: '停用' }));
      const act = el('button', { class: 'mini-btn', text: '批量启用' });
      act.addEventListener('click', () => confirmDialog('批量启用', `将选中的 ${this.selected.size} 名学生重新启用？启用后会进入点名范围。`, () => {
        const n = Store.setStudentsActive(Array.from(this.selected), true);
        this.selected.clear(); App.routeChange(); toast(`已启用 ${n} 人`);
      }, { yesLabel: '启用' }));
      const clear = el('button', { class: 'mini-btn', text: '取消选择', onclick: () => { this.selected.clear(); this.renderTable(host); } });
      bar.appendChild(deact); bar.appendChild(act); bar.appendChild(clear);
      host.appendChild(bar);
    }
  },

  studentDialog(student = null) {
    const classId = Store.state.currentClassId;
    const box = el('div');
    const mk = (label, value, ph = '') => {
      const f = el('div', { class: 'field' });
      f.appendChild(el('label', { text: label }));
      const inp = el('input', { class: 'input', value: value ?? '', placeholder: ph });
      f.appendChild(inp); box.appendChild(f); return inp;
    };
    const noInp = mk('学号（可选，保留前导零）', student?.studentNo, '例如 0012');
    const nameInp = mk('姓名 *', student?.name, '例如 张三');
    const aliasInp = mk('区分名（同名时填写）', student?.alias, '例如 小个子');
    box.appendChild(el('div', { class: 'field-hint', text: '学号会原样保留，0012 不会变成 12。' }));

    showModal({
      title: student ? '编辑学生' : '新增学生', body: box,
      buttons: [
        { label: '取消', cls: 'ghost' },
        { label: '保存', cls: 'primary', onClick: () => {
          // 编辑时保留原状态，避免把已停用学生悄悄激活
          const data = { studentNo: noInp.value, name: nameInp.value, alias: aliasInp.value, active: student ? student.active : true };
          const r = student ? Store.updateStudent(student.id, data) : Store.addStudent(classId, data);
          if (r.error) { toast(r.error); return false; }
          if (r.warning) toast(r.warning, 3500);
          App.routeChange(); toast('已保存');
        } },
      ],
    });
    setTimeout(() => nameInp.focus(), 50);
  },

  exportCSV() {
    const classId = Store.state.currentClassId;
    const c = Store.currentClass();
    const rows = [['学号', '姓名', '区分名', '状态']];
    Store.studentsOf(classId, true).forEach(s => {
      rows.push([s.studentNo, s.name, s.alias, s.active ? '在册' : '停用']);
    });
    downloadFile(`${c.name}-名单.csv`, toCSV(rows), 'text/csv;charset=utf-8');
    toast('名单表格已导出');
  },
};

/* ============ 导入向导页 ============ */
const ImporterPage = {
  state: {
    source: 'file', // file | paste
    files: [], rows: null, headerInfo: null, mapping: null,
    preview: null, encoding: '', garbled: false, targetClassId: null,
    step: 1, backfillChoice: null, committed: false,
  },

  render(view) {
    const s = this.state;
    s.targetClassId = s.targetClassId || Store.state.currentClassId;
    const page = el('div', { class: 'import-page' });
    page.appendChild(this.stepsBar());
    const card = el('div', { class: 'import-card' });
    if (s.step === 1) card.appendChild(this.step1());
    else if (s.step === 2) card.appendChild(this.step2());
    else if (s.step === 3) card.appendChild(this.step3());
    page.appendChild(card);
    view.appendChild(page);
  },

  reset() {
    this.state = {
      source: 'file', files: [], rows: null, headerInfo: null, mapping: null,
      preview: null, encoding: '', garbled: false, targetClassId: Store.state.currentClassId,
      step: 1, backfillChoice: null, committed: false,
    };
  },

  goto(step) { this.state.step = step; App.routeChange(); },

  stepsBar() {
    const s = this.state;
    const bar = el('div', { class: 'steps' });
    const labels = ['选择文件', '确认列名', '检查名单'];
    labels.forEach((l, i) => {
      const n = i + 1;
      const step = el('div', { class: 'step' + (s.step === n ? ' on' : '') + (s.step > n ? ' done' : '') });
      step.innerHTML = `<span class="sn">${n}</span><span>${l}</span>`;
      bar.appendChild(step);
      if (i < labels.length - 1) bar.appendChild(el('div', { class: 'step-line' + (s.step > n ? ' done' : '') }));
    });
    return bar;
  },

  step1() {
    const s = this.state;
    const box = el('div');
    box.appendChild(el('h3', { text: '导入名单' }));
    box.appendChild(el('p', { text: '支持 Excel 表格、CSV 文件或直接粘贴。只有「姓名」必须填写。' }));

    const tabs = el('div', { class: 'seg source-tabs' });
    [['file', '选择文件'], ['paste', '粘贴表格']].forEach(([v, label]) => {
      const b = el('button', { class: s.source === v ? 'on' : '', text: label });
      b.addEventListener('click', () => { s.source = v; App.routeChange(); });
      tabs.appendChild(b);
    });
    box.appendChild(tabs);

    if (s.source === 'file') {
      const drop = el('div', { class: 'file-drop' });
      drop.innerHTML = `<div class="fd-ico">${UI_ICONS.upload}</div><div class="fd-title">点击选择文件（可多选）</div><div class="fd-sub">支持 .xlsx · .csv · .tsv · .txt，旧版 .xls 请另存为新版表格</div>`;
      const input = el('input', { type: 'file', multiple: true, accept: '.xlsx,.csv,.tsv,.txt', style: 'display:none' });
      drop.addEventListener('click', () => input.click());
      input.addEventListener('change', async () => {
        const files = Array.from(input.files || []);
        if (!files.length) return;
        toast('正在读取文件…');
        const combined = [];
        for (const f of files) {
          try {
            const parsed = await Importer.parseFile(f);
            combined.push({ name: f.name, ...parsed });
          } catch (e) { toast(`${f.name}：${e.message}`, 4200); }
        }
        if (!combined.length) return;
        s.files = combined;
        s.encoding = combined[0].encoding; s.garbled = combined[0].garbled;
        s.rows = combined.flatMap(x => x.rows);
        s.headerInfo = Importer.detectHeaders(s.rows);
        s.mapping = null;
        s.step = 2; App.routeChange();
      });
      box.appendChild(drop); box.appendChild(input);
      if (s.files.length) {
        const chips = el('div', { class: 'file-chips' });
        s.files.forEach((f, i) => {
          const chip = el('div', { class: 'file-chip', html: `<span class="fc-ico">${UI_ICONS.file}</span><span>${escapeHtml(f.name)}</span> <span style="color:var(--ink-faint)">${f.rows.length} 行</span>` });
          chip.appendChild(el('span', { class: 'fx', text: '移除', onclick: () => {
            s.files.splice(i, 1);
            // 移除后必须按剩余文件重算行数据与表头，否则会把已移除文件的名单一起导进去
            if (s.files.length) {
              s.encoding = s.files[0].encoding; s.garbled = s.files[0].garbled;
              s.rows = s.files.flatMap(x => x.rows);
              s.headerInfo = Importer.detectHeaders(s.rows);
            } else {
              s.encoding = ''; s.garbled = false; s.rows = null; s.headerInfo = null;
            }
            s.mapping = null;
            App.routeChange();
          } }));
          chips.appendChild(chip);
        });
        box.appendChild(chips);
        if (s.rows) {
          box.appendChild(el('div', { style: 'margin-top:14px' }));
          box.appendChild(el('button', { class: 'btn primary', text: '下一步：确认列名', onclick: () => { s.mapping = null; this.goto(2); } }));
        }
      }
    } else {
      const ta = el('textarea', { class: 'textarea paste-area', placeholder: '从 Excel 复制区域后，直接粘贴到这里…\n示例：\n学号\t姓名\t班级\n0012\t张三\t高三(1)班' });
      ta.value = s.pasteText || '';
      ta.addEventListener('input', () => { s.pasteText = ta.value; });
      box.appendChild(ta);
      box.appendChild(el('button', { class: 'btn primary', text: '确认列名', style: 'margin-top:12px', onclick: () => {
        if (!ta.value.trim()) { toast('请先粘贴内容'); return; }
        const parsed = Importer.parsePaste(ta.value);
        s.rows = parsed.rows; s.encoding = '粘贴'; s.garbled = false;
        s.headerInfo = Importer.detectHeaders(s.rows);
        s.mapping = null;
        s.step = 2; App.routeChange();
      } }));
    }

    if (s.encoding) {
      box.appendChild(el('div', { class: 'note-box', text: `已读取文件（${s.encoding}）${s.garbled ? '，已自动换用兼容的文字格式，请在下一步确认没有乱码' : ''}。` }));
    }
    return box;
  },

  step2() {
    const s = this.state;
    const box = el('div');
    box.appendChild(el('h3', { text: '确认列名' }));
    const hasHeader = s.headerInfo?.headerRow;
    box.appendChild(el('p', { text: hasHeader ? `共 ${s.rows.length - 1} 行，请确认每一列对应什么。` : '没找到列名，请手动指定每一列是什么；第一行会当作学生数据导入。' }));

    const fields = [['studentNo', '学号'], ['name', '姓名'], ['alias', '区分名'], ['class', '班级']];
    const sample = s.rows[0] || [];
    const mapGrid = el('div', { class: 'map-grid' });
    // 取所有行的最大列数：只看前 5 行会漏掉后面才出现的列
    const colCount = s.rows.reduce((m, r) => Math.max(m, r.length), 1);
    if (!s.mapping) s.mapping = {};
    fields.forEach(([field, label]) => {
      const f = el('div', { class: 'map-field' });
      f.appendChild(el('label', { text: label + (field === 'name' ? ' *' : '') }));
      const sel = el('select', { class: 'select' });
      sel.appendChild(el('option', { value: '', text: '（不使用）' }));
      for (let i = 0; i < colCount; i++) {
        const preview = (hasHeader ? s.rows[0][i] : sample[i]) ?? '';
        sel.appendChild(el('option', { value: String(i), text: `第 ${i + 1} 列：${String(preview).slice(0, 12) || '（空）'}` }));
      }
      // 首次进入按表头自动识别；从第 3 步返回时保留老师手动改过的映射
      if (s.mapping[field] === undefined) {
        let init = -1;
        if (hasHeader) {
          const idx = s.headerInfo.mapping.indexOf(field);
          if (idx >= 0) init = idx;
        } else if (field === 'name') init = 0;
        s.mapping[field] = init;
      }
      if (!(s.mapping[field] >= 0 && s.mapping[field] < colCount)) s.mapping[field] = -1;
      sel.value = s.mapping[field] < 0 ? '' : String(s.mapping[field]);
      sel.addEventListener('change', () => { s.mapping[field] = sel.value === '' ? -1 : parseInt(sel.value, 10); });
      f.appendChild(sel); mapGrid.appendChild(f);
    });
    box.appendChild(mapGrid);

    // 目标班级
    const classField = el('div', { class: 'field' });
    classField.appendChild(el('label', { text: '导入到' }));
    const classSel = el('select', { class: 'select' });
    classSel.appendChild(el('option', { value: '__auto__', text: '自动：文件有班级列则按班级分组，否则用当前班级' }));
    Store.classes().forEach(c => classSel.appendChild(el('option', { value: c.id, text: `${c.name}${c.archived ? '（已归档）' : ''}` })));
    classSel.value = s.targetClassId || '__auto__';
    classSel.addEventListener('change', () => { s.targetClassId = classSel.value === '__auto__' ? null : classSel.value; });
    classField.appendChild(classSel);
    classField.appendChild(el('div', { class: 'field-hint', text: '文件中不存在的班级会自动新建。' }));
    box.appendChild(classField);

    const foot = el('div', { style: 'display:flex;justify-content:space-between;margin-top:20px' });
    foot.appendChild(el('button', { class: 'btn', text: '上一步', onclick: () => this.goto(1) }));
    foot.appendChild(el('button', { class: 'btn primary', text: '检查名单', onclick: () => {
      if (s.mapping.name < 0) { toast('请指定「姓名」列'); return; }
      s.preview = Importer.buildPreview(s.rows, s.mapping, hasHeader, s.targetClassId);
      this.goto(3);
    } }));
    box.appendChild(foot);
    return box;
  },

  step3() {
    const s = this.state;
    const box = el('div');
    const p = s.preview;
    box.appendChild(el('h3', { text: '检查名单' }));
    box.appendChild(el('p', { text: `共 ${p.counts.total} 行。红色表示这一行不能导入，黄色表示需要你确认。` }));

    if (p.errors.length) {
      const errBox = el('div', { class: 'err-list' });
      p.errors.slice(0, 30).forEach(e => errBox.appendChild(el('div', { class: 'e-item', text: e })));
      if (p.errors.length > 30) errBox.appendChild(el('div', { class: 'e-item', text: `…还有 ${p.errors.length - 30} 条错误` }));
      box.appendChild(errBox);
    }
    if (p.warnings.length) {
      p.warnings.forEach(w => box.appendChild(el('div', { class: 'note-box', text: w })));
    }

    // 批量单选：有学号但库里有唯一同名无学号学生 → 补录学号 or 新学生
    s.backfillCandidates = this.findBackfillCandidates(p);
    if (s.backfillCandidates.length) {
      const bf = el('div', { class: 'field' });
      bf.appendChild(el('div', { class: 'field-label', text: `发现 ${s.backfillCandidates.length} 条记录：文件里有学号，但名单里已有同名却没填学号的学生。请一次决定这批学生怎么处理：` }));
      const seg = el('div', { class: 'seg', id: 'backfill-seg' });
      [['fill', '补录学号（推荐）'], ['new', '作为新学生']].forEach(([v, label]) => {
        const b = el('button', { text: label, class: (s.backfillChoice === v || (!s.backfillChoice && v === 'fill') ? 'on' : '') });
        b.addEventListener('click', () => { s.backfillChoice = v; $$('#backfill-seg button').forEach(x => x.classList.remove('on')); b.classList.add('on'); });
        seg.appendChild(b);
      });
      if (!s.backfillChoice) s.backfillChoice = 'fill';
      bf.appendChild(seg); box.appendChild(bf);
    }

    // 预览表
    const scroll = el('div', { class: 'preview-scroll' });
    const table = el('table', { class: 'preview' });
    table.innerHTML = `<thead><tr><th>行</th><th>班级</th><th>学号</th><th>姓名</th><th>区分名</th><th>结果</th></tr></thead>`;
    const tb = el('tbody');
    p.rows.slice(0, 200).forEach(r => {
      const cls = r.errors.length ? 'err' : (r.warnings.length ? 'warn' : '');
      const tr = el('tr', { class: cls });
      tr.innerHTML = `<td>${r.line}</td><td>${escapeHtml(r.className || (Store.getClass(r.classId)?.name || '当前班级'))}</td>
        <td>${escapeHtml(r.studentNo || '—')}</td><td>${escapeHtml(r.name || '（空）')}</td>
        <td>${escapeHtml(r.alias || '—')}</td>
        <td>${r.errors.length ? '不能导入' : (r.warnings.length ? '需确认' : '没问题')}</td>`;
      if (r.errors.length || r.warnings.length) tr.title = [...r.errors, ...r.warnings].join('\n');
      tb.appendChild(tr);
    });
    if (p.rows.length > 200) tb.appendChild(el('tr', { html: `<td colspan="6" style="text-align:center;color:var(--ink-faint)">仅显示前 200 行…</td>` }));
    table.appendChild(tb); scroll.appendChild(table); box.appendChild(scroll);

    // 选项
    const opt = el('label', { style: 'display:flex;gap:8px;align-items:center;margin:14px 0;font-size:13px' });
    const chk = el('input', { type: 'checkbox', id: 'mark-missing-inactive' });
    opt.appendChild(chk); opt.appendChild(document.createTextNode('文件中没有的学生标记为停用'));
    box.appendChild(opt);

    const foot = el('div', { style: 'display:flex;justify-content:space-between;margin-top:12px;flex-wrap:wrap;gap:10px' });
    foot.appendChild(el('button', { class: 'btn', text: '上一步', onclick: () => this.goto(2) }));
    const actions = el('div', { style: 'display:flex;gap:8px' });
    actions.appendChild(el('button', { class: 'btn', text: '复制问题清单', onclick: () => {
      const txt = p.errors.join('\n') || '没有问题';
      navigator.clipboard?.writeText(txt).then(() => toast('已复制')).catch(() => toast('复制失败'));
    } }));
    const blocked = p.errors.length > 0;
    const confirm = el('button', { class: 'btn primary', text: blocked ? '有问题行，暂不能导入' : '确认导入', disabled: blocked, onclick: () => this.commit(chk.checked) });
    actions.appendChild(confirm); foot.appendChild(actions);
    box.appendChild(foot);
    return box;
  },

  findBackfillCandidates(preview) {
    const list = [];
    for (const r of preview.rows) {
      if (r.errors.length || !r.studentNo) continue;
      // 空班级 / 未指定班级时 r.classId 为 null，不能直接调用 startsWith
      const rawClass = r.classId == null ? '' : String(r.classId);
      const classId = rawClass.startsWith('__NEW__') ? null : (rawClass || Store.state.currentClassId);
      if (!classId) continue;
      const same = Store.studentsOf(classId, true).filter(s => s.name === r.name && !String(s.studentNo ?? '').trim() && s.active);
      if (same.length === 1) list.push({ row: r, student: same[0] });
    }
    return list;
  },

  commit(markMissingInactive) {
    const s = this.state, p = s.preview;
    if (p.errors.length) { toast('有问题行，未导入'); return; }
    const result = { add: 0, update: 0, skip: 0, warn: 0 };
    const createdClasses = new Set();
    const touchedByClass = new Map();
    const prevCurrentId = Store.state.currentClassId;

    // 补录学号决策
    const fillSet = new Set();
    if (s.backfillChoice === 'fill') s.backfillCandidates.forEach(c => fillSet.add(c.row.line));

    for (const r of p.rows) {
      let classId = r.classId;
      if (classId === null || classId === undefined || classId === '__auto__' || classId === '') classId = Store.state.currentClassId;
      if (typeof classId === 'string' && classId.startsWith('__NEW__')) {
        const name = classId.slice('__NEW__'.length);
        const existing = Store.activeClasses().find(c => c.name === name);
        if (existing) classId = existing.id;
        else {
          const cr = Store.createClass(name);
          classId = cr.classInfo.id; createdClasses.add(classId);
        }
      }
      if (!Store.getClass(classId)) { result.skip++; continue; }
      if (!touchedByClass.has(classId)) touchedByClass.set(classId, new Set());

      const data = { name: r.name, studentNo: r.studentNo, alias: r.alias };
      let existing = null;
      if (r.studentNo) existing = Store.findByKey(classId, `no|${r.studentNo}`);
      if (!existing) {
        const key = `name|${r.name}${r.alias ? '#' + r.alias : ''}`;
        existing = Store.findByKey(classId, key);
        // 补录学号：把唯一同名无学号学生补上学号
        if (!existing && fillSet.has(r.line)) {
          const cand = s.backfillCandidates.find(c => c.row.line === r.line);
          if (cand && Store.getStudent(cand.student.id)) {
            const upd = Store.updateStudent(cand.student.id, { ...cand.student, studentNo: r.studentNo, alias: data.alias || cand.student.alias });
            if (!upd.error) { existing = upd.student; result.update++; }
          }
        }
      }
      if (existing && fillSet.has(r.line) && !String(existing.studentNo ?? '').trim()) {
        const cand = s.backfillCandidates.find(c => c.row.line === r.line);
        if (cand && Store.getStudent(cand.student.id)) {
          const upd = Store.updateStudent(cand.student.id, { ...cand.student, studentNo: r.studentNo });
          if (!upd.error) existing = upd.student;
        }
      }

      if (existing) {
        // 未提供的列不覆盖已有值
        const merged = {
          name: data.name || existing.name,
          studentNo: data.studentNo || existing.studentNo || '',
          alias: data.alias || existing.alias || '',
          active: existing.active,
        };
        const upd = Store.updateStudent(existing.id, merged);
        if (!upd.error) result.update++; else result.skip++;
      } else {
        const add = Store.addStudent(classId, data);
        if (!add.error) { result.add++; if (add.warning) result.warn++; } else result.skip++;
      }
      touchedByClass.get(classId).add(r.studentNo ? `no|${r.studentNo}` : `name|${r.name}${r.alias ? '#' + r.alias : ''}`);
    }

    if (markMissingInactive) {
      for (const [classId, keys] of touchedByClass) {
        Store.studentsOf(classId, true).forEach(st => {
          if (!st.active) return;
          const key = Store.businessKey(st);
          if (!keys.has(key)) Store.deactivateStudent(st.id);
        });
      }
    }
    // Store.createClass 会把当前班级切到新建的班级；导入顺带建班时不应悄悄换掉老师正在用的班级
    const prevCur = prevCurrentId ? Store.getClass(prevCurrentId) : null;
    if (prevCur && !prevCur.archived) Store.state.currentClassId = prevCurrentId;
    Store.save();
    // 导入完成后向导回到第一步，避免停留在旧的「检查名单」页被重复提交
    this.reset();
    App.routeChange();
    this.showSummary(result, createdClasses.size);
  },

  showSummary(result, newClasses) {
    const box = el('div');
    box.appendChild(el('h3', { text: '导入完成' }));
    const grid = el('div', { class: 'summary-grid' });
    [['add', '新增'], ['update', '更新'], ['skip', '跳过'], ['warn', '需确认']].forEach(([k, label]) => {
      const d = el('div', { class: `summary-box ${k === 'add' ? 'add' : k === 'warn' ? 'warn' : ''}` });
      d.appendChild(el('div', { class: 'n', text: String(result[k]) }));
      d.appendChild(el('div', { class: 'l', text: label })); grid.appendChild(d);
    });
    box.appendChild(grid);
    box.appendChild(el('div', { class: 'note-box', text: newClasses ? `已自动新建 ${newClasses} 个班级。` : '数据已保存到本机浏览器。请定期到「设置」里的备份功能导出备份。' }));
    showModal({
      title: '导入结果', body: box,
      buttons: [
        { label: '留在导入页', cls: 'ghost' },
        { label: '去名单管理', cls: 'primary', onClick: () => { this.reset(); App.navigate('#/roster'); } },
      ],
    });
  },
};

window.Roster = Roster;
window.ImporterPage = ImporterPage;
