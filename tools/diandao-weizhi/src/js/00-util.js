/* ============ 全局工具 ============ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k.startsWith('data') || k.startsWith('aria')) node.setAttribute(k.replace(/([A-Z])/g, '-$1').toLowerCase(), v);
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null) continue;
    node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return node;
};
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* 统一线性图标（24 网格、currentColor 描边），避免各页面混用字符符号 */
const UI_ICONS = (() => {
  const wrap = (body, sw = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  return {
    clock: wrap('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    pencil: wrap('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>', 1.8),
    trash: wrap('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/>', 1.8),
    x: wrap('<path d="M18 6 6 18M6 6l12 12"/>'),
    arrowRight: wrap('<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>'),
    chevronDown: wrap('<path d="m6 9 6 6 6-6"/>'),
    spark: wrap('<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L7 10l5.1-1.9L12 3z"/>', 1.8),
    info: wrap('<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.6" r="1" fill="currentColor" stroke="none"/>'),
    group: wrap('<circle cx="6" cy="7" r="2.3"/><circle cx="18" cy="7" r="2.3"/><circle cx="12" cy="17" r="2.3"/><path d="M8 8.4l2.4 6M16 8.4l-2.4 6M8.4 7h7.2"/>', 1.6),
    reset: wrap('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
    list: wrap('<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>'),
    sliders: wrap('<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="7" cy="18" r="2"/>', 1.8),
    search: wrap('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/>'),
    upload: wrap('<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 20h16"/>'),
    file: wrap('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>', 1.8),
    note: wrap('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>', 1.8),
    download: wrap('<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/>'),
    expand: wrap('<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/>'),
  };
})();
const uid = () => (Date.now().toString(36) + Math.random().toString(36).slice(2, 9));
const fmtTime = (ts) => {
  const d = new Date(ts), p = n => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/* crypto 均匀随机 —— 拒绝采样避免取模偏差 */
function secureRandomInt(n) {
  if (n <= 1) return 0;
  const max = 0x100000000, limit = Math.floor(max / n) * n;
  const buf = new Uint32Array(1); let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
  return x % n;
}
function secureRandom() {
  const buf = new Uint32Array(1); crypto.getRandomValues(buf); return buf[0] / 0x100000000;
}

function showModal({ title, body, buttons = [], onClose } = {}) {
  const back = el('div', { class: 'modal-backdrop' });
  const modal = el('div', { class: 'modal' });
  const head = el('div', { class: 'modal-head' });
  head.appendChild(el('span', { class: 'modal-title', text: title }));
  head.appendChild(el('button', { class: 'icon-btn modal-x', html: UI_ICONS.x, title: '关闭', 'aria-label': '关闭' }));
  modal.appendChild(head);
  const bodyEl = el('div', { class: 'modal-body' });
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
  modal.appendChild(bodyEl);
  const foot = el('div', { class: 'modal-foot' });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    back.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  head.querySelector('.modal-x').addEventListener('click', close);
  // Esc 关闭最上层弹窗：不依赖是否有 ghost 按钮，关于这类单按钮弹窗也能关
  function onKey(e) {
    if (e.key !== 'Escape' || !back.isConnected) return;
    const backdrops = $$('.modal-backdrop');
    if (backdrops[backdrops.length - 1] !== back) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }
  document.addEventListener('keydown', onKey);
  buttons.forEach(b => {
    const btn = el('button', { class: 'btn ' + (b.cls || ''), text: b.label });
    btn.addEventListener('click', async () => {
      const r = await b.onClick?.(bodyEl);
      if (r !== false) close();
    });
    foot.appendChild(btn);
  });
  if (!buttons.length) foot.appendChild(el('button', { class: 'btn', text: '关闭', onclick: close }));
  modal.appendChild(foot);
  back.appendChild(modal);
  back.addEventListener('click', e => { if (e.target === back) close(); });
  $('#modal-root').appendChild(back);
  return { close, modal, body: bodyEl };
}

function confirmDialog(title, message, onYes, { danger = false, yesLabel = '确定' } = {}) {
  return showModal({
    title,
    body: `<div style="font-size:14px;line-height:1.8;color:var(--ink-soft)">${message}</div>`,
    buttons: [
      { label: '取消', cls: 'ghost' },
      { label: yesLabel, cls: danger ? 'danger' : 'primary', onClick: onYes },
    ],
  });
}

function toast(msg, duration = 2600, action = null) {
  const root = $('#toast-root');
  if (!root) { console.warn(msg); return; }
  const t = el('div', { class: 'toast' + (action ? ' has-action' : '') });
  t.appendChild(el('span', { text: msg }));
  if (action) {
    const b = el('button', { class: 'toast-action', text: action.label });
    b.addEventListener('click', () => { action.onClick?.(); t.remove(); });
    t.appendChild(b);
    duration = Math.max(duration, 5200);
  }
  root.appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 320); }, duration);
}

function downloadFile(filename, content, mime = 'application/json;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ============ 轻量 XLSX 生成：原生 ZIP（存储模式）+ SpreadsheetML，无外部库 ============ */
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/* 支持两种调用：toXLSX(rows, { sheetName, colWidths }) 单表；toXLSX([{ name, rows, colWidths }, ...]) 多表 */
function toXLSX(input, opts = {}) {
  const sheets = (Array.isArray(input) && input[0] && !Array.isArray(input[0]) && Array.isArray(input[0].rows))
    ? input
    : [{ name: opts.sheetName || 'Sheet1', rows: input || [], colWidths: opts.colWidths || [] }];
  const xmlEsc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const colLetter = (i) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const usedNames = new Set();
  const safeSheetName = (raw, i) => {
    const base = String(raw || `Sheet${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || `Sheet${i + 1}`;
    let name = base, n = 2;
    while (usedNames.has(name.toLowerCase())) { const suf = ` (${n++})`; name = base.slice(0, 31 - suf.length) + suf; }
    usedNames.add(name.toLowerCase());
    return name;
  };

  const sheetXmlList = sheets.map((sh) => {
    const rows = sh.rows || [];
    const colWidths = sh.colWidths || [];
    const rowXml = rows.map((row, r) => {
      const cells = (row || []).map((v, c) => {
        const ref = `${colLetter(c)}${r + 1}`;
        const style = r === 0 ? ' s="1"' : '';
        if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${style}><v>${v}</v></c>`;
        return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
      }).join('');
      return `<row r="${r + 1}"${r === 0 ? ' ht="22" customHeight="1"' : ''}>${cells}</row>`;
    }).join('');
    const colCount = Math.max(1, ...rows.map(r => (r || []).length));
    const colsXml = Array.from({ length: colCount }, (_, i) => {
      const w = colWidths[i] || 14;
      return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${colsXml}</cols><sheetData>${rowXml}</sheetData></worksheet>`;
  });
  const sheetNames = sheets.map((sh, i) => safeSheetName(sh.name, i));

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetNames.map((n, i) => `<sheet name="${xmlEsc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="等线"/><family val="2"/></font><font><b/><sz val="11"/><name val="等线"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3F5F8"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

  const enc = new TextEncoder();
  const files = [
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', rootRels],
    ['xl/workbook.xml', workbookXml],
    ['xl/_rels/workbook.xml.rels', wbRels],
    ['xl/styles.xml', stylesXml],
    ...sheetXmlList.map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, xml]),
  ].map(([name, text]) => ({ name, data: enc.encode(text) }));

  // CRC32 表
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  };
  const now = new Date();
  const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
  const dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);

  const locals = [], centrals = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = enc.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;
    const local = new Uint8Array(30 + nameBuf.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true); lv.setUint16(10, dosTime, true); lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, size, true); lv.setUint32(22, size, true);
    lv.setUint16(26, nameBuf.length, true); lv.setUint16(28, 0, true);
    local.set(nameBuf, 30);
    locals.push(local, f.data);

    const central = new Uint8Array(46 + nameBuf.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true); cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true); cv.setUint32(16, crc, true); cv.setUint32(20, size, true);
    cv.setUint32(24, size, true); cv.setUint16(28, nameBuf.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBuf, 46);
    centrals.push(central);
    offset += local.length + size;
  }
  const centralSize = centrals.reduce((a, b) => a + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
  return new Blob([...locals, ...centrals, eocd], { type: XLSX_MIME });
}

function csvCell(v) { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function toCSV(rows) { return '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n'); }
