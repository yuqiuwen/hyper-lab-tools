/* ============ 启动 ============ */
(function boot() {
  window.addEventListener('DOMContentLoaded', () => {
    // 悬浮球（orb.html）与大屏展示层（stage.html）只启动各自的小窗逻辑，不加载完整应用界面
    if (window.__DIANDAO_ORB__) { Orb.init(); return; }
    if (window.__DIANDAO_STAGE__) { Stage.init(); return; }
    App.init();
  });
})();
