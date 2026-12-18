/* ============ 存储与数据模型 ============
 * localStorage 单键持久化；版本号用于备份校验。
 * 简化版：无缺席、无音效；亮/暗主题跟随用户设置持久化。
 */
const BACKUP_VERSION = 2;
const STORAGE_KEY = 'lingxi-classroom.v2';
const APP_ID = 'lingxi-classroom';

const DEFAULT_SIGNS = {
  common: [
    '可请一位同学助攻一次', '本题可换一道同难度题', '获得 15 秒思考时间',
    '可指定下一位同学', '可获得一次提示', '本节课享受一次「再想想」',
    '可以选择先听一听别人的思路', '获得 10 秒安静思考时间', '可邀请同桌讨论 20 秒',
    '本次回答不计时', '可以翻看课堂笔记', '获得一次澄清题目机会',
  ],
  rare: [
    '安全签：本次可选择跳过', '本组获得一次提示机会', '可指定一位同学与你协作作答',
    '获得一次「求助全班」机会', '本次可自选一道挑战题',
  ],
  legend: [
    '全场掌声送给你', '今日最佳勇气奖', '获得一次「指定全班一起鼓掌」特权',
    '解锁一次课堂小主持人',
  ],
};

function freshState() {
  return {
    version: BACKUP_VERSION,
    classes: [],
    students: [],
    currentClassId: null,
    settings: {
      theme: 'light',        // light | dark
      motion: 'full',        // full | reduced | off
      showNo: 'whenDup',     // always | whenDup | never
      signsEnabled: true,    // 命运签总开关：关闭后抽取不再出签，签文配置保留
      signs: JSON.parse(JSON.stringify(DEFAULT_SIGNS)),
      lastBackupAt: 0,
      hideBackupTipAt: 0,
      hintCount: 0,
    },
    toolStates: {},
    agendas: {},   // 按班级保存的随堂任务清单
    recentTools: [],
  };
}

const Store = {
  state: freshState(),

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === BACKUP_VERSION) {
          const base = freshState();
          this.state = Object.assign(base, parsed);
          this.state.version = BACKUP_VERSION;
          this.state.settings = Object.assign(freshState().settings, parsed.settings || {});
          delete this.state.settings.sound;
          if (!['light', 'dark'].includes(this.state.settings.theme)) this.state.settings.theme = 'light';
          this.state.settings.signs = Object.assign(JSON.parse(JSON.stringify(DEFAULT_SIGNS)), parsed.settings?.signs || {});
          this.state.toolStates = parsed.toolStates || {};
          this.state.students = (parsed.students || []).map(s => {
            const { absent, ...rest } = s; return rest;
          });
          return true;
        }
      }
    } catch (e) { console.warn('读取本地数据失败', e); }
    return false;
  },

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      // 桌面版：悬浮条与主窗口各是一个窗口，写完通知对方重新读取（浏览器中为空操作）
      if (typeof DesktopBridge !== 'undefined') DesktopBridge.emitSync('store');
      return true;
    } catch (e) { console.error('保存失败', e); toast('本地存储空间不足，请及时备份并清理'); return false; }
  },

  /* ---------- 班级 ---------- */
  classes() { return this.state.classes; },
  activeClasses() { return this.state.classes.filter(c => !c.archived); },
  getClass(id) { return this.state.classes.find(c => c.id === id) || null; },
  currentClass() { return this.getClass(this.state.currentClassId); },

  createClass(name, { copyFrom = null } = {}) {
    name = String(name || '').trim();
    if (!name) return { error: '班级名称不能为空' };
    if (this.activeClasses().some(c => c.name === name)) return { error: '已有同名班级' };
    const c = { id: uid(), name, archived: false, createdAt: Date.now(), lastUsedAt: Date.now() };
    this.state.classes.push(c);
    if (copyFrom) {
      for (const s of this.studentsOf(copyFrom, true)) {
        // 复制的是名单，考勤属于当天状态，新班级从全勤开始
        this.state.students.push({ ...s, attendance: 'present', id: uid(), classId: c.id, createdAt: Date.now(), updatedAt: Date.now() });
      }
    }
    this.state.currentClassId = c.id; this.save();
    return { classInfo: c };
  },

  renameClass(id, name) {
    name = String(name || '').trim();
    if (!name) return { error: '班级名称不能为空' };
    if (this.activeClasses().some(c => c.name === name && c.id !== id)) return { error: '已有同名班级' };
    const c = this.getClass(id); if (!c) return { error: '班级不存在' };
    c.name = name; this.save(); return { classInfo: c };
  },

  setClassArchived(id, archived) {
    const c = this.getClass(id); if (!c) return;
    c.archived = archived; this.save();
    if (archived && this.state.currentClassId === id) {
      const first = this.activeClasses()[0];
      this.state.currentClassId = first ? first.id : null; this.save();
    }
  },

  touchClass(id) { const c = this.getClass(id); if (c) { c.lastUsedAt = Date.now(); this.save(); } },
  setCurrentClass(id) { this.state.currentClassId = id; if (id) this.touchClass(id); this.save(); },

  /* ---------- 学生 ---------- */
  studentsOf(classId, includeInactive = false) {
    return this.state.students.filter(s => s.classId === classId && (includeInactive || s.active));
  },
  getStudent(id) { return this.state.students.find(s => s.id === id) || null; },

  businessKey(s) {
    if (String(s.studentNo ?? '').trim()) return `no|${String(s.studentNo).trim()}`;
    return `name|${s.name}${s.alias ? '#' + s.alias : ''}`;
  },
  findByKey(classId, key) { return this.studentsOf(classId, true).find(s => this.businessKey(s) === key) || null; },

  validateStudent(classId, data, excludeId = null) {
    const no = String(data.studentNo ?? '').trim();
    const name = String(data.name ?? '').trim();
    const alias = String(data.alias ?? '').trim();
    if (!name) return { error: '姓名必填' };
    const others = this.studentsOf(classId, true).filter(s => s.id !== excludeId);
    if (no) {
      const dupNo = others.find(s => String(s.studentNo ?? '').trim() === no);
      if (dupNo) return { error: `学号 ${no} 已被 ${dupNo.name} 使用` };
      return { ok: true };
    }
    const sameName = others.filter(s => s.name === name);
    if (sameName.some(s => !s.studentNo && !s.alias && !alias))
      return { error: '同班无学号同名且无区分名会冲突，请补学号或填写区分名' };
    if (alias && sameName.some(s => !s.studentNo && s.alias === alias))
      return { error: `区分名「${alias}」已被使用` };
    return { ok: true, warning: sameName.length ? '该班级已有同名同学，将显示区分信息' : null };
  },

  addStudent(classId, data) {
    const v = this.validateStudent(classId, data);
    if (v.error) return v;
    const s = {
      id: uid(), classId,
      studentNo: String(data.studentNo ?? '').trim(),
      name: String(data.name).trim(),
      alias: String(data.alias ?? '').trim(),
      active: data.active !== false,
      attendance: 'present',
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    this.state.students.push(s); this.save();
    return { student: s, warning: v.warning };
  },

  updateStudent(id, data) {
    const s = this.getStudent(id); if (!s) return { error: '学生不存在' };
    const v = this.validateStudent(s.classId, data, id);
    if (v.error) return v;
    Object.assign(s, {
      studentNo: String(data.studentNo ?? '').trim(),
      name: String(data.name).trim(),
      alias: String(data.alias ?? '').trim(),
      active: data.active !== false,
      updatedAt: Date.now(),
    });
    this.save(); return { student: s, warning: v.warning };
  },

  deactivateStudent(id) {
    const s = this.getStudent(id); if (!s) return;
    s.active = false; s.updatedAt = Date.now(); this.save();
  },

  activateStudent(id) {
    const s = this.getStudent(id); if (!s) return;
    s.active = true; s.updatedAt = Date.now(); this.save();
  },

  /* 批量改在册状态：一次 save，返回实际变更人数 */
  setStudentsActive(ids, active) {
    const now = Date.now();
    let changed = 0;
    for (const id of ids) {
      const s = this.getStudent(id);
      if (!s || s.active === active) continue;
      s.active = active; s.updatedAt = now; changed++;
    }
    if (changed) this.save();
    return changed;
  },

  /* ---------- 课堂考勤：present 出勤 / absent 缺勤 / leave 请假 ---------- */
  /* 老数据没有该字段时按出勤处理，不需要迁移 */
  attendanceOf(s) {
    return s.attendance === 'absent' || s.attendance === 'leave' ? s.attendance : 'present';
  },

  setAttendance(id, status) {
    const s = this.getStudent(id); if (!s) return false;
    const v = ['present', 'absent', 'leave'].includes(status) ? status : 'present';
    if (this.attendanceOf(s) === v) return false;
    s.attendance = v; s.updatedAt = Date.now(); this.save();
    return true;
  },

  setStudentsAttendance(ids, status) {
    const v = ['present', 'absent', 'leave'].includes(status) ? status : 'present';
    const now = Date.now();
    let changed = 0;
    for (const id of ids) {
      const s = this.getStudent(id);
      if (!s || this.attendanceOf(s) === v) continue;
      s.attendance = v; s.updatedAt = now; changed++;
    }
    if (changed) this.save();
    return changed;
  },

  setAllPresent(classId) {
    return this.setStudentsAttendance(this.studentsOf(classId).map(s => s.id), 'present');
  },

  /* ---------- 一键初始化：只清本班课堂过程数据，名单 / 班级 / 应用设置全部保留 ---------- */
  resetClassSession(classId) {
    if (!classId) return false;
    const now = Date.now();
    // 考勤恢复全员出勤（含停用学生，避免残留上一节课的缺勤/请假）
    for (const s of this.state.students || []) {
      if (s.classId === classId && this.attendanceOf(s) !== 'present') {
        s.attendance = 'present'; s.updatedAt = now;
      }
    }
    // 随堂任务与课堂便签
    if (this.state.agendas) delete this.state.agendas[classId];
    // 工具状态：本班点名进度与记录、课堂计时、分组设置
    const ts = this.state.toolStates || (this.state.toolStates = {});
    if (ts['fate-draw']) {
      delete ts['fate-draw'][classId];
      if (!Object.keys(ts['fate-draw']).length) delete ts['fate-draw'];
    }
    if (ts.countdown) delete ts.countdown.__global__;
    if (ts.countdown && !Object.keys(ts.countdown).length) delete ts.countdown;
    if (ts.group) delete ts.group;
    this.save();
    return true;
  },

  presentStudents(classId) {
    return this.studentsOf(classId).filter(s => this.attendanceOf(s) === 'present');
  },

  attendanceStats(classId) {
    const stats = { total: 0, present: 0, absent: 0, leave: 0 };
    for (const s of this.studentsOf(classId)) { stats.total++; stats[this.attendanceOf(s)]++; }
    return stats;
  },

  /* ---------- 展示名 ---------- */
  nameInfo(student, classId = student.classId) {
    const dup = this.studentsOf(classId, true).some(s => s.id !== student.id && s.name === student.name && s.active);
    const hasNo = String(student.studentNo ?? '').trim() !== '';
    let sub = '';
    if (dup && hasNo) sub = String(student.studentNo).trim();
    else if (dup && student.alias) sub = student.alias;
    else if (dup && !hasNo) sub = '无学号';
    return { name: student.name, sub, dup, hasNo };
  },
  displayName(student, showNoSetting = this.state.settings.showNo) {
    const info = this.nameInfo(student);
    if (!info.dup) return { main: info.name, sub: '' };
    if (showNoSetting === 'never') return { main: info.name, sub: info.hasNo ? '' : (info.sub || '同名') };
    return { main: info.name, sub: info.sub };
  },
  fullDisplayLabel(student) {
    const { main, sub } = this.displayName(student, 'whenDup');
    return sub ? `${main}（${sub}）` : main;
  },
  dupWarning(student) {
    const others = this.studentsOf(student.classId, true).filter(s => s.id !== student.id && s.name === student.name);
    if (!others.length) return null;
    const no = String(student.studentNo ?? '').trim();
    if (!no && !student.alias && others.some(s => !String(s.studentNo ?? '').trim())) return '同班无学号同名且无区分名，无法区分';
    if (no && others.some(s => !String(s.studentNo ?? '').trim())) return '与无学号同名同学并存';
    return null;
  },

  /* ---------- 随堂任务 ---------- */
  getAgenda(classId) { return this.state.agendas?.[classId]?.tasks || []; },
  setAgenda(classId, tasks) {
    if (!this.state.agendas) this.state.agendas = {};
    const note = this.state.agendas[classId]?.note || '';
    this.state.agendas[classId] = { tasks, note, savedAt: Date.now() };
    this.save();
  },
  /* 课堂便签：按班级保存的一段自由文本 */
  getNote(classId) { return this.state.agendas?.[classId]?.note || ''; },
  setNote(classId, note) {
    if (!this.state.agendas) this.state.agendas = {};
    const tasks = this.state.agendas[classId]?.tasks || [];
    this.state.agendas[classId] = { tasks, note, savedAt: Date.now() };
    this.save();
  },

  /* ---------- 工具状态 ---------- */
  getToolState(toolId, classId) { return this.state.toolStates?.[toolId]?.[classId] || null; },
  setToolState(toolId, classId, value) {
    if (!this.state.toolStates[toolId]) this.state.toolStates[toolId] = {};
    this.state.toolStates[toolId][classId] = value; this.save();
  },

  setSetting(key, value) { this.state.settings[key] = value; this.save(); },
  settings() { return this.state.settings; },
  noteUse() { this.state.settings.hintCount = (this.state.settings.hintCount || 0) + 1; this.save(); },

  /* ---------- 备份 ---------- */
  exportBackup() { return JSON.stringify({ ...this.state, exportedAt: Date.now(), app: APP_ID }, null, 2); },
  validateBackup(json) {
    try {
      const data = typeof json === 'string' ? JSON.parse(json) : json;
      if (!data || data.app !== APP_ID) return { error: '不是「点到为止」备份文件' };
      if (data.version !== BACKUP_VERSION) return { error: '这份备份不是当前版本导出的，无法恢复。' };
      if (!Array.isArray(data.classes) || !Array.isArray(data.students)) return { error: '备份文件内容不完整。' };
      return { data };
    } catch (e) { return { error: '无法打开备份文件，请确认文件没有损坏。' }; }
  },
  restoreBackup(data, mode = 'overwrite') {
    if (mode === 'overwrite') {
      this.state = Object.assign(freshState(), data);
      this.state.settings = Object.assign(freshState().settings, data.settings || {});
      if (!['light', 'dark'].includes(this.state.settings.theme)) this.state.settings.theme = 'light';
      this.state.settings.signs = Object.assign(JSON.parse(JSON.stringify(DEFAULT_SIGNS)), data.settings?.signs || {});
      this.state.toolStates = data.toolStates || {};
      this.state.students = (data.students || []).map(s => { const { absent, ...rest } = s; return rest; });
    } else {
      const existingNames = new Set(this.state.classes.map(c => c.name));
      const idMap = {};
      for (const c of data.classes || []) {
        if (existingNames.has(c.name)) continue;
        const nc = { ...c, id: uid() }; idMap[c.id] = nc.id; this.state.classes.push(nc);
      }
      for (const s of data.students || []) {
        if (!idMap[s.classId]) continue;
        const { absent, ...rest } = s;
        this.state.students.push({ ...rest, id: uid(), classId: idMap[s.classId] });
      }
      // 合并时同样带上不按班级区分的全局状态（倒计时 __global__、分组设置）
      for (const [toolId, byClass] of Object.entries(data.toolStates || {})) {
        if (!byClass || typeof byClass !== 'object') continue;
        if (toolId === 'group') {
          if (!this.state.toolStates.group) this.state.toolStates.group = byClass;
          continue;
        }
        for (const [oldId, val] of Object.entries(byClass)) {
          const targetId = idMap[oldId] || (oldId === '__global__' ? '__global__' : null);
          if (!targetId) continue;
          if (!this.state.toolStates[toolId]) this.state.toolStates[toolId] = {};
          if (this.state.toolStates[toolId][targetId] === undefined) this.state.toolStates[toolId][targetId] = val;
        }
      }
      for (const [oldId, val] of Object.entries(data.agendas || {})) {
        if (idMap[oldId]) {
          if (!this.state.agendas) this.state.agendas = {};
          this.state.agendas[idMap[oldId]] = val;
        }
      }
    }
    if (!this.getClass(this.state.currentClassId)) this.state.currentClassId = this.activeClasses()[0]?.id || null;
    this.save();
  },

  clearAll() { this.state = freshState(); this.save(); },
};
