/* ============ 启动 ============ */
(function boot() {
  window.addEventListener('DOMContentLoaded', () => {
    // 悬浮条窗口（bar.html）只启动置顶小窗，不加载完整应用界面
    if (window.__DIANDAO_BAR__) { FloatBar.init(); return; }
    App.init();
  });
})();
