/* ============ 外壳：路由 / 首页 / 顶栏 / 抽屉 ============ */

/* 工具模块注册表（首页由它自动生成） */
const TOOLS = [
  {
    id: 'fate-draw',
    title: '随便点',
    description: '光点聚成姓名，揭晓今日人选',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.8l1.9 5.1 5.1 1.9-5.1 1.9L12 16.8l-1.9-5.1L5 9.8l5.1-1.9L12 2.8z"/><circle cx="18.5" cy="16.5" r="1.1"/><circle cx="5.5" cy="17.5" r="1.1"/><path d="M9.5 20.2h5"/></svg>',
    requiresClass: true,
    mount: (root, ctx) => FateDraw.mount(root, ctx),
    unmount: () => FateDraw.unmount(),
  },
  {
    id: 'countdown', title: '课堂计时', description: '选好时长，立即开始计时',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.6"/><path d="M12 6.8V12l3.5 2.1"/></svg>',
    requiresClass: false,
    mount: (root, ctx) => Countdown.mount(root, ctx),
    unmount: () => Countdown.unmount(),
  },
  {
    id: 'group', title: '随机分组', description: '一键把全班分成小组',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="7" r="2.3"/><circle cx="18" cy="7" r="2.3"/><circle cx="12" cy="17" r="2.3"/><path d="M8 8.4l2.4 6M16 8.4l-2.4 6M8.4 7h7.2"/></svg>',
    requiresClass: true,
    mount: (root, ctx) => GroupTool.mount(root, ctx),
    unmount: () => GroupTool.unmount(),
  },
];

const App = {
  currentTool: null,
  route: '',
  projectionTimer: null,

  init() {
    Store.load();
    this.applyDisplaySettings();
    this.bindTopbar();
    this.startClock();
    window.addEventListener('hashchange', () => this.routeChange());
    this.routeChange();
    this.maybeBackupTip();
    this.initDesktop();
  },

  /* ---------- 桌面版：悬浮球入口与跨窗口同步 ---------- */
  initDesktop() {
    // 跨窗口同步：桌面版走 Tauri 事件，浏览器多标签页走 storage 事件，统一在这里注册
    DesktopBridge.onSync((info) => this.onPeerSync(info));
    if (!DesktopBridge.isDesktop()) return;
    document.body.classList.add('is-desktop');
    const barBtn = $('#tb-bar');
    if (barBtn) barBtn.addEventListener('click', () => DesktopBridge.toggleOrb());
  },

  /* 悬浮条窗口改动了同一份本地数据：重新读取并刷新当前页面 */
  onPeerSync(info) {
    if (!info || info.from === 'main') return;
    Store.load();
    this.applyDisplaySettings();
    if (document.body.classList.contains('in-fate') && this.currentTool) FateDraw.syncFromStorage?.();
    if (document.body.classList.contains('in-countdown') && this.currentTool) Countdown.syncFromStorage?.();
    if (document.body.classList.contains('in-group') && this.currentTool) GroupTool.syncFromStorage?.();
    this.setTopbar($('#tb-title').textContent, $('#tb-sub').textContent);
  },

  startClock() {
    const tick = () => {
      const node = $('#tb-clock'); if (!node) return;
      const d = new Date();
      const days = ['日', '一', '二', '三', '四', '五', '六'];
      node.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 周${days[d.getDay()]}`;
    };
    tick();
    setInterval(tick, 20000);
  },

  applyDisplaySettings() {
    const s = Store.settings();
    const theme = s.theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.motion = s.motion || 'full';
    const themeBtn = $('#tb-theme');
    if (themeBtn) {
      const tip = theme === 'dark' ? '切换到亮色主题' : '切换到暗色主题';
      themeBtn.title = tip;
      themeBtn.setAttribute('aria-label', tip);
    }
  },

  toggleTheme() {
    const next = Store.settings().theme === 'dark' ? 'light' : 'dark';
    Store.setSetting('theme', next);
    this.applyDisplaySettings();
    toast(next === 'dark' ? '灯关了，已切到暗色' : '灯亮了，已切到亮色');
  },

  navigate(hash) { location.hash = hash; },

  routeChange() {
    // 卸载当前工具
    if (this.currentTool) {
      try { this.currentTool.unmount(); } catch (e) { console.warn(e); }
      this.currentTool = null;
    }
    // 首页组件也要卸载：考勤 Dock 挂在 body 上，只清 view 会残留
    if (this.currentView) {
      try { this.currentView.unmount(); } catch (e) { console.warn(e); }
      this.currentView = null;
    }
    closeDrawer();
    this.showTopbar();   // 离开点名页时把投影模式藏起的顶栏恢复，避免下一页没顶栏
    const hash = location.hash || '#/home';
    this.route = hash;
    const view = $('#view');
    view.innerHTML = '';

    if (hash === '#/home' || hash === '#') {
      this.renderHome(view);
      this.setTopbar('点到为止', '');
    } else if (hash === '#/roster') {
      Roster.render(view);
      this.setTopbar('名单管理', '');
    } else if (hash === '#/import') {
      ImporterPage.render(view);
      this.setTopbar('导入名单', '');
    } else if (hash.startsWith('#/tool/')) {
      const id = hash.slice('#/tool/'.length);
      const tool = TOOLS.find(t => t.id === id);
      if (!tool) { this.navigate('#/home'); return; }
      if (tool.requiresClass && !Store.currentClass()) {
        toast('请先创建或导入一个班级'); this.navigate('#/home'); return;
      }
      view.classList.add('no-scroll');
      const stage = el('div');
      view.appendChild(stage);
      const ctx = this.makeToolContext(id);
      if (!tool.soon) {
        this.currentTool = { unmount: tool.unmount };
        tool.mount(stage, ctx);
        Store.state.recentTools = [id, ...(Store.state.recentTools || []).filter(x => x !== id)].slice(0, 5);
        Store.save();
      } else {
        stage.innerHTML = `<div style="display:grid;place-items:center;height:100%;text-align:center"><div><div style="font-size:20px;font-weight:700;margin-bottom:12px">即将推出</div><h2>${tool.title}</h2><p style="color:var(--ink-soft)">${tool.description}</p><button class="btn" onclick="location.hash='#/home'">返回首页</button></div></div>`;
      }
      this.setTopbar(tool.title, '');
      document.body.classList.add('in-tool');
      document.body.classList.toggle('in-fate', id === 'fate-draw');
      document.body.classList.toggle('in-countdown', id === 'countdown');
      document.body.classList.toggle('in-group', id === 'group');
      return;
    } else {
      this.navigate('#/home'); return;
    }
    view.classList.remove('no-scroll');
    document.body.classList.remove('in-tool', 'in-fate', 'in-countdown', 'in-group');
  },

  makeToolContext(toolId) {
    return {
      toolId,
      currentClass: () => Store.currentClass(),
      // 奖池只含出勤学生；缺勤与请假自动排除在点名、分组之外
      students: (classId) => Store.presentStudents(classId),
      settings: Store.settings(),
      random: secureRandom,
      storage: {
        get: () => Store.getToolState(toolId, Store.state.currentClassId),
        set: (v) => Store.setToolState(toolId, Store.state.currentClassId, v),
      },
      toast,
      navigate: (r) => this.navigate(r),
      allStudents: (classId) => Store.studentsOf(classId, true),
      getStudent: (id) => Store.getStudent(id),
      getSetting: (k) => Store.settings()[k],
      setSetting: (k, v) => Store.setSetting(k, v),
      noteUse: () => Store.noteUse(),
    };
  },

  setTopbar(title, sub) {
    $('#tb-title').textContent = title;
    $('#tb-sub').textContent = sub;
    const c = Store.currentClass();
    $('#tb-class-name').textContent = c ? `${c.name} · ${Store.studentsOf(c.id).length}人` : '未选择班级';
    // 首页没有上一级可返回，直接移除返回按钮占位，让 logo 贴到顶栏左侧；工具页再恢复
    const isHome = location.hash === '#/home' || !location.hash;
    $('#tb-back').style.display = isHome ? 'none' : '';
  },

  /* ---------- 首页 = 课堂主控台 ---------- */
  renderHome(view) {
    ConsoleTool.mount(view);
    this.currentView = ConsoleTool;

    // 备份提醒收在主控台底部，与快捷键同排，不再遮挡名单
    if (this.shouldShowBackupTip() && ConsoleTool.backupSlotEl) {
      const badge = el('div', { class: 'foot-backup' });
      badge.innerHTML = '<span class="bb-dot"></span><span class="bb-text">建议备份名单</span>' +
        `<button class="bb-action">备份</button><button class="bb-close" title="不再提示" aria-label="不再提示">${UI_ICONS.x}</button>`;
      badge.querySelector('.bb-action').addEventListener('click', () => openBackupDrawer());
      badge.querySelector('.bb-close').addEventListener('click', () => {
        Store.setSetting('hideBackupTipAt', Date.now()); badge.remove();
      });
      ConsoleTool.backupSlotEl.appendChild(badge);
    }
  },

  shouldShowBackupTip() {
    const s = Store.settings();
    if (s.hideBackupTipAt > Date.now()) return false;
    if (!s.lastBackupAt) return Store.state.students.length > 0;
    return Date.now() - s.lastBackupAt > 7 * 86400000;
  },
  maybeBackupTip() {
    if (location.hash === '#/home' || !location.hash) {
      const s = Store.settings();
      if (s.lastBackupAt === 0 && Store.state.students.length > 0 && !this._backupToasted) {
        this._backupToasted = true;
        setTimeout(() => {
          if (location.hash === '#/home' || !location.hash) {
            toast('数据存在本机浏览器里，请定期备份 · 设置中可导出');
          }
        }, 1600);
      }
    }
  },

  /* ---------- 顶栏事件 ---------- */
  bindTopbar() {
    $('#tb-back').addEventListener('click', () => this.navigate('#/home'));
    $('#tb-class').addEventListener('click', (e) => { e.stopPropagation(); this.toggleClassMenu(); });
    $('#tb-theme').addEventListener('click', () => this.toggleTheme());
    $('#tb-full').addEventListener('click', () => this.toggleFullscreen());
    $('#tb-roster').addEventListener('click', () => this.navigate('#/roster'));
    $('#tb-settings').addEventListener('click', () => openSettingsDrawer());
    $('#drawer-close').addEventListener('click', closeDrawer);
    $('#drawer-backdrop').addEventListener('click', closeDrawer);

    document.addEventListener('click', (e) => {
      const menu = $('#class-menu');
      if (menu && !menu.contains(e.target) && !$('#tb-class').contains(e.target)) menu.remove();
    });
    document.addEventListener('mousemove', () => this.wakeProjection());
    document.addEventListener('fullscreenchange', () => this.onFullscreenChange());
    document.addEventListener('keydown', (e) => this.globalKeys(e));
  },

  toggleClassMenu() {
    const existing = $('#class-menu');
    if (existing) { existing.remove(); return; }
    const menu = el('div', { class: 'class-menu', id: 'class-menu' });
    const classes = Store.classes();
    if (!classes.length) {
      menu.appendChild(el('div', { class: 'class-menu-item', html: `<span style="color:var(--ink-faint)">暂无班级</span>` }));
    }
    for (const c of classes) {
      const item = el('div', { class: 'class-menu-item' + (c.id === Store.state.currentClassId ? ' active' : '') });
      item.innerHTML = `<span class="dot" style="width:8px;height:8px;border-radius:50%;background:${c.archived ? 'var(--ink-faint)' : 'var(--accent)'}"></span>
        <span>${escapeHtml(c.name)}${c.archived ? ' <span class="badge mute">已归档</span>' : ''}</span>
        <span class="cmi-meta">${Store.studentsOf(c.id).length}人</span>`;
      item.addEventListener('click', () => {
        Store.setCurrentClass(c.id); menu.remove();
        this.setTopbar($('#tb-title').textContent, $('#tb-sub').textContent);
        this.routeChange();
      });
      menu.appendChild(item);
    }
    menu.appendChild(el('div', { class: 'class-menu-sep' }));
    const add = el('div', { class: 'class-menu-item', text: '新建班级' });
    add.addEventListener('click', () => { menu.remove(); openClassDialog(); });
    menu.appendChild(add);
    const manage = el('div', { class: 'class-menu-item', text: '班级管理 / 归档恢复' });
    manage.addEventListener('click', () => { menu.remove(); this.navigate('#/roster'); });
    menu.appendChild(manage);
    document.body.appendChild(menu);
  },

  toggleFullscreen() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => toast('当前环境不支持全屏'));
    else document.exitFullscreen?.();
  },

  showTopbar() {
    clearTimeout(this.projectionTimer);
    this.projectionTimer = null;
    $('#topbar')?.classList.remove('projection-hide');
  },

  /* 退出全屏后必须恢复顶栏：投影自动隐藏类一旦留下，顶栏会一直停在屏幕外且不可点 */
  onFullscreenChange() {
    if (!document.fullscreenElement) { this.showTopbar(); return; }
    this.wakeProjection();
  },

  wakeProjection() {
    if (!document.body.classList.contains('in-fate') || !document.fullscreenElement) return;
    const tb = $('#topbar');
    tb.classList.remove('projection-hide');
    clearTimeout(this.projectionTimer);
    this.projectionTimer = setTimeout(() => {
      // 定时器触发时可能已经退出全屏或换了页面，再判断一次，避免顶栏被误藏
      if (document.fullscreenElement && document.body.classList.contains('in-fate')) tb.classList.add('projection-hide');
    }, 3000);
  },

  globalKeys(e) {
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if (e.key === 'Escape') {
      if ($('#drawer').classList.contains('open')) { closeDrawer(); return; }
      if ($('.modal-backdrop')) { $('.modal-backdrop .btn.ghost')?.click(); return; }
      if ($('#class-menu')) { $('#class-menu').remove(); return; }
      if (window.FateDraw?.handleEsc) { if (FateDraw.handleEsc()) return; }
      // 桌面版：主窗口没有可关闭的层时，Esc 也用来收起大屏结果层（悬浮球抽的人不经过本页）
      if (DesktopBridge.isDesktop()) DesktopBridge.stageHide();
      if (document.fullscreenElement) { document.exitFullscreen?.(); return; }
      return;
    }
    if (e.key === '?' || (e.key === '/' && e.shiftKey)) { e.preventDefault(); toggleHelp(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      // 只有停留在随便点页面时才响应撤回；其他页面没有点名舞台，调用会空指针
      if (document.body.classList.contains('in-fate') && window.FateDraw?.undo) { e.preventDefault(); FateDraw.undo(); }
      return;
    }
    if (document.body.classList.contains('in-fate')) {
      const k = e.key.toLowerCase();
      if (k === 'f') { e.preventDefault(); this.toggleFullscreen(); }
      else if (k === ' ') { e.preventDefault(); window.FateDraw?.onSpace?.(); }
      else if (k === 'enter') { e.preventDefault(); window.FateDraw?.onEnter?.(); }
    }
  },
};

/* ============ 抽屉通用 ============ */
let drawerHideTimer = null;
function openDrawer(title, contentNode) {
  clearTimeout(drawerHideTimer); // 关闭动画未走完就重新打开时，取消上一次的隐藏定时器
  $('#drawer-title').textContent = title;
  const body = $('#drawer-body'); body.innerHTML = ''; body.appendChild(contentNode);
  $('#drawer').classList.remove('hidden');
  $('#drawer-backdrop').classList.remove('hidden');
  requestAnimationFrame(() => $('#drawer').classList.add('open'));
}
function closeDrawer() {
  $('#drawer').classList.remove('open');
  $('#drawer-backdrop').classList.add('hidden');
  clearTimeout(drawerHideTimer);
  drawerHideTimer = setTimeout(() => $('#drawer').classList.add('hidden'), 280);
}

function openAboutDialog() {
  const version = $('meta[name="app-version"]')?.content || '';
  const body = el('div', { class: 'about' });
  body.innerHTML = `
    <div class="about-hero">
      <div class="about-logo">${logoInlineMarkup()}</div>
      <div class="about-title">点到为止</div>
      <div class="about-tagline">版本 ${escapeHtml(version)}</div>
    </div>
    <div class="about-section">
      <div class="about-label">产品介绍</div>
      <div class="about-p">一套<strong>完全离线</strong>的课堂互动工具，打开即用，不联网、不注册、不采集任何数据，数据保存在你自己的设备上。</div>
    </div>
    <div class="about-section">
      <div class="about-label">常用快捷键</div>
      <div class="about-keys">
        <div class="about-key"><kbd>空格</kbd><span>点名 / 跳过 / 收下</span></div>
        <div class="about-key"><kbd>回车</kbd><span>下一位</span></div>
        <div class="about-key"><kbd>F</kbd><span>全屏</span></div>
        <div class="about-key"><kbd>Esc</kbd><span>取消或关闭</span></div>
        <div class="about-key"><kbd>Ctrl+Z</kbd><span>撤销</span></div>
        <div class="about-key"><kbd>?</kbd><span>快捷键帮助</span></div>
      </div>
    </div>
    <div class="about-section">
      <div class="about-label">版权信息</div>
      <div class="about-p">版权所有 © 2026 超文本实验室 · HyperLab</div>
    </div>`;
  showModal({ title: '关于', body, buttons: [{ label: '知道了', cls: 'primary' }] });
}

// 顶栏品牌标记里的 SVG 即当前 logo，复用它避免两处维护
function logoInlineMarkup() {
  return $('.tb-mark')?.innerHTML || '';
}

function openSettingsDrawer() {
  const s = Store.settings();
  const box = el('div');

  const aboutEntry = el('button', { class: 'about-entry', html: `<span class="ae-mark">${UI_ICONS.info}</span><span>关于点到为止</span><span class="ae-arrow">${UI_ICONS.arrowRight}</span>` });
  aboutEntry.addEventListener('click', () => { closeDrawer(); openAboutDialog(); });
  box.appendChild(aboutEntry);
  box.appendChild(el('div', { class: 'divider' }));

  const themeField = el('div', { class: 'field' });
  themeField.appendChild(el('div', { class: 'field-label', text: '界面主题' }));
  const themeSeg = el('div', { class: 'seg' });
  [['light', '亮色'], ['dark', '暗色']].forEach(([v, label]) => {
    const b = el('button', { text: label });
    if (s.theme === v) b.classList.add('on');
    b.addEventListener('click', () => {
      Store.setSetting('theme', v);
      App.applyDisplaySettings();
      $$('button', themeSeg).forEach(x => x.classList.remove('on')); b.classList.add('on');
    });
    themeSeg.appendChild(b);
  });
  themeField.appendChild(themeSeg);
  box.appendChild(themeField);

  const motionField = el('div', { class: 'field' });
  motionField.appendChild(el('div', { class: 'field-label', text: '动画效果' }));
  const motionSeg = el('div', { class: 'seg' });
  [['full', '完整'], ['reduced', '简化'], ['off', '关闭']].forEach(([v, label]) => {
    const b = el('button', { text: label });
    if (s.motion === v) b.classList.add('on');
    b.addEventListener('click', () => {
      Store.setSetting('motion', v); document.documentElement.dataset.motion = v;
      $$('button', motionSeg).forEach(x => x.classList.remove('on')); b.classList.add('on');
      window.dispatchEvent(new CustomEvent('motionchange', { detail: v }));
    });
    motionSeg.appendChild(b);
  });
  motionField.appendChild(motionSeg);
  motionField.appendChild(el('div', { class: 'field-hint', text: '电脑或手机开启「减少动态效果」时，会自动简化。' }));
  box.appendChild(motionField);

  const noField = el('div', { class: 'field' });
  noField.appendChild(el('div', { class: 'field-label', text: '显示学号' }));
  const noSeg = el('div', { class: 'seg' });
  [['always', '始终'], ['whenDup', '仅同名'], ['never', '从不']].forEach(([v, label]) => {
    const b = el('button', { text: label });
    if (s.showNo === v) b.classList.add('on');
    b.addEventListener('click', () => {
      Store.setSetting('showNo', v); $$('button', noSeg).forEach(x => x.classList.remove('on')); b.classList.add('on');
    });
    noSeg.appendChild(b);
  });
  noField.appendChild(noSeg);
  noField.appendChild(el('div', { class: 'field-hint', text: '「从不」时同名学生仍显示区分信息。' }));
  box.appendChild(noField);

  box.appendChild(el('div', { class: 'divider' }));
  const signHeading = el('div', { class: 'sign-heading-row' });
  signHeading.appendChild(el('div', { class: 'section-title', text: '命运签内容' }));

  const RARITIES = [['common', '普通'], ['rare', '稀有'], ['legend', '传说']];
  const signSeg = el('div', { class: 'seg sign-tabs' });
  const signPanes = el('div', { class: 'sign-panes' });
  const signAreas = {};
  let activeRarity = 'common';

  const saveSigns = (rarity, label, notify = true) => {
    const lines = signAreas[rarity].value.split('\n').map(x => x.trim()).filter(Boolean);
    // 清空就是清空：不再偷偷回填默认签，让老师真正可以关掉某一档
    const signs = { ...Store.settings().signs, [rarity]: lines };
    Store.setSetting('signs', signs);
    if (notify) toast(lines.length ? `${label}签已保存` : `${label}签已清空`);
  };

  const signEditor = el('div', { class: 'sign-editor' });
  signEditor.appendChild(el('div', { class: 'field-hint', text: '每行一条。' }));

  // 总开关：关闭时收起三个档位，抽取时也不再出签；签文保留，下次启用可继续用
  let signsOn = Store.settings().signsEnabled !== false;
  const signEnableSeg = el('div', { class: 'seg sign-enable' });
  [[true, '启用'], [false, '关闭']].forEach(([v, label]) => {
    const b = el('button', { text: label, class: signsOn === v ? 'on' : '' });
    b.addEventListener('click', () => {
      if (signsOn === v) return;
      saveSigns(activeRarity, RARITIES.find(x => x[0] === activeRarity)[1], false); // 切换前静默保存当前编辑
      signsOn = v;
      Store.setSetting('signsEnabled', v);
      $$('button', signEnableSeg).forEach(x => x.classList.toggle('on', x === b));
      signEditor.classList.toggle('hidden', !v);
    });
    signEnableSeg.appendChild(b);
  });
  signHeading.appendChild(signEnableSeg);
  box.appendChild(signHeading);

  signEditor.classList.toggle('hidden', !signsOn);
  RARITIES.forEach(([rarity, label]) => {
    const btn = el('button', { text: label, class: rarity === activeRarity ? 'on' : '', 'data-rarity': rarity });
    btn.addEventListener('click', () => {
      if (rarity === activeRarity) return;
      saveSigns(activeRarity, RARITIES.find(x => x[0] === activeRarity)[1], false); // 离开前静默保存当前编辑
      activeRarity = rarity;
      $$('button', signSeg).forEach(x => x.classList.toggle('on', x === btn));
      Object.entries(signAreas).forEach(([k, ta]) => ta.closest('.sign-pane').classList.toggle('hidden', k !== rarity));
    });
    signSeg.appendChild(btn);

    const pane = el('div', { class: 'sign-pane' + (rarity === activeRarity ? '' : ' hidden') });
    const ta = el('textarea', { class: 'textarea', rows: 5 });
    ta.value = (s.signs[rarity] || []).join('\n');
    ta.addEventListener('change', () => saveSigns(rarity, label));
    signAreas[rarity] = ta;
    pane.appendChild(ta);
    signPanes.appendChild(pane);
  });
  signEditor.appendChild(signSeg);
  signEditor.appendChild(signPanes);
  box.appendChild(signEditor);

  box.appendChild(el('div', { class: 'divider' }));
  box.appendChild(el('div', { class: 'section-title', text: '备份' }));
  const dataBox = el('div');
  dataBox.appendChild(el('button', { class: 'btn', text: '导出完整备份', onclick: () => openBackupDrawer() }));
  dataBox.appendChild(el('button', { class: 'btn', text: '导入备份 / 恢复', style: 'margin-left:8px', onclick: () => openBackupDrawer(true) }));
  box.appendChild(dataBox);
  box.appendChild(el('div', { class: 'field-hint', text: `备份包含学生姓名与学号，请妥善保管。上次备份：${s.lastBackupAt ? new Date(s.lastBackupAt).toLocaleString() : '从未'}` }));

  openDrawer('应用设置', box);
}

function openBackupDrawer(importFirst = false) {
  const box = el('div');
  const summary = el('div', { class: 'summary-card' });
  const classCount = Store.classes().length, studentCount = Store.state.students.length;
  summary.innerHTML = `<div class="summary-row"><span>班级</span><b>${classCount} 个</b></div>
    <div class="summary-row"><span>学生</span><b>${studentCount} 名</b></div>
    <div class="summary-row"><span>功能进度</span><b>${Object.keys(Store.state.toolStates).length} 类</b></div>`;
  box.appendChild(summary);

  const exp = el('div');
  exp.appendChild(el('div', { class: 'section-title', text: '导出备份' }));
  exp.appendChild(el('button', {
    class: 'btn primary', text: '下载备份文件',
    onclick: () => {
      const content = Store.exportBackup();
      downloadFile(`点到为止备份-${new Date().toISOString().slice(0, 10)}.json`, content);
      Store.setSetting('lastBackupAt', Date.now());
      Store.setSetting('hideBackupTipAt', 0);
      toast('备份已下载，请保存到安全位置');
    },
  }));
  exp.appendChild(el('div', { class: 'field-hint', text: '包含所有班级、名单、设置和各功能进度。' }));
  box.appendChild(exp);
  box.appendChild(el('div', { class: 'divider' }));

  const imp = el('div');
  imp.appendChild(el('div', { class: 'section-title', text: '恢复备份' }));
  const drop = el('div', { class: 'file-drop' });
  drop.innerHTML = `<div class="fd-title">点击选择备份文件</div><div class="fd-sub">导入前会检查文件是否可用，并先给你看内容</div>`;
  const input = el('input', { type: 'file', accept: '.json,application/json', style: 'display:none' });
  drop.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files?.[0]; if (!file) return;
    const text = await file.text();
    const v = Store.validateBackup(text);
    if (v.error) { toast(v.error); return; }
    const d = v.data;
    const cls = (d.classes || []).length, stu = (d.students || []).length;
    showModal({
      title: '确认恢复备份',
      body: `<div class="note-box danger">注意：恢复会改变本机现有数据，请确认已导出当前备份。</div>
        <div class="summary-card"><div class="summary-row"><span>备份班级</span><b>${cls} 个</b></div><div class="summary-row"><span>备份学生</span><b>${stu} 名</b></div><div class="summary-row"><span>备份时间</span><b>${d.exportedAt ? new Date(d.exportedAt).toLocaleString() : '未知'}</b></div></div>
        <div class="field"><div class="field-label">恢复方式</div><div class="seg" id="restore-mode">
          <button class="on" data-mode="overwrite">覆盖全部（推荐）</button><button data-mode="merge">合并（同名班级跳过）</button></div></div>`,
      buttons: [
        { label: '取消', cls: 'ghost' },
        { label: '确认恢复', cls: 'primary', onClick: () => {
          const mode = $('#restore-mode .on')?.dataset.mode || 'overwrite';
          Store.restoreBackup(d, mode);
          App.routeChange(); App.applyDisplaySettings();
          toast('恢复完成');
        } },
      ],
    });
    input.value = '';
  });
  imp.appendChild(drop); imp.appendChild(input);
  box.appendChild(imp);
  box.appendChild(el('div', { class: 'note-box', text: '离线提示：直接双击打开时，数据保存在当前浏览器里。换浏览器、移动文件、清理浏览器数据都可能让名单“消失”，请定期导出备份。' }));

  // 危险操作
  box.appendChild(el('div', { class: 'divider' }));
  const danger = el('button', { class: 'btn danger', text: '清空所有本地数据' });
  danger.addEventListener('click', () => confirmDialog('清空所有数据', '这会删除本机所有班级、名单和点名进度，且无法恢复。建议先导出备份。', () => {
    Store.clearAll(); App.routeChange(); App.applyDisplaySettings(); toast('已清空');
  }, { danger: true, yesLabel: '确认清空' }));
  box.appendChild(danger);

  openDrawer('备份与恢复', box);
  if (importFirst) setTimeout(() => drop.click(), 100);
}

function openClassDialog(existing = null) {
  const isNew = !existing;
  const box = el('div');
  const f = el('div', { class: 'field' });
  f.appendChild(el('label', { text: '班级名称' }));
  const inp = el('input', { class: 'input', value: existing?.name || '', placeholder: '例如：高三(1)班' });
  f.appendChild(inp); box.appendChild(f);
  showModal({
    title: isNew ? '新建班级' : '重命名班级', body: box,
    buttons: [
      { label: '取消', cls: 'ghost' },
      { label: isNew ? '创建' : '保存', cls: 'primary', onClick: () => {
        const r = isNew ? Store.createClass(inp.value) : Store.renameClass(existing.id, inp.value);
        if (r.error) { toast(r.error); return false; }
        App.routeChange(); toast(isNew ? '班级已创建' : '已重命名');
      } },
    ],
  });
  setTimeout(() => inp.focus(), 50);
}

/* ============ 快捷键帮助 ============ */
function toggleHelp() {
  const existing = $('#help-root .help-panel');
  if (existing) { existing.remove(); return; }
  const rows = [
    ['Space', '开抽 / 跳过动画 / 收下'], ['Enter', '再抽一位 / 跳过动画 / 再抽一次'],
    ['Ctrl+Z', '撤回上一次点名'], ['F', '全屏'],
    ['Esc', '跳过动画 / 关闭面板'], ['?', '显示本帮助'],
  ];
  const p = el('div', { class: 'help-panel' });
  p.appendChild(el('h3', { text: '快捷键' }));
  const g = el('div', { class: 'help-grid' });
  rows.forEach(([k, v]) => { g.appendChild(el('kbd', { text: k })); g.appendChild(el('span', { text: v })); });
  p.appendChild(g);
  $('#help-root').appendChild(p);
  setTimeout(() => { const h = (e) => { if (!p.contains(e.target)) { p.remove(); document.removeEventListener('click', h); } }; document.addEventListener('click', h); }, 100);
}

