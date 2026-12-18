/* ============ 名单导入引擎 ============
 * 支持 CSV / TSV / Excel 粘贴 / .xlsx（原生 ZIP + DecompressionStream，无外部库）
 */
const HEADER_ALIASES = {
  class: ['班级', '班', '班级名称', '班次', 'class', 'grade'],
  studentNo: ['学号', '编号', '学籍号', '考号', '座位号', '序号', 'no', 'number', 'id'],
  name: ['姓名', '名字', '学生姓名', '学生', 'name', '姓 名'],
  alias: ['区分名', '别名', '备注', '小名', '标识名', 'alias', 'note'],
};
function matchHeader(h) {
  const s = String(h ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some(a => a.replace(/\s+/g, '') === s)) return field;
  }
  return null;
}

const Importer = {
  async decodeText(buffer) {
    const bytes = new Uint8Array(buffer);
    let view = bytes;
    if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) view = bytes.subarray(3);
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(view), encoding: 'UTF-8', garbled: false };
    } catch (e) {
      let text;
      try { text = new TextDecoder('gb18030').decode(view); }
      catch (e2) { text = new TextDecoder('utf-8').decode(view); }
      return { text, encoding: 'GB18030', garbled: true };
    }
  },

  detectDelimiter(text) {
    const first = text.split(/\r?\n/).find(l => l.trim()) || '';
    const counts = { '\t': (first.match(/\t/g) || []).length, ',': (first.match(/,/g) || []).length, ';': (first.match(/;/g) || []).length };
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] || '\t';
  },

  parseDelimited(text, delim) {
    const rows = []; let row = [], field = '', i = 0, inQuote = false;
    while (i < text.length) {
      const c = text[i];
      if (inQuote) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuote = false; i++; continue;
        }
        field += c; i++; continue;
      }
      if (c === '"' && field === '') { inQuote = true; i++; continue; }
      if (c === delim) { row.push(field); field = ''; i++; continue; }
      if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = ''; rows.push(row); row = []; i++; continue;
      }
      field += c; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(c => String(c).trim() !== ''));
  },

  async inflateRaw(data) {
    if (typeof DecompressionStream === 'undefined')
      throw new Error('当前浏览器无法正常读取 Excel，请改用 Chrome / Edge，或把文件另存为 CSV 再导入');
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([data]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  },

  async readXlsx(buffer) {
    const dv = new DataView(buffer), bytes = new Uint8Array(buffer);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('这不是有效的 Excel 文件，请另存为 .xlsx 或 CSV 后重试');
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const entries = {};
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true);
      const compSize = dv.getUint32(off + 20, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const commentLen = dv.getUint16(off + 32, true);
      const localOff = dv.getUint32(off + 42, true);
      const name = new TextDecoder('utf-8').decode(bytes.subarray(off + 46, off + 46 + nameLen));
      entries[name] = { method, compSize, localOff };
      off += 46 + nameLen + extraLen + commentLen;
    }
    const readEntry = async (name) => {
      const e = entries[name]; if (!e) return null;
      const nameLen = dv.getUint16(e.localOff + 26, true);
      const extraLen = dv.getUint16(e.localOff + 28, true);
      const start = e.localOff + 30 + nameLen + extraLen;
      const data = bytes.subarray(start, start + e.compSize);
      if (e.method === 0) return new TextDecoder('utf-8').decode(data);
      if (e.method === 8) return new TextDecoder('utf-8').decode(await this.inflateRaw(data));
      return null;
    };

    let sheetPath = 'xl/worksheets/sheet1.xml';
    const workbookXml = await readEntry('xl/workbook.xml');
    if (workbookXml) {
      const relsXml = await readEntry('xl/_rels/workbook.xml.rels');
      if (relsXml) {
        const doc = new DOMParser().parseFromString(relsXml, 'application/xml');
        const rels = {};
        Array.from(doc.getElementsByTagName('Relationship')).forEach(r => { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });
        const wb = new DOMParser().parseFromString(workbookXml, 'application/xml');
        const sheet = wb.getElementsByTagName('sheet')[0];
        const rid = sheet?.getAttribute('r:id') || sheet?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
        if (rid && rels[rid]) {
          let t = rels[rid].replace(/^\//, '');
          if (!t.startsWith('xl/')) t = 'xl/' + t;
          sheetPath = t;
        }
      }
    }

    let shared = [];
    const ssXml = await readEntry('xl/sharedStrings.xml');
    if (ssXml) {
      const doc = new DOMParser().parseFromString(ssXml, 'application/xml');
      shared = Array.from(doc.getElementsByTagName('si')).map(si =>
        Array.from(si.getElementsByTagName('t')).map(t => t.textContent).join(''));
    }

    const sheetXml = await readEntry(sheetPath);
    if (!sheetXml) throw new Error('无法读取表格内容，请确认文件没有加密或损坏');
    const doc = new DOMParser().parseFromString(sheetXml, 'application/xml');
    const rows = [];
    const colToIndex = (ref) => {
      const m = /^([A-Z]+)/.exec(ref || ''); if (!m) return 0;
      let n = 0; for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
      return n - 1;
    };
    Array.from(doc.getElementsByTagName('row')).forEach(rrow => {
      const arr = [];
      Array.from(rrow.children).forEach(c => {
        if (c.tagName.toLowerCase() !== 'c') return;
        const idx = colToIndex(c.getAttribute('r'));
        const t = c.getAttribute('t');
        let val = '';
        if (t === 'inlineStr') {
          const is = c.getElementsByTagName('is')[0];
          val = is ? Array.from(is.getElementsByTagName('t')).map(x => x.textContent).join('') : '';
        } else {
          const v = c.getElementsByTagName('v')[0];
          val = v ? v.textContent : '';
          if (t === 's' && val !== '') val = shared[parseInt(val, 10)] ?? '';
        }
        arr[idx] = val;
      });
      for (let i = 0; i < arr.length; i++) if (arr[i] === undefined) arr[i] = '';
      rows.push(arr);
    });
    return rows;
  },

  async parseFile(file) {
    const name = file.name.toLowerCase(), buffer = await file.arrayBuffer();
    if (name.endsWith('.xlsx')) {
      return { rows: await this.readXlsx(buffer), encoding: 'xlsx', garbled: false, kind: 'xlsx' };
    }
    if (name.endsWith('.xls')) {
      throw new Error(`「${file.name}」是旧版 Excel 表格，请用 Excel 另存为新版表格或 CSV 文件再导入`);
    }
    const { text, encoding, garbled } = await this.decodeText(buffer);
    const delim = this.detectDelimiter(text);
    return { rows: this.parseDelimited(text, delim), encoding, garbled, kind: 'text' };
  },

  parsePaste(text) {
    return { rows: this.parseDelimited(text, this.detectDelimiter(text)), encoding: '粘贴', garbled: false, kind: 'text' };
  },

  detectHeaders(rows) {
    if (!rows.length) return null;
    const first = rows[0].map(h => String(h).trim());
    const mapped = first.map(matchHeader);
    const hasName = mapped.includes('name');
    if (mapped.filter(Boolean).length >= 1 && hasName) return { headerRow: true, mapping: mapped, names: first };
    return { headerRow: false, mapping: first.map(() => null), names: first };
  },

  buildPreview(rows, mapping, headerRow, targetClassId) {
    const dataRows = headerRow ? rows.slice(1) : rows;
    // mapping 兼容两种形态：UI 的 {字段:列号} 对象 / 表头识别的 [列号:字段] 数组
    const col = (f) => {
      if (!mapping) return -1;
      if (Array.isArray(mapping)) return mapping.indexOf(f);
      const v = mapping[f];
      return (v === undefined || v === null || v === '') ? -1 : Number(v);
    };
    const iClass = col('class'), iNo = col('studentNo'), iName = col('name'), iAlias = col('alias');
    const result = { rows: [], errors: [], warnings: [], counts: { total: 0, add: 0, update: 0, skip: 0, warn: 0 } };
    const seenNo = new Map(), seenName = new Map();
    const allClassNames = Store.activeClasses().map(c => c.name);

    dataRows.forEach((r, idx) => {
      const line = idx + 1 + (headerRow ? 1 : 0);
      const get = (i) => i >= 0 ? String(r[i] ?? '').trim() : '';
      const className = get(iClass);
      let classId = targetClassId;
      if (iClass >= 0 && className) {
        const existing = Store.activeClasses().find(c => c.name === className);
        classId = existing ? existing.id : `__NEW__${className}`;
      } else if (iClass >= 0 && allClassNames.length && !className) {
        result.errors.push(`第 ${line} 行：缺少班级`); return;
      }
      const studentNo = get(iNo), name = get(iName), alias = get(iAlias);
      const row = { line, classId, className, studentNo, name, alias, errors: [], warnings: [] };
      if (!name) { row.errors.push('姓名为空'); result.errors.push(`第 ${line} 行：姓名为空`); }

      const keyPrefix = className || (Store.getClass(classId)?.name || '__CURRENT__');
      if (studentNo) {
        const k = keyPrefix + '|no|' + studentNo;
        if (seenNo.has(k)) {
          const msg = `第 ${line} 行：学号 ${studentNo} 在第 ${seenNo.get(k)} 行重复`;
          row.errors.push('学号重复'); result.errors.push(msg);
        } else seenNo.set(k, line);
      } else {
        const k = keyPrefix + '|name|' + name + (alias ? '#' + alias : '');
        if (seenName.has(k)) {
          const msg = `第 ${line} 行：无学号同名「${name}」且无区分名，在第 ${seenName.get(k)} 行重复`;
          row.errors.push('同名且都没填学号'); result.errors.push(msg);
        } else seenName.set(k, line);
      }
      result.rows.push(row);
    });

    const nos = result.rows.map(r => r.studentNo).filter(Boolean);
    const digitNos = nos.filter(n => /^\d+$/.test(n));
    if (digitNos.length >= 2 && new Set(digitNos.map(n => n.length)).size > 1 && digitNos.some(n => !n.startsWith('0'))) {
      result.warnings.push('部分学号是纯数字但位数不同，可能在 Excel 里变成了数字，开头的 0 可能丢失，请核对');
      result.rows.forEach(r => { if (/^\d+$/.test(r.studentNo)) r.warnings.push('学号开头的 0 可能丢了'); });
    }
    result.counts.total = result.rows.length;
    return result;
  },
};
