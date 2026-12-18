// 构建脚本：把 src 下的 CSS / JS 内联进单个 HTML 文件
// 用法：node build.mjs
// 产物：
//   - 点到为止.html      单文件离线版（浏览器直接打开）
//   - web/index.html     桌面壳主窗口页面（与单文件版内容一致）
//   - web/orb.html       桌面壳贴边悬浮球窗口页面（透明小窗）
//   - web/stage.html     桌面壳大屏展示层页面（透明覆盖窗：复用 FateDraw 解码舞台 + 倒计时）
import { readFileSync, writeFileSync, statSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(__dirname, 'src');
const webDir = path.join(__dirname, 'web');

// 品牌标志：内联进页面图标与顶栏，保持单文件离线
const logoRaw = readFileSync(path.join(__dirname, 'logo.svg'), 'utf8');
const logoInline = logoRaw.replace(/^\s*<\?xml[^>]*\?>\s*/, '').trim();
const favicon = 'data:image/svg+xml,' + encodeURIComponent(logoInline);
// 对外展示版本：三段式版本号；内部迭代号不再写进界面
const APP_VERSION = '1.0.0';

const cssFiles = ['base.css', 'shell.css', 'console.css', 'roster.css', 'fate.css', 'group.css'];
const orbCssFiles = ['base.css', 'orb.css'];
// 大屏层抽人直接复用主界面点名页的 FateDraw 解码舞台，所以要带上 fate.css 与 anime.js
const stageCssFiles = ['base.css', 'fate.css', 'stage.css'];
const jsFiles = [
  '00-util.js',
  '01-store.js',
  '02-importer.js',
  '03-shell.js',
  '04-roster.js',
  '05-fate.js',
  '06-boot.js',
  '07-countdown.js',
  '08-group.js',
  '09-console.js',
  '10-bridge.js',
  '11-orb.js',
  '12-stage.js',
];

function readCss(files) {
  let css = '';
  for (const f of files) {
    css += `\n/* ===== ${f} ===== */\n` + readFileSync(path.join(src, 'css', f), 'utf8');
  }
  return css;
}

// 第三方库（离线内联）：Anime.js v4.5.0 UMD（ES2020，Chrome 80+，与项目自身语法门槛一致）
let vendor = '';
for (const f of ['vendor/anime.min.js']) {
  vendor += `\n/* ===== ${f} ===== */\n` + readFileSync(path.join(src, f), 'utf8');
}
vendor = vendor.replace(/<\/script>/gi, '<\\/script>');

let js = '';
for (const f of jsFiles) {
  js += `\n/* ===== ${f} ===== */\n` + readFileSync(path.join(src, 'js', f), 'utf8');
}

// 防止脚本内容意外闭合 <script> 标签
js = js.replace(/<\/script>/gi, '<\\/script>');

function fillTemplate(html, css, vendorJs) {
  return html
    .replace('/*__APP_VERSION__*/', () => APP_VERSION)
    .replace('/*__FAVICON__*/', () => favicon)
    .replace('/*__LOGO__*/', () => logoInline)
    .replace('/*__INLINE_CSS__*/', () => css)
    .replace('/*__INLINE_VENDOR__*/', () => vendorJs)
    .replace('/*__INLINE_JS__*/', () => js);
}

const mainHtml = readFileSync(path.join(src, 'index.template.html'), 'utf8');
const orbHtml = readFileSync(path.join(src, 'orb.template.html'), 'utf8');
const stageHtml = readFileSync(path.join(src, 'stage.template.html'), 'utf8');

const mainOut = fillTemplate(mainHtml, readCss(cssFiles), vendor);
const orbOut = fillTemplate(orbHtml, readCss(orbCssFiles), '');
const stageOut = fillTemplate(stageHtml, readCss(stageCssFiles), vendor);

mkdirSync(webDir, { recursive: true });
const outputs = [
  [path.join(__dirname, '点到为止.html'), mainOut],
  [path.join(webDir, 'index.html'), mainOut],
  [path.join(webDir, 'orb.html'), orbOut],
  [path.join(webDir, 'stage.html'), stageOut],
];
for (const [dest, content] of outputs) {
  writeFileSync(dest, content, 'utf8');
  const kb = (statSync(dest).size / 1024).toFixed(1);
  console.log(`已生成：${dest} (${kb} KB)`);
}
