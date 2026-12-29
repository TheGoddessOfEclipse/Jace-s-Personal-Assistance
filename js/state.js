// ==================== 全域狀態、資料遷移與共用存取層 ====================
import {
  STORAGE_KEY,
  AVATAR_STORAGE_KEY,
  DEFAULT_SECRETARY_PERSONA,
  DEFAULT_SUBMISSION_STATUSES,
  DEFAULT_STATUS_ALERT_MAP,
  DEFAULT_STATUS_COLOR_MAP
} from './constants.js';
import {
  uid,
  toArray,
  getTodayStr,
  addDays,
  diffDays,
  getEventEndDate,
  normalizePeriodWeekdays,
  getWeekMonday,
  getSlotDateInfo,
  showToast
} from './utils.js';

export const app = {
  state: null,
  ui: {
    isOverviewOpen: false,
    isNoteFsOpen: false,
    isGradebookOpen: false
  },
  saveState: () => {},
  renderers: {},
  actions: {}
};

// ---------- 成績簿結構與正規化 ----------
export function parsePassScore(rawVal) {
  if (rawVal === '' || rawVal === null || rawVal === undefined) return 60;
  const num = Number(rawVal);
  return Number.isFinite(num) && num >= 0 ? num : 60;
}

export function createDefaultGradebook() {
  return {
    sortBy: 'seat_asc',
    students: [],
    gradeColumns: [],
    hwColumns: [],
    scores: {},
    scoreNotes: {},
    scoreMeta: {},
    submissions: {},
    mutedGradeAlerts: {},
    mutedHwAlerts: {}
  };
}

function normalizeMuteMap(rawMap) {
  const clean = {};
  if (!rawMap || typeof rawMap !== 'object') return clean;
  Object.entries(rawMap).forEach(([stuId, colMap]) => {
    if (!colMap || typeof colMap !== 'object') return;
    const inner = {};
    Object.entries(colMap).forEach(([colId, flag]) => {
      if (flag) inner[colId] = true;
    });
    if (Object.keys(inner).length > 0) clean[stuId] = inner;
  });
  return clean;
}

export function normalizeGradebook(raw) {
  const base = createDefaultGradebook();
  if (!raw || typeof raw !== 'object') return base;

  const students = toArray(raw.students).map(s => ({
    id: s.id || uid('stu'),
    className: s.className !== undefined && s.className !== null ? String(s.className).trim() : '',
    seatNo: s.seatNo !== undefined && s.seatNo !== null ? String(s.seatNo).trim() : '',
    name: s.name !== undefined && s.name !== null ? String(s.name).trim() : ''
  })).filter(s => s.name || s.seatNo);

  const gradeColumns = toArray(raw.gradeColumns).map(c => ({
    id: c.id || uid('gcol'),
    title: (c.title || '').trim() || '未命名成績',
    date: c.date || '',
    passScore: parsePassScore(c.passScore)
  }));

  const hwColumns = toArray(raw.hwColumns).map(c => ({
    id: c.id || uid('hcol'),
    title: (c.title || '').trim() || '未命名作業',
    date: c.date || ''
  }));

  const scores = {};
  if (raw.scores && typeof raw.scores === 'object') {
    Object.entries(raw.scores).forEach(([stuId, colMap]) => {
      if (!colMap || typeof colMap !== 'object') return;
      const cleanMap = {};
      Object.entries(colMap).forEach(([colId, val]) => {
        if (val !== '' && val !== null && val !== undefined && Number.isFinite(Number(val))) {
          cleanMap[colId] = Number(val);
        }
      });
      if (Object.keys(cleanMap).length > 0) scores[stuId] = cleanMap;
    });
  }

  const scoreNotes = {};
  if (raw.scoreNotes && typeof raw.scoreNotes === 'object') {
    Object.entries(raw.scoreNotes).forEach(([stuId, colMap]) => {
      if (!colMap || typeof colMap !== 'object') return;
      const cleanMap = {};
      Object.entries(colMap).forEach(([colId, text]) => {
        const trimmed = String(text || '').trim();
        if (trimmed) cleanMap[colId] = trimmed;
      });
      if (Object.keys(cleanMap).length > 0) scoreNotes[stuId] = cleanMap;
    });
  }

  const scoreMeta = {};
  if (raw.scoreMeta && typeof raw.scoreMeta === 'object') {
    Object.entries(raw.scoreMeta).forEach(([stuId, colMap]) => {
      if (!colMap || typeof colMap !== 'object') return;
      const cleanMap = {};
      Object.entries(colMap).forEach(([colId, rec]) => {
        if (!rec || typeof rec !== 'object') return;
        const absent = !!rec.absent;
        const absentReason = String(rec.absentReason || '').trim();
        const hasMakeup =
          rec.makeupScore !== '' &&
          rec.makeupScore !== null &&
          rec.makeupScore !== undefined &&
          Number.isFinite(Number(rec.makeupScore));
        const makeupScore = hasMakeup ? Number(rec.makeupScore) : null;
        if (absent || makeupScore !== null) {
          cleanMap[colId] = { absent, absentReason: absent ? absentReason : '', makeupScore };
        }
      });
      if (Object.keys(cleanMap).length > 0) scoreMeta[stuId] = cleanMap;
    });
  }

  const submissions = {};
  if (raw.submissions && typeof raw.submissions === 'object') {
    Object.entries(raw.submissions).forEach(([stuId, colMap]) => {
      if (!colMap || typeof colMap !== 'object') return;
      const cleanMap = {};
      Object.entries(colMap).forEach(([colId, rec]) => {
        if (!rec || typeof rec !== 'object') return;
        const status = (rec.status || '').trim();
        const reason = (rec.reason || '').trim();
        if (status || reason) {
          cleanMap[colId] = { status, reason };
        }
      });
      if (Object.keys(cleanMap).length > 0) submissions[stuId] = cleanMap;
    });
  }

  const mutedGradeAlerts = normalizeMuteMap(raw.mutedGradeAlerts);
  const mutedHwAlerts = normalizeMuteMap(raw.mutedHwAlerts);

  const validSorts = ['seat_asc', 'avg_desc', 'avg_asc'];
  const sortBy = validSorts.includes(raw.sortBy) ? raw.sortBy : 'seat_asc';

  return {
    sortBy,
    students,
    gradeColumns,
    hwColumns,
    scores,
    scoreNotes,
    scoreMeta,
    submissions,
    mutedGradeAlerts,
    mutedHwAlerts
  };
}

// ---------- 初始預設資料（全採用統一微鮮明色盤） ----------
export function createDefaultClass(name = '英文 A 班', weeks = 6, periods = 4, startDate = '') {
  return {
    id: uid('cls'),
    name,
    weeks,
    periods,
    startDate,
    periodWeekdays: Array(periods).fill(0),
    pinnedSlot: null,
    cellColors: {},
    gradebook: createDefaultGradebook(),
    items: []
  };
}

export function createDefaultState() {
  const firstClass = createDefaultClass('英文 A 班', 6, 4);
  return {
    secretary: {
      name: '傑森的線上秘書',
      avatar: '',
      apiKey: '',
      model: 'gemini-2.5-flash',
      persona: DEFAULT_SECRETARY_PERSONA,
      lastBriefingText: '',
      lastBriefingHash: ''
    },
    teaching: {
      activeClassId: firstClass.id,
      classes: [firstClass],
      gradebookStatuses: [...DEFAULT_SUBMISSION_STATUSES],
      gradebookStatusAlerts: { ...DEFAULT_STATUS_ALERT_MAP },
      gradebookStatusColors: { ...DEFAULT_STATUS_COLOR_MAP },
      types: [
        { id: 'ttype_progress', name: '進度', color: '#C2E0FF' },
        { id: 'ttype_hw', name: '作業', color: '#FFE49E' },
        { id: 'ttype_review', name: '檢討', color: '#FFD3B6' },
        { id: 'ttype_exam', name: '考試', color: '#DFC8FF' },
        { id: 'ttype_practice', name: '練習', color: '#BFE8C8' }
      ],
      noTypeColor: '#BFE8C8',
      briefingColor: '#2E8B67',
      targetPlanId: ''
    },
    sources: [
      { id: 'src_eng', name: '英文教學', color: '#2E8B67' },
      { id: 'src_hygiene', name: '衛生組業務', color: '#E05A47' },
      { id: 'src_admin', name: '行政交辦', color: '#3B82C4' },
      { id: 'src_self', name: '個人事項', color: '#DC7F22' }
    ],
    todos: [],
    events: [],
    notes: [],
    briefing: {
      order: [],
      tagsInitialized: true,
      tags: [
        { id: 'btag_urgent', name: '急件', color: '#E05A47' },
        { id: 'btag_today', name: '今日必辦', color: '#2E8B67' },
        { id: 'btag_wait', name: '待回覆', color: '#3B82C4' }
      ],
      itemTags: {},
      teachingTagDate: ''
    }
  };
}

// ---------- 資料載入、Firebase 空陣列防護與跨日處理 ----------
export function migrateAndNormalizeState(parsed) {
  const base = createDefaultState();
  if (!parsed || typeof parsed !== 'object') return base;

  let teaching;
  const rawClasses = parsed.teaching ? toArray(parsed.teaching.classes) : [];
  if (rawClasses.length > 0) {
    const normalizedClasses = rawClasses.map(c => {
      const weeks = Math.max(1, parseInt(c.weeks, 10) || 6);
      const periods = Math.max(1, parseInt(c.periods, 10) || 4);
      return {
        id: c.id || uid('cls'),
        name: c.name || '未命名班級',
        weeks,
        periods,
        startDate: c.startDate || '',
        periodWeekdays: normalizePeriodWeekdays(c.periodWeekdays, periods),
        pinnedSlot: c.pinnedSlot || null,
        cellColors: (c.cellColors && typeof c.cellColors === 'object') ? { ...c.cellColors } : {},
        gradebook: normalizeGradebook(c.gradebook),
        items: toArray(c.items).map(item => ({
          id: item.id || uid('plan'),
          name: item.name || '',
          type: item.type || '',
          color: item.color || '#BFE8C8',
          desc: item.desc || '',
          completed: !!item.completed,
          completedAt: item.completedAt || null,
          createdAt: item.createdAt || '',
          dismissedDate: item.dismissedDate || null,
          location: item.location || { type: 'staging' }
        }))
      };
    });
    const activeId = normalizedClasses.some(c => c.id === parsed.teaching.activeClassId)
      ? parsed.teaching.activeClassId
      : normalizedClasses[0].id;
    teaching = { activeClassId: activeId, classes: normalizedClasses };
  } else if (parsed.teaching && toArray(parsed.teaching.items).length > 0) {
    const migratedClass = createDefaultClass(
      '英文 A 班',
      parsed.teaching.weeks || 6,
      parsed.teaching.periods || 4
    );
    migratedClass.items = toArray(parsed.teaching.items).map(item => ({
      ...item,
      completed: !!item.completed,
      completedAt: item.completedAt || null,
      dismissedDate: item.dismissedDate || null,
      location: item.location || { type: 'staging' }
    }));
    teaching = {
      activeClassId: migratedClass.id,
      classes: [migratedClass]
    };
  } else {
    teaching = base.teaching;
  }

  const rawGbStatuses = parsed.teaching
    ? toArray(parsed.teaching.gradebookStatuses).filter(s => typeof s === 'string' && s.trim())
    : [];
  teaching.gradebookStatuses = rawGbStatuses.length ? rawGbStatuses : [...DEFAULT_SUBMISSION_STATUSES];

  const rawGbAlerts = (parsed.teaching && parsed.teaching.gradebookStatusAlerts && typeof parsed.teaching.gradebookStatusAlerts === 'object')
    ? parsed.teaching.gradebookStatusAlerts
    : {};
  teaching.gradebookStatusAlerts = { ...DEFAULT_STATUS_ALERT_MAP };
  Object.entries(rawGbAlerts).forEach(([k, v]) => {
    if (typeof k === 'string' && k.trim()) {
      teaching.gradebookStatusAlerts[k] = !!v;
    }
  });

  const rawTypes = parsed.teaching ? toArray(parsed.teaching.types) : [];
  let inferredNoTypeColor = (parsed.teaching && parsed.teaching.noTypeColor) || '';

  const pickMajorityColor = (freqMap, fallback) => {
    let bestColor = fallback;
    let bestCount = -1;
    freqMap.forEach((cnt, col) => {
      if (cnt > bestCount) {
        bestCount = cnt;
        bestColor = col;
      }
    });
    return bestColor;
  };

  if (rawTypes.length > 0) {
    teaching.types = rawTypes
      .filter(t => t && typeof t.name === 'string' && t.name.trim())
      .map(t => ({
        id: t.id || uid('ttype'),
        name: t.name.trim(),
        color: t.color || '#C2E0FF'
      }));
  } else {
    const typeColorCounts = new Map();
    const noTypeColorCounts = new Map();
    teaching.classes.forEach(c => {
      (c.items || []).forEach(it => {
        const tName = (it.type || '').trim();
        const col = it.color || '';
        if (tName) {
          if (!typeColorCounts.has(tName)) typeColorCounts.set(tName, new Map());
          if (col) {
            const m = typeColorCounts.get(tName);
            m.set(col, (m.get(col) || 0) + 1);
          }
        } else if (col) {
          noTypeColorCounts.set(col, (noTypeColorCounts.get(col) || 0) + 1);
        }
      });
    });

    if (typeColorCounts.size > 0) {
      teaching.types = Array.from(typeColorCounts.entries()).map(([name, freqMap]) => ({
        id: uid('ttype'),
        name,
        color: pickMajorityColor(freqMap, '#C2E0FF')
      }));
    } else {
      teaching.types = base.teaching.types.map(t => ({ ...t, id: uid('ttype') }));
    }
    if (!inferredNoTypeColor && noTypeColorCounts.size > 0) {
      inferredNoTypeColor = pickMajorityColor(noTypeColorCounts, '#BFE8C8');
    }
  }
  teaching.noTypeColor = inferredNoTypeColor || '#BFE8C8';
  teaching.briefingColor = (parsed.teaching && parsed.teaching.briefingColor) || '#2E8B67';

  const rawGbColors = (parsed.teaching && parsed.teaching.gradebookStatusColors && typeof parsed.teaching.gradebookStatusColors === 'object')
    ? parsed.teaching.gradebookStatusColors
    : {};
  teaching.gradebookStatusColors = { ...DEFAULT_STATUS_COLOR_MAP, ...rawGbColors };
  teaching.targetPlanId = (parsed.teaching && parsed.teaching.targetPlanId) || '';

  const rawModel = (parsed.secretary && parsed.secretary.model) || 'gemini-2.5-flash';
  const normalizedModel = rawModel === 'gemini-2.5-flash-lite' ? 'gemini-3.5-flash-lite' : rawModel;

  const resolvedAvatar =
    typeof parsed.avatarData === 'string'
      ? parsed.avatarData
      : ((parsed.secretary && parsed.secretary.avatar) || '');

  const secretary = {
    name: (parsed.secretary && parsed.secretary.name) || base.secretary.name,
    avatar: resolvedAvatar,
    apiKey: (parsed.secretary && parsed.secretary.apiKey) || '',
    model: normalizedModel,
    persona: (parsed.secretary && parsed.secretary.persona) || DEFAULT_SECRETARY_PERSONA,
    lastBriefingText: (parsed.secretary && parsed.secretary.lastBriefingText) || '',
    lastBriefingHash: (parsed.secretary && parsed.secretary.lastBriefingHash) || ''
  };

  const rawSources = toArray(parsed.sources);
  const sources = rawSources.length ? rawSources : base.sources;

  const todos = toArray(parsed.todos).map(t => ({
    id: t.id || uid('todo'),
    date: t.date || getTodayStr(),
    remindDate: t.remindDate || '',
    title: t.title || '',
    sourceId: t.sourceId || sources[0].id,
    content: t.content || '',
    note: t.note || '',
    status: t.status || 'not_started',
    todayDoneDate: t.todayDoneDate || null,
    lastWorkedDate: t.lastWorkedDate || null,
    completedAt: t.completedAt || null
  }));

  const events = toArray(parsed.events).map(e => ({
    id: e.id || uid('evt'),
    name: e.name || '',
    sourceId: e.sourceId || sources[0].id,
    date: e.date || getTodayStr(),
    endDate: (e.endDate && e.endDate >= (e.date || getTodayStr())) ? e.endDate : (e.date || getTodayStr()),
    remindDate: e.remindDate || e.date || getTodayStr(),
    time: e.time || '',
    location: e.location || '',
    note: e.note || '',
    archived: !!e.archived,
    createdAt: e.createdAt || '',
    archivedAt: e.archivedAt || null,
    dismissedDate: e.dismissedDate || null,
    snoozeUntil: e.snoozeUntil || null
  }));

  const notes = toArray(parsed.notes).map(n => ({
    id: n.id || uid('note'),
    title: n.title || '',
    date: n.date || getTodayStr(),
    sourceId: n.sourceId || sources[0].id,
    content: n.content || '',
    updatedAt: n.updatedAt || n.date || getTodayStr()
  }));

  const rawBriefing = (parsed.briefing && typeof parsed.briefing === 'object') ? parsed.briefing : null;
  const rawBriefingTags = rawBriefing ? toArray(rawBriefing.tags) : [];
  const briefingTags = rawBriefing
    ? rawBriefingTags
        .filter(t => t && typeof t.name === 'string' && t.name.trim())
        .map(t => ({
          id: t.id || uid('btag'),
          name: t.name.trim(),
          color: t.color || '#E05A47'
        }))
    : base.briefing.tags.map(t => ({ ...t }));

  const validTagIdSet = new Set(briefingTags.map(t => t.id));
  const rawItemTags = (rawBriefing && rawBriefing.itemTags && typeof rawBriefing.itemTags === 'object')
    ? rawBriefing.itemTags
    : {};
  const itemTags = {};
  Object.entries(rawItemTags).forEach(([itemKey, ids]) => {
    const cleaned = toArray(ids).filter(id => validTagIdSet.has(id));
    if (cleaned.length > 0) itemTags[itemKey] = Array.from(new Set(cleaned));
  });

  const briefing = {
    order: rawBriefing ? toArray(rawBriefing.order).filter(k => typeof k === 'string' && k) : [],
    tagsInitialized: true,
    tags: briefingTags,
    itemTags,
    teachingTagDate: (rawBriefing && rawBriefing.teachingTagDate) || ''
  };

  return { secretary, teaching, sources, todos, events, notes, briefing };
}

export function normalizeDailyStates(targetState) {
  const today = getTodayStr();
  let changed = false;
  targetState.todos.forEach(todo => {
    if (todo.status === 'today_done') {
      if (!todo.todayDoneDate) {
        todo.todayDoneDate = today;
        changed = true;
      } else if (todo.todayDoneDate < today) {
        todo.lastWorkedDate = todo.todayDoneDate;
        todo.status = 'not_started';
        todo.todayDoneDate = null;
        changed = true;
      }
    }
  });
  targetState.events.forEach(evt => {
    if (evt.snoozeUntil && today >= evt.snoozeUntil) {
      evt.snoozeUntil = null;
      changed = true;
    }
    if (evt.dismissedDate && evt.dismissedDate < today) {
      evt.dismissedDate = null;
      changed = true;
    }
  });
  if (targetState.teaching && Array.isArray(targetState.teaching.classes)) {
    targetState.teaching.classes.forEach(cls => {
      (cls.items || []).forEach(item => {
        if (item.dismissedDate && item.dismissedDate < today) {
          item.dismissedDate = null;
          changed = true;
        }
      });
    });
  }
  if (targetState.briefing && targetState.briefing.itemTags) {
    const hasTeachingTags =
      (Array.isArray(targetState.briefing.itemTags.teaching__today) && targetState.briefing.itemTags.teaching__today.length > 0) ||
      (Array.isArray(targetState.briefing.itemTags.teaching__next) && targetState.briefing.itemTags.teaching__next.length > 0);
    if (hasTeachingTags) {
      if (!targetState.briefing.teachingTagDate) {
        targetState.briefing.teachingTagDate = today;
        changed = true;
      } else if (targetState.briefing.teachingTagDate < today) {
        delete targetState.briefing.itemTags.teaching__today;
        delete targetState.briefing.itemTags.teaching__next;
        targetState.briefing.teachingTagDate = today;
        changed = true;
      }
    }
  }
  return changed;
}

// ---------- 本機快取讀寫（將 Base64 頭像拆分至獨立 key，避免每次寫入拖慢效能） ----------
let lastSavedLocalAvatar = null;

export function loadLocalState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    const savedAvatar = localStorage.getItem(AVATAR_STORAGE_KEY);
    if (savedAvatar !== null) {
      parsed.avatarData = savedAvatar;
      lastSavedLocalAvatar = savedAvatar;
    }
    const loaded = migrateAndNormalizeState(parsed);
    normalizeDailyStates(loaded);
    return loaded;
  } catch {
    return createDefaultState();
  }
}

export function saveLocalState(targetState) {
  const curAvatar = (targetState.secretary && targetState.secretary.avatar) || '';
  try {
    const liteState = {
      ...targetState,
      secretary: { ...targetState.secretary, avatar: '' }
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(liteState));
    if (curAvatar !== lastSavedLocalAvatar) {
      if (curAvatar) {
        localStorage.setItem(AVATAR_STORAGE_KEY, curAvatar);
      } else {
        localStorage.removeItem(AVATAR_STORAGE_KEY);
      }
      lastSavedLocalAvatar = curAvatar;
    }
  } catch {
    showToast('本機快取空間已滿，建議縮小秘書圖像檔案');
  }
}

export function clearLocalState() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(AVATAR_STORAGE_KEY);
  } catch {}
  lastSavedLocalAvatar = null;
  app.state = createDefaultState();
}

// ---------- 共用 Getter 與複製函式 ----------
export function getActiveClass() {
  let cls = app.state.teaching.classes.find(c => c.id === app.state.teaching.activeClassId);
  if (!cls) {
    cls = app.state.teaching.classes[0];
    app.state.teaching.activeClassId = cls.id;
  }
  return cls;
}

export function getSourceById(sourceId) {
  return app.state.sources.find(s => s.id === sourceId) || { name: '未分類', color: '#8C857D' };
}

export function getTeachingBriefingColor() {
  return (app.state.teaching && app.state.teaching.briefingColor) || '#2E8B67';
}

export function getTeachingTypes() {
  if (!Array.isArray(app.state.teaching.types)) {
    app.state.teaching.types = [];
  }
  return app.state.teaching.types;
}

export function getNoTypeColor() {
  return (app.state.teaching && app.state.teaching.noTypeColor) || '#BFE8C8';
}

export function getBoundColorForTeachingType(typeName = '', fallbackColor = '#BFE8C8') {
  const clean = (typeName || '').trim();
  if (!clean) return getNoTypeColor();
  const found = getTeachingTypes().find(t => t.name === clean);
  return found ? found.color : (fallbackColor || '#C2E0FF');
}

export function findTeachingTypeIdByName(typeName = '', fallbackColor = '') {
  const clean = (typeName || '').trim();
  if (!clean) return '__NO_TYPE__';
  const types = getTeachingTypes();
  const found = types.find(t => t.name === clean);
  if (found) return found.id;
  const created = { id: uid('ttype'), name: clean, color: fallbackColor || '#C2E0FF' };
  types.push(created);
  return created.id;
}

export function resolveTeachingTypeById(typeId) {
  if (!typeId || typeId === '__NO_TYPE__') {
    return { id: '__NO_TYPE__', name: '', color: getNoTypeColor() };
  }
  const found = getTeachingTypes().find(t => t.id === typeId);
  if (!found) {
    return { id: '__NO_TYPE__', name: '', color: getNoTypeColor() };
  }
  return { id: found.id, name: found.name, color: found.color };
}

export function getBriefingState() {
  if (!app.state.briefing || typeof app.state.briefing !== 'object') {
    app.state.briefing = {
      order: [],
      tagsInitialized: true,
      tags: [],
      itemTags: {},
      teachingTagDate: ''
    };
  }
  if (!Array.isArray(app.state.briefing.order)) app.state.briefing.order = [];
  if (!Array.isArray(app.state.briefing.tags)) app.state.briefing.tags = [];
  if (!app.state.briefing.itemTags || typeof app.state.briefing.itemTags !== 'object') app.state.briefing.itemTags = {};
  return app.state.briefing;
}

export function getBriefingItemTagIds(itemKey) {
  const bf = getBriefingState();
  const validSet = new Set(bf.tags.map(t => t.id));
  return toArray(bf.itemTags[itemKey]).filter(id => validSet.has(id));
}

export function getSubmissionStatuses() {
  if (!Array.isArray(app.state.teaching.gradebookStatuses) || app.state.teaching.gradebookStatuses.length === 0) {
    app.state.teaching.gradebookStatuses = [...DEFAULT_SUBMISSION_STATUSES];
  }
  return app.state.teaching.gradebookStatuses;
}

export function getStatusAlertMap() {
  if (!app.state.teaching.gradebookStatusAlerts || typeof app.state.teaching.gradebookStatusAlerts !== 'object') {
    app.state.teaching.gradebookStatusAlerts = { ...DEFAULT_STATUS_ALERT_MAP };
  }
  Object.entries(DEFAULT_STATUS_ALERT_MAP).forEach(([k, v]) => {
    app.state.teaching.gradebookStatusAlerts[k] = v;
  });
  return app.state.teaching.gradebookStatusAlerts;
}

export function getStatusColorMap() {
  if (!app.state.teaching.gradebookStatusColors || typeof app.state.teaching.gradebookStatusColors !== 'object') {
    app.state.teaching.gradebookStatusColors = { ...DEFAULT_STATUS_COLOR_MAP };
  }
  return app.state.teaching.gradebookStatusColors;
}

export function getSubmissionStatusColor(status) {
  if (!status) return '';
  const map = getStatusColorMap();
  return map[status] || '#C2E0FF';
}

export function isHwStatusRedLight(status) {
  if (!status) return false;
  const map = getStatusAlertMap();
  return !!map[status];
}

export function ensureClassGradebook(cls) {
  if (!cls.gradebook || typeof cls.gradebook !== 'object') {
    cls.gradebook = createDefaultGradebook();
  }
  if (!Array.isArray(cls.gradebook.students)) cls.gradebook.students = [];
  if (!Array.isArray(cls.gradebook.gradeColumns)) cls.gradebook.gradeColumns = [];
  if (!Array.isArray(cls.gradebook.hwColumns)) cls.gradebook.hwColumns = [];
  if (!cls.gradebook.scores || typeof cls.gradebook.scores !== 'object') cls.gradebook.scores = {};
  if (!cls.gradebook.scoreNotes || typeof cls.gradebook.scoreNotes !== 'object') cls.gradebook.scoreNotes = {};
  if (!cls.gradebook.scoreMeta || typeof cls.gradebook.scoreMeta !== 'object') cls.gradebook.scoreMeta = {};
  if (!cls.gradebook.submissions || typeof cls.gradebook.submissions !== 'object') cls.gradebook.submissions = {};
  if (!cls.gradebook.mutedGradeAlerts || typeof cls.gradebook.mutedGradeAlerts !== 'object') cls.gradebook.mutedGradeAlerts = {};
  if (!cls.gradebook.mutedHwAlerts || typeof cls.gradebook.mutedHwAlerts !== 'object') cls.gradebook.mutedHwAlerts = {};
  if (!cls.gradebook.sortBy) cls.gradebook.sortBy = 'seat_asc';
  return cls.gradebook;
}

// ---------- 計算各班「今日進度」與「下堂課進度」 ----------
export function getClassLessonBriefing(cls) {
  const today = getTodayStr();
  const slots = [];

  for (let w = 1; w <= cls.weeks; w++) {
    for (let p = 1; p <= cls.periods; p++) {
      const items = cls.items.filter(
        i => i.location.type === 'cell' && i.location.week === w && i.location.period === p
      );
      const info = getSlotDateInfo(cls, w, p);
      slots.push({
        week: w,
        period: p,
        items,
        date: info.date,
        shortDate: info.shortDate,
        weekday: info.weekday,
        weekdayName: info.weekdayName,
        weekdayShort: info.weekdayShort
      });
    }
  }

  const hasScheduleDates = !!getWeekMonday(cls.startDate) && slots.some(s => !!s.date);

  if (cls.pinnedSlot && cls.pinnedSlot.date === today) {
    const idx = slots.findIndex(
      s => s.week === cls.pinnedSlot.week && s.period === cls.pinnedSlot.period
    );
    if (idx !== -1) {
      const pinned = slots[idx];
      let nextSlots = [];
      if (hasScheduleDates && pinned.date) {
        const futureWithItems = slots
          .filter(s => s.date && (s.date > pinned.date || (s.date === pinned.date && s.period > pinned.period)) && s.items.length > 0)
          .sort((a, b) => a.date.localeCompare(b.date) || a.period - b.period);
        if (futureWithItems.length > 0) {
          const nextDate = futureWithItems[0].date;
          nextSlots = futureWithItems.filter(s => s.date === nextDate);
        }
      } else {
        const next = slots.slice(idx + 1).find(s => s.items.length > 0);
        if (next) nextSlots = [next];
      }
      return { todaySlots: [pinned], nextSlots, isPinned: true, isDateMode: hasScheduleDates };
    }
  }

  if (hasScheduleDates) {
    const todaySlots = slots.filter(s => s.date === today);
    const futureWithItems = slots
      .filter(s => s.date && s.date > today && s.items.length > 0)
      .sort((a, b) => a.date.localeCompare(b.date) || a.period - b.period);

    let nextSlots = [];
    if (futureWithItems.length > 0) {
      const nextDate = futureWithItems[0].date;
      nextSlots = futureWithItems.filter(s => s.date === nextDate);
    }
    return { todaySlots, nextSlots, isPinned: false, isDateMode: true };
  }

  const todayIndex = slots.findIndex(s =>
    s.items.some(item => !item.completed || item.completedAt === today)
  );
  const todaySlots = todayIndex !== -1 ? [slots[todayIndex]] : [];
  let nextSlots = [];
  if (todayIndex !== -1) {
    const next = slots.slice(todayIndex + 1).find(s => s.items.length > 0);
    if (next) nextSlots = [next];
  }

  return { todaySlots, nextSlots, isPinned: false, isDateMode: false };
}

// ---------- 共用建立副本 ----------
export function duplicateTeachingItemToStaging(cls, item) {
  if (!cls || !item) return;
  cls.items.push({
    createdAt: getTodayStr(),
    id: uid('plan'),
    name: item.name,
    type: item.type || '',
    color: getBoundColorForTeachingType(item.type, item.color),
    desc: item.desc || '',
    completed: false,
    completedAt: null,
    dismissedDate: null,
    location: { type: 'staging' }
  });
  app.saveState();
  app.renderers.teaching?.();
  app.renderers.briefing?.();
  showToast(`已建立副本「${item.name}」至「${cls.name}」待排區`);
}

export function duplicateTodoItem(todo) {
  if (!todo) return;
  const newTodo = {
    id: uid('todo'),
    date: getTodayStr(),
    remindDate: '',
    title: todo.title,
    sourceId: todo.sourceId,
    content: todo.content || '',
    note: todo.note || '',
    status: 'not_started',
    todayDoneDate: null,
    lastWorkedDate: null,
    completedAt: null
  };
  app.state.todos.unshift(newTodo);
  app.saveState();
  app.renderers.todos?.();
  app.renderers.briefing?.();
  showToast(`已建立待辦副本「${newTodo.title}」至進行中清單`);
}

export function duplicateEventItem(evt) {
  if (!evt) return;
  const today = getTodayStr();
  const spanDays = Math.max(0, diffDays(evt.date, getEventEndDate(evt)));
  const newEvt = {
    createdAt: getTodayStr(),
    id: uid('evt'),
    name: evt.name,
    sourceId: evt.sourceId || (app.state.sources[0] ? app.state.sources[0].id : ''),
    date: today,
    endDate: addDays(today, spanDays),
    remindDate: addDays(today, -7),
    time: evt.time || '',
    location: evt.location || '',
    note: evt.note || '',
    archived: false,
    archivedAt: null,
    dismissedDate: null,
    snoozeUntil: null
  };
  app.state.events.push(newEvt);
  app.saveState();
  app.renderers.events?.();
  app.renderers.briefing?.();
  showToast(`已建立活動副本「${newEvt.name}」，請設定新的活動日期`);
  app.actions.openEventEditModal?.(newEvt);
}

export function duplicateNoteItem(note) {
  if (!note) return;
  const newNote = {
    id: uid('note'),
    title: `${note.title}（副本）`,
    date: getTodayStr(),
    sourceId: note.sourceId,
    content: note.content || '',
    updatedAt: getTodayStr()
  };
  app.state.notes.unshift(newNote);
  app.saveState();
  app.renderers.notes?.();
  app.actions.closeNoteModal?.();
  showToast(`已建立筆記副本「${newNote.title}」`);
}

// ---------- 模組隔離渲染 ----------
function safeRun(label, fn) {
  if (typeof fn !== 'function') return;
  try {
    fn();
  } catch (err) {
    console.error(`[${label}] 渲染發生錯誤:`, err);
  }
}

export function renderAll() {
  safeRun('教學進度平台', app.renderers.teaching);
  safeRun('教學屬性選擇器', app.renderers.teachingTypePickers);
  safeRun('任務來源選項', app.renderers.sourceOptions);
  safeRun('待辦事項平台', app.renderers.todos);
  safeRun('活動提醒平台', app.renderers.events);
  safeRun('線上筆記本', app.renderers.notes);
  safeRun('今日簡報', app.renderers.briefing);
  safeRun('工作紀錄平台', app.renderers.worklog);
}

// 初始載入本機狀態（未登入前不會將敏感資料渲染到畫面）
app.state = createDefaultState();
