/* ============ 桌面壳桥接：悬浮球 · 大屏展示层 · 跨窗口同步 ============
 * 只在 Tauri 桌面版生效；纯浏览器打开时所有方法安全空转，界面不受影响。
 * 悬浮球（orb）、大屏层（stage）与主窗口（main）是三个独立窗口，共用同一份 localStorage，
 * 写入后通过 Tauri 事件（diandao-sync）通知其他窗口重新读取；浏览器多标签页用 storage 事件兜底。
 */
const DesktopBridge = {
  _emitTimer: 0,
  _pendingReason: '',

  tauri() {
    return (typeof window !== 'undefined' && window.__TAURI__) || null;
  },

  isDesktop() {
    const t = this.tauri();
    return !!(t && t.core && typeof t.core.invoke === 'function');
  },

  async invoke(cmd, args) {
    const t = this.tauri();
    if (!t || !t.core) return null;
    try { return await t.core.invoke(cmd, args); }
    catch (e) { console.warn('桌面命令失败', cmd, e); return null; }
  },

  /* ---------- 悬浮球窗口 ---------- */
  toggleOrb() { return this.invoke('toggle_orb'); },
  showOrb() { return this.invoke('show_orb'); },
  hideOrb() { return this.invoke('hide_orb'); },
  /* 收起 / 展开悬浮球窗口；menu=true 时窗口向屏幕内侧加宽显示右键菜单；返回 { edge, centerY, expanded, menu } */
  orbLayout(expanded, edge, centerY, menu) {
    return this.invoke('orb_layout', {
      expanded: !!expanded,
      edge: edge === 'left' ? 'left' : 'right',
      centerY: typeof centerY === 'number' && isFinite(centerY) ? centerY : null,
      menu: !!menu,
    });
  },
  /* 真实鼠标当前是否还在悬浮球窗口内（用于 mouseleave 丢失时兜底收起 / 悬停展开） */
  orbPointerInside() { return this.invoke('orb_pointer_inside'); },

  /* ---------- 大屏展示层 ---------- */
  stageShow(payload) { return this.invoke('stage_show', { payload }); },
  stageReady() { return this.invoke('stage_ready'); },
  stageHide() { return this.invoke('stage_hide'); },

  /* ---------- 主窗口 ---------- */
  focusMain() { return this.invoke('focus_main'); },

  /* ---------- Tauri 事件 ---------- */
  emitEvent(name, payload) {
    if (!this.isDesktop()) return;
    const ev = this.tauri().event;
    if (!ev || typeof ev.emit !== 'function') return;
    try { ev.emit(name, payload); } catch (e) { /* 忽略事件发送失败 */ }
  },

  onEvent(name, cb) {
    if (!this.isDesktop()) return;
    const ev = this.tauri().event;
    if (!ev || typeof ev.listen !== 'function') return;
    ev.listen(name, (event) => cb(event ? event.payload : undefined))
      .catch((e) => console.warn('事件监听失败', name, e));
  },

  /* ---------- 本地数据变化通知（40ms 合并连续写入） ---------- */
  emitSync(reason = 'store') {
    if (!this.isDesktop()) return;
    this._pendingReason = reason;
    clearTimeout(this._emitTimer);
    this._emitTimer = setTimeout(() => {
      this.emitEvent('diandao-sync', {
        reason: this._pendingReason,
        from: window.__DIANDAO_ORB__ ? 'orb' : window.__DIANDAO_STAGE__ ? 'stage' : 'main',
      });
    }, 40);
  },

  /* 监听其他窗口的数据变化通知；storage 事件作为浏览器兜底 */
  onSync(cb) {
    if (typeof window === 'undefined') return;
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY) cb({ reason: 'storage', from: 'storage' });
    });
    this.onEvent('diandao-sync', (p) => cb(p || { reason: 'store', from: '' }));
  },
};
