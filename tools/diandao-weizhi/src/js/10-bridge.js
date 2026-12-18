/* ============ 桌面壳桥接：悬浮条开关 · 跨窗口同步 ============
 * 只在 Tauri 桌面版生效；纯浏览器打开时所有方法安全空转，界面不受影响。
 * 悬浮条是独立窗口，与主窗口共用同一份 localStorage（同源），
 * 写入后通过 Tauri 事件通知另一个窗口重新读取。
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

  toggleBar() { return this.invoke('toggle_bar'); },
  showBar() { return this.invoke('show_bar'); },
  hideBar() { return this.invoke('hide_bar'); },

  /* 通知其他窗口：本地数据已变化，请重新读取（40ms 合并连续写入） */
  emitSync(reason = 'store') {
    if (!this.isDesktop()) return;
    this._pendingReason = reason;
    clearTimeout(this._emitTimer);
    this._emitTimer = setTimeout(() => {
      const t = this.tauri();
      const ev = t && t.event;
      if (!ev || typeof ev.emit !== 'function') return;
      try {
        ev.emit('diandao-sync', {
          reason: this._pendingReason,
          from: window.__DIANDAO_BAR__ ? 'bar' : 'main',
        });
      } catch (e) { /* 忽略同步失败 */ }
    }, 40);
  },

  /* 监听其他窗口的同步通知；storage 事件作为兜底 */
  onSync(cb) {
    if (typeof window === 'undefined') return;
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY) cb({ reason: 'storage', from: 'storage' });
    });
    if (!this.isDesktop()) return;
    const t = this.tauri();
    const ev = t && t.event;
    if (ev && typeof ev.listen === 'function') {
      ev.listen('diandao-sync', (event) => {
        const p = (event && event.payload) || {};
        cb({ reason: p.reason || 'store', from: p.from || '' });
      }).catch((e) => console.warn('同步监听失败', e));
    }
  },
};
