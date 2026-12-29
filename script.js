(() => {
  const STORAGE_KEY = 'teacher_admin_journal_v1';

  // ==================== Firebase 設定（共用 Jace's Teaching Lab） ====================
  const firebaseConfig = {
    apiKey: "AIzaSyAp9o7K0rBQgwSMg58e4C1FXy2UZjfCSv4",
    authDomain: "jace-s-teaching-lab.firebaseapp.com",
    databaseURL: "https://jace-s-teaching-lab-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "jace-s-teaching-lab",
    storageBucket: "jace-s-teaching-lab.firebasestorage.app",
    messagingSenderId: "222352360644",
    appId: "1:222352360644:web:693d06971123e5afbcf591"
  };

  // 允許登入此線上秘書的 Gmail 白名單
  const ALLOWED_EMAILS = [
    "jwls0202@gmail.com"
  ];

  // 本平台獨立的雲端路徑，不影響 Jace's Teaching Lab 原有資料
  const FIREBASE_PATH = 'jace_personal_assistant/state';

  const DEFAULT_SECRETARY_PERSONA =
    '你是一位幹練、溫暖又帶點機智的個人秘書（RPG 夥伴風格），協助身為國中英文老師兼衛生組長的 Jace 掌握每日節奏。請用繁體中文、自然口語的 2～4 句話（約 80～130 字，不要使用條列符號或 Markdown 星號）彙報今天最該優先處理的事項：主動點出近期急迫活動的時間與地點、今日課堂重點或備註，以及關鍵待辦，最後給一句簡短提振士氣的話。';

  let dbRef = null;
  let isCloudConnected = false;
  let saveTimer = null;
  const CLIENT_ID = `client_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let localSyncSeq = 0;
  const SCHEMA_VERSION = 9;

  // UI 與 AI 狀態
  let currentBriefingView = 'today'; // 'today' | 'history'
  let briefingTeachingCollapsed = { today: true, next: true };
  let activeBriefingTagKey = '';
  let briefingExpandedKeys = new Set();
  let pendingPlanResolveItems = [];
  const BRIEFING_TAG_COLOR_PRESETS = [
    '#C27A63', '#5B6E5C', '#6E7F91', '#B9985A', '#7B7493', '#B57B84',
    '#4F7772', '#D18B47', '#C76D7E', '#526D82', '#9C8265', '#7D8B64',
    '#F9DADA', '#DDEBD9', '#E7EDF5', '#F8E7B9', '#E9DFF2', '#EDE8E1'
  ];
  let currentTodoView = 'active';
  let currentEventView = 'upcoming';
  const initNow = new Date();
  let calYear = initNow.getFullYear();
  let calMonth = initNow.getMonth(); // 0-11
  let calSelectedDate = getTodayStr();
  let isMultiSelectMode = false;
  let selectedPlanIds = new Set();
  let movingPlanId = null;
  let isStagingDockCollapsed = false;
  let isOverviewOpen = false;
  let overviewFitScreen = true;
  let overviewShowDesc = true;
  let isNoteFsOpen = false;
  let noteFsActiveId = '';
  let noteFsFontSize = 16;
  const DEFAULT_SUBMISSION_STATUSES = ['已繳交', '未繳交', '須訂正', '已訂正'];
  const DEFAULT_STATUS_ALERT_MAP = {
    '已繳交': false,
    '未繳交': true,
    '須訂正': true,
    '已訂正': false
  };
  const DEFAULT_STATUS_COLOR_MAP = {
    '已繳交': '#DDEBD9',
    '未繳交': '#F9DADA',
    '須訂正': '#F8E7B9',
    '已訂正': '#DDEBD9'
  };
  const GB_STATUS_COLOR_PRESETS = [
    '#DDEBD9', '#F9DADA', '#F8E7B9', '#E7EDF5', '#E9DFF2', '#D8EFEA',
    '#F7E2D2', '#EDE8E1', '#B8D4B8', '#E9B5B5', '#EED18B', '#AEC7DC',
    '#5B6E5C', '#C27A63', '#6E7F91', '#9C8265', '#7B7493', '#B57B84'
  ];
  let isGradebookOpen = false;
  let currentGbTab = 'grades'; // 'grades' | 'homework'
  let pendingStatusCellTarget = null;
  let editingGradeColId = null;
  let editingHwColId = null;
  let colorModalTargetType = 'source'; // 'source' | 'teaching'

  let isGeneratingAiBriefing = false;
  let hasAutoRefreshedOnLoad = false;
  let latestBriefingPayload = null;
  let aiAutoTimer = null;
  let clickTracker = { id: null, timer: null };

  function isMobileOrTouch() {
    return window.matchMedia('(max-width: 960px), (pointer: coarse)').matches;
  }

  function on(id, eventName, handler) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(eventName, handler);
  }

  function setSyncStatus(statusType, text) {
    const badge = document.getElementById('syncStatusBadge');
    if (!badge) return;
    badge.className = `sync-pill ${statusType}`;
    badge.textContent = text;
  }

  function showAuthError(msg) {
    const el = document.getElementById('authErrorMsg');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  // ==================== 初始預設資料 ====================
  function createDefaultClass(name = '英文 A 班', weeks = 6, periods = 4, startDate = '') {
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

  function createDefaultState() {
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
          { id: 'ttype_progress', name: '進度', color: '#9FC2DB' },
          { id: 'ttype_hw', name: '作業', color: '#E6C97A' },
          { id: 'ttype_review', name: '檢討', color: '#E5B280' },
          { id: 'ttype_exam', name: '考試', color: '#C2ABD9' },
          { id: 'ttype_practice', name: '練習', color: '#91BFB6' }
        ],
        noTypeColor: '#A7C497',
        briefingColor: '#5B6E5C'
      },
      sources: [
        { id: 'src_eng', name: '英文教學', color: '#5B6E5C' },
        { id: 'src_hygiene', name: '衛生組業務', color: '#C27A63' },
        { id: 'src_admin', name: '行政交辦', color: '#6E7F91' },
        { id: 'src_self', name: '個人事項', color: '#9C8265' }
      ],
      todos: [],
      events: [],
      notes: [],
      briefing: {
        order: [],
        tagsInitialized: true,
        tags: [
          { id: 'btag_urgent', name: '急件', color: '#C27A63' },
          { id: 'btag_today', name: '今日必辦', color: '#5B6E5C' },
          { id: 'btag_wait', name: '待回覆', color: '#6E7F91' }
        ],
        itemTags: {},
        teachingTagDate: ''
      }
    };
  }

  // ==================== 工具函式 ====================
  let uidSeq = 0;
  function uid(prefix = 'id') {
    uidSeq += 1;
    return `${prefix}_${Date.now()}_${uidSeq}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function toArray(val) {
    if (Array.isArray(val)) return val.filter(Boolean);
    if (val && typeof val === 'object') return Object.values(val).filter(Boolean);
    return [];
  }

  function getTodayStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function addDays(dateStr, days) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d + days);
    const ny = dt.getFullYear();
    const nm = String(dt.getMonth() + 1).padStart(2, '0');
    const nd = String(dt.getDate()).padStart(2, '0');
    return `${ny}-${nm}-${nd}`;
  }

  function diffDays(dateStrA, dateStrB) {
    const a = new Date(`${dateStrA}T00:00:00`);
    const b = new Date(`${dateStrB}T00:00:00`);
    return Math.round((b - a) / (1000 * 60 * 60 * 24));
  }

  function getEventEndDate(evt) {
    if (!evt || !evt.date) return '';
    return (evt.endDate && evt.endDate >= evt.date) ? evt.endDate : evt.date;
  }

  function formatEventDateRange(evt) {
    if (!evt || !evt.date) return '';
    const end = getEventEndDate(evt);
    return end > evt.date ? `${evt.date} ～ ${end}` : evt.date;
  }

  const WEEKDAY_NAMES = ['', '週一', '週二', '週三', '週四', '週五', '週六', '週日'];
  const WEEKDAY_SHORT = ['', '一', '二', '三', '四', '五', '六', '日'];

  function normalizePeriodWeekdays(raw, periods) {
    const arr = [];
    for (let i = 0; i < periods; i++) {
      let val = 0;
      if (Array.isArray(raw)) {
        val = parseInt(raw[i], 10) || 0;
      } else if (raw && typeof raw === 'object') {
        val = parseInt(raw[i] ?? raw[String(i)], 10) || 0;
      }
      arr.push(val >= 1 && val <= 7 ? val : 0);
    }
    return arr;
  }

  function getWeekMonday(dateStr) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const day = new Date(y, m - 1, d).getDay(); // 0=日, 1=一 ... 6=六
    const isoDay = day === 0 ? 7 : day;
    return addDays(dateStr, -(isoDay - 1));
  }

  function formatShortDate(dateStr) {
    if (!dateStr) return '';
    const [, m, d] = dateStr.split('-');
    return `${parseInt(m, 10)}/${parseInt(d, 10)}`;
  }

  function getSlotDateInfo(cls, week, period) {
    const wd = (cls.periodWeekdays && cls.periodWeekdays[period - 1]) || 0;
    const week1Monday = getWeekMonday(cls.startDate);
    let date = null;
    if (week1Monday && wd >= 1 && wd <= 7) {
      date = addDays(week1Monday, (week - 1) * 7 + (wd - 1));
    }
    return {
      weekday: wd,
      weekdayName: WEEKDAY_NAMES[wd] || '',
      weekdayShort: WEEKDAY_SHORT[wd] || '',
      date,
      shortDate: date ? formatShortDate(date) : ''
    };
  }

  function escapeHtml(str = '') {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getContrastColor(hex = '#DDE6D5') {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return '#33302E';
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.62 ? '#33302E' : '#FFFFFF';
  }

  function showToast(msg) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 250);
    }, 2300);
  }

  // ==================== 共用建立副本函式 ====================
  function duplicateTeachingItemToStaging(cls, item) {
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
    saveState();
    renderTeaching();
    renderBriefing();
    showToast(`已建立副本「${item.name}」至「${cls.name}」待排區`);
  }

  function duplicateTodoItem(todo) {
    if (!todo) return;
    const newTodo = {
      id: uid('todo'),
      date: getTodayStr(),
      title: todo.title,
      sourceId: todo.sourceId,
      content: todo.content || '',
      note: todo.note || '',
      status: 'not_started',
      todayDoneDate: null,
      lastWorkedDate: null,
      completedAt: null
    };
    state.todos.unshift(newTodo);
    saveState();
    renderTodos();
    renderBriefing();
    showToast(`已建立待辦副本「${newTodo.title}」至進行中清單`);
  }

  function duplicateEventItem(evt) {
    if (!evt) return;
    const today = getTodayStr();
    const spanDays = Math.max(0, diffDays(evt.date, getEventEndDate(evt)));
    const newEvt = {
      createdAt: getTodayStr(),
      id: uid('evt'),
      name: evt.name,
      sourceId: evt.sourceId || (state.sources[0] ? state.sources[0].id : ''),
      date: today,
      endDate: addDays(today, spanDays),
      remindDate: addDays(today, -7),
      time: evt.time || '',
      location: evt.location || '',
      note: evt.note || '',
      archived: false,
      archivedAt: null,
      snoozeUntil: null
    };
    state.events.push(newEvt);
    saveState();
    renderEvents();
    renderBriefing();
    showToast(`已建立活動副本「${newEvt.name}」，請設定新的活動日期`);
    openEventEditModal(newEvt);
  }

  // ==================== 資料載入、Firebase 空陣列防護與跨日處理 ====================
  function migrateAndNormalizeState(parsed) {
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
            color: item.color || '#DDE6D5',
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
          color: t.color || '#D8E4EE'
        }));
    } else {
      // 首次升級：掃描所有班級現有卡片，依各屬性出現次數最多的顏色自動建立綁定表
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
          color: pickMajorityColor(freqMap, '#D8E4EE')
        }));
      } else {
        teaching.types = base.teaching.types.map(t => ({ ...t, id: uid('ttype') }));
      }
      if (!inferredNoTypeColor && noTypeColorCounts.size > 0) {
        inferredNoTypeColor = pickMajorityColor(noTypeColorCounts, '#DDE6D5');
      }
    }
    teaching.noTypeColor = inferredNoTypeColor || '#DDE6D5';
    teaching.briefingColor = (parsed.teaching && parsed.teaching.briefingColor) || '#5B6E5C';
    const rawGbColors = (parsed.teaching && parsed.teaching.gradebookStatusColors && typeof parsed.teaching.gradebookStatusColors === 'object')
      ? parsed.teaching.gradebookStatusColors
      : {};
    teaching.gradebookStatusColors = { ...DEFAULT_STATUS_COLOR_MAP, ...rawGbColors };
    teaching.targetPlanId = (parsed.teaching && parsed.teaching.targetPlanId) || '';

    const rawModel = (parsed.secretary && parsed.secretary.model) || 'gemini-2.5-flash';
    const normalizedModel = rawModel === 'gemini-2.5-flash-lite' ? 'gemini-3.5-flash-lite' : rawModel;

    const secretary = {
      name: (parsed.secretary && parsed.secretary.name) || base.secretary.name,
      avatar: (parsed.secretary && parsed.secretary.avatar) || '',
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
            color: t.color || '#C27A63'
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

  function normalizeDailyStates(targetState) {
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

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const loaded = migrateAndNormalizeState(JSON.parse(raw));
      normalizeDailyStates(loaded);
      return loaded;
    } catch {
      return createDefaultState();
    }
  }

  let state = loadLocalState();

  // ==================== Firebase Auth 與即時同步 ====================
  function pushToCloud() {
    if (!isCloudConnected || !dbRef) return;
    setSyncStatus('syncing', '↻ 同步中...');
    localSyncSeq += 1;
    const payload = JSON.parse(JSON.stringify(state));
    payload._syncClient = CLIENT_ID;
    payload._syncSeq = localSyncSeq;
    payload._schemaVersion = SCHEMA_VERSION;

    dbRef.update(payload)
      .then(() => {
        setSyncStatus('synced', '☁️ 雲端已同步');
      })
      .catch((err) => {
        console.error('Firebase 寫入失敗:', err);
        setSyncStatus('error', '⚠️ 權限或連線錯誤');
        showToast('寫入雲端失敗，請確認 Database 規則是否已允許你的 Gmail');
      });
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      showToast('本機快取空間已滿，建議縮小秘書圖像檔案');
    }

    if (isCloudConnected && dbRef) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(pushToCloud, 180);
    }
  }

  function startCloudSync() {
    if (dbRef) dbRef.off();
    dbRef = firebase.database().ref(FIREBASE_PATH);
    isCloudConnected = true;
    setSyncStatus('syncing', '連線雲端中...');

    dbRef.on(
      'value',
      (snapshot) => {
        const cloudData = snapshot.val();
        if (!cloudData) {
          pushToCloud();
          return;
        }
        if ((cloudData._schemaVersion || 1) > SCHEMA_VERSION) {
          stopCloudSync();
          setSyncStatus('error', '⚠️ 偵測到新版資料，請重新整理');
          showToast('雲端已有較新版本資料，已鎖定同步避免覆蓋，請按 Ctrl+Shift+R 重新整理');
          return;
        }

        // 若是本分頁自己剛推上去的回彈資料，直接更新狀態燈號，不重繪畫面打斷輸入
        if (cloudData._syncClient === CLIENT_ID && cloudData._syncSeq <= localSyncSeq) {
          setSyncStatus('synced', '☁️ 雲端已同步');
          return;
        }

        state = migrateAndNormalizeState(cloudData);
        const dailyChanged = normalizeDailyStates(state);

        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch {}

        renderAll();
        setSyncStatus('synced', '☁️ 雲端已同步');
        if (dailyChanged || (cloudData._schemaVersion || 1) < SCHEMA_VERSION) pushToCloud();
      },
      (err) => {
        console.error('Firebase 讀取錯誤:', err);
        setSyncStatus('error', '⚠️ 雲端權限不足');
        showToast('讀取雲端失敗：請確認 Database 規則中的 Email 與登入帳號一致');
      }
    );
  }

  function stopCloudSync() {
    if (dbRef) {
      dbRef.off();
      dbRef = null;
    }
    isCloudConnected = false;
  }

  function initFirebaseAuth() {
    if (typeof firebase === 'undefined') {
      showAuthError('Firebase SDK 載入失敗，請確認網路連線。');
      return;
    }

    if (!firebase.apps.length) {
      firebase.initializeApp(firebaseConfig);
    }

    const auth = firebase.auth();
    const provider = new firebase.auth.GoogleAuthProvider();
    const authGate = document.getElementById('authGate');
    const userControls = document.getElementById('userControls');
    const userEmailDisplay = document.getElementById('userEmailDisplay');

    on('googleLoginBtn', 'click', () => {
      showAuthError('');
      auth.signInWithPopup(provider).catch((err) => {
        console.error('Google 登入錯誤:', err);
        if (err.code === 'auth/unauthorized-domain') {
          showAuthError('此網址尚未加入授權網域，請到 Firebase Console → Authentication → Settings → Authorized domains 新增目前網址。');
        } else if (err.code === 'auth/operation-not-supported-in-this-environment') {
          showAuthError('請透過 VS Code 的 Live Server（或 GitHub Pages）開啟，不能直接雙擊 HTML 檔案進行 Google 登入。');
        } else if (err.code !== 'auth/popup-closed-by-user') {
          showAuthError(`登入失敗：${err.message}`);
        }
      });
    });

    on('logoutBtn', 'click', () => {
      if (!confirm('確定要登出嗎？')) return;
      stopCloudSync();
      auth.signOut();
    });

    auth.onAuthStateChanged((user) => {
      if (!user) {
        stopCloudSync();
        if (authGate) authGate.classList.remove('hidden');
        if (userControls) userControls.classList.add('hidden');
        setSyncStatus('local', '等待登入');
        return;
      }

      const activeWhitelist = ALLOWED_EMAILS
        .map(e => e.trim().toLowerCase())
        .filter(e => e && !e.includes('你的gmail'));

      const userEmail = (user.email || '').toLowerCase();
      if (activeWhitelist.length > 0 && !activeWhitelist.includes(userEmail)) {
        auth.signOut();
        showAuthError(`帳號 ${user.email} 不在授權清單內，請改用授權的 Google 帳號登入。`);
        return;
      }

      showAuthError('');
      if (authGate) authGate.classList.add('hidden');
      if (userControls) userControls.classList.remove('hidden');
      if (userEmailDisplay) {
        userEmailDisplay.textContent = user.email;
        userEmailDisplay.title = user.email;
      }

      // 先啟動雲端同步監聽，再渲染畫面，避免局部 UI 錯誤阻斷雲端載入
      startCloudSync();
      renderAll();
    });
  }

  function getActiveClass() {
    let cls = state.teaching.classes.find(c => c.id === state.teaching.activeClassId);
    if (!cls) {
      cls = state.teaching.classes[0];
      state.teaching.activeClassId = cls.id;
    }
    return cls;
  }

  // ==================== 頁首、分頁與備份 ====================
  function switchTab(tabName) {
    document.querySelectorAll('.nav-tab').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach(p => {
      p.classList.toggle('active', p.id === `tab-${tabName}`);
    });
    if (tabName === 'briefing') renderBriefing();
    if (tabName === 'teaching') renderTeaching();
    if (tabName === 'worklog') renderWorklog();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }


  function initHeader() {
    const today = new Date();
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    const todayEl = document.getElementById('todayDateDisplay');
    if (todayEl) {
      todayEl.textContent =
        `${today.getFullYear()} 年 ${today.getMonth() + 1} 月 ${today.getDate()} 日（週${weekdays[today.getDay()]}）`;
    }

    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll('[data-jump-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.jumpTab));
    });

    on('exportDataBtn', 'click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `傑森的線上秘書備份_${getTodayStr()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('已匯出 JSON 備份檔案');
    });

    const fileInput = document.getElementById('importFileInput');
    on('importDataBtn', 'click', () => fileInput && fileInput.click());
    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const imported = JSON.parse(reader.result);
            if (!imported.teaching || !imported.sources) throw new Error('格式不符');
            state = migrateAndNormalizeState(imported);
            normalizeDailyStates(state);
            saveState();
            renderAll();
            showToast('資料已成功還原並同步');
          } catch {
            alert('匯入失敗：請確認檔案為本系統匯出的 JSON 備份檔。');
          }
        };
        reader.readAsText(file);
        fileInput.value = '';
      });
    }

    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      let startedOnBackdrop = false;
      backdrop.addEventListener('pointerdown', (e) => {
        startedOnBackdrop = (e.target === backdrop);
      });
      backdrop.addEventListener('click', (e) => {
        if (startedOnBackdrop && e.target === backdrop) {
          backdrop.classList.add('hidden');
        }
        startedOnBackdrop = false;
      });
    });
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  // ==================== 計算各班「今日進度」與「下堂課進度」 ====================
  function getClassLessonBriefing(cls) {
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

    // 1. 若有手動釘選今日進度，優先採用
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

    // 2. 已設定第一週日期與星期：依實際日期精準推算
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

    // 3. 尚未設定日期與星期：依未完成進度自動偵測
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

  // ==================== 首頁：RPG 個人秘書、頭像裁切、AI 簡報、整合條列與歷史 ====================
  function initBriefing() {
    document.querySelectorAll('[data-briefing-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentBriefingView = btn.dataset.briefingView;
        updateBriefingViewUI();
        renderBriefingHistory();
      });
    });

    ['briefingHistoryFilterType', 'briefingHistorySearch'].forEach(id => {
      on(id, 'input', renderBriefingHistory);
    });

    // ---------- 頭像等比例裁切與縮放 ----------
    const portraitBox = document.getElementById('rpgPortraitBox');
    const avatarInput = document.getElementById('rpgAvatarInput');
    const cropCanvas = document.getElementById('avatarCropCanvas');
    const zoomSlider = document.getElementById('avatarZoomSlider');
    const zoomValue = document.getElementById('avatarZoomValue');

    const CROP_W = cropCanvas ? cropCanvas.width : 304;
    const CROP_H = cropCanvas ? cropCanvas.height : 372;
    const cropCtx = cropCanvas ? cropCanvas.getContext('2d') : null;

    const cropState = {
      img: null,
      mime: 'image/jpeg',
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
      dragging: false,
      lastX: 0,
      lastY: 0
    };

    function drawCropCanvas() {
      if (!cropCtx || !cropState.img) return;
      const { img, zoom } = cropState;
      const baseScale = Math.max(CROP_W / img.width, CROP_H / img.height);
      const scale = baseScale * zoom;
      const drawW = img.width * scale;
      const drawH = img.height * scale;

      const maxOffsetX = Math.max(0, (drawW - CROP_W) / 2);
      const maxOffsetY = Math.max(0, (drawH - CROP_H) / 2);
      cropState.offsetX = Math.min(maxOffsetX, Math.max(-maxOffsetX, cropState.offsetX));
      cropState.offsetY = Math.min(maxOffsetY, Math.max(-maxOffsetY, cropState.offsetY));

      const drawX = (CROP_W - drawW) / 2 + cropState.offsetX;
      const drawY = (CROP_H - drawH) / 2 + cropState.offsetY;

      cropCtx.clearRect(0, 0, CROP_W, CROP_H);
      if (cropState.mime !== 'image/png') {
        cropCtx.fillStyle = '#F3EFE7';
        cropCtx.fillRect(0, 0, CROP_W, CROP_H);
      }
      cropCtx.imageSmoothingEnabled = true;
      cropCtx.imageSmoothingQuality = 'high';
      cropCtx.drawImage(img, drawX, drawY, drawW, drawH);
    }

    function setCropZoom(nextZoom) {
      const clamped = Math.min(3.5, Math.max(1, nextZoom));
      const ratio = clamped / cropState.zoom;
      cropState.zoom = clamped;
      cropState.offsetX *= ratio;
      cropState.offsetY *= ratio;
      if (zoomSlider) zoomSlider.value = clamped.toFixed(2);
      if (zoomValue) zoomValue.textContent = `${Math.round(clamped * 100)}%`;
      drawCropCanvas();
    }

    function resetCropView() {
      cropState.zoom = 1;
      cropState.offsetX = 0;
      cropState.offsetY = 0;
      if (zoomSlider) zoomSlider.value = '1';
      if (zoomValue) zoomValue.textContent = '100%';
      drawCropCanvas();
    }

    if (portraitBox && avatarInput) {
      portraitBox.addEventListener('click', () => avatarInput.click());
      avatarInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            if (cropCanvas) {
              cropState.img = img;
              cropState.mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
              resetCropView();
              openModal('avatarCropModal');
            } else {
              const c = document.createElement('canvas');
              c.width = 304;
              c.height = 372;
              const ctx = c.getContext('2d');
              const s = Math.max(c.width / img.width, c.height / img.height);
              const w = img.width * s;
              const h = img.height * s;
              ctx.drawImage(img, (c.width - w) / 2, (c.height - h) / 2, w, h);
              state.secretary.avatar = c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.88);
              saveState();
              renderSecretaryBox();
              showToast('已更新個人秘書頭像');
            }
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
        avatarInput.value = '';
      });
    }

    if (zoomSlider) {
      zoomSlider.addEventListener('input', (e) => setCropZoom(parseFloat(e.target.value)));
    }

    if (cropCanvas) {
      cropCanvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        setCropZoom(cropState.zoom + (e.deltaY < 0 ? 0.12 : -0.12));
      }, { passive: false });

      cropCanvas.addEventListener('pointerdown', (e) => {
        cropState.dragging = true;
        cropState.lastX = e.clientX;
        cropState.lastY = e.clientY;
        cropCanvas.setPointerCapture(e.pointerId);
      });

      cropCanvas.addEventListener('pointermove', (e) => {
        if (!cropState.dragging) return;
        const cssToCanvas = CROP_W / (cropCanvas.clientWidth || 228);
        cropState.offsetX += (e.clientX - cropState.lastX) * cssToCanvas;
        cropState.offsetY += (e.clientY - cropState.lastY) * cssToCanvas;
        cropState.lastX = e.clientX;
        cropState.lastY = e.clientY;
        drawCropCanvas();
      });

      const stopCropDrag = () => { cropState.dragging = false; };
      cropCanvas.addEventListener('pointerup', stopCropDrag);
      cropCanvas.addEventListener('pointercancel', stopCropDrag);
    }

    on('avatarResetCropBtn', 'click', resetCropView);

    on('avatarApplyCropBtn', 'click', () => {
      if (!cropState.img || !cropCanvas) return;
      drawCropCanvas();
      state.secretary.avatar = cropCanvas.toDataURL(cropState.mime, 0.88);
      saveState();
      renderSecretaryBox();
      closeModal('avatarCropModal');
      showToast('已裁切並更新個人秘書頭像');
    });

    // ---------- AI 秘書設定與重新彙報 ----------
    function openSecretarySettingsModal() {
      if (!document.getElementById('secretarySettingsModal')) {
        const nextName = prompt('請輸入個人秘書的名稱或稱呼：', state.secretary.name);
        if (nextName && nextName.trim()) {
          state.secretary.name = nextName.trim();
          saveState();
          renderSecretaryBox();
        }
        return;
      }
      document.getElementById('secNameInput').value = state.secretary.name || '傑森的線上秘書';
      const apiKeyInput = document.getElementById('secApiKeyInput');
      apiKeyInput.value = state.secretary.apiKey || '';
      apiKeyInput.classList.add('api-key-masked');
      document.getElementById('toggleApiKeyVisBtn').textContent = '顯示';
      document.getElementById('secModelSelect').value = state.secretary.model || 'gemini-2.5-flash';
      document.getElementById('secPersonaInput').value = state.secretary.persona || DEFAULT_SECRETARY_PERSONA;
      openModal('secretarySettingsModal');
    }

    on('rpgEditNameBtn', 'click', openSecretarySettingsModal);
    on('rpgOpenSettingsBtn', 'click', openSecretarySettingsModal);

    on('toggleApiKeyVisBtn', 'click', (e) => {
      const input = document.getElementById('secApiKeyInput');
      const isMasked = input.classList.toggle('api-key-masked');
      e.target.textContent = isMasked ? '顯示' : '隱藏';
    });

    on('secResetPersonaBtn', 'click', () => {
      const el = document.getElementById('secPersonaInput');
      if (el) el.value = DEFAULT_SECRETARY_PERSONA;
    });

    on('saveSecretarySettingsBtn', 'click', () => {
      const name = document.getElementById('secNameInput').value.trim() || '傑森的線上秘書';
      const apiKey = document.getElementById('secApiKeyInput').value.trim();
      const model = document.getElementById('secModelSelect').value || 'gemini-2.5-flash';
      const persona = document.getElementById('secPersonaInput').value.trim() || DEFAULT_SECRETARY_PERSONA;

      state.secretary.name = name;
      state.secretary.apiKey = apiKey;
      state.secretary.model = model;
      state.secretary.persona = persona;
      state.secretary.lastBriefingHash = '';

      saveState();
      closeModal('secretarySettingsModal');
      showToast('已儲存 AI 秘書設定');

      if (latestBriefingPayload) {
        if (apiKey) {
          generateAiBriefing(latestBriefingPayload, true);
        } else {
          renderSecretaryBox(latestBriefingPayload);
        }
      }
    });

    on('rpgRefreshAiBtn', 'click', () => {
      if (!state.secretary.apiKey) {
        showToast('請先填入免費的 Gemini API Key 以啟用 AI 簡報');
        openSecretarySettingsModal();
        return;
      }
      if (latestBriefingPayload) {
        generateAiBriefing(latestBriefingPayload, true);
      }
    });

    on('rpgResetAvatarBtn', 'click', () => {
      if (!confirm('確定要移除目前的秘書圖像嗎？')) return;
      state.secretary.avatar = '';
      saveState();
      renderSecretaryBox();
      showToast('已移除秘書圖像');
    });

    // ---------- 教學進度處理詢問視窗 ----------
// ---------- 教學進度處理詢問視窗（支援單項與整張工作卡批次處理） ----------
    on('resolvePlanSeenBtn', 'click', () => {
      if (!pendingPlanResolveItems.length) return;
      const today = getTodayStr();
      const title = document.getElementById('resolvePlanTitleDisplay').textContent;
      pendingPlanResolveItems.forEach(({ item }) => {
        item.dismissedDate = today;
      });
      pendingPlanResolveItems = [];
      saveState();
      closeModal('planResolveModal');
      renderBriefing();
      showToast(`「${title}」今日不再提醒，明日將自動恢復`);
    });

    on('resolvePlanCompleteBtn', 'click', () => {
      if (!pendingPlanResolveItems.length) return;
      const today = getTodayStr();
      const title = document.getElementById('resolvePlanTitleDisplay').textContent;
      const count = pendingPlanResolveItems.length;
      pendingPlanResolveItems.forEach(({ item }) => {
        item.completed = true;
        item.completedAt = today;
        item.dismissedDate = null;
      });
      pendingPlanResolveItems = [];
      saveState();
      closeModal('planResolveModal');
      renderAll();
      showToast(count > 1 ? `已將「${title}」全部標記為完成並同步至教學進度` : `已標記「${title}」為完成`);
    });

    // ---------- 待辦處理詢問視窗（3 選項） ----------
    on('resolveCompleteBtn', 'click', () => {
      const id = document.getElementById('resolveTodoId').value;
      const todo = state.todos.find(t => t.id === id);
      if (!todo) return;
      todo.status = 'completed';
      todo.completedAt = getTodayStr();
      todo.todayDoneDate = null;
      saveState();
      closeModal('todoResolveModal');
      renderAll();
      showToast(`「${todo.title}」已完成並移入歷史備查`);
    });

    on('resolveTodayDoneBtn', 'click', () => {
      const id = document.getElementById('resolveTodoId').value;
      const todo = state.todos.find(t => t.id === id);
      if (!todo) return;
      todo.status = 'today_done';
      todo.todayDoneDate = getTodayStr();
      saveState();
      closeModal('todoResolveModal');
      renderAll();
      showToast(`「${todo.title}」今日不再顯示，明日將自動恢復提醒`);
    });

    on('resolveTodoCustomBtn', 'click', () => {
      const id = document.getElementById('resolveTodoId').value;
      const todo = state.todos.find(t => t.id === id);
      if (!todo) return;
      const picked = document.getElementById('resolveTodoCustomDate').value;
      const today = getTodayStr();
      if (!picked || picked <= today) {
        return showToast('請選擇明天之後的日期');
      }
      todo.remindDate = picked;
      todo.status = 'not_started';
      todo.todayDoneDate = null;
      saveState();
      closeModal('todoResolveModal');
      renderAll();
      showToast(`已將「${todo.title}」的提醒日期設為 ${picked}，屆時將於首頁顯示`);
    });

    // ---------- 活動提醒處理視窗（3 選項，與活動提醒日期共用） ----------
    on('resolveEventArchiveBtn', 'click', () => {
      const id = document.getElementById('resolveEventId').value;
      const evt = state.events.find(e => e.id === id);
      if (!evt) return;
      evt.archived = true;
      evt.archivedAt = getTodayStr();
      evt.snoozeUntil = null;
      evt.dismissedDate = null;
      saveState();
      closeModal('eventResolveModal');
      renderAll();
      showToast(`活動「${evt.name}」已完成並納入歷史備查`);
    });

    on('resolveEventKeepBtn', 'click', () => {
      const id = document.getElementById('resolveEventId').value;
      const evt = state.events.find(e => e.id === id);
      if (!evt) return;
      evt.dismissedDate = getTodayStr();
      evt.snoozeUntil = null;
      saveState();
      closeModal('eventResolveModal');
      renderAll();
      showToast(`「${evt.name}」今日不再顯示，明日將自動恢復提醒`);
    });

    on('resolveEventCustomBtn', 'click', () => {
      const id = document.getElementById('resolveEventId').value;
      const evt = state.events.find(e => e.id === id);
      if (!evt) return;
      const picked = document.getElementById('resolveEventCustomDate').value;
      const today = getTodayStr();
      if (!picked || picked <= today) {
        return showToast('請選擇明天之後的日期');
      }
      evt.remindDate = picked;
      evt.snoozeUntil = null;
      evt.dismissedDate = null;
      saveState();
      closeModal('eventResolveModal');
      renderAll();
      showToast(`已將「${evt.name}」的提醒日期設為 ${picked}，屆時將於首頁顯示`);
    });
    initBriefingTags();
    initBriefingDragSort();
  }

  function updateBriefingViewUI() {
    document.querySelectorAll('[data-briefing-view]').forEach(b => {
      b.classList.toggle('active', b.dataset.briefingView === currentBriefingView);
    });
    const isHistory = currentBriefingView === 'history';
    const todayWrap = document.getElementById('briefingTodayWrap');
    const histWrap = document.getElementById('briefingHistoryWrap');
    const histFilters = document.getElementById('briefingHistoryFilters');
    if (todayWrap) todayWrap.classList.toggle('hidden', isHistory);
    if (histWrap) histWrap.classList.toggle('hidden', !isHistory);
    if (histFilters) histFilters.classList.toggle('hidden', !isHistory);
  }

  function openPlanResolveModal(cls, item) {
    pendingPlanResolveItems = [{ cls, item }];
    document.getElementById('resolvePlanClassId').value = cls.id;
    document.getElementById('resolvePlanItemId').value = item.id;
    document.getElementById('resolvePlanTitleDisplay').textContent = `${cls.name}｜${item.name}`;
    const completeTitle = document.querySelector('#resolvePlanCompleteBtn .resolve-opt-title');
    const completeDesc = document.querySelector('#resolvePlanCompleteBtn .resolve-opt-desc');
    if (completeTitle) completeTitle.textContent = '✓ 代表已完成';
    if (completeDesc) completeDesc.textContent = '標記此教學事項為已完成，並同步更新至教學進度表與歷史紀錄。';
    openModal('planResolveModal');
  }

  function openPlanGroupResolveModal(title, groups) {
    pendingPlanResolveItems = [];
    groups.forEach(({ cls, items }) => {
      items.forEach(item => pendingPlanResolveItems.push({ cls, item }));
    });
    document.getElementById('resolvePlanClassId').value = '';
    document.getElementById('resolvePlanItemId').value = '';
    document.getElementById('resolvePlanTitleDisplay').textContent = `${title}（共 ${pendingPlanResolveItems.length} 項）`;
    const completeTitle = document.querySelector('#resolvePlanCompleteBtn .resolve-opt-title');
    const completeDesc = document.querySelector('#resolvePlanCompleteBtn .resolve-opt-desc');
    if (completeTitle) completeTitle.textContent = '✓ 代表全部已完成';
    if (completeDesc) completeDesc.textContent = '將這張工作卡內的全部教學事項標記為已完成，並同步更新至教學進度表與工作紀錄。';
    openModal('planResolveModal');
  }

  function openTodoResolveModal(todo) {
    const today = getTodayStr();
    const tomorrow = addDays(today, 1);
    document.getElementById('resolveTodoId').value = todo.id;
    document.getElementById('resolveTodoTitleDisplay').textContent = todo.title;
    const dateInput = document.getElementById('resolveTodoCustomDate');
    if (dateInput) {
      dateInput.min = tomorrow;
      dateInput.value = (todo.remindDate && todo.remindDate > today) ? todo.remindDate : tomorrow;
    }
    openModal('todoResolveModal');
  }

  function openEventResolveModal(evt) {
    const modal = document.getElementById('eventResolveModal');
    if (!modal) return;

    const today = getTodayStr();
    const tomorrow = addDays(today, 1);

    document.getElementById('resolveEventId').value = evt.id;
    document.getElementById('resolveEventTitleDisplay').textContent = evt.name;
    document.getElementById('resolveEventDateDisplay').textContent = formatEventDateRange(evt);

    const customDateInput = document.getElementById('resolveEventCustomDate');
    if (customDateInput) {
      customDateInput.min = tomorrow;
      customDateInput.value = (evt.remindDate && evt.remindDate > today) ? evt.remindDate : tomorrow;
    }

    openModal('eventResolveModal');
  }

  function getTimeGreeting() {
    const h = new Date().getHours();
    if (h < 12) return '早安';
    if (h < 18) return '午安';
    return '晚安';
  }

  function buildFallbackDialogue(payload) {
    const { teachingPending, eventsCount, todosCount } = payload;
    const totalPending = teachingPending + eventsCount + todosCount;
    const greeting = getTimeGreeting();
    if (totalPending === 0) {
      return `「${greeting}，Jace！今天的教學、七日內活動與待辦事項都已經清空囉。趁現在好好喝杯茶、喘口氣吧。」`;
    }
    return `「${greeting}，Jace！我已經把今天的重點都整理在下方清單裡了——目前還有 ${teachingPending} 項今日教學進度、${eventsCount} 個七日內活動，以及 ${todosCount} 件待辦事項。處理完直接打勾就可以了！」`;
  }

  async function generateAiBriefing(payload, isManual = false) {
    const apiKey = (state.secretary.apiKey || '').trim();
    if (!apiKey || isGeneratingAiBriefing) return;

    isGeneratingAiBriefing = true;
    hasAutoRefreshedOnLoad = true;
    const dialogueEl = document.getElementById('rpgDialogueText');
    const refreshBtn = document.getElementById('rpgRefreshAiBtn');
    const aiBadge = document.getElementById('rpgAiBadge');

    if (dialogueEl) {
      dialogueEl.classList.add('is-loading');
      dialogueEl.textContent = '「正在檢視各平台的最新進度與行程，請稍候一下……」';
    }
    if (refreshBtn) {
      refreshBtn.disabled = true;
      refreshBtn.textContent = '整理中...';
    }

    const today = new Date();
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    const dateHeader = `${getTodayStr()}（週${weekdays[today.getDay()]}，目前時段：${getTimeGreeting()}）`;

    const promptText = [
      `你的角色稱呼：${state.secretary.name || '傑森的線上秘書'}`,
      `人設與回覆規則：${state.secretary.persona || DEFAULT_SECRETARY_PERSONA}`,
      '',
      `今天日期：${dateHeader}`,
      '',
      '【一、教學進度平台（今日與下堂課）】',
      payload.teachingSummary.length ? payload.teachingSummary.join('\n') : '（目前無排定或待教項目）',
      '',
      '【二、活動提醒平台（七日內或提醒中）】',
      payload.eventSummary.length ? payload.eventSummary.join('\n') : '（七日內無即將到來的活動）',
      '',
      '【三、待辦事項平台（進行中）】',
      payload.todoSummary.length ? payload.todoSummary.join('\n') : '（目前沒有未處理的待辦事項）',
      '',
      '請直接輸出你要對 Jace 說的話（可用「」包住，不要加上多餘前言或說明）。'
    ].join('\n');

    const model = state.secretary.model || 'gemini-2.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      const generationConfig = { temperature: 0.75 };
      if (model.includes('2.5')) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message || `HTTP ${res.status}`);
      }

      const parts = data?.candidates?.[0]?.content?.parts || [];
      const aiText = parts
        .filter(p => !p.thought && p.text)
        .map(p => p.text)
        .join('')
        .trim();

      if (!aiText) throw new Error('模型未回傳文字內容');

      state.secretary.lastBriefingText = aiText;
      state.secretary.lastBriefingHash = payload.hash;
      saveState();

      if (dialogueEl) {
        dialogueEl.classList.remove('is-loading');
        dialogueEl.textContent = aiText;
      }
      if (aiBadge) aiBadge.classList.remove('hidden');
      if (isManual) showToast('AI 秘書已完成最新彙報');
    } catch (err) {
      console.error('Gemini API 呼叫失敗:', err);
      if (dialogueEl) {
        dialogueEl.classList.remove('is-loading');
        dialogueEl.textContent = state.secretary.lastBriefingText || buildFallbackDialogue(payload);
      }
      if (isManual) {
        const isQuota = String(err.message).toLowerCase().includes('quota') || String(err.message).includes('429');
        showToast(
          isQuota
            ? '目前模型的今日免費額度已用完，可至「⚙ AI 設定」切換其他模型'
            : `AI 彙報失敗：${err.message}`
        );
      }
    } finally {
      isGeneratingAiBriefing = false;
      if (refreshBtn) {
        refreshBtn.disabled = false;
        refreshBtn.textContent = '↻ 重新彙報';
      }
    }
  }

  function renderSecretaryBox(payload = null) {
    const imgEl = document.getElementById('rpgPortraitImg');
    const placeholderEl = document.getElementById('rpgPortraitPlaceholder');
    const resetBtn = document.getElementById('rpgResetAvatarBtn');
    const aiBadge = document.getElementById('rpgAiBadge');

    document.getElementById('rpgNameDisplay').textContent = state.secretary.name || '傑森的線上秘書';

    if (state.secretary.avatar) {
      imgEl.src = state.secretary.avatar;
      imgEl.classList.remove('hidden');
      placeholderEl.classList.add('hidden');
      resetBtn.classList.remove('hidden');
    } else {
      imgEl.src = '';
      imgEl.classList.add('hidden');
      placeholderEl.classList.remove('hidden');
      resetBtn.classList.add('hidden');
    }

    if (!payload) return;
    latestBriefingPayload = payload;

    const { teachingPending, eventsCount, todosCount } = payload;
    const dialogueEl = document.getElementById('rpgDialogueText');

    document.getElementById('rpgSummaryPills').innerHTML = `
      <span class="rpg-stat-pill">今日待教<strong>${teachingPending}</strong>項</span>
      <span class="rpg-stat-pill">七日內活動<strong>${eventsCount}</strong>件</span>
      <span class="rpg-stat-pill">待處理待辦<strong>${todosCount}</strong>件</span>
    `;

    const hasApiKey = !!(state.secretary.apiKey && state.secretary.apiKey.trim());
    if (aiBadge) aiBadge.classList.toggle('hidden', !hasApiKey);

    if (!hasApiKey) {
      dialogueEl.classList.remove('is-loading');
      dialogueEl.textContent = buildFallbackDialogue(payload);
      return;
    }

    if (!hasAutoRefreshedOnLoad) {
      dialogueEl.textContent = state.secretary.lastBriefingText || buildFallbackDialogue(payload);
      clearTimeout(aiAutoTimer);
      aiAutoTimer = setTimeout(() => {
        if (latestBriefingPayload && !hasAutoRefreshedOnLoad && !isGeneratingAiBriefing) {
          hasAutoRefreshedOnLoad = true;
          generateAiBriefing(latestBriefingPayload, false);
        }
      }, 1500);
      return;
    }

    if (!isGeneratingAiBriefing) {
      dialogueEl.classList.remove('is-loading');
      dialogueEl.textContent = state.secretary.lastBriefingText || buildFallbackDialogue(payload);
    }
  }

  function renderBriefingHistory() {
    const today = getTodayStr();
    if (!document.getElementById('briefingHistoryList')) return;
    const filterType = document.getElementById('briefingHistoryFilterType').value;
    const keyword = document.getElementById('briefingHistorySearch').value.trim().toLowerCase();

    const records = [];

    state.teaching.classes.forEach(cls => {
      cls.items
        .filter(item => item.completed)
        .forEach(item => {
          const locText = item.location.type === 'cell'
            ? `${cls.name}・W${item.location.week}-第${item.location.period}節`
            : `${cls.name}・待排區`;
          records.push({
            platform: 'teaching',
            sortDate: item.completedAt || '0000-00-00',
            dateLabel: item.completedAt ? `完成於 ${item.completedAt}` : '已完成',
            searchText: `${cls.name} ${item.name} ${item.type || ''} ${item.desc || ''}`.toLowerCase(),
            cls,
            item,
            locText
          });
        });
    });

    state.todos
      .filter(t => t.status === 'completed')
      .forEach(todo => {
        const src = getSourceById(todo.sourceId);
        records.push({
          platform: 'todo',
          sortDate: todo.completedAt || todo.date || '0000-00-00',
          dateLabel: `建立：${todo.date}｜完成：${todo.completedAt || '-'}`,
          searchText: `${src.name} ${todo.title} ${todo.content || ''} ${todo.note || ''}`.toLowerCase(),
          todo,
          src
        });
      });

    state.events
    .filter(e => e.archived || getEventEndDate(e) < today)
    .forEach(evt => {
      const src = getSourceById(evt.sourceId);
      const dateRange = formatEventDateRange(evt);
      records.push({
        platform: 'event',
        sortDate: evt.archivedAt || getEventEndDate(evt) || '0000-00-00',
        dateLabel: evt.archived
          ? `活動日：${dateRange}｜已處理歸檔${evt.archivedAt ? `（${evt.archivedAt}）` : ''}`
          : `活動日：${dateRange}｜已結束`,
        searchText: `${src.name} ${evt.name} ${evt.location || ''} ${evt.time || ''} ${evt.note || ''}`.toLowerCase(),
        evt
      });
    });

    records.sort((a, b) => b.sortDate.localeCompare(a.sortDate));
    document.getElementById('briefingHistoryCount').textContent = records.length;

    const filtered = records.filter(rec => {
      if (filterType !== 'all' && rec.platform !== filterType) return false;
      if (keyword && !rec.searchText.includes(keyword)) return false;
      return true;
    });

    const listEl = document.getElementById('briefingHistoryList');
    listEl.innerHTML = '';

    if (filtered.length === 0) {
      listEl.innerHTML = '<li class="empty-state">目前沒有符合條件的綜合歷史紀錄。</li>';
      return;
    }

    filtered.forEach(rec => {
      const li = document.createElement('li');
      li.className = 'unified-row is-history-row';

      if (rec.platform === 'teaching') {
        const { cls, item, locText } = rec;
        const teachingColor = getTeachingBriefingColor();
        const teachingInk = getContrastColor(teachingColor);
        li.style.borderLeft = `4px solid ${teachingColor}`;
        li.innerHTML = `
          <div class="unified-body">
            <div class="unified-main-line">
              <span class="source-badge" style="background:${teachingColor};color:${teachingInk}">教學進度</span>
              <span class="unified-sub-pill">${escapeHtml(locText)}</span>
              <span class="unified-content-title">
                <span class="color-dot" style="background:${item.color}"></span>
                ${escapeHtml(item.name)}${item.type ? `（${escapeHtml(item.type)}）` : ''}
              </span>
              <span class="date-tag">${escapeHtml(rec.dateLabel)}</span>
            </div>
            ${item.desc ? `<div class="unified-sub-line">備註：${escapeHtml(item.desc)}</div>` : ''}
          </div>
          <div class="history-row-actions">
            <button type="button" class="text-btn" data-copy-plan>建立副本</button>
            <button type="button" class="text-btn" data-restore-plan>恢復未完成</button>
          </div>
        `;
        li.querySelector('[data-copy-plan]').addEventListener('click', () => {
          duplicateTeachingItemToStaging(cls, item);
        });
        li.querySelector('[data-restore-plan]').addEventListener('click', () => {
          item.completed = false;
          item.completedAt = null;
          saveState();
          renderTeaching();
          renderBriefing();
          showToast(`已恢復「${item.name}」為未完成`);
        });
      } else if (rec.platform === 'todo') {
        const { todo, src } = rec;
        li.style.borderLeft = `4px solid ${src.color}`;
        const subParts = [
          todo.content ? todo.content : '',
          todo.note ? `備註：${todo.note}` : ''
        ].filter(Boolean);

        li.innerHTML = `
          <div class="unified-body">
            <div class="unified-main-line">
              <span class="source-badge" style="background:${src.color};color:${getContrastColor(src.color)}">${escapeHtml(src.name)}</span>
              <span class="origin-tag origin-todo">待辦</span>
              <span class="unified-content-title">${escapeHtml(todo.title)}</span>
              <span class="date-tag">${escapeHtml(rec.dateLabel)}</span>
            </div>
            ${subParts.length ? `<div class="unified-sub-line">${escapeHtml(subParts.join('｜'))}</div>` : ''}
          </div>
          <div class="history-row-actions">
            <button type="button" class="text-btn" data-copy-todo>建立副本</button>
            <button type="button" class="text-btn" data-restore-todo>復原至待辦</button>
          </div>
        `;
        li.querySelector('[data-copy-todo]').addEventListener('click', () => {
          duplicateTodoItem(todo);
        });
        li.querySelector('[data-restore-todo]').addEventListener('click', () => {
          todo.status = 'not_started';
          todo.completedAt = null;
          todo.todayDoneDate = null;
          saveState();
          renderTodos();
          renderBriefing();
          showToast(`已復原待辦「${todo.title}」`);
        });
      } else if (rec.platform === 'event') {
        const { evt } = rec;
        const src = getSourceById(evt.sourceId);
        const canRestore = evt.archived && getEventEndDate(evt) >= today;
        const metaParts = [
          evt.time ? `時間：${evt.time}` : '',
          evt.location ? `地點：${evt.location}` : '',
          evt.note ? `備註：${evt.note}` : ''
        ].filter(Boolean);

        li.style.borderLeft = `4px solid ${src.color}`;
        li.innerHTML = `
          <div class="unified-body">
            <div class="unified-main-line">
              <span class="source-badge" style="background:${src.color};color:${getContrastColor(src.color)}">${escapeHtml(src.name)}</span>
              <span class="origin-tag origin-event">活動</span>
              <span class="unified-content-title">${escapeHtml(evt.name)}</span>
              <span class="date-tag">${escapeHtml(rec.dateLabel)}</span>
            </div>
            ${metaParts.length ? `<div class="unified-sub-line">${escapeHtml(metaParts.join('｜'))}</div>` : ''}
          </div>
          <div class="history-row-actions">
            <button type="button" class="text-btn" data-copy-evt>建立副本</button>
            ${canRestore ? '<button type="button" class="text-btn" data-restore-evt>復原活動</button>' : ''}
          </div>
        `;
        li.querySelector('[data-copy-evt]').addEventListener('click', () => {
          duplicateEventItem(evt);
        });
        const restoreBtn = li.querySelector('[data-restore-evt]');
        if (restoreBtn) {
          restoreBtn.addEventListener('click', () => {
            evt.archived = false;
            evt.archivedAt = null;
            evt.dismissedDate = null;
            evt.snoozeUntil = null;
            saveState();
            renderEvents();
            renderBriefing();
            showToast(`已復原活動「${evt.name}」`);
          });
        }
      }

      listEl.appendChild(li);
    });
  }

  // ---------- Today's Briefing：排序與多選標籤工具 ----------
  function getBriefingState() {
    if (!state.briefing || typeof state.briefing !== 'object') {
      state.briefing = {
        order: [],
        tagsInitialized: true,
        tags: [],
        itemTags: {},
        teachingTagDate: ''
      };
    }
    if (!Array.isArray(state.briefing.order)) state.briefing.order = [];
    if (!Array.isArray(state.briefing.tags)) state.briefing.tags = [];
    if (!state.briefing.itemTags || typeof state.briefing.itemTags !== 'object') state.briefing.itemTags = {};
    return state.briefing;
  }

  function getBriefingItemTagIds(itemKey) {
    const bf = getBriefingState();
    const validSet = new Set(bf.tags.map(t => t.id));
    return toArray(bf.itemTags[itemKey]).filter(id => validSet.has(id));
  }

  function buildBriefingItemTagsHtml(itemKey) {
    const bf = getBriefingState();
    const ids = getBriefingItemTagIds(itemKey);
    if (!ids.length) return '';
    return ids
      .map(id => bf.tags.find(t => t.id === id))
      .filter(Boolean)
      .map(tag => `<span class="briefing-item-tag-pill" style="background:${escapeHtml(tag.color)};color:${getContrastColor(tag.color)}">${escapeHtml(tag.name)}</span>`)
      .join('');
  }

  function sortBriefingEntries(entries) {
    const savedOrder = getBriefingState().order;
    if (!savedOrder.length) return entries;
    const orderIndex = new Map(savedOrder.map((k, idx) => [k, idx]));
    const newEntries = entries.filter(e => !orderIndex.has(e.key));
    const trackedEntries = entries
      .filter(e => orderIndex.has(e.key))
      .sort((a, b) => orderIndex.get(a.key) - orderIndex.get(b.key));
    return [...newEntries, ...trackedEntries];
  }

  function saveBriefingOrderFromDom(listEl) {
    const bf = getBriefingState();
    const visibleKeys = Array.from(listEl.querySelectorAll(':scope > li[data-briefing-key]'))
      .map(el => el.dataset.briefingKey);
    const visibleSet = new Set(visibleKeys);
    const validSet = new Set(['teaching__today', 'teaching__next']);
    (state.todos || []).forEach(t => {
      if (t.status !== 'completed') validSet.add(`todo__${t.id}`);
    });
    (state.events || []).forEach(e => {
      if (!e.archived) validSet.add(`event__${e.id}`);
    });
    const hiddenKeys = bf.order.filter(k => !visibleSet.has(k) && validSet.has(k));
    bf.order = [...visibleKeys, ...hiddenKeys];
    saveState();
  }

  function applyBriefingTagColor(tagId, newColor) {
    const tag = getBriefingState().tags.find(t => t.id === tagId);
    if (!tag || !newColor) return;
    tag.color = newColor;
    saveState();
    renderBriefingTagsManager();
    renderBriefingItemTagModal();
    renderBriefing();
    showToast(`已更新標籤「${tag.name}」的顏色`);
  }

  function openBriefingTagColorModal(tagId) {
    const tag = getBriefingState().tags.find(t => t.id === tagId);
    if (!tag) return;
    const currentColor = tag.color || '#C27A63';
    document.getElementById('briefingTagColorTargetId').value = tag.id;
    document.getElementById('briefingTagColorModalTitle').textContent = `調整「${tag.name}」顏色`;
    const customInput = document.getElementById('briefingTagCustomColorInput');
    if (customInput) customInput.value = currentColor;

    const swatchesEl = document.getElementById('briefingTagColorSwatches');
    if (swatchesEl) {
      swatchesEl.innerHTML = '';
      BRIEFING_TAG_COLOR_PRESETS.forEach(hex => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `source-color-btn${currentColor.toLowerCase() === hex.toLowerCase() ? ' is-active' : ''}`;
        btn.style.backgroundColor = hex;
        btn.title = hex;
        btn.addEventListener('click', () => {
          applyBriefingTagColor(tag.id, hex);
          closeModal('briefingTagColorModal');
        });
        swatchesEl.appendChild(btn);
      });
    }
    openModal('briefingTagColorModal');
  }

  function renderBriefingTagsManager() {
    const presetWrap = document.getElementById('newBriefingTagColorPresets');
    const colorInput = document.getElementById('newBriefingTagColor');
    if (presetWrap && colorInput) {
      const curHex = (colorInput.value || '#C27A63').toLowerCase();
      presetWrap.innerHTML = '';
      BRIEFING_TAG_COLOR_PRESETS.forEach(hex => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `swatch${hex.toLowerCase() === curHex ? ' active' : ''}`;
        btn.dataset.color = hex;
        btn.style.backgroundColor = hex;
        btn.title = hex;
        btn.addEventListener('click', () => {
          colorInput.value = hex;
          presetWrap.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
          btn.classList.add('active');
        });
        presetWrap.appendChild(btn);
      });
    }

    const listEl = document.getElementById('briefingTagManagerList');
    if (!listEl) return;
    const bf = getBriefingState();
    listEl.innerHTML = '';

    if (bf.tags.length === 0) {
      listEl.innerHTML = '<div class="empty-state" style="padding:18px 12px;">尚未建立任何首頁標籤，請於上方新增。</div>';
      return;
    }

    bf.tags.forEach(tag => {
      const row = document.createElement('div');
      row.className = 'source-row';
      row.innerHTML = `
        <div class="source-row-left">
          <button type="button" class="source-color-chip-btn" data-btag-color="${tag.id}" title="點擊調整顏色">
            <span style="background:${escapeHtml(tag.color)}"></span>
          </button>
          <input type="text" value="${escapeHtml(tag.name)}" data-btag-name="${tag.id}" />
        </div>
        <button type="button" class="text-btn danger" data-btag-del="${tag.id}">刪除</button>
      `;

      row.querySelector('[data-btag-color]').addEventListener('click', () => {
        openBriefingTagColorModal(tag.id);
      });

      row.querySelector('[data-btag-name]').addEventListener('change', (e) => {
        const nextName = e.target.value.trim();
        if (!nextName) {
          e.target.value = tag.name;
          return;
        }
        tag.name = nextName;
        saveState();
        renderBriefingItemTagModal();
        renderBriefing();
        showToast(`已更名為「${nextName}」`);
      });

      row.querySelector('[data-btag-del]').addEventListener('click', () => {
        if (!confirm(`確定刪除標籤「${tag.name}」嗎？`)) return;
        bf.tags = bf.tags.filter(t => t.id !== tag.id);
        Object.keys(bf.itemTags).forEach(k => {
          bf.itemTags[k] = toArray(bf.itemTags[k]).filter(id => id !== tag.id);
          if (bf.itemTags[k].length === 0) delete bf.itemTags[k];
        });
        saveState();
        renderBriefingTagsManager();
        renderBriefingItemTagModal();
        renderBriefing();
        showToast(`已刪除標籤「${tag.name}」`);
      });

      listEl.appendChild(row);
    });
  }

  function renderBriefingItemTagModal() {
    const listEl = document.getElementById('briefingItemTagList');
    if (!listEl || !activeBriefingTagKey) return;
    const bf = getBriefingState();
    const selectedSet = new Set(getBriefingItemTagIds(activeBriefingTagKey));
    listEl.innerHTML = '';

    if (bf.tags.length === 0) {
      listEl.innerHTML = '<div class="empty-state" style="width:100%;padding:16px 12px;">尚未建立標籤，請點左下方「⚙ 管理／新增標籤」。</div>';
      return;
    }

    bf.tags.forEach(tag => {
      const isSelected = selectedSet.has(tag.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `briefing-tag-option-btn${isSelected ? ' is-selected' : ''}`;
      if (isSelected) {
        btn.style.backgroundColor = tag.color;
        btn.style.color = getContrastColor(tag.color);
      }
      btn.innerHTML = `
        <span class="source-picker-dot" style="background:${escapeHtml(tag.color)};${isSelected ? 'border-color:rgba(255,255,255,0.65);' : ''}"></span>
        <span>${escapeHtml(tag.name)}</span>
        ${isSelected ? '<span>✓</span>' : ''}
      `;
      btn.addEventListener('click', () => {
        const curIds = new Set(getBriefingItemTagIds(activeBriefingTagKey));
        if (curIds.has(tag.id)) {
          curIds.delete(tag.id);
        } else {
          curIds.add(tag.id);
        }
        const nextArr = Array.from(curIds);
        if (nextArr.length > 0) {
          bf.itemTags[activeBriefingTagKey] = nextArr;
          if (activeBriefingTagKey.startsWith('teaching__')) {
            bf.teachingTagDate = getTodayStr();
          }
        } else {
          delete bf.itemTags[activeBriefingTagKey];
        }
        saveState();
        renderBriefingItemTagModal();
        renderBriefing();
      });
      listEl.appendChild(btn);
    });
  }

  function openBriefingItemTagModal(itemKey, itemTitle) {
    activeBriefingTagKey = itemKey;
    const titleEl = document.getElementById('briefingItemTagTitle');
    if (titleEl) titleEl.textContent = itemTitle || '';
    renderBriefingItemTagModal();
    openModal('briefingItemTagModal');
  }

  function initBriefingTags() {
    on('openBriefingTagsBtn', 'click', () => {
      renderBriefingTagsManager();
      openModal('briefingTagModal');
      setTimeout(() => {
        const el = document.getElementById('newBriefingTagName');
        if (el) el.focus();
      }, 60);
    });

    on('briefingItemManageTagsBtn', 'click', () => {
      renderBriefingTagsManager();
      openModal('briefingTagModal');
    });

    on('briefingItemClearTagsBtn', 'click', () => {
      if (!activeBriefingTagKey) return;
      const bf = getBriefingState();
      if (bf.itemTags[activeBriefingTagKey]) {
        delete bf.itemTags[activeBriefingTagKey];
        saveState();
        renderBriefingItemTagModal();
        renderBriefing();
        showToast('已清除此事項的標籤');
      }
    });

    const submitNewBriefingTag = () => {
      const nameEl = document.getElementById('newBriefingTagName');
      const colorEl = document.getElementById('newBriefingTagColor');
      const name = nameEl.value.trim();
      if (!name) {
        nameEl.focus();
        return showToast('請輸入標籤名稱');
      }
      const bf = getBriefingState();
      if (bf.tags.some(t => t.name === name)) {
        return showToast(`已有相同名稱的標籤「${name}」`);
      }
      bf.tags.push({
        id: uid('btag'),
        name,
        color: colorEl ? colorEl.value : '#C27A63'
      });
      nameEl.value = '';
      saveState();
      renderBriefingTagsManager();
      renderBriefingItemTagModal();
      showToast(`已新增首頁標籤「${name}」`);
    };

    on('addBriefingTagBtn', 'click', submitNewBriefingTag);
    on('newBriefingTagName', 'keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitNewBriefingTag();
      }
    });

    on('newBriefingTagColor', 'input', (e) => {
      const picked = (e.target.value || '').toLowerCase();
      document.querySelectorAll('#newBriefingTagColorPresets .swatch').forEach(s => {
        s.classList.toggle('active', (s.dataset.color || '').toLowerCase() === picked);
      });
    });

    on('briefingTagCustomColorInput', 'change', (e) => {
      const targetId = document.getElementById('briefingTagColorTargetId').value;
      if (targetId) applyBriefingTagColor(targetId, e.target.value);
    });
  }

  function initBriefingDragSort() {
    const listEl = document.getElementById('briefingUnifiedList');
    if (!listEl || listEl.dataset.dragSortBound) return;
    listEl.dataset.dragSortBound = '1';

    listEl.addEventListener('click', (e) => {
      if (e.target.closest('.briefing-drag-handle')) {
        e.preventDefault();
        e.stopPropagation();
      }
    });

    listEl.addEventListener('pointerdown', (e) => {
      const handle = e.target.closest('.briefing-drag-handle');
      if (!handle) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const li = handle.closest('li[data-briefing-key]');
      if (!li || !listEl.contains(li)) return;
      const allRows = listEl.querySelectorAll(':scope > li[data-briefing-key]');
      if (allRows.length < 2) return;

      e.preventDefault();
      e.stopPropagation();

      const isTouch = e.pointerType !== 'mouse';
      const startRect = li.getBoundingClientRect();
      const offsetY = e.clientY - startRect.top;
      let lastClientY = e.clientY;
      const initialKeys = Array.from(allRows).map(el => el.dataset.briefingKey);
      let autoScrollRaf = null;

      if (isTouch) {
        document.body.classList.add('is-touch-dragging');
        if (navigator.vibrate) navigator.vibrate(12);
      }

      const ghost = li.cloneNode(true);
      ghost.classList.add('briefing-drag-ghost');
      ghost.style.width = `${startRect.width}px`;
      ghost.style.left = `${startRect.left}px`;
      ghost.style.top = `${startRect.top}px`;
      document.body.appendChild(ghost);
      li.classList.add('is-drag-placeholder');

      const updateDropPosition = (clientY) => {
        lastClientY = clientY;
        ghost.style.top = `${clientY - offsetY}px`;
        const siblings = Array.from(listEl.querySelectorAll(':scope > li[data-briefing-key]'))
          .filter(el => el !== li);
        const insertBeforeEl = siblings.find(el => {
          const r = el.getBoundingClientRect();
          return clientY < r.top + r.height / 2;
        }) || null;

        if (insertBeforeEl) {
          if (li.nextElementSibling !== insertBeforeEl) {
            listEl.insertBefore(li, insertBeforeEl);
          }
        } else if (listEl.lastElementChild !== li) {
          listEl.appendChild(li);
        }
      };

      const runAutoScroll = () => {
        const edge = 75;
        let delta = 0;
        if (lastClientY < edge) {
          delta = -Math.ceil(((edge - lastClientY) / edge) * 12);
        } else if (lastClientY > window.innerHeight - edge) {
          delta = Math.ceil(((lastClientY - (window.innerHeight - edge)) / edge) * 12);
        }
        if (delta !== 0) {
          window.scrollBy(0, delta);
          updateDropPosition(lastClientY);
        }
        autoScrollRaf = requestAnimationFrame(runAutoScroll);
      };
      autoScrollRaf = requestAnimationFrame(runAutoScroll);

      const onTouchMove = (te) => te.preventDefault();
      const onPointerMove = (me) => {
        me.preventDefault();
        updateDropPosition(me.clientY);
      };

      const finish = () => {
        if (autoScrollRaf) cancelAnimationFrame(autoScrollRaf);
        ghost.remove();
        li.classList.remove('is-drag-placeholder');
        document.body.classList.remove('is-touch-dragging');
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        if (isTouch) window.removeEventListener('touchmove', onTouchMove);

        const finalKeys = Array.from(listEl.querySelectorAll(':scope > li[data-briefing-key]'))
          .map(el => el.dataset.briefingKey);
        if (finalKeys.join('|') !== initialKeys.join('|')) {
          saveBriefingOrderFromDom(listEl);
          showToast('已更新首頁事項排序');
        }
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      if (isTouch) window.addEventListener('touchmove', onTouchMove, { passive: false });
    });
  }

  function renderBriefing() {
    updateBriefingViewUI();
    const today = getTodayStr();
    const listEl = document.getElementById('briefingUnifiedList');
    listEl.innerHTML = '';

    let teachingPending = 0;
    let rowCount = 0;
    let hiddenDismissedPlansCount = 0;
    const briefingEntries = [];

    // 1. 教學進度（合併為「今日教學進度」1 則 ＋「下堂課教學進度」1 則）
    const todayTeachingGroups = [];
    const nextTeachingGroups = [];

    state.teaching.classes.forEach(cls => {
      const { todaySlots, nextSlots } = getClassLessonBriefing(cls);

      todaySlots.forEach(slot => {
        if (!slot || slot.items.length === 0) return;
        const visibleItems = [];
        slot.items.forEach(item => {
          if (item.dismissedDate === today) {
            hiddenDismissedPlansCount++;
            return;
          }
          if (!item.completed) teachingPending++;
          visibleItems.push(item);
        });
        if (visibleItems.length > 0) {
          todayTeachingGroups.push({ cls, slot, items: visibleItems });
        }
      });

      nextSlots.forEach(slot => {
        if (!slot || slot.items.length === 0) return;
        const visibleItems = [];
        slot.items.forEach(item => {
          if (item.dismissedDate === today) {
            hiddenDismissedPlansCount++;
            return;
          }
          visibleItems.push(item);
        });
        if (visibleItems.length > 0) {
          nextTeachingGroups.push({ cls, slot, items: visibleItems });
        }
      });
    });

    const appendMergedTeachingEntry = (groups, isNext) => {
      if (groups.length === 0) return;
      rowCount++;

      const itemKey = isNext ? 'teaching__next' : 'teaching__today';
      const itemTitle = isNext ? '下堂課教學進度' : '今日教學進度';
      const collapseKey = isNext ? 'next' : 'today';
      const isCollapsed = !!briefingTeachingCollapsed[collapseKey];

      const totalItems = groups.reduce((sum, g) => sum + g.items.length, 0);
      const doneItems = groups.reduce((sum, g) => sum + g.items.filter(i => i.completed).length, 0);
      const allDone = totalItems > 0 && doneItems === totalItems;
      const countLabel = !isNext && doneItems > 0
        ? (allDone ? `已完成 ${totalItems} 項` : `進度 ${doneItems}/${totalItems}`)
        : `共 ${totalItems} 項`;

      const teachingColor = getTeachingBriefingColor();
      const teachingInk = getContrastColor(teachingColor);
      const hasTags = getBriefingItemTagIds(itemKey).length > 0;

      const li = document.createElement('li');
      li.className = `unified-row unified-teaching-group${isNext ? ' is-next-preview' : ''}${allDone ? ' is-all-done' : ''}${isCollapsed ? ' is-collapsed' : ''}`;
      li.style.borderLeft = `4px solid ${teachingColor}`;
      li.innerHTML = `
        <div class="utg-header" role="button" tabindex="0" aria-expanded="${!isCollapsed}">
          <div class="utg-header-left">
            <span class="briefing-drag-handle" title="按住上下拖曳排序" aria-label="拖曳排序">⋮⋮</span>
            <input type="checkbox" class="briefing-checkbox utg-group-checkbox" ${allDone ? 'checked' : ''} title="勾選以標記本卡全部已完成或今日不再顯示" aria-label="處理${itemTitle}" />
            <span class="source-badge" style="background:${teachingColor};color:${teachingInk}">教學進度</span>
            <span class="utg-title">${itemTitle}</span>
            <span class="utg-count-badge">${countLabel}</span>
            ${buildBriefingItemTagsHtml(itemKey)}
          </div>
          <div class="utg-header-right">
            <button type="button" class="briefing-row-tag-btn${hasTags ? ' has-tags' : ''}" data-briefing-tag title="設定標籤（隔日自動清空）" aria-label="設定標籤">🏷</button>
            <span class="utg-toggle-hint">${isCollapsed ? '展開 ▾' : '收合 ▴'}</span>
          </div>
        </div>
        <div class="utg-groups"></div>
      `;

      const groupCheckbox = li.querySelector('.utg-group-checkbox');
      groupCheckbox.addEventListener('click', (e) => e.stopPropagation());
      groupCheckbox.addEventListener('change', (e) => {
        e.stopPropagation();
        if (e.target.checked) {
          e.target.checked = false;
          openPlanGroupResolveModal(itemTitle, groups);
          return;
        }
        const allItems = [];
        groups.forEach(g => g.items.forEach(it => allItems.push(it)));
        allItems.forEach(it => {
          it.completed = false;
          it.completedAt = null;
        });
        saveState();
        renderAll();
        showToast(`已恢復「${itemTitle}」共 ${allItems.length} 項為未完成`);
      });

      const headerEl = li.querySelector('.utg-header');
      const toggleHintEl = li.querySelector('.utg-toggle-hint');
      const toggleCollapse = (e) => {
        if (e && (e.target.closest('.briefing-drag-handle') || e.target.closest('[data-briefing-tag]') || e.target.closest('.utg-group-checkbox'))) return;
        const nextCollapsed = !briefingTeachingCollapsed[collapseKey];
        briefingTeachingCollapsed[collapseKey] = nextCollapsed;
        li.classList.toggle('is-collapsed', nextCollapsed);
        headerEl.setAttribute('aria-expanded', String(!nextCollapsed));
        if (toggleHintEl) toggleHintEl.textContent = nextCollapsed ? '展開 ▾' : '收合 ▴';
      };
      headerEl.addEventListener('click', toggleCollapse);
      headerEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleCollapse();
        }
      });

      li.querySelector('[data-briefing-tag]').addEventListener('click', (e) => {
        e.stopPropagation();
        openBriefingItemTagModal(itemKey, itemTitle);
      });

      const groupsWrap = li.querySelector('.utg-groups');

      groups.forEach(({ cls, slot, items }) => {
        const dateSuffix = slot.shortDate ? `・${slot.shortDate}(${slot.weekdayShort})` : '';
        const slotRow = document.createElement('div');
        slotRow.className = 'utg-slot-row';
        slotRow.innerHTML = `
          <div class="utg-slot-meta">
            <span class="utg-class-name">${escapeHtml(cls.name)}</span>
            <span class="utg-slot-info">W${slot.week}-第${slot.period}節${dateSuffix}</span>
          </div>
          <div class="utg-items-list"></div>
        `;

        const itemsWrap = slotRow.querySelector('.utg-items-list');

        items.forEach(item => {
          const itemLabel = document.createElement('label');
          itemLabel.className = `utg-item-row${item.completed ? ' is-done' : ''}`;
          itemLabel.innerHTML = `
            <input type="checkbox" class="briefing-checkbox utg-checkbox" ${item.completed ? 'checked' : ''} />
            <span class="color-dot" style="background:${item.color}"></span>
            <span class="utg-item-name">${escapeHtml(item.name)}</span>
            ${item.type ? `<span class="utg-item-type">${escapeHtml(item.type)}</span>` : ''}
            ${item.desc ? `<span class="utg-item-desc">${escapeHtml(item.desc)}</span>` : ''}
          `;

          itemLabel.querySelector('input').addEventListener('change', (e) => {
            if (e.target.checked) {
              e.target.checked = false;
              openPlanResolveModal(cls, item);
              return;
            }
            item.completed = false;
            item.completedAt = null;
            saveState();
            renderTeaching();
            renderBriefing();
            showToast(`已恢復「${item.name}」為未完成`);
          });

          itemsWrap.appendChild(itemLabel);
        });

        groupsWrap.appendChild(slotRow);
      });

      briefingEntries.push({ key: itemKey, el: li });
    };

    appendMergedTeachingEntry(todayTeachingGroups, false);
    appendMergedTeachingEntry(nextTeachingGroups, true);

    // 2. 已到提醒日的活動（支援跨日活動，嚴格依 remindDate 顯示，排除今日已隱藏者）
    const activeWindowEvents = state.events.filter(e => {
      const endDate = getEventEndDate(e);
      const effectiveRemind = e.remindDate || e.date;
      return !e.archived && endDate >= today && today >= effectiveRemind;
    });

    const upcoming7Days = activeWindowEvents
      .filter(e => e.dismissedDate !== today && (!e.snoozeUntil || today >= e.snoozeUntil))
      .sort((a, b) => a.date.localeCompare(b.date));

    const hiddenSnoozedEventsCount = activeWindowEvents.filter(
      e => e.dismissedDate === today || (e.snoozeUntil && today < e.snoozeUntil)
    ).length;

    const hiddenFutureRemindEventsCount = state.events.filter(e => {
      const endDate = getEventEndDate(e);
      const effectiveRemind = e.remindDate || e.date;
      return !e.archived && endDate >= today && today < effectiveRemind;
    }).length;

    upcoming7Days.forEach(evt => {
      rowCount++;
      const itemKey = `event__${evt.id}`;
      const endDate = getEventEndDate(evt);
      const totalDays = diffDays(evt.date, endDate) + 1;
      const isOngoing = today >= evt.date && today <= endDate;
      const daysLeft = diffDays(today, evt.date);

      let dayText = '';
      if (isOngoing) {
        if (totalDays > 1) {
          const curDay = diffDays(evt.date, today) + 1;
          dayText = `進行中（第 ${curDay}/${totalDays} 天）`;
        } else {
          dayText = '就是今天';
        }
      } else {
        dayText = daysLeft === 1 ? '明天' : `${daysLeft} 天後`;
      }

      const isUrgent = isOngoing || daysLeft <= 2;
      const dateLabel = totalDays > 1
        ? `日期：${formatEventDateRange(evt)}（共 ${totalDays} 天）`
        : `日期：${evt.date}`;
      const metaParts = [
        dateLabel,
        evt.time ? `時間：${evt.time}` : '',
        evt.location ? `地點：${evt.location}` : '',
        evt.note ? `備註：${evt.note}` : ''
      ].filter(Boolean);

      const src = getSourceById(evt.sourceId);
      const hasTags = getBriefingItemTagIds(itemKey).length > 0;
      const isSubExpanded = briefingExpandedKeys.has(itemKey);
      const li = document.createElement('li');
      li.className = `unified-row${isSubExpanded ? ' is-sub-expanded' : ''}`;
      li.style.borderLeft = `4px solid ${src.color}`;
      li.innerHTML = `
        <span class="briefing-drag-handle" title="按住上下拖曳排序" aria-label="拖曳排序">⋮⋮</span>
        <label class="unified-check-label">
          <input type="checkbox" class="briefing-checkbox" />
          <div class="unified-body">
            <div class="unified-main-line">
              <span class="source-badge" style="background:${src.color};color:${getContrastColor(src.color)}">${escapeHtml(src.name)}</span>
              <span class="origin-tag origin-event">活動</span>
              <span class="unified-content-title">${escapeHtml(evt.name)}</span>
              <span class="unified-sub-pill${isUrgent ? ' urgent' : ''}">${dayText}</span>
              ${buildBriefingItemTagsHtml(itemKey)}
            </div>
            <div class="unified-sub-line">${escapeHtml(metaParts.join('｜'))}</div>
          </div>
        </label>
        <div class="briefing-row-actions">
          <button type="button" class="briefing-row-tag-btn${hasTags ? ' has-tags' : ''}" data-briefing-tag title="設定標籤" aria-label="設定標籤">🏷</button>
          <button type="button" class="briefing-expand-btn" data-briefing-expand aria-expanded="${isSubExpanded}">${isSubExpanded ? '收合 ▴' : '展開 ▾'}</button>
        </div>
      `;

      li.querySelector('input').addEventListener('change', (e) => {
        e.target.checked = false;
        openEventResolveModal(evt);
      });

      li.querySelector('[data-briefing-tag]').addEventListener('click', (e) => {
        e.stopPropagation();
        openBriefingItemTagModal(itemKey, evt.name);
      });

      const evtExpandBtn = li.querySelector('[data-briefing-expand]');
      evtExpandBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextExpanded = !briefingExpandedKeys.has(itemKey);
        if (nextExpanded) briefingExpandedKeys.add(itemKey);
        else briefingExpandedKeys.delete(itemKey);
        li.classList.toggle('is-sub-expanded', nextExpanded);
        evtExpandBtn.setAttribute('aria-expanded', String(nextExpanded));
        evtExpandBtn.textContent = nextExpanded ? '收合 ▴' : '展開 ▾';
      });

      briefingEntries.push({ key: itemKey, el: li });
    });

    // 3. 待辦事項（未設定提醒日則立即顯示；有設定提醒日則於該日起顯示；排除今日已隱藏者）
    const visibleTodos = state.todos.filter(t => {
      if (t.status === 'completed') return false;
      if (t.status === 'today_done' && t.todayDoneDate === today) return false;
      if (t.remindDate && today < t.remindDate) return false;
      return true;
    });
    const hiddenTodayDoneCount = state.todos.filter(
      t => t.status === 'today_done' && t.todayDoneDate === today
    ).length;
    const hiddenFutureRemindTodosCount = state.todos.filter(
      t => t.status !== 'completed' && t.remindDate && today < t.remindDate
    ).length;

    visibleTodos.forEach(todo => {
      rowCount++;
      const itemKey = `todo__${todo.id}`;
      const src = getSourceById(todo.sourceId);
      const subParts = [
        todo.content ? todo.content : '',
        todo.note ? `備註：${todo.note}` : '',
        todo.lastWorkedDate ? `上次推進：${todo.lastWorkedDate}` : ''
      ].filter(Boolean);
      const hasTags = getBriefingItemTagIds(itemKey).length > 0;

      const hasSub = subParts.length > 0;
      const isSubExpanded = hasSub && briefingExpandedKeys.has(itemKey);
      const li = document.createElement('li');
      li.className = `unified-row${isSubExpanded ? ' is-sub-expanded' : ''}`;
      li.style.borderLeft = `4px solid ${src.color}`;
      li.innerHTML = `
        <span class="briefing-drag-handle" title="按住上下拖曳排序" aria-label="拖曳排序">⋮⋮</span>
        <label class="unified-check-label">
          <input type="checkbox" class="briefing-checkbox" />
          <div class="unified-body">
            <div class="unified-main-line">
              <span class="source-badge" style="background:${src.color};color:${getContrastColor(src.color)}">${escapeHtml(src.name)}</span>
              <span class="origin-tag origin-todo">待辦</span>
              <span class="unified-content-title">${escapeHtml(todo.title)}</span>
              <span class="date-tag">（${escapeHtml(todo.date)}）</span>
              ${buildBriefingItemTagsHtml(itemKey)}
            </div>
            ${hasSub ? `<div class="unified-sub-line">${escapeHtml(subParts.join('｜'))}</div>` : ''}
          </div>
        </label>
        <div class="briefing-row-actions">
          <button type="button" class="briefing-row-tag-btn${hasTags ? ' has-tags' : ''}" data-briefing-tag title="設定標籤" aria-label="設定標籤">🏷</button>
          ${hasSub ? `<button type="button" class="briefing-expand-btn" data-briefing-expand aria-expanded="${isSubExpanded}">${isSubExpanded ? '收合 ▴' : '展開 ▾'}</button>` : ''}
        </div>
      `;

      li.querySelector('input').addEventListener('change', (e) => {
        e.target.checked = false;
        openTodoResolveModal(todo);
      });

      li.querySelector('[data-briefing-tag]').addEventListener('click', (e) => {
        e.stopPropagation();
        openBriefingItemTagModal(itemKey, todo.title);
      });

      const todoExpandBtn = li.querySelector('[data-briefing-expand]');
      if (todoExpandBtn) {
        todoExpandBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const nextExpanded = !briefingExpandedKeys.has(itemKey);
          if (nextExpanded) briefingExpandedKeys.add(itemKey);
          else briefingExpandedKeys.delete(itemKey);
          li.classList.toggle('is-sub-expanded', nextExpanded);
          todoExpandBtn.setAttribute('aria-expanded', String(nextExpanded));
          todoExpandBtn.textContent = nextExpanded ? '收合 ▴' : '展開 ▾';
        });
      }

      briefingEntries.push({ key: itemKey, el: li });
    });

    // 依自訂順序渲染（尚未排過的新事項自動置頂）
    const orderedEntries = sortBriefingEntries(briefingEntries);
    orderedEntries.forEach(entry => {
      entry.el.dataset.briefingKey = entry.key;
      listEl.appendChild(entry.el);
    });

    document.getElementById('briefingTodayCount').textContent = rowCount;

    if (rowCount === 0) {
      listEl.innerHTML = '<li class="empty-state">目前沒有待處理的重點事項。可點選上方分頁新增教學進度、待辦或活動提醒。</li>';
    }

    const footnote = document.getElementById('briefingTodoHiddenHint');
    const hiddenNotes = [];
    if (hiddenDismissedPlansCount > 0) {
      hiddenNotes.push(`今日已有 ${hiddenDismissedPlansCount} 項教學進度選擇「已看過，今日不再提醒」（明日自動恢復）`);
    }
    if (hiddenTodayDoneCount > 0) {
      hiddenNotes.push(`今日已有 ${hiddenTodayDoneCount} 件待辦標記「今日進度已完成」（將於明日自動恢復）`);
    }
    if (hiddenSnoozedEventsCount > 0) {
      hiddenNotes.push(`另有 ${hiddenSnoozedEventsCount} 個活動已暫停首頁提醒（可至「活動提醒平台」檢視或提前恢復）`);
    }
    if (hiddenFutureRemindEventsCount > 0 || hiddenFutureRemindTodosCount > 0) {
      const futureParts = [
        hiddenFutureRemindEventsCount > 0 ? `${hiddenFutureRemindEventsCount} 個活動` : '',
        hiddenFutureRemindTodosCount > 0 ? `${hiddenFutureRemindTodosCount} 件待辦` : ''
      ].filter(Boolean);
      hiddenNotes.push(`另有 ${futureParts.join('、')}尚未到指定提醒日`);
    }
    if (hiddenNotes.length > 0) {
      footnote.innerHTML = `※ ${escapeHtml(hiddenNotes.join('；'))}。` +
        (hiddenDismissedPlansCount > 0
          ? ' <button type="button" id="restoreDismissedPlansBtn" class="text-btn" style="text-decoration:underline;color:var(--accent);">恢復顯示教學提醒</button>'
          : '');
      footnote.classList.remove('hidden');
      const restorePlansBtn = document.getElementById('restoreDismissedPlansBtn');
      if (restorePlansBtn) {
        restorePlansBtn.addEventListener('click', () => {
          state.teaching.classes.forEach(cls => {
            cls.items.forEach(item => {
              if (item.dismissedDate === today) item.dismissedDate = null;
            });
          });
          saveState();
          renderBriefing();
          showToast('已恢復今日隱藏的教學進度提醒');
        });
      }
    } else {
      footnote.classList.add('hidden');
    }

    // 組裝三大平台摘要供 AI 秘書檢視
    const teachingSummary = [];
    state.teaching.classes.forEach(cls => {
      const { todaySlots, nextSlots } = getClassLessonBriefing(cls);
      todaySlots.forEach(todaySlot => {
        if (!todaySlot || todaySlot.items.length === 0) return;
        const dateText = todaySlot.date ? ` ${todaySlot.date}(${todaySlot.weekdayName})` : '';
        todaySlot.items.forEach(item => {
          if (item.dismissedDate === today) return;
          teachingSummary.push(
            `[今日・${cls.name} W${todaySlot.week}-第${todaySlot.period}節${dateText}] ${item.completed ? '(已完成)' : '(待教)'} ${item.name}${item.type ? `(${item.type})` : ''}${item.desc ? ` - 備註:${item.desc}` : ''}`
          );
        });
      });
      nextSlots.forEach(nextSlot => {
        if (!nextSlot || nextSlot.items.length === 0) return;
        const dateText = nextSlot.date ? ` ${nextSlot.date}(${nextSlot.weekdayName})` : '';
        nextSlot.items.forEach(item => {
          if (item.dismissedDate === today) return;
          teachingSummary.push(
            `[下堂課・${cls.name} W${nextSlot.week}-第${nextSlot.period}節${dateText}] ${item.name}${item.type ? `(${item.type})` : ''}`
          );
        });
      });
    });

    const eventSummary = upcoming7Days.map(evt => {
      const endDate = getEventEndDate(evt);
      const totalDays = diffDays(evt.date, endDate) + 1;
      const isOngoing = today >= evt.date && today <= endDate;
      const daysLeft = diffDays(today, evt.date);
      const dayText = isOngoing
        ? (totalDays > 1 ? `進行中第${diffDays(evt.date, today) + 1}/${totalDays}天` : '今天')
        : (daysLeft === 1 ? '明天' : `${daysLeft}天後`);
      return `[${dayText}・${formatEventDateRange(evt)}] ${evt.name}${evt.time ? ` 時間:${evt.time}` : ''}${evt.location ? ` 地點:${evt.location}` : ''}${evt.note ? ` 備註:${evt.note}` : ''}`;
    });

    const todoSummary = visibleTodos.map(todo => {
      const src = getSourceById(todo.sourceId);
      return `[${src.name}] ${todo.title}${todo.content ? `：${todo.content}` : ''}${todo.note ? `（備註：${todo.note}）` : ''}`;
    });

    const briefingHash = JSON.stringify({
      d: today,
      g: getTimeGreeting(),
      n: state.secretary.name,
      p: state.secretary.persona,
      t: teachingSummary,
      e: eventSummary,
      o: todoSummary
    });

    renderSecretaryBox({
      teachingPending,
      eventsCount: upcoming7Days.length,
      todosCount: visibleTodos.length,
      teachingSummary,
      eventSummary,
      todoSummary,
      hash: briefingHash
    });
    renderBriefingHistory();
  }

// ==================== 第一部分：教學進度平台 ====================
  const CELL_BG_PRESETS = [
    { name: '淺草綠', color: '#EEF4EC' },
    { name: '奶油杏', color: '#FBF2E6' },
    { name: '霧玫瑰', color: '#F9ECEB' },
    { name: '晴空藍', color: '#EBF2F7' },
    { name: '薰衣草', color: '#F2EEF7' },
    { name: '淡鵝黃', color: '#FAF5E1' },
    { name: '薄荷青', color: '#E9F4F2' },
    { name: '淺暖灰', color: '#EFECE7' }
  ];

  function getCellColorKey(week, period) {
    return `${week}_${period}`;
  }

  function getCellBgColor(cls, week, period) {
    if (!cls || !cls.cellColors) return '';
    return cls.cellColors[getCellColorKey(week, period)] || '';
  }

  function applyCellBgColor(week, period, color, applyWholeWeek = false) {
    const cls = getActiveClass();
    if (!cls.cellColors || typeof cls.cellColors !== 'object') cls.cellColors = {};

    const periodsToUpdate = applyWholeWeek
      ? Array.from({ length: cls.periods }, (_, idx) => idx + 1)
      : [period];

    periodsToUpdate.forEach(p => {
      const key = getCellColorKey(week, p);
      if (color) {
        cls.cellColors[key] = color;
      } else {
        delete cls.cellColors[key];
      }
    });

    saveState();
    renderTeaching();
    showToast(
      color
        ? (applyWholeWeek ? `已套用第 ${week} 週全部節次底色` : `已設定第 ${week} 週第 ${period} 節底色`)
        : (applyWholeWeek ? `已清除第 ${week} 週全部節次底色` : `已清除第 ${week} 週第 ${period} 節底色`)
    );
  }

  function bindCellColorTrigger(el, week, period, ignoreSelector) {
    el.addEventListener('contextmenu', (e) => {
      if (e.target.closest(ignoreSelector) || e.target.closest('.cell-color-btn')) return;
      e.preventDefault();
      openCellColorModal(week, period);
    });

    let pressTimer = null;
    let startX = 0;
    let startY = 0;

    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || movingPlanId) return;
      if (e.target.closest(ignoreSelector) || e.target.closest('.cell-color-btn')) return;
      startX = e.clientX;
      startY = e.clientY;
      pressTimer = setTimeout(() => {
        pressTimer = null;
        if (navigator.vibrate) navigator.vibrate(15);
        openCellColorModal(week, period);
      }, 450);
    });

    el.addEventListener('pointermove', (e) => {
      if (!pressTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    });

    const cancelPress = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    };
    el.addEventListener('pointerup', cancelPress);
    el.addEventListener('pointercancel', cancelPress);
  }

  function openCellColorModal(week, period) {
    const cls = getActiveClass();
    const currentColor = getCellBgColor(cls, week, period);

    document.getElementById('cellColorWeek').value = week;
    document.getElementById('cellColorPeriod').value = period;
    document.getElementById('cellColorModalTitle').textContent = `第 ${week} 週 第 ${period} 節｜背景顏色`;

    const applyWeekCheckbox = document.getElementById('cellColorApplyWeek');
    const applyWeekLabel = document.getElementById('cellColorApplyWeekLabel');
    if (applyWeekCheckbox) applyWeekCheckbox.checked = false;
    if (applyWeekLabel) applyWeekLabel.textContent = `同時套用至第 ${week} 週全部節次`;

    const customInput = document.getElementById('cellCustomColorInput');
    if (customInput) customInput.value = currentColor || '#EEF4EC';

    const swatchesEl = document.getElementById('cellColorSwatches');
    if (swatchesEl) {
      swatchesEl.innerHTML = '';
      CELL_BG_PRESETS.forEach(preset => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `cell-color-swatch-btn${currentColor.toLowerCase() === preset.color.toLowerCase() ? ' is-active' : ''}`;
        btn.innerHTML = `
          <span class="cell-color-swatch-dot" style="background:${preset.color}"></span>
          <span>${preset.name}</span>
        `;
        btn.addEventListener('click', () => {
          const wholeWeek = !!(applyWeekCheckbox && applyWeekCheckbox.checked);
          applyCellBgColor(week, period, preset.color, wholeWeek);
          closeModal('cellColorModal');
        });
        swatchesEl.appendChild(btn);
      });
    }

    openModal('cellColorModal');
  }

  function setMultiSelectMode(enabled) {
    isMultiSelectMode = enabled;
    if (enabled) movingPlanId = null;
    if (!enabled) selectedPlanIds.clear();
    renderTeaching();
  }

  function cancelMovingPlan() {
    if (!movingPlanId) return;
    movingPlanId = null;
    renderTeaching();
  }

  function movePlanItemToLocation(itemId, location) {
    const cls = getActiveClass();
    const item = cls.items.find(i => i.id === itemId);
    if (!item) return;

    if (location.type === 'staging') {
      item.location = { type: 'staging' };
      item.completed = false;
      item.completedAt = null;
      item.dismissedDate = null;
    } else if (location.type === 'cell') {
      item.location = {
        type: 'cell',
        week: location.week,
        period: location.period
      };
    }

    cls.items = cls.items.filter(i => i.id !== itemId);
    cls.items.push(item);
    movingPlanId = null;
    saveState();
    renderTeaching();
    renderBriefing();

    if (location.type === 'staging') {
      showToast(`已將「${item.name}」移回待排區`);
    } else {
      showToast(`已將「${item.name}」排入第 ${location.week} 週第 ${location.period} 節`);
    }
  }

  function renderMobileMoveBanner(cls) {
    const banner = document.getElementById('mobileMoveBanner');
    if (!banner) return;

    if (!movingPlanId) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }

    const item = cls.items.find(i => i.id === movingPlanId);
    if (!item) {
      movingPlanId = null;
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }

    const isInTable = item.location && item.location.type === 'cell';
    banner.classList.remove('hidden');
    banner.innerHTML = `
      <div class="mobile-move-text">
        <strong>排課中：${escapeHtml(item.name)}</strong>
        <span>請自由滑動課表，直接點擊要放入的節次格子</span>
      </div>
      <div class="mobile-move-actions">
        ${isInTable ? '<button type="button" id="mobileMoveToStagingBtn" class="btn-ghost-sm">退回待排區</button>' : ''}
        <button type="button" id="mobileMoveCancelBtn" class="btn-primary btn-sm">取消</button>
      </div>
    `;

    const toStagingBtn = document.getElementById('mobileMoveToStagingBtn');
    if (toStagingBtn) {
      toStagingBtn.addEventListener('click', () => {
        movePlanItemToLocation(item.id, { type: 'staging' });
      });
    }
    const cancelBtn = document.getElementById('mobileMoveCancelBtn');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', cancelMovingPlan);
    }
  }

  function duplicatePlanItems(itemIds, targetClassId = null) {
    const sourceCls = getActiveClass();
    const targetCls = state.teaching.classes.find(c => c.id === targetClassId) || sourceCls;
    const idSet = new Set(itemIds);
    const itemsToCopy = sourceCls.items.filter(item => idSet.has(item.id));

    if (itemsToCopy.length === 0) {
      showToast('請先選取至少一個要複製的項目');
      return;
    }

    itemsToCopy.forEach(item => {
      targetCls.items.push({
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
    });

    saveState();
    renderTeaching();
    renderBriefing();

    if (itemsToCopy.length === 1) {
      showToast(`已複製「${itemsToCopy[0].name}」至「${targetCls.name}」待排區`);
    } else {
      showToast(`已一次複製 ${itemsToCopy.length} 個項目至「${targetCls.name}」待排區`);
    }
  }

  function initTeaching() {
    // 行動端課務 ⋮ 更多操作視窗
    on('chipMoreMoveBtn', 'click', () => {
      const id = document.getElementById('chipMoreItemId').value;
      closeModal('chipMoreModal');
      if (!id) return;
      movingPlanId = id;
      renderTeaching();
    });

    on('chipMoreEditBtn', 'click', () => {
      const id = document.getElementById('chipMoreItemId').value;
      closeModal('chipMoreModal');
      if (id) openPlanEditModal(id);
    });

    on('chipMoreCopyBtn', 'click', () => {
      const id = document.getElementById('chipMoreItemId').value;
      closeModal('chipMoreModal');
      if (id) duplicatePlanItems([id]);
    });

    on('chipMoreDeleteBtn', 'click', () => {
      const id = document.getElementById('chipMoreItemId').value;
      closeModal('chipMoreModal');
      if (!id) return;
      const cls = getActiveClass();
      const item = cls.items.find(i => i.id === id);
      if (!item) return;
      if (!confirm(`確定要刪除「${item.name}」嗎？`)) return;
      cls.items = cls.items.filter(i => i.id !== id);
      selectedPlanIds.delete(id);
      if (movingPlanId === id) movingPlanId = null;
      saveState();
      renderTeaching();
      renderBriefing();
      showToast(`已刪除「${item.name}」`);
    });

    // 教學進度平台統一按鈕（班級設定、課表設定、首頁標籤色、新增進度）
    on('currentClassNameBadge', 'click', () => openModal('classSettingsModal'));
    on('openClassSettingsBtn', 'click', () => openModal('classSettingsModal'));
    on('openScheduleConfigBtn', 'click', () => openModal('scheduleConfigModal'));
    on('openTeachingColorBtn', 'click', openTeachingColorModal);
    on('openTeachingTypesBtn', 'click', () => {
      renderTeachingTypesManager();
      openModal('teachingTypesModal');
    });
    on('openTeachingTypesFromAddBtn', 'click', () => {
      renderTeachingTypesManager();
      openModal('teachingTypesModal');
    });
    on('openTeachingTypesFromEditBtn', 'click', () => {
      renderTeachingTypesManager();
      openModal('teachingTypesModal');
    });
    on('openAddPlanBtn', 'click', () => {
      openModal('addPlanModal');
      setTimeout(() => {
        const el = document.getElementById('planName');
        if (el) el.focus();
      }, 60);
    });

    // 全螢幕課表總覽模式
    on('openFullscreenOverviewBtn', 'click', openScheduleOverview);
    on('closeOverviewBtn', 'click', closeScheduleOverview);

    on('overviewClassSelect', 'change', (e) => {
      state.teaching.activeClassId = e.target.value;
      selectedPlanIds.clear();
      movingPlanId = null;
      saveState();
      renderTeaching();
    });

    on('overviewFitToggle', 'change', (e) => {
      overviewFitScreen = !!e.target.checked;
      renderScheduleOverview();
    });

    on('overviewDescToggle', 'change', (e) => {
      overviewShowDesc = !!e.target.checked;
      renderScheduleOverview();
    });

    const nativeFsBtn = document.getElementById('overviewNativeFsBtn');
    if (nativeFsBtn) {
      if (!document.fullscreenEnabled) {
        nativeFsBtn.classList.add('hidden');
      } else {
        nativeFsBtn.addEventListener('click', () => {
          if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
          } else {
            document.documentElement.requestFullscreen().catch(() => {});
          }
        });
        document.addEventListener('fullscreenchange', () => {
          nativeFsBtn.textContent = document.fullscreenElement ? '⛶ 退出滿版' : '⛶ 滿版';
          if (isOverviewOpen) renderScheduleOverview();
        });
      }
    }

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !isOverviewOpen) return;
      if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
      closeScheduleOverview();
    });

    // 待排區收合與點選退回
    on('toggleStagingDockBtn', 'click', () => {
      isStagingDockCollapsed = !isStagingDockCollapsed;
      const box = document.querySelector('.staging-box');
      const btn = document.getElementById('toggleStagingDockBtn');
      if (box) box.classList.toggle('is-collapsed', isStagingDockCollapsed);
      if (btn) btn.textContent = isStagingDockCollapsed ? '展開' : '收合';
    });

    on('stagingList', 'click', (e) => {
      if (!movingPlanId) return;
      if (e.target.closest('.plan-chip')) return;
      const cls = getActiveClass();
      const item = cls.items.find(i => i.id === movingPlanId);
      if (item && item.location && item.location.type === 'cell') {
        movePlanItemToLocation(movingPlanId, { type: 'staging' });
      }
    });

    // 多選複製
    on('toggleMultiSelectBtn', 'click', () => {
      closeModal('scheduleConfigModal');
      setMultiSelectMode(!isMultiSelectMode);
    });
    on('stagingMultiBtn', 'click', () => setMultiSelectMode(!isMultiSelectMode));
    on('exitMultiSelectBtn', 'click', () => setMultiSelectMode(false));

    on('batchSelectAllStagingBtn', 'click', () => {
      const cls = getActiveClass();
      cls.items
        .filter(i => i.location.type === 'staging')
        .forEach(i => selectedPlanIds.add(i.id));
      renderTeaching();
    });

    on('batchClearSelectionBtn', 'click', () => {
      selectedPlanIds.clear();
      renderTeaching();
    });

    on('batchDuplicateBtn', 'click', () => {
      const targetClassId = document.getElementById('batchTargetClassSelect').value;
      const ids = Array.from(selectedPlanIds);
      if (ids.length === 0) return showToast('請先點擊項目進行選取');
      duplicatePlanItems(ids, targetClassId);
      selectedPlanIds.clear();
      renderTeaching();
    });

    on('batchReturnStagingBtn', 'click', () => {
      const ids = Array.from(selectedPlanIds);
      if (ids.length === 0) return showToast('請先點擊項目進行選取');
      const cls = getActiveClass();
      const idSet = new Set(ids);
      let movedCount = 0;
      cls.items.forEach(item => {
        if (idSet.has(item.id) && item.location && item.location.type === 'cell') {
          item.location = { type: 'staging' };
          item.completed = false;
          item.completedAt = null;
          item.dismissedDate = null;
          movedCount++;
        }
      });
      if (movedCount === 0) return showToast('選取的項目都已經在待排區囉');
      selectedPlanIds.clear();
      saveState();
      renderTeaching();
      renderBriefing();
      showToast(`已將 ${movedCount} 個項目退回待排區`);
    });

    on('batchDeleteBtn', 'click', () => {
      const ids = Array.from(selectedPlanIds);
      if (ids.length === 0) return showToast('請先點擊項目進行選取');
      if (!confirm(`確定要一次刪除選取的 ${ids.length} 個教學項目嗎？`)) return;
      const cls = getActiveClass();
      const idSet = new Set(ids);
      cls.items = cls.items.filter(item => !idSet.has(item.id));
      selectedPlanIds.clear();
      saveState();
      renderTeaching();
      renderBriefing();
      showToast(`已刪除 ${ids.length} 個項目`);
    });

    // 班級管理
    on('addClassBtn', 'click', () => {
      document.getElementById('classModalMode').value = 'add';
      document.getElementById('classModalTitle').textContent = '新增班級';
      document.getElementById('classNameInput').value = '';
      closeModal('classSettingsModal');
      openModal('classModal');
      setTimeout(() => document.getElementById('classNameInput').focus(), 50);
    });

    on('renameClassBtn', 'click', () => {
      const cls = getActiveClass();
      document.getElementById('classModalMode').value = 'rename';
      document.getElementById('classModalTitle').textContent = '重新命名班級';
      document.getElementById('classNameInput').value = cls.name;
      closeModal('classSettingsModal');
      openModal('classModal');
      setTimeout(() => document.getElementById('classNameInput').focus(), 50);
    });

    on('saveClassModalBtn', 'click', () => {
      const mode = document.getElementById('classModalMode').value;
      const name = document.getElementById('classNameInput').value.trim();
      if (!name) return showToast('請輸入班級名稱');

      if (mode === 'add') {
        const current = getActiveClass();
        const newCls = createDefaultClass(name, current.weeks, current.periods, current.startDate || '');
        state.teaching.classes.push(newCls);
        state.teaching.activeClassId = newCls.id;
        selectedPlanIds.clear();
        movingPlanId = null;
        showToast(`已新增班級「${name}」`);
      } else {
        const cls = getActiveClass();
        cls.name = name;
        showToast(`班級已更名為「${name}」`);
      }

      saveState();
      closeModal('classModal');
      renderTeaching();
      renderBriefing();
    });

    on('deleteClassBtn', 'click', () => {
      if (state.teaching.classes.length <= 1) {
        return showToast('至少需保留一個班級');
      }
      const cls = getActiveClass();
      if (!confirm(`確定要刪除「${cls.name}」及其所有排課資料嗎？`)) return;
      state.teaching.classes = state.teaching.classes.filter(c => c.id !== cls.id);
      state.teaching.activeClassId = state.teaching.classes[0].id;
      selectedPlanIds.clear();
      movingPlanId = null;
      saveState();
      renderTeaching();
      renderBriefing();
      showToast(`已刪除班級「${cls.name}」`);
    });

    // 第一週日期與表格尺寸更新
    on('week1StartDateInput', 'change', (e) => {
      const cls = getActiveClass();
      cls.startDate = e.target.value || '';
      cls.pinnedSlot = null;
      saveState();
      renderTeaching();
      renderBriefing();
      const mon = getWeekMonday(cls.startDate);
      showToast(
        mon
          ? `已設定「${cls.name}」第一週（週一起始：${mon}）`
          : `已清除「${cls.name}」第一週日期設定`
      );
    });

    on('generateTableBtn', 'click', () => {
      const cls = getActiveClass();
      const weeksInput = document.getElementById('weeksInput');
      const periodsInput = document.getElementById('periodsInput');
      const startDateInput = document.getElementById('week1StartDateInput');
      const w = Math.max(1, Math.min(40, parseInt(weeksInput.value, 10) || 1));
      const p = Math.max(1, Math.min(15, parseInt(periodsInput.value, 10) || 1));
      weeksInput.value = w;
      periodsInput.value = p;
      cls.weeks = w;
      cls.periods = p;
      cls.startDate = startDateInput ? (startDateInput.value || '') : (cls.startDate || '');
      cls.periodWeekdays = normalizePeriodWeekdays(cls.periodWeekdays, p);

      let returnedCount = 0;
      cls.items.forEach(item => {
        if (item.location.type === 'cell' && (item.location.week > w || item.location.period > p)) {
          item.location = { type: 'staging' };
          item.completed = false;
          item.completedAt = null;
          item.dismissedDate = null;
          returnedCount++;
        }
      });

      if (cls.pinnedSlot && (cls.pinnedSlot.week > w || cls.pinnedSlot.period > p)) {
        cls.pinnedSlot = null;
      }

      if (cls.cellColors && typeof cls.cellColors === 'object') {
        Object.keys(cls.cellColors).forEach(key => {
          const [cw, cp] = key.split('_').map(Number);
          if (cw > w || cp > p) delete cls.cellColors[key];
        });
      }

      saveState();
      renderTeaching();
      renderBriefing();
      showToast(
        returnedCount > 0
          ? `「${cls.name}」表格已更新，${returnedCount} 項超出範圍事項已退回待排區`
          : `已更新「${cls.name}」為 ${w} 週 × 每週 ${p} 堂`
      );
      closeModal('scheduleConfigModal');
    });

    // 新增與編輯待排事項（屬性與顏色自動綁定）
    on('addPlanItemBtn', 'click', () => {
      const cls = getActiveClass();
      const nameEl = document.getElementById('planName');
      const typeSelectEl = document.getElementById('planTypeSelect');
      const descEl = document.getElementById('planDesc');
      const name = nameEl.value.trim();
      if (!name) {
        nameEl.focus();
        return showToast('請輸入待排事項名稱');
      }
      const resolved = resolveTeachingTypeById(typeSelectEl ? typeSelectEl.value : '');
      cls.items.push({
        createdAt: getTodayStr(),
        id: uid('plan'),
        name,
        type: resolved.name,
        color: resolved.color,
        desc: descEl.value.trim(),
        completed: false,
        completedAt: null,
        dismissedDate: null,
        location: { type: 'staging' }
      });
      nameEl.value = '';
      descEl.value = '';
      saveState();
      renderTeaching();
      showToast(`已加入「${cls.name}」待排區`);
    });

    on('savePlanEditBtn', 'click', () => {
      const cls = getActiveClass();
      const id = document.getElementById('editPlanId').value;
      const item = cls.items.find(i => i.id === id);
      if (!item) return;
      const newName = document.getElementById('editPlanName').value.trim();
      if (!newName) return showToast('名稱不可為空');

      const typeSelectEl = document.getElementById('editPlanTypeSelect');
      const resolved = resolveTeachingTypeById(typeSelectEl ? typeSelectEl.value : '');
      const isInTable = item.location && item.location.type === 'cell';
      const wasCompleted = item.completed;
      const nowCompleted = isInTable && document.getElementById('editPlanCompleted').checked;
      item.name = newName;
      item.type = resolved.name;
      item.color = resolved.color;
      item.desc = document.getElementById('editPlanDesc').value.trim();
      item.completed = nowCompleted;
      if (!wasCompleted && nowCompleted) item.completedAt = getTodayStr();
      if (!nowCompleted) item.completedAt = null;

      saveState();
      renderTeaching();
      renderBriefing();
      closeModal('planModal');
      showToast('已更新教學事項');
    });

    on('duplicatePlanModalBtn', 'click', () => {
      const id = document.getElementById('editPlanId').value;
      if (!id) return;
      duplicatePlanItems([id]);
      closeModal('planModal');
    });

    on('deletePlanItemBtn', 'click', () => {
      const cls = getActiveClass();
      const id = document.getElementById('editPlanId').value;
      if (!confirm('確定要刪除此教學事項嗎？')) return;
      cls.items = cls.items.filter(i => i.id !== id);
      selectedPlanIds.delete(id);
      saveState();
      renderTeaching();
      renderBriefing();
      closeModal('planModal');
      showToast('已刪除事項');
    });

    // 課程進度表單格底色（自訂色與清除鈕）
    on('cellCustomColorInput', 'change', (e) => {
      const w = parseInt(document.getElementById('cellColorWeek').value, 10);
      const p = parseInt(document.getElementById('cellColorPeriod').value, 10);
      const wholeWeek = !!document.getElementById('cellColorApplyWeek').checked;
      if (w >= 1 && p >= 1) applyCellBgColor(w, p, e.target.value, wholeWeek);
    });

    on('clearCellColorBtn', 'click', () => {
      const w = parseInt(document.getElementById('cellColorWeek').value, 10);
      const p = parseInt(document.getElementById('cellColorPeriod').value, 10);
      const wholeWeek = !!document.getElementById('cellColorApplyWeek').checked;
      if (w >= 1 && p >= 1) applyCellBgColor(w, p, '', wholeWeek);
      closeModal('cellColorModal');
    });
  }

  function openChipMoreModal(itemId) {
    const cls = getActiveClass();
    const item = cls.items.find(i => i.id === itemId);
    if (!item) return;
    const isInTable = item.location && item.location.type === 'cell';
    document.getElementById('chipMoreItemId').value = item.id;
    document.getElementById('chipMoreTitleDisplay').textContent = item.name;
    const moveTitle = document.querySelector('#chipMoreMoveBtn .resolve-opt-title');
    if (moveTitle) {
      moveTitle.textContent = isInTable ? '⇄ 移動至其他節次' : '⇄ 排入課表節次';
    }
    openModal('chipMoreModal');
  }

  function createPlanChip(item) {
    const isInTable = item.location && item.location.type === 'cell';
    const isCompleted = isInTable && !!item.completed;
    const isSelected = selectedPlanIds.has(item.id);
    const isMoving = movingPlanId === item.id;
    const hasDesc = !!(item.desc && item.desc.trim());
    const chip = document.createElement('div');
    const inkColor = getContrastColor(item.color);
    const isDarkChip = inkColor === '#FFFFFF';
    chip.className = `plan-chip${isCompleted ? ' completed' : ''}${isMultiSelectMode ? ' multi-selectable' : ''}${isSelected ? ' is-selected' : ''}${isMoving ? ' is-moving' : ''}${hasDesc ? ' has-desc' : ''}${isDarkChip ? ' is-dark-chip' : ''}`;
    chip.dataset.itemId = item.id;
    chip.style.backgroundColor = item.color;
    chip.style.color = inkColor;

    const baseTip = isMultiSelectMode
      ? '點擊選取或取消選取此項目'
      : isInTable
        ? '拖曳或長按可移位｜點一下標記完成｜點右側 ⋮ 進行移動、編輯、複製或刪除'
        : '拖曳或長按排入進度表｜點右側 ⋮ 進行排課、編輯、複製或刪除';
    chip.title = hasDesc ? `備註：${item.desc}\n${baseTip}` : baseTip;

    chip.innerHTML = `
      <div class="chip-content-scroll">
        <div class="chip-main-row">
          ${isMultiSelectMode ? `<span class="chip-select-box">${isSelected ? '✓' : ''}</span>` : ''}
          <span class="chip-check">✓</span>
          <span class="chip-name-marquee"><span class="chip-name-inner chip-name">${escapeHtml(item.name)}</span></span>
          ${item.type ? `<span class="chip-type">${escapeHtml(item.type)}</span>` : ''}
        </div>
        ${hasDesc ? `<div class="chip-desc"><span class="chip-desc-inner">${escapeHtml(item.desc)}</span></div>` : ''}
      </div>
      ${(!isMultiSelectMode && !movingPlanId) ? '<button type="button" class="chip-more-btn" data-chip-more title="更多操作" aria-label="更多操作">⋮</button>' : ''}
    `;

    // 自動偵測標題或備註是否超過固定寬度，超過才啟動跑馬燈
    // 自動偵測標題或備註是否超過固定寬度，超過則複製兩份實現無縫往左輪轉
    if (isInTable) {
      requestAnimationFrame(() => {
        const setupMarquee = (wrap, inner) => {
          if (!wrap || !inner || wrap.classList.contains('is-overflowing')) return;
          if (inner.scrollWidth > wrap.clientWidth + 2) {
            const text = inner.textContent;
            inner.innerHTML =
              `<span class="marquee-copy"><span class="marquee-text">${escapeHtml(text)}</span></span>` +
              `<span class="marquee-copy" aria-hidden="true"><span class="marquee-text">${escapeHtml(text)}</span></span>`;
            const cycleWidth = inner.scrollWidth / 2;
            const duration = Math.max(4, cycleWidth / 32);
            inner.style.animationDuration = `${duration.toFixed(2)}s`;
            wrap.classList.add('is-overflowing');
          }
        };
        setupMarquee(chip.querySelector('.chip-name-marquee'), chip.querySelector('.chip-name-inner'));
        setupMarquee(chip.querySelector('.chip-desc'), chip.querySelector('.chip-desc-inner'));
      });
    }

    const moreBtn = chip.querySelector('[data-chip-more]');
    if (moreBtn) {
      moreBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openChipMoreModal(item.id);
      });
    }

    attachChipInteractions(chip, item.id);
    return chip;
  }

  function attachChipInteractions(chip, itemId) {
    if (isMultiSelectMode) {
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        if (selectedPlanIds.has(itemId)) {
          selectedPlanIds.delete(itemId);
        } else {
          selectedPlanIds.add(itemId);
        }
        renderTeaching();
      });
      return;
    }

    if (movingPlanId) {
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        const cls = getActiveClass();
        const clickedItem = cls.items.find(i => i.id === itemId);
        if (!clickedItem) return;

        if (clickedItem.location && clickedItem.location.type === 'cell') {
          if (itemId === movingPlanId) {
            cancelMovingPlan();
          } else {
            movePlanItemToLocation(movingPlanId, {
              type: 'cell',
              week: clickedItem.location.week,
              period: clickedItem.location.period
            });
          }
        } else {
          movingPlanId = (movingPlanId === itemId) ? null : itemId;
          renderTeaching();
        }
      });
      return;
    }

    chip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.target.closest('.chip-actions') || e.target.closest('.chip-more-btn')) return;

      const isTouch = e.pointerType !== 'mouse';
      const startX = e.clientX;
      const startY = e.clientY;
      let lastClientX = startX;
      let lastClientY = startY;
      let isDragging = false;
      let ghost = null;
      let currentDropZone = null;
      let longPressTimer = null;
      let autoScrollRaf = null;

      const onTouchMove = (te) => {
        if (isDragging) te.preventDefault();
      };

      const runAutoScroll = () => {
        if (!isDragging) return;
        let scrolled = false;

        const tableWrap = document.querySelector('#tab-teaching .table-wrapper');
        if (tableWrap && tableWrap.scrollHeight > tableWrap.clientHeight) {
          const rect = tableWrap.getBoundingClientRect();
          if (
            lastClientX >= rect.left &&
            lastClientX <= rect.right &&
            lastClientY >= rect.top &&
            lastClientY <= rect.bottom
          ) {
            const innerEdge = 56;
            let innerDelta = 0;
            if (lastClientY < rect.top + innerEdge) {
              innerDelta = -Math.ceil(((rect.top + innerEdge - lastClientY) / innerEdge) * 10);
            } else if (lastClientY > rect.bottom - innerEdge) {
              innerDelta = Math.ceil(((lastClientY - (rect.bottom - innerEdge)) / innerEdge) * 10);
            }
            if (innerDelta !== 0) {
              tableWrap.scrollTop += innerDelta;
              moveGhost(lastClientX, lastClientY);
              scrolled = true;
            }
          }
        }

        if (!scrolled) {
          const edge = 90;
          const maxSpeed = 12;
          let delta = 0;
          if (lastClientY < edge) {
            delta = -Math.ceil(((edge - lastClientY) / edge) * maxSpeed);
          } else if (lastClientY > window.innerHeight - edge) {
            delta = Math.ceil(((lastClientY - (window.innerHeight - edge)) / edge) * maxSpeed);
          }
          if (delta !== 0) {
            window.scrollBy(0, delta);
            moveGhost(lastClientX, lastClientY);
          }
        }
        autoScrollRaf = requestAnimationFrame(runAutoScroll);
      };

      const beginDrag = (clientX, clientY) => {
        if (isDragging) return;
        isDragging = true;
        if (isTouch) {
          document.body.classList.add('is-touch-dragging');
          if (navigator.vibrate) navigator.vibrate(15);
        }
        chip.classList.add('dragging-source');

        ghost = chip.cloneNode(true);
        ghost.classList.remove('dragging-source');
        ghost.classList.add('drag-ghost');
        ghost.style.width = `${chip.offsetWidth}px`;
        document.body.appendChild(ghost);
        moveGhost(clientX, clientY);
        autoScrollRaf = requestAnimationFrame(runAutoScroll);
      };

      const moveGhost = (clientX, clientY) => {
        lastClientX = clientX;
        lastClientY = clientY;
        if (!ghost) return;
        ghost.style.left = `${clientX - ghost.offsetWidth / 2}px`;
        ghost.style.top = `${clientY - ghost.offsetHeight / 2}px`;

        const elements = document.elementsFromPoint(clientX, clientY);
        const zone = elements.find(el => el.classList && el.classList.contains('drop-zone')) || null;

        if (currentDropZone !== zone) {
          if (currentDropZone) currentDropZone.classList.remove('drag-over');
          currentDropZone = zone;
          if (currentDropZone) currentDropZone.classList.add('drag-over');
        }
      };

      longPressTimer = setTimeout(() => beginDrag(startX, startY), 260);

      const onPointerMove = (moveEvent) => {
        const dist = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY);
        if (!isDragging) {
          const threshold = isTouch ? 12 : 8;
          if (dist > threshold) {
            clearTimeout(longPressTimer);
            if (!isTouch) {
              beginDrag(moveEvent.clientX, moveEvent.clientY);
            } else {
              cleanup();
            }
          }
        } else {
          moveEvent.preventDefault();
          moveGhost(moveEvent.clientX, moveEvent.clientY);
        }
      };

      const onPointerUp = () => {
        clearTimeout(longPressTimer);

        if (isDragging) {
          if (currentDropZone) {
            const dropType = currentDropZone.dataset.dropType;
            if (dropType === 'staging') {
              movePlanItemToLocation(itemId, { type: 'staging' });
            } else if (dropType === 'cell') {
              movePlanItemToLocation(itemId, {
                type: 'cell',
                week: parseInt(currentDropZone.dataset.week, 10),
                period: parseInt(currentDropZone.dataset.period, 10)
              });
            }
          }
        } else {
          const cls = getActiveClass();
          const item = cls.items.find(i => i.id === itemId);
          const isStaging = item && (!item.location || item.location.type !== 'cell');

          if (isStaging && (isTouch || isMobileOrTouch())) {
            movingPlanId = itemId;
            renderTeaching();
            cleanup();
            return;
          }

          if (clickTracker.id === itemId && clickTracker.timer) {
            clearTimeout(clickTracker.timer);
            clickTracker = { id: null, timer: null };
            openPlanEditModal(itemId);
          } else {
            if (clickTracker.timer) clearTimeout(clickTracker.timer);
            clickTracker.id = itemId;
            clickTracker.timer = setTimeout(() => {
              togglePlanCompleted(itemId);
              clickTracker = { id: null, timer: null };
            }, 230);
          }
        }

        cleanup();
      };

      const cleanup = () => {
        clearTimeout(longPressTimer);
        if (autoScrollRaf) cancelAnimationFrame(autoScrollRaf);
        if (ghost) ghost.remove();
        if (currentDropZone) currentDropZone.classList.remove('drag-over');
        chip.classList.remove('dragging-source');
        document.body.classList.remove('is-touch-dragging');
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', cleanup);
        if (isTouch) window.removeEventListener('touchmove', onTouchMove);
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', cleanup);
      if (isTouch) window.addEventListener('touchmove', onTouchMove, { passive: false });
    });
  }

  function togglePlanCompleted(itemId) {
    const cls = getActiveClass();
    const item = cls.items.find(i => i.id === itemId);
    if (!item || !item.location || item.location.type !== 'cell') return;
    item.completed = !item.completed;
    item.completedAt = item.completed ? getTodayStr() : null;
    saveState();
    renderTeaching();
    renderBriefing();
  }

  function openPlanEditModal(itemId) {
    const cls = getActiveClass();
    const item = cls.items.find(i => i.id === itemId);
    if (!item) return;
    const isInTable = item.location && item.location.type === 'cell';
    document.getElementById('editPlanId').value = item.id;
    document.getElementById('editPlanName').value = item.name;
    setTeachingTypePickerValue('editPlanTypeSelect', findTeachingTypeIdByName(item.type, item.color));
    document.getElementById('editPlanDesc').value = item.desc || '';

    const completedCheckbox = document.getElementById('editPlanCompleted');
    completedCheckbox.checked = isInTable && !!item.completed;
    const completedField = completedCheckbox.closest('.checkbox-field');
    if (completedField) completedField.classList.toggle('hidden', !isInTable);

    openModal('planModal');
  }

  function renderTeaching() {
    const cls = getActiveClass();
    const today = getTodayStr();
    const { todaySlots, isPinned } = getClassLessonBriefing(cls);

    const validIds = new Set(cls.items.map(i => i.id));
    Array.from(selectedPlanIds).forEach(id => {
      if (!validIds.has(id)) selectedPlanIds.delete(id);
    });

    const batchBar = document.getElementById('batchActionBar');
    const toggleBtn = document.getElementById('toggleMultiSelectBtn');
    const stagingMultiBtn = document.getElementById('stagingMultiBtn');

    if (batchBar) batchBar.classList.toggle('hidden', !isMultiSelectMode);
    if (toggleBtn) {
      toggleBtn.classList.toggle('active-toggle', isMultiSelectMode);
      toggleBtn.textContent = isMultiSelectMode ? '✓ 退出多選' : '☑ 多選複製';
    }
    if (stagingMultiBtn) {
      stagingMultiBtn.classList.toggle('active-toggle', isMultiSelectMode);
      stagingMultiBtn.textContent = isMultiSelectMode ? '退出多選' : '☑ 多選';
    }
    document.getElementById('batchSelectedCount').textContent = selectedPlanIds.size;

    const targetSelect = document.getElementById('batchTargetClassSelect');
    const prevTarget = targetSelect.value;
    targetSelect.innerHTML = state.teaching.classes
      .map(c => `<option value="${c.id}">${escapeHtml(c.name)}${c.id === cls.id ? '（本班）' : ''}</option>`)
      .join('');
    targetSelect.value = state.teaching.classes.some(c => c.id === prevTarget) ? prevTarget : cls.id;

    // 班級切換清單（班級設定視窗內）
    const tabsWrap = document.getElementById('classTabsContainer');
    if (tabsWrap) {
      tabsWrap.innerHTML = '';
      state.teaching.classes.forEach(c => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `class-tab-btn${c.id === cls.id ? ' active' : ''}`;
        btn.textContent = c.name;
        btn.addEventListener('click', () => {
          state.teaching.activeClassId = c.id;
          selectedPlanIds.clear();
          movingPlanId = null;
          saveState();
          renderTeaching();
          closeModal('classSettingsModal');
          showToast(`已切換至「${c.name}」`);
        });
        tabsWrap.appendChild(btn);
      });
    }

    const teachingDotEl = document.getElementById('teachingColorDot');
    if (teachingDotEl) teachingDotEl.style.backgroundColor = getTeachingBriefingColor();
    const currentBadgeEl = document.getElementById('currentClassNameBadge');
    if (currentBadgeEl) currentBadgeEl.textContent = cls.name;
    const settingsCurrentEl = document.getElementById('classSettingsCurrentName');
    if (settingsCurrentEl) settingsCurrentEl.textContent = cls.name;

    document.getElementById('activeClassHeading').textContent = `${cls.name}｜課表設定`;
    document.getElementById('weeksInput').value = cls.weeks;
    document.getElementById('periodsInput').value = cls.periods;
    const startDateEl = document.getElementById('week1StartDateInput');
    if (startDateEl) startDateEl.value = cls.startDate || '';

    const weekdayBar = document.getElementById('periodWeekdayBar');
    if (weekdayBar) {
      cls.periodWeekdays = normalizePeriodWeekdays(cls.periodWeekdays, cls.periods);
      weekdayBar.innerHTML = '<span class="period-weekday-label">每週各堂星期：</span>';
      for (let p = 1; p <= cls.periods; p++) {
        const currentWd = cls.periodWeekdays[p - 1] || 0;
        const wrap = document.createElement('label');
        wrap.className = 'weekday-slot-item';
        wrap.innerHTML = `
          <span>第 ${p} 節</span>
          <select data-period-wd="${p}">
            <option value="0"${currentWd === 0 ? ' selected' : ''}>未指定</option>
            <option value="1"${currentWd === 1 ? ' selected' : ''}>週一</option>
            <option value="2"${currentWd === 2 ? ' selected' : ''}>週二</option>
            <option value="3"${currentWd === 3 ? ' selected' : ''}>週三</option>
            <option value="4"${currentWd === 4 ? ' selected' : ''}>週四</option>
            <option value="5"${currentWd === 5 ? ' selected' : ''}>週五</option>
            <option value="6"${currentWd === 6 ? ' selected' : ''}>週六</option>
            <option value="7"${currentWd === 7 ? ' selected' : ''}>週日</option>
          </select>
        `;
        wrap.querySelector('select').addEventListener('change', (e) => {
          cls.periodWeekdays[p - 1] = parseInt(e.target.value, 10) || 0;
          cls.pinnedSlot = null;
          saveState();
          renderTeaching();
          renderBriefing();
        });
        weekdayBar.appendChild(wrap);
      }
    }

    const stagingList = document.getElementById('stagingList');
    stagingList.innerHTML = '';
    const stagingItems = cls.items.filter(i => i.location.type === 'staging');
    document.getElementById('stagingCount').textContent = stagingItems.length;

    if (movingPlanId && !cls.items.some(i => i.id === movingPlanId)) {
      movingPlanId = null;
    }
    const movingItem = movingPlanId ? cls.items.find(i => i.id === movingPlanId) : null;
    stagingList.classList.toggle('is-place-target', !!(movingItem && movingItem.location && movingItem.location.type === 'cell'));
    renderMobileMoveBanner(cls);

    if (stagingItems.length === 0) {
      stagingList.innerHTML = '<div class="empty-drop-hint">尚無待排事項，可於上方新增或由表格拖回此處</div>';
    } else {
      stagingItems.forEach(item => stagingList.appendChild(createPlanChip(item)));
    }

    const tbody = document.getElementById('progressTableBody');
    tbody.innerHTML = '';
    const week1Monday = getWeekMonday(cls.startDate);

    for (let w = 1; w <= cls.weeks; w++) {
      for (let p = 1; p <= cls.periods; p++) {
        const tr = document.createElement('tr');
        const isCurrentTodayRow = todaySlots.some(s => s.week === w && s.period === p);
        const slotInfo = getSlotDateInfo(cls, w, p);
        const cellBg = getCellBgColor(cls, w, p);

        if (p === 1) {
          const tdWeek = document.createElement('td');
          tdWeek.className = 'week-cell';
          tdWeek.rowSpan = cls.periods;
          let weekRangeHtml = '';
          if (week1Monday) {
            const wStart = addDays(week1Monday, (w - 1) * 7);
            const wEnd = addDays(wStart, 6);
            weekRangeHtml = `<span class="week-date-range"><span>${formatShortDate(wStart)}～</span><span>${formatShortDate(wEnd)}</span></span>`;
          }
          tdWeek.innerHTML = `第 ${w} 週${weekRangeHtml}`;
          tr.appendChild(tdWeek);
        }

        const tdPeriod = document.createElement('td');
        tdPeriod.className = 'period-cell';
        if (cellBg) tdPeriod.style.backgroundColor = cellBg;
        const pinLabel = isCurrentTodayRow ? (isPinned ? '★ 今日進度' : '● 今日進度') : '設為今日';
        const pinClass = isCurrentTodayRow ? (isPinned ? 'is-pinned' : 'is-auto-today') : '';

        let periodDateHtml = '';
        if (slotInfo.date) {
          periodDateHtml = `<span class="period-date-tag">${slotInfo.shortDate} (${slotInfo.weekdayShort})</span>`;
        } else if (slotInfo.weekdayName) {
          periodDateHtml = `<span class="period-date-tag">(${slotInfo.weekdayName})</span>`;
        }

        tdPeriod.innerHTML = `
          <div class="period-cell-inner">
            <span>第 ${p} 節</span>
            ${periodDateHtml}
            <button type="button" class="pin-today-btn ${pinClass}" title="指定此節為首頁 Today's Briefing 的今日進度">${pinLabel}</button>
          </div>
        `;

        tdPeriod.querySelector('.pin-today-btn').addEventListener('click', () => {
          if (isPinned && isCurrentTodayRow) {
            cls.pinnedSlot = null;
            showToast('已取消手動釘選，改回自動偵測今日進度');
          } else {
            cls.pinnedSlot = { week: w, period: p, date: today };
            showToast(`已將「${cls.name}」第 ${w} 週第 ${p} 節設為今日進度`);
          }
          saveState();
          renderTeaching();
          renderBriefing();
        });

        tr.appendChild(tdPeriod);

        const tdContent = document.createElement('td');
        tdContent.className = `drop-cell drop-zone${isCurrentTodayRow ? ' today-highlight' : ''}`;
        tdContent.dataset.dropType = 'cell';
        tdContent.dataset.week = w;
        tdContent.dataset.period = p;
        if (cellBg) tdContent.style.backgroundColor = cellBg;

        bindCellColorTrigger(tdContent, w, p, '.plan-chip');

        const itemsWrap = document.createElement('div');
        itemsWrap.className = 'cell-items';
        const cellItems = cls.items.filter(
          i => i.location.type === 'cell' && i.location.week === w && i.location.period === p
        );
        cellItems.forEach(item => itemsWrap.appendChild(createPlanChip(item)));

        if (movingPlanId) {
          tdContent.classList.add('is-place-target');
          tdContent.addEventListener('click', () => {
            movePlanItemToLocation(movingPlanId, { type: 'cell', week: w, period: p });
          });
        }

        tdContent.appendChild(itemsWrap);
        tr.appendChild(tdContent);
        tbody.appendChild(tr);
      }
    }

    if (isOverviewOpen) renderScheduleOverview();
    if (isGradebookOpen) renderGradebook();
  }

  // ==================== 全螢幕課表總覽模式 ====================
  function openScheduleOverview() {
    isOverviewOpen = true;
    const overlay = document.getElementById('scheduleOverviewOverlay');
    if (overlay) overlay.classList.remove('hidden');
    document.body.classList.add('is-overview-open');
    renderScheduleOverview();
  }

  function closeScheduleOverview() {
    isOverviewOpen = false;
    const overlay = document.getElementById('scheduleOverviewOverlay');
    if (overlay) overlay.classList.add('hidden');
    if (!isNoteFsOpen && !isGradebookOpen) {
      document.body.classList.remove('is-overview-open');
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function attachOverviewChipInteractions(chip, item) {
    chip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      const isTouch = e.pointerType !== 'mouse';
      const startX = e.clientX;
      const startY = e.clientY;
      let lastClientX = startX;
      let lastClientY = startY;
      let isDragging = false;
      let ghost = null;
      let currentDropZone = null;
      let longPressTimer = null;
      let autoScrollRaf = null;

      const onTouchMove = (te) => {
        if (isDragging) te.preventDefault();
      };

      const runAutoScroll = () => {
        if (!isDragging) return;
        const bodyEl = document.getElementById('overviewBody');
        if (bodyEl && (bodyEl.scrollHeight > bodyEl.clientHeight || bodyEl.scrollWidth > bodyEl.clientWidth)) {
          const rect = bodyEl.getBoundingClientRect();
          const edge = 56;
          let dy = 0;
          let dx = 0;

          if (lastClientY < rect.top + edge) {
            dy = -Math.ceil(((rect.top + edge - lastClientY) / edge) * 10);
          } else if (lastClientY > rect.bottom - edge) {
            dy = Math.ceil(((lastClientY - (rect.bottom - edge)) / edge) * 10);
          }

          if (lastClientX < rect.left + edge) {
            dx = -Math.ceil(((rect.left + edge - lastClientX) / edge) * 10);
          } else if (lastClientX > rect.right - edge) {
            dx = Math.ceil(((lastClientX - (rect.right - edge)) / edge) * 10);
          }

          if (dy !== 0 || dx !== 0) {
            bodyEl.scrollTop += dy;
            bodyEl.scrollLeft += dx;
            moveGhost(lastClientX, lastClientY);
          }
        }
        autoScrollRaf = requestAnimationFrame(runAutoScroll);
      };

      const beginDrag = (clientX, clientY) => {
        if (isDragging) return;
        isDragging = true;
        if (isTouch) {
          document.body.classList.add('is-touch-dragging');
          if (navigator.vibrate) navigator.vibrate(15);
        }
        chip.classList.add('dragging-source');

        ghost = chip.cloneNode(true);
        ghost.classList.remove('dragging-source');
        ghost.classList.add('drag-ghost');
        ghost.style.width = `${chip.offsetWidth}px`;
        document.body.appendChild(ghost);
        moveGhost(clientX, clientY);
        autoScrollRaf = requestAnimationFrame(runAutoScroll);
      };

      const moveGhost = (clientX, clientY) => {
        lastClientX = clientX;
        lastClientY = clientY;
        if (!ghost) return;
        ghost.style.left = `${clientX - ghost.offsetWidth / 2}px`;
        ghost.style.top = `${clientY - ghost.offsetHeight / 2}px`;

        const elements = document.elementsFromPoint(clientX, clientY);
        const zone = elements.find(el => el.classList && el.classList.contains('ov-drop-zone')) || null;

        if (currentDropZone !== zone) {
          if (currentDropZone) currentDropZone.classList.remove('drag-over');
          currentDropZone = zone;
          if (currentDropZone) currentDropZone.classList.add('drag-over');
        }
      };

      longPressTimer = setTimeout(() => beginDrag(startX, startY), 260);

      const onPointerMove = (moveEvent) => {
        const dist = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY);
        if (!isDragging) {
          const threshold = isTouch ? 12 : 8;
          if (dist > threshold) {
            clearTimeout(longPressTimer);
            if (!isTouch) {
              beginDrag(moveEvent.clientX, moveEvent.clientY);
            } else {
              cleanup();
            }
          }
        } else {
          moveEvent.preventDefault();
          moveGhost(moveEvent.clientX, moveEvent.clientY);
        }
      };

      const onPointerUp = () => {
        clearTimeout(longPressTimer);

        if (isDragging) {
          if (currentDropZone) {
            const targetWeek = parseInt(currentDropZone.dataset.week, 10);
            const targetPeriod = parseInt(currentDropZone.dataset.period, 10);
            const isSameSlot =
              item.location &&
              item.location.type === 'cell' &&
              item.location.week === targetWeek &&
              item.location.period === targetPeriod;

            if (!isSameSlot && targetWeek >= 1 && targetPeriod >= 1) {
              movePlanItemToLocation(item.id, {
                type: 'cell',
                week: targetWeek,
                period: targetPeriod
              });
            }
          }
        } else {
          openPlanEditModal(item.id);
        }

        cleanup();
      };

      const cleanup = () => {
        clearTimeout(longPressTimer);
        if (autoScrollRaf) cancelAnimationFrame(autoScrollRaf);
        if (ghost) ghost.remove();
        if (currentDropZone) currentDropZone.classList.remove('drag-over');
        chip.classList.remove('dragging-source');
        document.body.classList.remove('is-touch-dragging');
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', cleanup);
        if (isTouch) window.removeEventListener('touchmove', onTouchMove);
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', cleanup);
      if (isTouch) window.addEventListener('touchmove', onTouchMove, { passive: false });
    });
  }

  function renderScheduleOverview() {
    const grid = document.getElementById('overviewGrid');
    const body = document.getElementById('overviewBody');
    if (!grid || !body) return;

    const cls = getActiveClass();
    const { todaySlots } = getClassLessonBriefing(cls);
    const week1Monday = getWeekMonday(cls.startDate);
    cls.periodWeekdays = normalizePeriodWeekdays(cls.periodWeekdays, cls.periods);

    const classSelect = document.getElementById('overviewClassSelect');
    if (classSelect) {
      classSelect.innerHTML = state.teaching.classes
        .map(c => `<option value="${c.id}"${c.id === cls.id ? ' selected' : ''}>${escapeHtml(c.name)}</option>`)
        .join('');
    }

    const scheduledItems = cls.items.filter(i => i.location && i.location.type === 'cell');
    const completedCount = scheduledItems.filter(i => i.completed).length;
    const statsPill = document.getElementById('overviewStatsPill');
    if (statsPill) {
      statsPill.textContent = `${cls.weeks} 週 × ${cls.periods} 堂｜已排 ${scheduledItems.length} 項（完成 ${completedCount}）`;
    }

    const fitCheckbox = document.getElementById('overviewFitToggle');
    if (fitCheckbox) fitCheckbox.checked = overviewFitScreen;
    const descCheckbox = document.getElementById('overviewDescToggle');
    if (descCheckbox) descCheckbox.checked = overviewShowDesc;

    body.classList.toggle('is-fit', overviewFitScreen);
    body.classList.toggle('hide-desc', !overviewShowDesc);

    grid.style.setProperty('--ov-weeks', cls.weeks);
    grid.style.setProperty('--ov-periods', cls.periods);
    grid.innerHTML = '';

    const corner = document.createElement('div');
    corner.className = 'ov-corner';
    corner.textContent = '週 \\ 節';
    grid.appendChild(corner);

    for (let p = 1; p <= cls.periods; p++) {
      const wd = cls.periodWeekdays[p - 1] || 0;
      const colHead = document.createElement('div');
      colHead.className = 'ov-col-head';
      colHead.innerHTML = `<span>第 ${p} 節</span>${wd ? `<span class="ov-col-wd">(${WEEKDAY_NAMES[wd]})</span>` : ''}`;
      grid.appendChild(colHead);
    }

    for (let w = 1; w <= cls.weeks; w++) {
      const weekHead = document.createElement('div');
      weekHead.className = 'ov-week-head';
      let rangeHtml = '';
      if (week1Monday) {
        const wStart = addDays(week1Monday, (w - 1) * 7);
        const wEnd = addDays(wStart, 6);
        rangeHtml = `<span class="ov-week-range">${formatShortDate(wStart)}～${formatShortDate(wEnd)}</span>`;
      }
      weekHead.innerHTML = `<span>第 ${w} 週</span>${rangeHtml}`;
      grid.appendChild(weekHead);

      for (let p = 1; p <= cls.periods; p++) {
        const slotInfo = getSlotDateInfo(cls, w, p);
        const isToday = todaySlots.some(s => s.week === w && s.period === p);
        const cellBg = getCellBgColor(cls, w, p);
        const cellItems = cls.items.filter(
          i => i.location && i.location.type === 'cell' && i.location.week === w && i.location.period === p
        );

        const cell = document.createElement('div');
        cell.className = `ov-cell ov-drop-zone${isToday ? ' is-today' : ''}`;
        cell.dataset.week = w;
        cell.dataset.period = p;
        if (cellBg) cell.style.backgroundColor = cellBg;

        bindCellColorTrigger(cell, w, p, '.ov-chip');

        if (slotInfo.shortDate || isToday) {
          const head = document.createElement('div');
          head.className = 'ov-cell-head';
          head.innerHTML = `
            <span class="ov-cell-date">${slotInfo.shortDate ? `${slotInfo.shortDate}${slotInfo.weekdayShort ? `(${slotInfo.weekdayShort})` : ''}` : ''}</span>
            ${isToday ? '<span class="ov-today-tag">今日</span>' : ''}
          `;
          cell.appendChild(head);
        }

        const itemsWrap = document.createElement('div');
        itemsWrap.className = 'ov-items';

        cellItems.forEach(item => {
          const inkColor = getContrastColor(item.color);
          const isDarkChip = inkColor === '#FFFFFF';
          const chip = document.createElement('div');
          chip.className = `ov-chip${item.completed ? ' is-completed' : ''}${isDarkChip ? ' is-dark-chip' : ''}`;
          chip.dataset.itemId = item.id;
          chip.style.backgroundColor = item.color;
          chip.style.color = inkColor;
          chip.title = `${item.name}${item.type ? `（${item.type}）` : ''}${item.desc ? `\n備註：${item.desc}` : ''}\n拖曳或長按可移位｜點擊編輯`;
          chip.innerHTML = `
            <div class="ov-chip-top">
              ${item.completed ? '<span class="ov-chip-check">✓</span>' : ''}
              <span class="ov-chip-name-marquee"><span class="ov-chip-name-inner ov-chip-name">${escapeHtml(item.name)}</span></span>
              ${item.type ? `<span class="ov-chip-type">${escapeHtml(item.type)}</span>` : ''}
            </div>
            ${item.desc ? `<div class="ov-chip-desc"><span class="ov-chip-desc-inner">${escapeHtml(item.desc)}</span></div>` : ''}
          `;

          requestAnimationFrame(() => {
            const setupMarquee = (wrap, inner) => {
              if (!wrap || !inner || wrap.classList.contains('is-overflowing')) return;
              if (inner.scrollWidth > wrap.clientWidth + 2) {
                const text = inner.textContent;
                inner.innerHTML =
                  `<span class="marquee-copy"><span class="marquee-text">${escapeHtml(text)}</span></span>` +
                  `<span class="marquee-copy" aria-hidden="true"><span class="marquee-text">${escapeHtml(text)}</span></span>`;
                const cycleWidth = inner.scrollWidth / 2;
                const duration = Math.max(4, cycleWidth / 30);
                inner.style.animationDuration = `${duration.toFixed(2)}s`;
                wrap.classList.add('is-overflowing');
              }
            };
            setupMarquee(chip.querySelector('.ov-chip-name-marquee'), chip.querySelector('.ov-chip-name-inner'));
            setupMarquee(chip.querySelector('.ov-chip-desc'), chip.querySelector('.ov-chip-desc-inner'));
          });

          attachOverviewChipInteractions(chip, item);
          itemsWrap.appendChild(chip);
        });

        cell.appendChild(itemsWrap);
        grid.appendChild(cell);
      }
    }
  }

  // ==================== 第二部分：待辦事項平台 ====================
  function initTodo() {
    const todoDateEl = document.getElementById('todoDate');
    if (todoDateEl) todoDateEl.value = getTodayStr();

    on('openAddTodoModalBtn', 'click', () => {
      const dateEl = document.getElementById('todoDate');
      if (dateEl && !dateEl.value) dateEl.value = getTodayStr();
      openModal('addTodoModal');
      setTimeout(() => {
        const titleEl = document.getElementById('todoTitle');
        if (titleEl) titleEl.focus();
      }, 60);
    });

    const todoUseRemindEl = document.getElementById('todoUseRemindDate');
    const todoRemindInputEl = document.getElementById('todoRemindDate');
    if (todoUseRemindEl && todoRemindInputEl) {
      todoUseRemindEl.addEventListener('change', () => {
        todoRemindInputEl.classList.toggle('hidden', !todoUseRemindEl.checked);
        if (todoUseRemindEl.checked && !todoRemindInputEl.value) {
          todoRemindInputEl.value = getTodayStr();
        }
      });
    }

    const editTodoUseRemindEl = document.getElementById('editTodoUseRemindDate');
    const editTodoRemindInputEl = document.getElementById('editTodoRemindDate');
    if (editTodoUseRemindEl && editTodoRemindInputEl) {
      editTodoUseRemindEl.addEventListener('change', () => {
        editTodoRemindInputEl.classList.toggle('hidden', !editTodoUseRemindEl.checked);
        if (editTodoUseRemindEl.checked && !editTodoRemindInputEl.value) {
          editTodoRemindInputEl.value = getTodayStr();
        }
      });
    }

    on('toggleTodoSearchBtn', 'click', () => {
      const panel = document.getElementById('todoSearchPanel');
      const btn = document.getElementById('toggleTodoSearchBtn');
      if (!panel) return;
      const isNowHidden = panel.classList.toggle('hidden');
      if (btn) btn.classList.toggle('active-toggle', !isNowHidden);
      if (!isNowHidden) {
        setTimeout(() => {
          const input = document.getElementById('todoSearchInput');
          if (input) input.focus();
        }, 40);
      }
    });

    on('clearTodoFilterBtn', 'click', () => {
      const srcEl = document.getElementById('todoFilterSource');
      const statusEl = document.getElementById('todoFilterStatus');
      const searchEl = document.getElementById('todoSearchInput');
      if (srcEl) srcEl.value = 'all';
      if (statusEl) statusEl.value = 'all';
      if (searchEl) searchEl.value = '';
      renderTodos();
    });

    on('openSourceModalBtn', 'click', () => {
      renderSourceManager();
      openModal('sourceModal');
    });

    on('addSourceBtn', 'click', () => {
      const nameEl = document.getElementById('newSourceName');
      const colorEl = document.getElementById('newSourceColor');
      const name = nameEl.value.trim();
      if (!name) return showToast('請輸入來源名稱');
      state.sources.push({ id: uid('src'), name, color: colorEl.value });
      nameEl.value = '';
      saveState();
      renderSourceOptions();
      renderSourceManager();
      renderTodos();
      renderEvents();
      renderNotes();
      renderBriefing();
      showToast(`已新增來源「${name}」`);
    });

    on('addTodoBtn', 'click', () => {
      const titleEl = document.getElementById('todoTitle');
      const title = titleEl.value.trim();
      if (!title) {
        titleEl.focus();
        return showToast('請輸入事項名稱');
      }
      state.todos.unshift({
        id: uid('todo'),
        date: document.getElementById('todoDate').value || getTodayStr(),
        title,
        sourceId: document.getElementById('todoSource').value,
        content: document.getElementById('todoContent').value.trim(),
        note: document.getElementById('todoNote').value.trim(),
        remindDate: (document.getElementById('todoUseRemindDate')?.checked && document.getElementById('todoRemindDate')?.value)
          ? document.getElementById('todoRemindDate').value
          : '',
        status: 'not_started',
        todayDoneDate: null,
        lastWorkedDate: null,
        completedAt: null
      });
      titleEl.value = '';
      document.getElementById('todoContent').value = '';
      document.getElementById('todoNote').value = '';
      if (todoUseRemindEl) todoUseRemindEl.checked = false;
      if (todoRemindInputEl) {
        todoRemindInputEl.value = '';
        todoRemindInputEl.classList.add('hidden');
      }
      saveState();
      renderTodos();
      renderBriefing();
      closeModal('addTodoModal');
      showToast('已新增待辦事項');
    });

    document.querySelectorAll('[data-todo-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-todo-view]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentTodoView = btn.dataset.todoView;
        document.getElementById('todoActiveList').classList.toggle('hidden', currentTodoView !== 'active');
        document.getElementById('todoHistoryList').classList.toggle('hidden', currentTodoView !== 'history');
        document.getElementById('todoFilterStatus').classList.toggle('hidden', currentTodoView !== 'active');
      });
    });

    ['todoFilterSource', 'todoFilterStatus', 'todoSearchInput'].forEach(id => {
      on(id, 'input', renderTodos);
    });

    on('saveTodoEditBtn', 'click', () => {
      const id = document.getElementById('editTodoId').value;
      const todo = state.todos.find(t => t.id === id);
      if (!todo) return;
      const title = document.getElementById('editTodoTitle').value.trim();
      if (!title) return showToast('事項名稱不可為空');
      todo.date = document.getElementById('editTodoDate').value;
      todo.sourceId = document.getElementById('editTodoSource').value;
      todo.title = title;
      todo.content = document.getElementById('editTodoContent').value.trim();
      todo.note = document.getElementById('editTodoNote').value.trim();
      todo.remindDate = (document.getElementById('editTodoUseRemindDate')?.checked && document.getElementById('editTodoRemindDate')?.value)
        ? document.getElementById('editTodoRemindDate').value
        : '';
      saveState();
      renderTodos();
      renderBriefing();
      closeModal('todoEditModal');
      showToast('已更新待辦事項');
    });
  }

  function getSourceById(sourceId) {
    return state.sources.find(s => s.id === sourceId) || { name: '未分類', color: '#8C857D' };
  }

  const SOURCE_COLOR_PRESETS = [
    '#5B6E5C', '#C27A63', '#6E7F91', '#9C8265', '#B57B84', '#B9985A',
    '#7B7493', '#4F7772', '#7D8B64', '#A66353', '#526D82', '#6E665E',
    '#C76D7E', '#D18B47', '#8E6B8A', '#4B8673', '#5C7AEA', '#8C6239'
  ];

  function getTeachingBriefingColor() {
    return (state.teaching && state.teaching.briefingColor) || '#5B6E5C';
  }

  function applyTeachingBriefingColor(newColor) {
    if (!newColor) return;
    state.teaching.briefingColor = newColor;
    saveState();
    renderTeaching();
    renderBriefing();
    showToast('已更新教學進度在首頁的統一標籤顏色');
  }

  function openTeachingColorModal() {
    colorModalTargetType = 'teaching';
    const currentColor = getTeachingBriefingColor();
    const titleEl = document.getElementById('sourceColorModalTitle');
    const hintEl = document.getElementById('sourceColorModalHint');
    const targetEl = document.getElementById('sourceColorTargetId');
    const swatchesEl = document.getElementById('sourceColorSwatches');
    const customInput = document.getElementById('sourceCustomColorInput');
    if (!swatchesEl) return;

    if (titleEl) titleEl.textContent = '教學進度｜首頁統一標籤色';
    if (hintEl) hintEl.textContent = '點選色票將統一套用至首頁 Today\'s Briefing 的教學進度提醒標籤：';
    if (targetEl) targetEl.value = '';
    if (customInput) customInput.value = currentColor;

    swatchesEl.innerHTML = '';
    SOURCE_COLOR_PRESETS.forEach(colorHex => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `source-color-btn${currentColor.toLowerCase() === colorHex.toLowerCase() ? ' is-active' : ''}`;
      btn.style.backgroundColor = colorHex;
      btn.title = colorHex;
      btn.addEventListener('click', () => {
        applyTeachingBriefingColor(colorHex);
        closeModal('sourceColorModal');
      });
      swatchesEl.appendChild(btn);
    });

    openModal('sourceColorModal');
  }

  function openSourceColorModal(sourceId) {
    const src = state.sources.find(s => s.id === sourceId);
    if (!src) return;
    colorModalTargetType = 'source';
    const titleEl = document.getElementById('sourceColorModalTitle');
    const hintEl = document.getElementById('sourceColorModalHint');
    const targetEl = document.getElementById('sourceColorTargetId');
    const swatchesEl = document.getElementById('sourceColorSwatches');
    const customInput = document.getElementById('sourceCustomColorInput');
    if (!swatchesEl || !targetEl) return;

    if (titleEl) titleEl.textContent = `調整「${src.name}」代表色`;
    if (hintEl) hintEl.textContent = '點選色票將立即同步套用至「待辦事項」、「活動提醒」與「線上筆記本」：';
    targetEl.value = src.id;
    if (customInput) customInput.value = src.color || '#5B6E5C';

    swatchesEl.innerHTML = '';
    SOURCE_COLOR_PRESETS.forEach(colorHex => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `source-color-btn${(src.color || '').toLowerCase() === colorHex.toLowerCase() ? ' is-active' : ''}`;
      btn.style.backgroundColor = colorHex;
      btn.title = colorHex;
      btn.addEventListener('click', () => {
        applySourceColorChange(src.id, colorHex);
        closeModal('sourceColorModal');
      });
      swatchesEl.appendChild(btn);
    });

    openModal('sourceColorModal');
  }

  function applySourceColorChange(sourceId, newColor) {
    const src = state.sources.find(s => s.id === sourceId);
    if (!src || !newColor) return;
    src.color = newColor;
    saveState();
    renderSourceOptions();
    renderSourceManager();
    renderTodos();
    renderEvents();
    renderNotes();
    renderBriefing();
    updateNoteModalRibbon();
    showToast(`已更新「${src.name}」的代表顏色`);
  }

  function closeAllSourcePickers(exceptPicker = null) {
    document.querySelectorAll('.source-picker.is-open').forEach(p => {
      if (p !== exceptPicker) p.classList.remove('is-open');
    });
  }

  function setSourcePickerValue(inputId, sourceId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const validId = state.sources.some(s => s.id === sourceId)
      ? sourceId
      : (state.sources[0] ? state.sources[0].id : '');
    input.value = validId;
    const picker = input.closest('[data-source-picker]');
    if (picker) renderSingleSourcePicker(picker);
    if (inputId === 'noteSource') updateNoteModalRibbon();
  }

  function renderSingleSourcePicker(picker) {
    const inputId = picker.dataset.sourcePicker;
    const hiddenInput = document.getElementById(inputId);
    if (!hiddenInput) return;

    const wasOpen = picker.classList.contains('is-open');
    const validId = state.sources.some(s => s.id === hiddenInput.value)
      ? hiddenInput.value
      : (state.sources[0] ? state.sources[0].id : '');
    hiddenInput.value = validId;
    const currentSrc = getSourceById(validId);

    Array.from(picker.children).forEach(child => {
      if (child !== hiddenInput) child.remove();
    });

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'source-picker-trigger';
    trigger.innerHTML = `
      <span class="source-picker-current">
        <span class="source-picker-dot" style="background:${currentSrc.color}"></span>
        <span>${escapeHtml(currentSrc.name)}</span>
      </span>
      <span class="source-picker-caret">▾</span>
    `;
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !picker.classList.contains('is-open');
      closeAllSourcePickers(picker);
      picker.classList.toggle('is-open', willOpen);
    });

    const menu = document.createElement('div');
    menu.className = 'source-picker-menu';
    menu.addEventListener('click', (e) => e.stopPropagation());

    const tip = document.createElement('div');
    tip.className = 'source-picker-tip';
    tip.textContent = '點選套用｜右鍵或長按來源可調整代表色';
    menu.appendChild(tip);

    const listEl = document.createElement('div');
    listEl.className = 'source-picker-list';

    state.sources.forEach(src => {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = `source-picker-option${src.id === validId ? ' is-active' : ''}`;
      opt.innerHTML = `
        <span class="source-picker-opt-left">
          <span class="source-picker-dot" style="background:${src.color}"></span>
          <span>${escapeHtml(src.name)}</span>
        </span>
        <span class="source-picker-opt-right">${src.id === validId ? '✓' : ''}</span>
      `;

      let longPressTimer = null;
      let longPressTriggered = false;
      let startX = 0;
      let startY = 0;

      opt.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearTimeout(longPressTimer);
        longPressTriggered = true;
        openSourceColorModal(src.id);
      });

      opt.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        longPressTriggered = false;
        startX = e.clientX;
        startY = e.clientY;
        if (e.pointerType !== 'mouse') {
          longPressTimer = setTimeout(() => {
            longPressTriggered = true;
            if (navigator.vibrate) navigator.vibrate(15);
            openSourceColorModal(src.id);
          }, 450);
        }
      });

      opt.addEventListener('pointermove', (e) => {
        if (!longPressTimer) return;
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      });

      const cancelLongPress = () => {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      };
      opt.addEventListener('pointerup', cancelLongPress);
      opt.addEventListener('pointercancel', cancelLongPress);

      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        if (longPressTriggered) {
          longPressTriggered = false;
          return;
        }
        hiddenInput.value = src.id;
        picker.classList.remove('is-open');
        renderSingleSourcePicker(picker);
        if (inputId === 'noteSource') updateNoteModalRibbon();
      });

      listEl.appendChild(opt);
    });

    menu.appendChild(listEl);

    const addRow = document.createElement('div');
    addRow.className = 'source-picker-add-row';
    const nextColor = SOURCE_COLOR_PRESETS[state.sources.length % SOURCE_COLOR_PRESETS.length];
    addRow.innerHTML = `
      <input type="color" value="${nextColor}" title="選擇新來源顏色" />
      <input type="text" placeholder="輸入新來源名稱..." />
      <button type="button" class="btn-primary">＋</button>
    `;

    const colorInput = addRow.querySelector('input[type="color"]');
    const nameInput = addRow.querySelector('input[type="text"]');
    const addBtn = addRow.querySelector('button');

    const submitNewSource = () => {
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.focus();
        return showToast('請輸入來源名稱');
      }
      const newSrc = { id: uid('src'), name, color: colorInput.value || '#5B6E5C' };
      state.sources.push(newSrc);
      hiddenInput.value = newSrc.id;
      picker.classList.remove('is-open');
      saveState();
      renderSourceOptions();
      renderSourceManager();
      renderTodos();
      renderEvents();
      renderNotes();
      renderBriefing();
      if (inputId === 'noteSource') updateNoteModalRibbon();
      showToast(`已新增共用來源「${name}」`);
    };

    addBtn.addEventListener('click', submitNewSource);
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitNewSource();
      }
    });

    menu.appendChild(addRow);
    const swatchRow = document.createElement('div');
    swatchRow.className = 'source-picker-swatches';
    SOURCE_COLOR_PRESETS.forEach(hex => {
      const sBtn = document.createElement('button');
      sBtn.type = 'button';
      sBtn.className = `source-picker-swatch-btn${hex.toLowerCase() === nextColor.toLowerCase() ? ' is-active' : ''}`;
      sBtn.style.backgroundColor = hex;
      sBtn.title = `套用預設色 ${hex}`;
      sBtn.addEventListener('click', () => {
        colorInput.value = hex;
        swatchRow.querySelectorAll('.source-picker-swatch-btn').forEach(b => b.classList.remove('is-active'));
        sBtn.classList.add('is-active');
      });
      swatchRow.appendChild(sBtn);
    });
    colorInput.addEventListener('input', () => {
      swatchRow.querySelectorAll('.source-picker-swatch-btn').forEach(b => b.classList.remove('is-active'));
    });
    menu.appendChild(swatchRow);
    picker.appendChild(trigger);
    picker.appendChild(menu);
    if (wasOpen) picker.classList.add('is-open');
  }

  function renderAllSourcePickers() {
    document.querySelectorAll('[data-source-picker]').forEach(renderSingleSourcePicker);
  }

  function initSourcePickers() {
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.source-picker')) closeAllSourcePickers();
    });

    on('sourceCustomColorInput', 'change', (e) => {
      if (colorModalTargetType === 'teaching') {
        applyTeachingBriefingColor(e.target.value);
        return;
      }
      const targetId = document.getElementById('sourceColorTargetId').value;
      if (targetId) applySourceColorChange(targetId, e.target.value);
    });

    on('newSourceColor', 'input', (e) => {
      const picked = (e.target.value || '').toLowerCase();
      document.querySelectorAll('#newSourceColorPresets .swatch').forEach(s => {
        s.classList.toggle('active', (s.dataset.color || '').toLowerCase() === picked);
      });
    });
  }

  // ==================== 教學進度專用：屬性與調色盤綁定（獨立於任務來源） ====================
  const TEACHING_COLOR_PRESETS = [
    '#9FC2DB', '#E6C97A', '#E5B280', '#C2ABD9', '#A7C497', '#91BFB6',
    '#E2A0AD', '#A8B7E0', '#D4B58E', '#BCD08E', '#E4A488', '#CFA2C3',
    '#5E7A60', '#5F7B94', '#C27A63', '#B57B84', '#7D7299', '#B89254'
  ];

  function getTeachingTypes() {
    if (!Array.isArray(state.teaching.types)) {
      state.teaching.types = [];
    }
    return state.teaching.types;
  }

  function getNoTypeColor() {
    return (state.teaching && state.teaching.noTypeColor) || '#DDE6D5';
  }

  function getBoundColorForTeachingType(typeName = '', fallbackColor = '#DDE6D5') {
    const clean = (typeName || '').trim();
    if (!clean) return getNoTypeColor();
    const found = getTeachingTypes().find(t => t.name === clean);
    return found ? found.color : (fallbackColor || '#D8E4EE');
  }

  function findTeachingTypeIdByName(typeName = '', fallbackColor = '') {
    const clean = (typeName || '').trim();
    if (!clean) return '__NO_TYPE__';
    const types = getTeachingTypes();
    const found = types.find(t => t.name === clean);
    if (found) return found.id;
    const created = { id: uid('ttype'), name: clean, color: fallbackColor || '#D8E4EE' };
    types.push(created);
    return created.id;
  }

  function resolveTeachingTypeById(typeId) {
    if (!typeId || typeId === '__NO_TYPE__') {
      return { id: '__NO_TYPE__', name: '', color: getNoTypeColor() };
    }
    const found = getTeachingTypes().find(t => t.id === typeId);
    if (!found) {
      return { id: '__NO_TYPE__', name: '', color: getNoTypeColor() };
    }
    return { id: found.id, name: found.name, color: found.color };
  }

  function applyTeachingTypeColor(typeId, newColor) {
    if (!newColor) return;
    if (typeId === '__NO_TYPE__') {
      state.teaching.noTypeColor = newColor;
      state.teaching.classes.forEach(cls => {
        (cls.items || []).forEach(it => {
          if (!(it.type && it.type.trim())) it.color = newColor;
        });
      });
      saveState();
      renderAllTeachingTypePickers();
      renderTeachingTypesManager();
      renderTeaching();
      renderBriefing();
      showToast('已更新「無標籤（收發／一般）」的綁定顏色');
      return;
    }

    const t = getTeachingTypes().find(x => x.id === typeId);
    if (!t) return;
    t.color = newColor;
    state.teaching.classes.forEach(cls => {
      (cls.items || []).forEach(it => {
        if ((it.type || '').trim() === t.name) it.color = newColor;
      });
    });
    saveState();
    renderAllTeachingTypePickers();
    renderTeachingTypesManager();
    renderTeaching();
    renderBriefing();
    showToast(`已更新屬性「${t.name}」的綁定顏色，並同步套用至全部課表項目`);
  }

  function openTeachingTypeColorModal(typeId) {
    const isNoType = !typeId || typeId === '__NO_TYPE__';
    const target = isNoType ? null : getTeachingTypes().find(t => t.id === typeId);
    if (!isNoType && !target) return;

    const currentColor = isNoType ? getNoTypeColor() : target.color;
    document.getElementById('teachingTypeColorTargetId').value = isNoType ? '__NO_TYPE__' : target.id;
    document.getElementById('teachingTypeColorModalTitle').textContent = isNoType
      ? '調整「無標籤（收發／一般）」顏色'
      : `調整屬性「${target.name}」顏色`;
    const customInput = document.getElementById('teachingTypeCustomColorInput');
    if (customInput) customInput.value = currentColor;

    const swatchesEl = document.getElementById('teachingTypeColorSwatches');
    if (swatchesEl) {
      swatchesEl.innerHTML = '';
      TEACHING_COLOR_PRESETS.forEach(hex => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `source-color-btn${currentColor.toLowerCase() === hex.toLowerCase() ? ' is-active' : ''}`;
        btn.style.backgroundColor = hex;
        btn.title = hex;
        btn.addEventListener('click', () => {
          applyTeachingTypeColor(isNoType ? '__NO_TYPE__' : target.id, hex);
          closeModal('teachingTypeColorModal');
        });
        swatchesEl.appendChild(btn);
      });
    }

    openModal('teachingTypeColorModal');
  }

  function setTeachingTypePickerValue(inputId, typeId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const types = getTeachingTypes();
    const validId = (typeId === '__NO_TYPE__' || types.some(t => t.id === typeId))
      ? typeId
      : (types[0] ? types[0].id : '__NO_TYPE__');
    input.value = validId;
    const picker = input.closest('[data-teaching-type-picker]');
    if (picker) renderSingleTeachingTypePicker(picker);
  }

  function renderSingleTeachingTypePicker(picker) {
    const inputId = picker.dataset.teachingTypePicker;
    const hiddenInput = document.getElementById(inputId);
    if (!hiddenInput) return;

    const wasOpen = picker.classList.contains('is-open');
    const types = getTeachingTypes();
    const validId = (hiddenInput.value === '__NO_TYPE__' || types.some(t => t.id === hiddenInput.value))
      ? hiddenInput.value
      : (types[0] ? types[0].id : '__NO_TYPE__');
    hiddenInput.value = validId;
    const current = resolveTeachingTypeById(validId);
    const displayLabel = current.name || '無標籤（收發／一般）';

    Array.from(picker.children).forEach(child => {
      if (child !== hiddenInput) child.remove();
    });

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'source-picker-trigger';
    trigger.innerHTML = `
      <span class="source-picker-current">
        <span class="source-picker-dot" style="background:${current.color}"></span>
        <span>${escapeHtml(displayLabel)}</span>
      </span>
      <span class="source-picker-caret">▾</span>
    `;
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !picker.classList.contains('is-open');
      closeAllSourcePickers(picker);
      picker.classList.toggle('is-open', willOpen);
    });

    const menu = document.createElement('div');
    menu.className = 'source-picker-menu';
    menu.addEventListener('click', (e) => e.stopPropagation());

    const tip = document.createElement('div');
    tip.className = 'source-picker-tip';
    tip.textContent = '點選套用屬性與顏色｜右鍵或長按可調整調色盤';
    menu.appendChild(tip);

    const listEl = document.createElement('div');
    listEl.className = 'source-picker-list';

    const allOptions = [
      ...types.map(t => ({ id: t.id, label: t.name, color: t.color })),
      { id: '__NO_TYPE__', label: '無標籤（收發／一般）', color: getNoTypeColor() }
    ];

    allOptions.forEach(itemOpt => {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = `source-picker-option${itemOpt.id === validId ? ' is-active' : ''}`;
      opt.innerHTML = `
        <span class="source-picker-opt-left">
          <span class="source-picker-dot" style="background:${itemOpt.color}"></span>
          <span>${escapeHtml(itemOpt.label)}</span>
        </span>
        <span class="source-picker-opt-right">${itemOpt.id === validId ? '✓' : ''}</span>
      `;

      let longPressTimer = null;
      let longPressTriggered = false;
      let startX = 0;
      let startY = 0;

      opt.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearTimeout(longPressTimer);
        longPressTriggered = true;
        openTeachingTypeColorModal(itemOpt.id);
      });

      opt.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        longPressTriggered = false;
        startX = e.clientX;
        startY = e.clientY;
        if (e.pointerType !== 'mouse') {
          longPressTimer = setTimeout(() => {
            longPressTriggered = true;
            if (navigator.vibrate) navigator.vibrate(15);
            openTeachingTypeColorModal(itemOpt.id);
          }, 450);
        }
      });

      opt.addEventListener('pointermove', (e) => {
        if (!longPressTimer) return;
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      });

      const cancelLongPress = () => {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      };
      opt.addEventListener('pointerup', cancelLongPress);
      opt.addEventListener('pointercancel', cancelLongPress);

      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        if (longPressTriggered) {
          longPressTriggered = false;
          return;
        }
        hiddenInput.value = itemOpt.id;
        picker.classList.remove('is-open');
        renderSingleTeachingTypePicker(picker);
      });

      listEl.appendChild(opt);
    });

    menu.appendChild(listEl);

    const addRow = document.createElement('div');
    addRow.className = 'source-picker-add-row';
    const nextColor = TEACHING_COLOR_PRESETS[types.length % TEACHING_COLOR_PRESETS.length];
    addRow.innerHTML = `
      <input type="color" value="${nextColor}" title="選擇新屬性顏色" />
      <input type="text" placeholder="輸入新教學屬性名稱..." />
      <button type="button" class="btn-primary">＋</button>
    `;

    const colorInput = addRow.querySelector('input[type="color"]');
    const nameInput = addRow.querySelector('input[type="text"]');
    const addBtn = addRow.querySelector('button');

    const submitNewType = () => {
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.focus();
        return showToast('請輸入屬性名稱');
      }
      const existing = getTeachingTypes().find(t => t.name === name);
      if (existing) {
        hiddenInput.value = existing.id;
        picker.classList.remove('is-open');
        renderSingleTeachingTypePicker(picker);
        return showToast(`已切換至既有屬性「${name}」`);
      }
      const newType = { id: uid('ttype'), name, color: colorInput.value || '#D8E4EE' };
      getTeachingTypes().push(newType);
      hiddenInput.value = newType.id;
      picker.classList.remove('is-open');
      saveState();
      renderAllTeachingTypePickers();
      renderTeachingTypesManager();
      showToast(`已新增教學屬性「${name}」`);
    };

    addBtn.addEventListener('click', submitNewType);
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitNewType();
      }
    });

    const swatchRow = document.createElement('div');
    swatchRow.className = 'source-picker-swatches';
    TEACHING_COLOR_PRESETS.forEach(hex => {
      const sBtn = document.createElement('button');
      sBtn.type = 'button';
      sBtn.className = `source-picker-swatch-btn${hex.toLowerCase() === nextColor.toLowerCase() ? ' is-active' : ''}`;
      sBtn.style.backgroundColor = hex;
      sBtn.title = `套用預設色 ${hex}`;
      sBtn.addEventListener('click', () => {
        colorInput.value = hex;
        swatchRow.querySelectorAll('.source-picker-swatch-btn').forEach(b => b.classList.remove('is-active'));
        sBtn.classList.add('is-active');
      });
      swatchRow.appendChild(sBtn);
    });
    colorInput.addEventListener('input', () => {
      swatchRow.querySelectorAll('.source-picker-swatch-btn').forEach(b => b.classList.remove('is-active'));
    });

    menu.appendChild(addRow);
    menu.appendChild(swatchRow);
    picker.appendChild(trigger);
    picker.appendChild(menu);
    if (wasOpen) picker.classList.add('is-open');
  }

  function renderAllTeachingTypePickers() {
    document.querySelectorAll('[data-teaching-type-picker]').forEach(renderSingleTeachingTypePicker);
  }

  function renderTeachingTypesManager() {
    const presetWrap = document.getElementById('newTeachingTypeColorPresets');
    const newColorInput = document.getElementById('newTeachingTypeColor');
    if (presetWrap && newColorInput) {
      const curHex = (newColorInput.value || '#D8E4EE').toLowerCase();
      presetWrap.innerHTML = '';
      TEACHING_COLOR_PRESETS.forEach(hex => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `swatch${hex.toLowerCase() === curHex ? ' active' : ''}`;
        btn.dataset.color = hex;
        btn.style.backgroundColor = hex;
        btn.title = hex;
        btn.addEventListener('click', () => {
          newColorInput.value = hex;
          presetWrap.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
          btn.classList.add('active');
        });
        presetWrap.appendChild(btn);
      });
    }

    const listEl = document.getElementById('teachingTypesManagerList');
    if (!listEl) return;
    listEl.innerHTML = '';

    getTeachingTypes().forEach(t => {
      const row = document.createElement('div');
      row.className = 'source-row';
      row.innerHTML = `
        <div class="source-row-left">
          <button type="button" class="source-color-chip-btn" data-ttype-color="${t.id}" title="點擊開啟調色盤">
            <span style="background:${t.color}"></span>
          </button>
          <input type="text" value="${escapeHtml(t.name)}" data-ttype-name="${t.id}" />
        </div>
        <button type="button" class="text-btn danger" data-ttype-del="${t.id}">刪除</button>
      `;

      row.querySelector('[data-ttype-color]').addEventListener('click', () => {
        openTeachingTypeColorModal(t.id);
      });

      row.querySelector('[data-ttype-name]').addEventListener('change', (e) => {
        const nextName = e.target.value.trim();
        if (!nextName) {
          e.target.value = t.name;
          return;
        }
        if (nextName !== t.name && getTeachingTypes().some(other => other.id !== t.id && other.name === nextName)) {
          e.target.value = t.name;
          return showToast(`已有相同名稱的屬性「${nextName}」`);
        }
        const oldName = t.name;
        t.name = nextName;
        state.teaching.classes.forEach(cls => {
          (cls.items || []).forEach(it => {
            if ((it.type || '').trim() === oldName) it.type = nextName;
          });
        });
        saveState();
        renderAllTeachingTypePickers();
        renderTeaching();
        renderBriefing();
        showToast(`已更名為「${nextName}」`);
      });

      row.querySelector('[data-ttype-del]').addEventListener('click', () => {
        if (!confirm(`確定刪除屬性「${t.name}」嗎？（已排入課表的項目會保留原有文字與顏色）`)) return;
        state.teaching.types = getTeachingTypes().filter(item => item.id !== t.id);
        saveState();
        renderAllTeachingTypePickers();
        renderTeachingTypesManager();
      });

      listEl.appendChild(row);
    });

    // 固定列：無標籤（收發／一般）
    const noTypeRow = document.createElement('div');
    noTypeRow.className = 'source-row';
    noTypeRow.innerHTML = `
      <div class="source-row-left">
        <button type="button" class="source-color-chip-btn" data-ttype-color="__NO_TYPE__" title="點擊調整無標籤項目的統一底色">
          <span style="background:${getNoTypeColor()}"></span>
        </button>
        <span style="font-size:13.5px;color:var(--ink-primary);">無標籤（收發／一般）</span>
      </div>
      <span class="teaching-type-no-tag-badge">系統預設</span>
    `;
    noTypeRow.querySelector('[data-ttype-color]').addEventListener('click', () => {
      openTeachingTypeColorModal('__NO_TYPE__');
    });
    listEl.appendChild(noTypeRow);
  }

  function initTeachingTypePickers() {
    const submitModalNewType = () => {
      const nameEl = document.getElementById('newTeachingTypeName');
      const colorEl = document.getElementById('newTeachingTypeColor');
      const name = nameEl.value.trim();
      if (!name) {
        nameEl.focus();
        return showToast('請輸入教學屬性名稱');
      }
      if (getTeachingTypes().some(t => t.name === name)) {
        return showToast(`已有相同名稱的屬性「${name}」`);
      }
      getTeachingTypes().push({
        id: uid('ttype'),
        name,
        color: colorEl ? colorEl.value : '#D8E4EE'
      });
      nameEl.value = '';
      saveState();
      renderAllTeachingTypePickers();
      renderTeachingTypesManager();
      showToast(`已新增教學屬性「${name}」`);
    };

    on('addTeachingTypeBtn', 'click', submitModalNewType);
    on('newTeachingTypeName', 'keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitModalNewType();
      }
    });

    on('teachingTypeCustomColorInput', 'change', (e) => {
      const targetId = document.getElementById('teachingTypeColorTargetId').value;
      if (targetId) applyTeachingTypeColor(targetId, e.target.value);
    });

    on('newTeachingTypeColor', 'input', (e) => {
      const picked = (e.target.value || '').toLowerCase();
      document.querySelectorAll('#newTeachingTypeColorPresets .swatch').forEach(s => {
        s.classList.toggle('active', (s.dataset.color || '').toLowerCase() === picked);
      });
    });
  }

  function renderSourceOptions() {
    renderAllSourcePickers();

    ['todoFilterSource', 'eventFilterSource', 'noteFilterSource', 'wlFilterSource'].forEach(selId => {
      const filterSel = document.getElementById(selId);
      if (!filterSel) return;
      const prevFilter = filterSel.value;
      filterSel.innerHTML = '<option value="all">全部來源</option>' +
        state.sources.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
      filterSel.value = state.sources.some(s => s.id === prevFilter) ? prevFilter : 'all';
    });
  }

  function renderNewSourceColorPresets() {
    const wrap = document.getElementById('newSourceColorPresets');
    const colorInput = document.getElementById('newSourceColor');
    if (!wrap || !colorInput) return;

    const currentColor = (colorInput.value || '#5B6E5C').toLowerCase();
    wrap.innerHTML = '';
    SOURCE_COLOR_PRESETS.forEach(hex => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `swatch${hex.toLowerCase() === currentColor ? ' active' : ''}`;
      btn.dataset.color = hex;
      btn.style.backgroundColor = hex;
      btn.title = hex;
      btn.addEventListener('click', () => {
        colorInput.value = hex;
        wrap.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
        btn.classList.add('active');
      });
      wrap.appendChild(btn);
    });
  }

  function renderSourceManager() {
    renderNewSourceColorPresets();

    const list = document.getElementById('sourceManagerList');
    if (!list) return;
    list.innerHTML = '';
    state.sources.forEach(src => {
      const row = document.createElement('div');
      row.className = 'source-row';
      row.innerHTML = `
        <div class="source-row-left">
          <button type="button" class="source-color-chip-btn" data-src-color-btn="${src.id}" title="點擊選擇預設或自訂顏色">
            <span style="background:${src.color}"></span>
          </button>
          <input type="text" value="${escapeHtml(src.name)}" data-src-name="${src.id}" />
        </div>
        <button type="button" class="text-btn danger" data-src-del="${src.id}">刪除</button>
      `;

      row.querySelector('[data-src-color-btn]').addEventListener('click', () => {
        openSourceColorModal(src.id);
      });

      row.querySelector('[data-src-name]').addEventListener('change', (e) => {
        const val = e.target.value.trim();
        if (!val) return (e.target.value = src.name);
        src.name = val;
        saveState();
        renderSourceOptions();
        renderTodos();
        renderEvents();
        renderNotes();
        renderBriefing();
      });

      row.querySelector('[data-src-del]').addEventListener('click', () => {
        if (state.sources.length <= 1) return showToast('至少需保留一個來源');
        if (!confirm(`確定刪除來源「${src.name}」嗎？`)) return;
        state.sources = state.sources.filter(s => s.id !== src.id);
        saveState();
        renderSourceOptions();
        renderSourceManager();
        renderTodos();
        renderEvents();
        renderNotes();
        renderBriefing();
        updateNoteModalRibbon();
      });

      list.appendChild(row);
    });
  }

  function openCardMoreModal(title, actions) {
    const titleEl = document.getElementById('cardMoreTitleDisplay');
    const optionsEl = document.getElementById('cardMoreOptions');
    if (!titleEl || !optionsEl) return;
    titleEl.textContent = title || '項目操作';
    optionsEl.innerHTML = '';
    actions.forEach(act => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `resolve-option-btn${act.danger ? ' danger' : ''}`;
      btn.innerHTML = `
        <span class="resolve-opt-title">${escapeHtml(act.title)}</span>
        ${act.desc ? `<span class="resolve-opt-desc">${escapeHtml(act.desc)}</span>` : ''}
      `;
      btn.addEventListener('click', () => {
        closeModal('cardMoreModal');
        if (typeof act.onClick === 'function') act.onClick();
      });
      optionsEl.appendChild(btn);
    });
    openModal('cardMoreModal');
  }

  function bindCardDetailsToggle(card) {
    const toggleBtns = card.querySelectorAll('[data-toggle-details]');
    const wrap = card.querySelector('.mobile-card-details-wrap');
    if (!toggleBtns.length || !wrap) return;

    const syncLabels = (expanded) => {
      toggleBtns.forEach(btn => {
        btn.setAttribute('aria-expanded', String(expanded));
        const labelEl = btn.querySelector('.details-label');
        if (labelEl) labelEl.textContent = expanded ? '收合詳情' : '更多詳情';
      });
    };

    toggleBtns.forEach(toggleBtn => {
      toggleBtn.addEventListener('click', () => {
        const expanded = wrap.classList.toggle('is-expanded');
        syncLabels(expanded);
      });
    });

    card._toggleDetailsFromMenu = () => {
      const expanded = wrap.classList.toggle('is-expanded');
      syncLabels(expanded);
    };
    card._isDetailsExpanded = () => wrap.classList.contains('is-expanded');
  }

  function renderTodos() {
    const filterSource = document.getElementById('todoFilterSource').value;
    const filterStatus = document.getElementById('todoFilterStatus').value;
    const keyword = document.getElementById('todoSearchInput').value.trim().toLowerCase();

    const activeAll = state.todos.filter(t => t.status !== 'completed');
    const historyAll = state.todos.filter(t => t.status === 'completed');

    document.getElementById('todoActiveCount').textContent = activeAll.length;
    const histCountEl = document.getElementById('todoHistoryCount');
    if (histCountEl) histCountEl.textContent = historyAll.length;

    const matchSearch = (t) => {
      if (filterSource !== 'all' && t.sourceId !== filterSource) return false;
      if (!keyword) return true;
      const src = getSourceById(t.sourceId).name.toLowerCase();
      return (
        t.title.toLowerCase().includes(keyword) ||
        (t.content || '').toLowerCase().includes(keyword) ||
        (t.note || '').toLowerCase().includes(keyword) ||
        src.includes(keyword)
      );
    };

    const activeFiltered = activeAll.filter(t => matchSearch(t) && (filterStatus === 'all' || t.status === filterStatus));
    const activeContainer = document.getElementById('todoActiveList');
    activeContainer.innerHTML = '';

    if (activeFiltered.length === 0) {
      activeContainer.innerHTML = '<div class="empty-state">目前沒有符合條件的待辦事項。</div>';
    } else {
      activeFiltered.forEach(todo => {
        const src = getSourceById(todo.sourceId);
        const hasDetails = !!(todo.content || todo.note);
        const card = document.createElement('article');
        card.className = `todo-card${todo.status === 'today_done' ? ' today-done' : ''}`;
        card.style.borderLeftColor = src.color;

        const detailsHtml = hasDetails
          ? `
            <div class="mobile-card-details-wrap">
              <button type="button" class="mobile-details-toggle" data-toggle-details aria-expanded="false">
                <span class="details-label">更多詳情</span>
                <span class="details-caret">▾</span>
              </button>
              <div class="mobile-details-content">
                ${todo.content ? `<div class="card-body">${escapeHtml(todo.content)}</div>` : ''}
                ${todo.note ? `<div class="card-note">備註：${escapeHtml(todo.note)}</div>` : ''}
              </div>
            </div>
          `
          : '';

        card.innerHTML = `
          <div class="card-top">
            <div>
              <div class="card-meta">
                <span class="source-badge" style="background:${src.color};color:${getContrastColor(src.color)}">${escapeHtml(src.name)}</span>
                <span class="date-tag">建立日期：${escapeHtml(todo.date)}</span>
                ${todo.remindDate
                  ? (todo.remindDate > getTodayStr()
                    ? `<span class="event-badge snoozed">提醒日：${escapeHtml(todo.remindDate)}</span>`
                    : `<span class="date-tag">提醒日：${escapeHtml(todo.remindDate)}</span>`)
                  : ''}
              </div>
              <div class="card-title" style="margin-top:6px;">${escapeHtml(todo.title)}</div>
            </div>
            <div class="icon-actions">
            ${hasDetails ? '<button type="button" class="text-btn todo-details-inline-btn" data-toggle-details aria-expanded="false"><span class="details-label">更多詳情</span><span class="details-caret">▾</span></button>' : ''}
              <button type="button" class="text-btn" data-copy="${todo.id}">建立副本</button>
              <button type="button" class="text-btn" data-edit="${todo.id}">編輯</button>
              <button type="button" class="text-btn danger" data-del="${todo.id}">刪除</button>
            </div>
            <button type="button" class="card-more-btn" data-card-more title="更多操作" aria-label="更多操作">⋮</button>
          </div>
          ${detailsHtml}
          <div class="card-actions-bar">
            <div class="status-pills">
              <button type="button" class="status-btn ${todo.status === 'not_started' ? 'active-not-started' : ''}" data-status="not_started">未開始</button>
              <button type="button" class="status-btn ${todo.status === 'today_done' ? 'active-today-done' : ''}" data-status="today_done">今日進度已完成</button>
              <button type="button" class="status-btn complete-action" data-status="completed">✓ 標記已完成（移入歷史）</button>
            </div>
          </div>
        `;

        card.querySelectorAll('[data-status]').forEach(btn => {
          btn.addEventListener('click', () => {
            const nextStatus = btn.dataset.status;
            todo.status = nextStatus;
            if (nextStatus === 'today_done') {
              todo.todayDoneDate = getTodayStr();
              showToast(`「${todo.title}」今日不再於首頁顯示，明日自動恢復`);
            } else if (nextStatus === 'completed') {
              todo.completedAt = getTodayStr();
              todo.todayDoneDate = null;
              showToast(`「${todo.title}」已完成並移入歷史備查`);
            } else {
              todo.todayDoneDate = null;
            }
            saveState();
            renderTodos();
            renderBriefing();
          });
        });

        const deleteActiveTodo = () => {
          if (!confirm(`確定刪除「${todo.title}」？`)) return;
          state.todos = state.todos.filter(t => t.id !== todo.id);
          saveState();
          renderTodos();
          renderBriefing();
        };

        card.querySelector('[data-copy]').addEventListener('click', () => duplicateTodoItem(todo));
        card.querySelector('[data-edit]').addEventListener('click', () => openTodoEditModal(todo));
        card.querySelector('[data-del]').addEventListener('click', deleteActiveTodo);

        card.querySelector('[data-card-more]').addEventListener('click', () => {
          const actions = [];
          if (hasDetails && typeof card._toggleDetailsFromMenu === 'function') {
            const isExp = typeof card._isDetailsExpanded === 'function' && card._isDetailsExpanded();
            actions.push({
              title: isExp ? '▴ 收合詳情' : '▾ 查看詳情',
              desc: isExp ? '隱藏此待辦的具體內容與備註。' : '展開查看此待辦的具體內容與備註。',
              onClick: () => card._toggleDetailsFromMenu()
            });
          }
          actions.push(
            { title: '❐ 建立副本', desc: '建立一筆相同內容的新待辦至進行中清單。', onClick: () => duplicateTodoItem(todo) },
            { title: '✎ 編輯待辦', desc: '修改日期、任務來源、名稱、內容或備註。', onClick: () => openTodoEditModal(todo) },
            { title: '刪除待辦', desc: '移除此筆待辦事項。', danger: true, onClick: deleteActiveTodo }
          );
          openCardMoreModal(todo.title, actions);
        });

        bindCardDetailsToggle(card);
        activeContainer.appendChild(card);
      });
    }

    const historyFiltered = historyAll.filter(matchSearch);
    const historyContainer = document.getElementById('todoHistoryList');
    if (!historyContainer) return;
    historyContainer.innerHTML = '';

    if (historyFiltered.length === 0) {
      historyContainer.innerHTML = '<div class="empty-state">目前尚無已完成的歷史紀錄。</div>';
    } else {
      historyFiltered.forEach(todo => {
        const src = getSourceById(todo.sourceId);
        const hasDetails = !!(todo.content || todo.note);
        const card = document.createElement('article');
        card.className = 'todo-card history-card';
        card.style.borderLeftColor = src.color;

        const detailsHtml = hasDetails
          ? `
            <div class="mobile-card-details-wrap">
              <button type="button" class="mobile-details-toggle" data-toggle-details aria-expanded="false">
                <span class="details-label">更多詳情</span>
                <span class="details-caret">▾</span>
              </button>
              <div class="mobile-details-content">
                ${todo.content ? `<div class="card-body">${escapeHtml(todo.content)}</div>` : ''}
                ${todo.note ? `<div class="card-note">備註：${escapeHtml(todo.note)}</div>` : ''}
              </div>
            </div>
          `
          : '';

        card.innerHTML = `
          <div class="card-top">
            <div>
              <div class="card-meta">
                <span class="source-badge" style="background:${src.color};color:${getContrastColor(src.color)}">${escapeHtml(src.name)}</span>
                <span class="date-tag">建立：${escapeHtml(todo.date)}｜完成：${escapeHtml(todo.completedAt || '-')}</span>
              </div>
              <div class="card-title" style="margin-top:6px;">${escapeHtml(todo.title)}</div>
            </div>
            <div class="icon-actions">
              ${hasDetails ? '<button type="button" class="text-btn todo-details-inline-btn" data-toggle-details aria-expanded="false"><span class="details-label">更多詳情</span><span class="details-caret">▾</span></button>' : ''}
              <button type="button" class="text-btn" data-copy="${todo.id}">建立副本</button>
              <button type="button" class="text-btn" data-restore="${todo.id}">復原至待辦</button>
              <button type="button" class="text-btn danger" data-del="${todo.id}">永久刪除</button>
            </div>
            <button type="button" class="card-more-btn" data-card-more title="更多操作" aria-label="更多操作">⋮</button>
          </div>
          ${detailsHtml}
        `;

        const restoreHistoryTodo = () => {
          todo.status = 'not_started';
          todo.completedAt = null;
          todo.todayDoneDate = null;
          saveState();
          renderTodos();
          renderBriefing();
          showToast('已復原至進行中待辦');
        };

        const deleteHistoryTodo = () => {
          if (!confirm(`確定永久刪除歷史紀錄「${todo.title}」？`)) return;
          state.todos = state.todos.filter(t => t.id !== todo.id);
          saveState();
          renderTodos();
          renderBriefing();
        };

        card.querySelector('[data-copy]').addEventListener('click', () => duplicateTodoItem(todo));
        card.querySelector('[data-restore]').addEventListener('click', restoreHistoryTodo);
        card.querySelector('[data-del]').addEventListener('click', deleteHistoryTodo);

        card.querySelector('[data-card-more]').addEventListener('click', () => {
          const actions = [];
          if (hasDetails && typeof card._toggleDetailsFromMenu === 'function') {
            const isExp = typeof card._isDetailsExpanded === 'function' && card._isDetailsExpanded();
            actions.push({
              title: isExp ? '▴ 收合詳情' : '▾ 查看詳情',
              desc: isExp ? '隱藏此待辦的具體內容與備註。' : '展開查看此待辦的具體內容與備註。',
              onClick: () => card._toggleDetailsFromMenu()
            });
          }
          actions.push(
            { title: '❐ 建立副本', desc: '建立一筆相同內容的新待辦至進行中清單。', onClick: () => duplicateTodoItem(todo) },
            { title: '↺ 復原至待辦', desc: '將此歷史紀錄移回進行中待辦清單。', onClick: restoreHistoryTodo },
            { title: '永久刪除', desc: '徹底刪除此筆歷史紀錄。', danger: true, onClick: deleteHistoryTodo }
          );
          openCardMoreModal(todo.title, actions);
        });

        bindCardDetailsToggle(card);
        historyContainer.appendChild(card);
      });
    }
  }

  function openTodoEditModal(todo) {
    document.getElementById('editTodoId').value = todo.id;
    document.getElementById('editTodoDate').value = todo.date;
    setSourcePickerValue('editTodoSource', todo.sourceId);
    document.getElementById('editTodoTitle').value = todo.title;
    document.getElementById('editTodoContent').value = todo.content || '';
    document.getElementById('editTodoNote').value = todo.note || '';

    const useEditRemind = document.getElementById('editTodoUseRemindDate');
    const editRemindEl = document.getElementById('editTodoRemindDate');
    if (useEditRemind && editRemindEl) {
      const hasRemind = !!(todo.remindDate && todo.remindDate.trim());
      useEditRemind.checked = hasRemind;
      editRemindEl.classList.toggle('hidden', !hasRemind);
      editRemindEl.value = hasRemind ? todo.remindDate : '';
    }

    openModal('todoEditModal');
  }
// ==================== 第三部分：活動提醒平台 ====================
  function initEvents() {
    const today = getTodayStr();
    const eventDateEl = document.getElementById('eventDate');
    const eventEndDateEl = document.getElementById('eventEndDate');
    const eventRemindEl = document.getElementById('eventRemindDate');
    let isAddRemindManuallySet = false;

    if (eventDateEl) eventDateEl.value = today;
    if (eventEndDateEl) {
      eventEndDateEl.value = today;
      eventEndDateEl.min = today;
    }
    if (eventRemindEl) {
      eventRemindEl.value = addDays(today, -7);
      eventRemindEl.addEventListener('change', () => {
        isAddRemindManuallySet = true;
      });
    }

    if (eventDateEl) {
      eventDateEl.addEventListener('change', () => {
        const start = eventDateEl.value;
        if (eventEndDateEl) {
          eventEndDateEl.min = start || '';
          if (!eventEndDateEl.value || (start && eventEndDateEl.value < start)) {
            eventEndDateEl.value = start;
          }
        }
        if (eventRemindEl && start && !isAddRemindManuallySet) {
          eventRemindEl.value = addDays(start, -7);
        }
      });
    }

    const editDateEl = document.getElementById('editEventDate');
    const editEndDateEl = document.getElementById('editEventEndDate');
    if (editDateEl && editEndDateEl) {
      editDateEl.addEventListener('change', () => {
        const start = editDateEl.value;
        editEndDateEl.min = start || '';
        if (!editEndDateEl.value || (start && editEndDateEl.value < start)) {
          editEndDateEl.value = start;
        }
      });
    }

    on('addEventBtn', 'click', () => {
      const nameEl = document.getElementById('eventName');
      const dateEl = document.getElementById('eventDate');
      const endDateEl = document.getElementById('eventEndDate');
      const remindEl = document.getElementById('eventRemindDate');

      const name = nameEl.value.trim();
      if (!name) {
        nameEl.focus();
        return showToast('請輸入活動名稱');
      }
      if (!dateEl.value) return showToast('請選擇開始日期');

      const endDate = (endDateEl && endDateEl.value) ? endDateEl.value : dateEl.value;
      if (endDate < dateEl.value) {
        if (endDateEl) endDateEl.focus();
        return showToast('結束日期不可早於開始日期');
      }

      const remindDate = (remindEl && remindEl.value) ? remindEl.value : addDays(dateEl.value, -7);

      state.events.push({
        createdAt: getTodayStr(),
        id: uid('evt'),
        name,
        sourceId: document.getElementById('eventSource').value || (state.sources[0] ? state.sources[0].id : ''),
        date: dateEl.value,
        endDate,
        remindDate,
        time: document.getElementById('eventTime').value.trim(),
        location: document.getElementById('eventLocation').value.trim(),
        note: document.getElementById('eventNote').value.trim(),
        archived: false,
        archivedAt: null,
        snoozeUntil: null
      });

      nameEl.value = '';
      document.getElementById('eventTime').value = '';
      document.getElementById('eventLocation').value = '';
      document.getElementById('eventNote').value = '';
      isAddRemindManuallySet = false;
      if (remindEl) remindEl.value = addDays(dateEl.value, -7);

      saveState();
      renderEvents();
      renderBriefing();
      closeModal('addEventModal');
      showToast(endDate < getTodayStr() ? '活動日期已過，已自動收錄於歷史備查' : '已加入活動提醒');
    });

    document.querySelectorAll('[data-event-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-event-view]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentEventView = btn.dataset.eventView;
        document.getElementById('eventUpcomingList').classList.toggle('hidden', currentEventView !== 'upcoming');
        document.getElementById('eventHistoryList').classList.toggle('hidden', currentEventView !== 'history');
      });
    });

    on('eventSearchInput', 'input', renderEvents);
    on('eventFilterSource', 'input', renderEvents);

    on('saveEventEditBtn', 'click', () => {
      const id = document.getElementById('editEventId').value;
      const evt = state.events.find(e => e.id === id);
      if (!evt) return;
      const name = document.getElementById('editEventName').value.trim();
      if (!name) return showToast('活動名稱不可為空');

      const startDate = document.getElementById('editEventDate').value;
      if (!startDate) return showToast('請選擇開始日期');
      const endInput = document.getElementById('editEventEndDate');
      const endDate = (endInput && endInput.value) ? endInput.value : startDate;
      if (endDate < startDate) {
        if (endInput) endInput.focus();
        return showToast('結束日期不可早於開始日期');
      }

      evt.name = name;
      evt.sourceId = document.getElementById('editEventSource').value || evt.sourceId;
      evt.date = startDate;
      evt.endDate = endDate;
      evt.remindDate = document.getElementById('editEventRemindDate').value || startDate;
      evt.time = document.getElementById('editEventTime').value.trim();
      evt.location = document.getElementById('editEventLocation').value.trim();
      evt.note = document.getElementById('editEventNote').value.trim();

      if (evt.snoozeUntil && evt.snoozeUntil > endDate) {
        evt.snoozeUntil = null;
      }

      saveState();
      renderEvents();
      renderBriefing();
      closeModal('eventEditModal');
      showToast('已更新活動資訊');
    });

    on('calPrevBtn', 'click', () => {
      calMonth -= 1;
      if (calMonth < 0) {
        calMonth = 11;
        calYear -= 1;
      }
      renderEventCalendar();
    });

    on('calNextBtn', 'click', () => {
      calMonth += 1;
      if (calMonth > 11) {
        calMonth = 0;
        calYear += 1;
      }
      renderEventCalendar();
    });

    on('calTodayBtn', 'click', () => {
      const now = new Date();
      calYear = now.getFullYear();
      calMonth = now.getMonth();
      calSelectedDate = getTodayStr();
      renderEventCalendar();
    });

    on('openEventSourceModalBtn', 'click', () => {
      renderSourceManager();
      openModal('sourceModal');
    });

    on('openAddEventModalBtn', 'click', () => {
      const targetDate = calSelectedDate || getTodayStr();
      const dateEl = document.getElementById('eventDate');
      const endDateEl = document.getElementById('eventEndDate');
      const remindEl = document.getElementById('eventRemindDate');
      isAddRemindManuallySet = false;
      if (dateEl) dateEl.value = targetDate;
      if (endDateEl) {
        endDateEl.min = targetDate;
        endDateEl.value = targetDate;
      }
      if (remindEl) remindEl.value = addDays(targetDate, -7);
      openModal('addEventModal');
      setTimeout(() => {
        const nameEl = document.getElementById('eventName');
        if (nameEl) nameEl.focus();
      }, 60);
    });
  }

  function renderEvents() {
    const today = getTodayStr();
    const filterSourceEl = document.getElementById('eventFilterSource');
    const filterSource = filterSourceEl ? filterSourceEl.value : 'all';
    const keyword = document.getElementById('eventSearchInput').value.trim().toLowerCase();

    const upcomingAll = state.events
      .filter(e => !e.archived && getEventEndDate(e) >= today)
      .sort((a, b) => a.date.localeCompare(b.date));

    const historyAll = state.events
      .filter(e => e.archived || getEventEndDate(e) < today)
      .sort((a, b) => getEventEndDate(b).localeCompare(getEventEndDate(a)));

    document.getElementById('eventUpcomingCount').textContent = upcomingAll.length;
    const evtHistCountEl = document.getElementById('eventHistoryCount');
    if (evtHistCountEl) evtHistCountEl.textContent = historyAll.length;

    const hasActiveReminder = upcomingAll.some(
      e => e.dismissedDate !== today && (!e.snoozeUntil || today >= e.snoozeUntil) && today >= e.remindDate && today <= getEventEndDate(e)
    );
    document.getElementById('eventAlertBadge').classList.toggle('hidden', !hasActiveReminder);

    const matchSearch = (e) => {
      if (filterSource !== 'all' && e.sourceId !== filterSource) return false;
      if (!keyword) return true;
      const srcName = getSourceById(e.sourceId).name.toLowerCase();
      return (
        e.name.toLowerCase().includes(keyword) ||
        (e.location || '').toLowerCase().includes(keyword) ||
        (e.note || '').toLowerCase().includes(keyword) ||
        srcName.includes(keyword)
      );
    };

    const renderList = (items, containerId, isPast) => {
      const container = document.getElementById(containerId);
      if (!container) return;
      container.innerHTML = '';
      const filtered = items.filter(matchSearch);

      if (filtered.length === 0) {
        container.innerHTML = `<div class="empty-state">${isPast ? '尚無歷史活動紀錄。' : '目前沒有即將到來的活動。'}</div>`;
        return;
      }

      filtered.forEach(evt => {
        const src = getSourceById(evt.sourceId);
        const endDate = getEventEndDate(evt);
        const totalDays = diffDays(evt.date, endDate) + 1;
        const isOngoing = !isPast && today >= evt.date && today <= endDate;
        const daysLeft = diffDays(today, evt.date);
        const isSnoozed = !isPast && (evt.dismissedDate === today || (evt.snoozeUntil && today < evt.snoozeUntil));
        const isReminding = !isPast && !isSnoozed && today >= evt.remindDate;
        const canUnarchive = isPast && evt.archived && endDate >= today;

        let badgeHtml = '';
        if (isPast) {
          badgeHtml = evt.archived
            ? `<span class="event-badge past">已處理歸檔${evt.archivedAt ? `（${escapeHtml(evt.archivedAt)}）` : ''}</span>`
            : '<span class="event-badge past">已結束</span>';
        } else if (isOngoing) {
          if (totalDays > 1) {
            const curDay = diffDays(evt.date, today) + 1;
            badgeHtml = `<span class="event-badge alert">進行中｜第 ${curDay}/${totalDays} 天</span>`;
          } else {
            badgeHtml = '<span class="event-badge alert">就是今天</span>';
          }
        } else if (isSnoozed) {
          badgeHtml = evt.dismissedDate === today
            ? '<span class="event-badge snoozed">今日已隱藏（明日恢復）</span>'
            : `<span class="event-badge snoozed">首頁暫停至 ${escapeHtml(evt.snoozeUntil)}</span>`;
        } else if (isReminding) {
          badgeHtml = `<span class="event-badge alert">提醒中｜倒數 ${daysLeft} 天</span>`;
        } else {
          badgeHtml = `<span class="event-badge normal">距離還有 ${daysLeft} 天</span>`;
        }

        const dateRangeText = totalDays > 1
          ? `${formatEventDateRange(evt)}（共 ${totalDays} 天）`
          : evt.date;

        const card = document.createElement('article');
        card.className = `event-card${isReminding ? ' reminding' : ''}`;
        card.style.borderLeftColor = src.color;
        card.innerHTML = `
          <div class="card-top">
            <div>
              <div class="card-meta">
                <span class="source-badge" style="background:${src.color};color:${getContrastColor(src.color)}">${escapeHtml(src.name)}</span>
                ${badgeHtml}
                ${evt.remindDate ? `<span class="date-tag event-remind-meta">提醒日：${escapeHtml(evt.remindDate)}</span>` : ''}
                <span class="date-tag mobile-only-event-date">活動日：${escapeHtml(dateRangeText)}</span>
              </div>
              <div class="card-title" style="margin-top:6px;">${escapeHtml(evt.name)}</div>
            </div>
            <div class="icon-actions">
              ${isSnoozed ? `<button type="button" class="text-btn" data-unsnooze="${evt.id}">恢復首頁提醒</button>` : ''}
              <button type="button" class="text-btn" data-copy="${evt.id}">建立副本</button>
              ${!isPast ? `<button type="button" class="text-btn" data-archive="${evt.id}">標記已處理</button>` : ''}
              ${canUnarchive ? `<button type="button" class="text-btn" data-unarchive="${evt.id}">復原</button>` : ''}
              <button type="button" class="text-btn" data-edit="${evt.id}">編輯</button>
              <button type="button" class="text-btn danger" data-del="${evt.id}">刪除</button>
            </div>
            <button type="button" class="card-more-btn" data-card-more title="更多操作" aria-label="更多操作">⋮</button>
          </div>
          <div class="mobile-card-details-wrap">
            <button type="button" class="mobile-details-toggle" data-toggle-details aria-expanded="false">
              <span class="details-label">更多詳情</span>
              <span class="details-caret">▾</span>
            </button>
            <div class="mobile-details-content">
              <div class="event-details-grid">
                <div class="event-detail-item mobile-hide-detail"><strong>活動日期：</strong>${escapeHtml(dateRangeText)}</div>
                <div class="event-detail-item mobile-only-detail"><strong>提醒日期：</strong>${escapeHtml(evt.remindDate)}</div>
                <div class="event-detail-item"><strong>活動時間：</strong>${escapeHtml(evt.time || '未填寫')}</div>
                <div class="event-detail-item"><strong>活動地點：</strong>${escapeHtml(evt.location || '未填寫')}</div>
              </div>
              ${evt.note ? `<div class="card-note">備註：${escapeHtml(evt.note)}</div>` : ''}
            </div>
          </div>
        `;

        const unsnoozeEvent = () => {
          evt.snoozeUntil = null;
          evt.dismissedDate = null;
          saveState();
          renderEvents();
          renderBriefing();
          showToast(`已恢復「${evt.name}」於 Today's Briefing 顯示`);
        };

        const archiveEvent = () => {
          evt.archived = true;
          evt.archivedAt = getTodayStr();
          evt.snoozeUntil = null;
          saveState();
          renderEvents();
          renderBriefing();
          showToast(`「${evt.name}」已納入歷史備查`);
        };

        const unarchiveEvent = () => {
          evt.archived = false;
          evt.archivedAt = null;
          evt.dismissedDate = null;
          evt.snoozeUntil = null;
          saveState();
          renderEvents();
          renderBriefing();
          showToast(`已復原活動「${evt.name}」`);
        };

        const deleteEvent = () => {
          if (!confirm(`確定刪除活動「${evt.name}」？`)) return;
          state.events = state.events.filter(e => e.id !== evt.id);
          saveState();
          renderEvents();
          renderBriefing();
        };

        const unsnoozeBtn = card.querySelector('[data-unsnooze]');
        if (unsnoozeBtn) unsnoozeBtn.addEventListener('click', unsnoozeEvent);

        card.querySelector('[data-copy]').addEventListener('click', () => duplicateEventItem(evt));

        const archiveBtn = card.querySelector('[data-archive]');
        if (archiveBtn) archiveBtn.addEventListener('click', archiveEvent);

        const unarchiveBtn = card.querySelector('[data-unarchive]');
        if (unarchiveBtn) unarchiveBtn.addEventListener('click', unarchiveEvent);

        card.querySelector('[data-edit]').addEventListener('click', () => openEventEditModal(evt));
        card.querySelector('[data-del]').addEventListener('click', deleteEvent);

        card.querySelector('[data-card-more]').addEventListener('click', () => {
          const actions = [];
          if (typeof card._toggleDetailsFromMenu === 'function') {
            const isExp = typeof card._isDetailsExpanded === 'function' && card._isDetailsExpanded();
            actions.push({
              title: isExp ? '▴ 收合詳情' : '▾ 查看詳情',
              desc: isExp ? '隱藏此活動的日期、時間、地點與備註。' : '展開查看此活動的日期、時間、地點與備註。',
              onClick: () => card._toggleDetailsFromMenu()
            });
          }
          if (isSnoozed) {
            actions.push({ title: '🔔 恢復首頁提醒', desc: '立即於 Today\'s Briefing 重新顯示此活動。', onClick: unsnoozeEvent });
          }
          actions.push({ title: '❐ 建立副本', desc: '建立一筆相同內容的新活動副本並設定日期。', onClick: () => duplicateEventItem(evt) });
          if (!isPast) {
            actions.push({ title: '✓ 標記已處理', desc: '從即將到來移除，並歸檔至歷史備查。', onClick: archiveEvent });
          }
          if (canUnarchive) {
            actions.push({ title: '↺ 復原活動', desc: '將此活動移回即將到來清單。', onClick: unarchiveEvent });
          }
          actions.push({ title: '✎ 編輯活動', desc: '修改名稱、日期、時間、地點或備註。', onClick: () => openEventEditModal(evt) });
          actions.push({ title: '刪除活動', desc: '永久刪除此筆活動紀錄。', danger: true, onClick: deleteEvent });
          openCardMoreModal(evt.name, actions);
        });

        bindCardDetailsToggle(card);
        container.appendChild(card);
      });
    };

    renderList(upcomingAll, 'eventUpcomingList', false);
    renderList(historyAll, 'eventHistoryList', true);
    renderEventCalendar();
  }

  function renderEventCalendar() {
    const grid = document.getElementById('calGrid');
    const monthLabel = document.getElementById('calMonthLabel');
    if (!grid || !monthLabel) return;

    const today = getTodayStr();
    monthLabel.textContent = `${calYear} 年 ${calMonth + 1} 月`;

    const eventMap = {};
    state.events.forEach(evt => {
      const endDate = getEventEndDate(evt);
      const isUpcoming = !evt.archived && endDate >= today;
      const totalDays = Math.min(365, Math.max(0, diffDays(evt.date, endDate)));
      for (let i = 0; i <= totalDays; i++) {
        const dStr = addDays(evt.date, i);
        if (!eventMap[dStr]) eventMap[dStr] = { upcoming: 0, past: 0 };
        if (isUpcoming) {
          eventMap[dStr].upcoming += 1;
        } else {
          eventMap[dStr].past += 1;
        }
      }
    });

    const firstDayWeekday = new Date(calYear, calMonth, 1).getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();

    grid.innerHTML = '';

    for (let i = 0; i < firstDayWeekday; i++) {
      const emptyCell = document.createElement('div');
      emptyCell.className = 'cal-day is-empty';
      grid.appendChild(emptyCell);
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const info = eventMap[dateStr];

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-day';
      if (dateStr === today) btn.classList.add('is-today');
      if (dateStr === calSelectedDate) btn.classList.add('is-selected');

      let dotHtml = '';
      if (info) {
        if (info.upcoming > 0) {
          btn.classList.add('has-upcoming');
          dotHtml = '<span class="cal-dot upcoming"></span>';
        } else if (info.past > 0) {
          btn.classList.add('has-past-only');
          dotHtml = '<span class="cal-dot past"></span>';
        }
      }

      btn.innerHTML = `<span>${d}</span>${dotHtml}`;
      btn.addEventListener('click', () => {
        calSelectedDate = dateStr;
        renderEventCalendar();
      });
      grid.appendChild(btn);
    }

    renderCalendarDetail();
  }

  function renderCalendarDetail() {
    const dateLabel = document.getElementById('calSelectedDateLabel');
    const detailList = document.getElementById('calDetailList');
    if (!dateLabel || !detailList) return;

    const today = getTodayStr();
    const [y, m, d] = calSelectedDate.split('-').map(Number);
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    const wd = weekdays[new Date(y, m - 1, d).getDay()];
    dateLabel.textContent = `${calSelectedDate}（週${wd}）`;

    const dayEvents = state.events.filter(
      e => calSelectedDate >= e.date && calSelectedDate <= getEventEndDate(e)
    );
    detailList.innerHTML = '';

    if (dayEvents.length === 0) {
      detailList.innerHTML = '<div class="empty-state" style="padding:24px 12px;">這一天目前沒有排定活動。</div>';
      return;
    }

    dayEvents.forEach(evt => {
      const src = getSourceById(evt.sourceId);
      const endDate = getEventEndDate(evt);
      const totalDays = diffDays(evt.date, endDate) + 1;
      const isPast = evt.archived || endDate < today;
      const item = document.createElement('div');
      item.className = `cal-detail-item${isPast ? ' is-past' : ''}`;
      item.style.borderLeftColor = src.color;

      const dayProgress = totalDays > 1
        ? `（第 ${diffDays(evt.date, calSelectedDate) + 1}/${totalDays} 天）`
        : '';

      const metaParts = [
        totalDays > 1 ? `期間：${formatEventDateRange(evt)}${dayProgress}` : '',
        evt.time ? `時間：${evt.time}` : '時間：未填寫',
        evt.location ? `地點：${evt.location}` : '地點：未填寫'
      ].filter(Boolean);

      item.innerHTML = `
        <div class="cal-detail-top">
          <div class="cal-detail-title-wrap">
            <span class="source-badge" style="background:${src.color};color:${getContrastColor(src.color)}">${escapeHtml(src.name)}</span>
            <span class="cal-detail-title">${escapeHtml(evt.name)}</span>
          </div>
          <button type="button" class="text-btn" data-cal-edit>編輯</button>
        </div>
        <div class="cal-detail-meta">${escapeHtml(metaParts.join('｜'))}</div>
        <div class="cal-detail-meta">提醒日：${escapeHtml(evt.remindDate)}${evt.archived ? '（已歸檔）' : ''}</div>
        ${evt.note ? `<div class="cal-detail-note">備註：${escapeHtml(evt.note)}</div>` : ''}
      `;

      item.querySelector('[data-cal-edit]').addEventListener('click', () => openEventEditModal(evt));
      detailList.appendChild(item);
    });
  }

  function openEventEditModal(evt) {
    const endDate = getEventEndDate(evt);
    document.getElementById('editEventId').value = evt.id;
    document.getElementById('editEventName').value = evt.name;
    setSourcePickerValue('editEventSource', evt.sourceId);
    document.getElementById('editEventDate').value = evt.date;
    const editEndEl = document.getElementById('editEventEndDate');
    if (editEndEl) {
      editEndEl.min = evt.date;
      editEndEl.value = endDate;
    }
    document.getElementById('editEventRemindDate').value = evt.remindDate;
    document.getElementById('editEventTime').value = evt.time || '';
    document.getElementById('editEventLocation').value = evt.location || '';
    document.getElementById('editEventNote').value = evt.note || '';
    openModal('eventEditModal');
  }

  // ==================== 第四部分：線上筆記本 ====================
  const ALLOWED_NOTE_TAGS = new Set(['b', 'strong', 'u', 'i', 'em', 'br', 'div', 'p', 'ul', 'ol', 'li', 'blockquote']);

  function isRichHtml(str = '') {
    return /<(b|strong|u|i|em|br|div|p|ul|ol|li|blockquote|input)\b/i.test(str);
  }

  function sanitizeNoteHtml(rawHtml = '') {
    const temp = document.createElement('div');
    temp.innerHTML = rawHtml;

    function cleanNode(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return document.createTextNode(node.nodeValue || '');
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        return document.createDocumentFragment();
      }
      const tag = node.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'iframe') {
        return document.createDocumentFragment();
      }

      if (
        node.classList.contains('note-check-item') ||
        (tag === 'div' && node.querySelector(':scope > input[type="checkbox"]'))
      ) {
        const cb = node.querySelector('input[type="checkbox"]');
        const isChecked = !!(
          (cb && (cb.hasAttribute('checked') || cb.checked)) ||
          node.classList.contains('is-checked')
        );
        const row = document.createElement('div');
        row.className = `note-check-item${isChecked ? ' is-checked' : ''}`;
        const newCb = document.createElement('input');
        newCb.type = 'checkbox';
        newCb.className = 'note-checkbox';
        newCb.setAttribute('contenteditable', 'false');
        if (isChecked) newCb.setAttribute('checked', '');
        const textSpan = document.createElement('span');
        textSpan.className = 'note-check-text';
        Array.from(node.childNodes).forEach(child => {
          if (child.nodeType === Node.ELEMENT_NODE) {
            if (child.tagName.toLowerCase() === 'input') return;
            if (child.classList.contains('note-check-text')) {
              Array.from(child.childNodes).forEach(grand => textSpan.appendChild(cleanNode(grand)));
              return;
            }
          }
          textSpan.appendChild(cleanNode(child));
        });
        row.appendChild(newCb);
        row.appendChild(textSpan);
        return row;
      }

      if (ALLOWED_NOTE_TAGS.has(tag)) {
        const el = document.createElement(tag);
        Array.from(node.childNodes).forEach(child => el.appendChild(cleanNode(child)));
        return el;
      }

      const styleStr = (node.getAttribute('style') || '').toLowerCase();
      let outer = null;
      let inner = null;
      if (/font-weight\s*:\s*(bold|[6-9]00)/.test(styleStr)) {
        outer = document.createElement('b');
        inner = outer;
      }
      if (/text-decoration[^;]*underline/.test(styleStr)) {
        const u = document.createElement('u');
        if (inner) {
          inner.appendChild(u);
          inner = u;
        } else {
          outer = u;
          inner = u;
        }
      }

      const frag = document.createDocumentFragment();
      const target = inner || frag;
      Array.from(node.childNodes).forEach(child => target.appendChild(cleanNode(child)));
      if (outer) frag.appendChild(outer);
      return frag;
    }

    const out = document.createElement('div');
    Array.from(temp.childNodes).forEach(child => out.appendChild(cleanNode(child)));
    return out.innerHTML;
  }

  function formatNoteContentForHtml(raw = '') {
    if (!raw) return '';
    if (isRichHtml(raw)) return sanitizeNoteHtml(raw);
    return escapeHtml(raw).replace(/\r?\n/g, '<br>');
  }

  function noteHtmlToPlainText(raw = '') {
    if (!raw) return '';
    if (!isRichHtml(raw)) return raw.trim();

    const box = document.createElement('div');
    box.innerHTML = sanitizeNoteHtml(raw);

    function walk(node, depth = 0) {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName.toLowerCase();
      if (tag === 'br') return '\n';

      if (node.classList && node.classList.contains('note-check-item')) {
        const cb = node.querySelector('input[type="checkbox"]');
        const checked = !!(node.classList.contains('is-checked') || (cb && cb.hasAttribute('checked')));
        const textEl = node.querySelector('.note-check-text');
        const innerText = textEl ? walk(textEl, depth).trim() : '';
        return `${checked ? '☑' : '☐'} ${innerText}\n`;
      }

      if (tag === 'ul' || tag === 'ol') {
        let idx = 0;
        const lines = [];
        Array.from(node.childNodes).forEach(child => {
          if (child.nodeType === Node.ELEMENT_NODE && child.tagName.toLowerCase() === 'li') {
            idx += 1;
            const prefix = tag === 'ol' ? `${idx}. ` : '• ';
            const indent = '  '.repeat(depth);
            const inner = walk(child, depth + 1).trim();
            lines.push(`${indent}${prefix}${inner}`);
          } else {
            const text = walk(child, depth).trim();
            if (text) lines.push(text);
          }
        });
        return `${lines.join('\n')}\n`;
      }

      let out = '';
      Array.from(node.childNodes).forEach(child => {
        out += walk(child, depth);
      });

      if (tag === 'blockquote') {
        return out.split('\n').map(line => (line ? `  ${line}` : '')).join('\n') + (out.endsWith('\n') ? '' : '\n');
      }
      if (tag === 'div' || tag === 'p' || tag === 'li') {
        return out.endsWith('\n') ? out : `${out}\n`;
      }
      return out;
    }

    return walk(box).replace(/\n{3,}/g, '\n\n').trim();
  }

  function updateNoteToolbarState() {
    const toolbar = document.getElementById('noteEditorToolbar');
    if (!toolbar) return;
    ['bold', 'underline', 'insertOrderedList', 'insertUnorderedList'].forEach(cmd => {
      const btn = toolbar.querySelector(`[data-note-cmd="${cmd}"]`);
      if (!btn) return;
      let active = false;
      try {
        active = document.queryCommandState(cmd);
      } catch {}
      btn.classList.toggle('is-active', !!active);
    });

    const checkBtn = toolbar.querySelector('[data-note-checklist]');
    if (checkBtn) {
      const sel = window.getSelection();
      let inCheck = false;
      if (sel && sel.rangeCount > 0) {
        const node = sel.anchorNode;
        const el = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
        inCheck = !!(el && el.closest && el.closest('.note-check-item'));
      }
      checkBtn.classList.toggle('is-active', inCheck);
    }
  }

  function updateNoteModalRibbon() {
    const card = document.getElementById('noteModalCard');
    const sourceInput = document.getElementById('noteSource');
    if (!card || !sourceInput) return;
    const src = getSourceById(sourceInput.value);
    card.style.setProperty('--note-accent', src.color);
  }

  function openNoteModal(note = null) {
    const isEdit = !!note;
    document.getElementById('editNoteId').value = isEdit ? note.id : '';
    document.getElementById('noteModalHeading').textContent = isEdit ? 'NOTEBOOK ENTRY｜編輯筆記' : 'NEW ENTRY｜新增筆記';
    document.getElementById('noteDate').value = isEdit ? note.date : getTodayStr();
    setSourcePickerValue('noteSource', isEdit ? note.sourceId : (state.sources[0] ? state.sources[0].id : ''));
    document.getElementById('noteTitle').value = isEdit ? note.title : '';

    const editorEl = document.getElementById('noteContent');
    if (editorEl) {
      editorEl.innerHTML = isEdit ? formatNoteContentForHtml(note.content) : '';
    }

    document.getElementById('deleteNoteBtn').classList.toggle('hidden', !isEdit);
    document.getElementById('duplicateNoteBtn').classList.toggle('hidden', !isEdit);
    const toFsBtn = document.getElementById('noteModalToFsBtn');
    if (toFsBtn) toFsBtn.classList.toggle('hidden', !isEdit);

    updateNoteModalRibbon();
    updateNoteToolbarState();
    openModal('noteModal');
    setTimeout(() => {
      const titleEl = document.getElementById('noteTitle');
      if (titleEl && !isEdit) titleEl.focus();
    }, 60);
  }

  function duplicateNoteItem(note) {
    if (!note) return;
    const newNote = {
      id: uid('note'),
      title: `${note.title}（副本）`,
      date: getTodayStr(),
      sourceId: note.sourceId,
      content: note.content || '',
      updatedAt: getTodayStr()
    };
    state.notes.unshift(newNote);
    saveState();
    renderNotes();
    closeModal('noteModal');
    showToast(`已建立筆記副本「${newNote.title}」`);
  }

  function getSortedNotes() {
    return (state.notes || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  function getFilteredNotes() {
    const filterSourceEl = document.getElementById('noteFilterSource');
    const filterDateEl = document.getElementById('noteFilterDate');
    const searchEl = document.getElementById('noteSearchInput');
    const filterSource = filterSourceEl ? filterSourceEl.value : 'all';
    const filterDate = filterDateEl ? filterDateEl.value : '';
    const keyword = searchEl ? searchEl.value.trim().toLowerCase() : '';

    return getSortedNotes().filter(note => {
      if (filterSource !== 'all' && note.sourceId !== filterSource) return false;
      if (filterDate && note.date !== filterDate) return false;
      if (!keyword) return true;
      const srcName = getSourceById(note.sourceId).name.toLowerCase();
      const plainContent = noteHtmlToPlainText(note.content).toLowerCase();
      return (
        (note.title || '').toLowerCase().includes(keyword) ||
        plainContent.includes(keyword) ||
        srcName.includes(keyword)
      );
    });
  }

  function openNoteFullscreen(noteId = null) {
    const allSorted = getSortedNotes();
    if (allSorted.length === 0) {
      return showToast('目前沒有可檢視的筆記');
    }

    let targetId = noteId;
    if (!targetId || !allSorted.some(n => n.id === targetId)) {
      const filtered = getFilteredNotes();
      targetId = (filtered[0] || allSorted[0]).id;
    }

    noteFsActiveId = targetId;
    isNoteFsOpen = true;
    const overlay = document.getElementById('noteFullscreenOverlay');
    if (overlay) overlay.classList.remove('hidden');
    document.body.classList.add('is-overview-open');
    renderNoteFullscreen();
  }

  function closeNoteFullscreen() {
    isNoteFsOpen = false;
    const overlay = document.getElementById('noteFullscreenOverlay');
    if (overlay) overlay.classList.add('hidden');
    if (!isOverviewOpen && !isGradebookOpen) {
      document.body.classList.remove('is-overview-open');
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function renderNoteFullscreen() {
    const allSorted = getSortedNotes();
    if (allSorted.length === 0) {
      closeNoteFullscreen();
      return;
    }

    let note = allSorted.find(n => n.id === noteFsActiveId);
    if (!note) {
      note = allSorted[0];
      noteFsActiveId = note.id;
    }

    const selectEl = document.getElementById('noteFsSelect');
    if (selectEl) {
      selectEl.innerHTML = allSorted
        .map(n => `<option value="${n.id}"${n.id === note.id ? ' selected' : ''}>${escapeHtml(n.date)}｜${escapeHtml(n.title || '未命名筆記')}</option>`)
        .join('');
    }

    const src = getSourceById(note.sourceId);
    const ribbonEl = document.getElementById('noteFsRibbon');
    const badgeEl = document.getElementById('noteFsSourceBadge');
    const dateEl = document.getElementById('noteFsDate');
    const titleEl = document.getElementById('noteFsTitle');
    const contentEl = document.getElementById('noteFsContent');

    if (ribbonEl) ribbonEl.style.backgroundColor = src.color;
    if (badgeEl) {
      badgeEl.textContent = src.name;
      badgeEl.style.backgroundColor = src.color;
      badgeEl.style.color = getContrastColor(src.color);
    }
    if (dateEl) dateEl.textContent = note.date || '';
    if (titleEl) titleEl.textContent = note.title || '未命名筆記';
    if (contentEl) {
      const plainCheck = noteHtmlToPlainText(note.content);
      contentEl.style.setProperty('--note-fs-size', `${noteFsFontSize}px`);
      contentEl.classList.toggle('is-empty', !plainCheck);
      if (plainCheck) {
        contentEl.innerHTML = formatNoteContentForHtml(note.content);
      } else {
        contentEl.textContent = '（尚無內文，可點擊上方「✎ 編輯」補寫內容）';
      }
    }
  }

  function initNotes() {
    const editorEl = document.getElementById('noteContent');
    const toolbarEl = document.getElementById('noteEditorToolbar');

    const createNoteCheckItem = (innerHtml = '', isChecked = false) => {
      const row = document.createElement('div');
      row.className = `note-check-item${isChecked ? ' is-checked' : ''}`;
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'note-checkbox';
      cb.setAttribute('contenteditable', 'false');
      if (isChecked) {
        cb.checked = true;
        cb.setAttribute('checked', '');
      }
      const textSpan = document.createElement('span');
      textSpan.className = 'note-check-text';
      textSpan.innerHTML = (innerHtml && innerHtml.trim() !== '') ? innerHtml : '<br>';
      row.appendChild(cb);
      row.appendChild(textSpan);
      return row;
    };

    const placeCaretInElement = (el, atEnd = true) => {
      const sel = window.getSelection();
      if (!sel || !el) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(!atEnd);
      sel.removeAllRanges();
      sel.addRange(range);
    };

    const toggleNoteChecklist = () => {
      if (!editorEl) return;
      if (document.activeElement !== editorEl) editorEl.focus();
      const sel = window.getSelection();
      const anchorNode = sel && sel.rangeCount > 0 ? sel.anchorNode : null;

      if (!anchorNode || !editorEl.contains(anchorNode)) {
        const newRow = createNoteCheckItem('', false);
        editorEl.appendChild(newRow);
        placeCaretInElement(newRow.querySelector('.note-check-text'), false);
        updateNoteToolbarState();
        return;
      }

      const anchorEl = anchorNode.nodeType === Node.ELEMENT_NODE ? anchorNode : anchorNode.parentElement;
      const existingRow = anchorEl && anchorEl.closest('.note-check-item');
      if (existingRow && editorEl.contains(existingRow)) {
        const textEl = existingRow.querySelector('.note-check-text');
        const plainDiv = document.createElement('div');
        plainDiv.innerHTML = (textEl && textEl.innerHTML.trim()) ? textEl.innerHTML : '<br>';
        existingRow.replaceWith(plainDiv);
        placeCaretInElement(plainDiv, true);
        updateNoteToolbarState();
        return;
      }

      let block = anchorEl;
      while (block && block !== editorEl && block.parentElement !== editorEl) {
        block = block.parentElement;
      }

      if (block && block !== editorEl && (block.tagName === 'DIV' || block.tagName === 'P')) {
        const inner = block.innerHTML === '<br>' ? '' : block.innerHTML;
        const newRow = createNoteCheckItem(inner, false);
        block.replaceWith(newRow);
        placeCaretInElement(newRow.querySelector('.note-check-text'), true);
        updateNoteToolbarState();
        return;
      }

      if (anchorNode.nodeType === Node.TEXT_NODE && anchorNode.parentElement === editorEl) {
        const newRow = createNoteCheckItem(escapeHtml(anchorNode.nodeValue || ''), false);
        anchorNode.replaceWith(newRow);
        placeCaretInElement(newRow.querySelector('.note-check-text'), true);
        updateNoteToolbarState();
        return;
      }

      const newRow = createNoteCheckItem('', false);
      if (block && block !== editorEl && block.parentElement === editorEl) {
        block.after(newRow);
      } else {
        editorEl.appendChild(newRow);
      }
      placeCaretInElement(newRow.querySelector('.note-check-text'), false);
      updateNoteToolbarState();
    };

    if (toolbarEl && editorEl) {
      toolbarEl.querySelectorAll('[data-note-cmd]').forEach(btn => {
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', () => {
          const cmd = btn.dataset.noteCmd;
          if (document.activeElement !== editorEl) editorEl.focus();
          document.execCommand(cmd, false, null);
          updateNoteToolbarState();
        });
      });

      const checklistBtn = toolbarEl.querySelector('[data-note-checklist]');
      if (checklistBtn) {
        checklistBtn.addEventListener('mousedown', (e) => e.preventDefault());
        checklistBtn.addEventListener('click', toggleNoteChecklist);
      }

      editorEl.addEventListener('change', (e) => {
        const cb = e.target.closest('.note-checkbox');
        if (!cb) return;
        if (cb.checked) cb.setAttribute('checked', '');
        else cb.removeAttribute('checked');
        const row = cb.closest('.note-check-item');
        if (row) row.classList.toggle('is-checked', cb.checked);
      });

      editorEl.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
          e.preventDefault();
          document.execCommand(e.shiftKey ? 'outdent' : 'indent', false, null);
          updateNoteToolbarState();
          return;
        }

        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        const curNode = range.startContainer;
        const curEl = curNode.nodeType === Node.ELEMENT_NODE ? curNode : curNode.parentElement;
        const checkItem = curEl && curEl.closest('.note-check-item');
        if (!checkItem || !editorEl.contains(checkItem)) return;

        const textEl = checkItem.querySelector('.note-check-text') || checkItem;

        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const plainText = textEl.textContent.replace(/\u200B/g, '').trim();
          if (!plainText) {
            const plainDiv = document.createElement('div');
            plainDiv.innerHTML = '<br>';
            checkItem.replaceWith(plainDiv);
            placeCaretInElement(plainDiv, false);
            updateNoteToolbarState();
            return;
          }

          let afterHtml = '';
          if (textEl.contains(range.endContainer)) {
            range.deleteContents();
            const afterRange = document.createRange();
            afterRange.setStart(range.endContainer, range.endOffset);
            afterRange.selectNodeContents(textEl);
            afterRange.setStart(range.endContainer, range.endOffset);
            const frag = afterRange.extractContents();
            const tmp = document.createElement('div');
            tmp.appendChild(frag);
            afterHtml = tmp.innerHTML === '<br>' ? '' : tmp.innerHTML;
            if (!textEl.textContent.trim() && !textEl.querySelector('br')) {
              textEl.innerHTML = '<br>';
            }
          }

          const newRow = createNoteCheckItem(afterHtml, false);
          checkItem.after(newRow);
          placeCaretInElement(newRow.querySelector('.note-check-text'), false);
          updateNoteToolbarState();
          return;
        }

        if (e.key === 'Backspace' && range.collapsed && textEl.contains(range.startContainer)) {
          const beforeRange = document.createRange();
          beforeRange.setStart(textEl, 0);
          beforeRange.setEnd(range.startContainer, range.startOffset);
          if (beforeRange.toString().length === 0 && !beforeRange.cloneContents().querySelector('br')) {
            e.preventDefault();
            const plainDiv = document.createElement('div');
            plainDiv.innerHTML = (textEl.innerHTML && textEl.innerHTML.trim()) ? textEl.innerHTML : '<br>';
            checkItem.replaceWith(plainDiv);
            placeCaretInElement(plainDiv, false);
            updateNoteToolbarState();
          }
        }
      });

      editorEl.addEventListener('paste', (e) => {
        e.preventDefault();
        const text = (e.clipboardData || window.clipboardData).getData('text/plain');
        document.execCommand('insertText', false, text);
      });

      editorEl.addEventListener('input', () => {
        if (editorEl.textContent.trim() === '' && !editorEl.querySelector('li, .note-check-item')) {
          editorEl.innerHTML = '';
        }
        updateNoteToolbarState();
      });

      editorEl.addEventListener('keyup', updateNoteToolbarState);
      editorEl.addEventListener('mouseup', updateNoteToolbarState);
      document.addEventListener('selectionchange', () => {
        if (document.activeElement === editorEl) updateNoteToolbarState();
      });
    }

    const fsContentEl = document.getElementById('noteFsContent');
    if (fsContentEl) {
      fsContentEl.addEventListener('change', (e) => {
        const cb = e.target.closest('.note-checkbox');
        if (!cb || !noteFsActiveId) return;
        if (cb.checked) cb.setAttribute('checked', '');
        else cb.removeAttribute('checked');
        const row = cb.closest('.note-check-item');
        if (row) row.classList.toggle('is-checked', cb.checked);

        const note = (state.notes || []).find(n => n.id === noteFsActiveId);
        if (!note) return;
        const fsBody = document.querySelector('.note-fs-body');
        const prevTop = fsBody ? fsBody.scrollTop : 0;
        note.content = sanitizeNoteHtml(fsContentEl.innerHTML);
        note.updatedAt = getTodayStr();
        saveState();
        renderNotes();
        if (fsBody) fsBody.scrollTop = prevTop;
      });
    }

    on('addNoteBtn', 'click', () => openNoteModal(null));
    on('openNoteFullscreenBtn', 'click', () => openNoteFullscreen());
    on('closeNoteFsBtn', 'click', closeNoteFullscreen);

    on('noteModalToFsBtn', 'click', () => {
      const id = document.getElementById('editNoteId').value;
      if (!id) return;
      closeModal('noteModal');
      openNoteFullscreen(id);
    });

    on('noteFsSelect', 'change', (e) => {
      noteFsActiveId = e.target.value;
      renderNoteFullscreen();
    });

    on('noteFsFontDownBtn', 'click', () => {
      noteFsFontSize = Math.max(13, noteFsFontSize - 2);
      renderNoteFullscreen();
    });

    on('noteFsFontUpBtn', 'click', () => {
      noteFsFontSize = Math.min(28, noteFsFontSize + 2);
      renderNoteFullscreen();
    });

    on('noteFsEditBtn', 'click', () => {
      const note = (state.notes || []).find(n => n.id === noteFsActiveId);
      if (note) openNoteModal(note);
    });

    const noteFsBtn = document.getElementById('noteFsNativeFsBtn');
    if (noteFsBtn) {
      if (!document.fullscreenEnabled) {
        noteFsBtn.classList.add('hidden');
      } else {
        noteFsBtn.addEventListener('click', () => {
          if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
          } else {
            document.documentElement.requestFullscreen().catch(() => {});
          }
        });
        document.addEventListener('fullscreenchange', () => {
          noteFsBtn.textContent = document.fullscreenElement ? '⛶ 退出滿版' : '⛶ 滿版';
        });
      }
    }

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !isNoteFsOpen) return;
      if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
      closeNoteFullscreen();
    });

    on('openNoteSourceModalBtn', 'click', () => {
      renderSourceManager();
      openModal('sourceModal');
    });

    ['noteFilterSource', 'noteFilterDate', 'noteSearchInput'].forEach(id => {
      on(id, 'input', renderNotes);
    });

    on('clearNoteDateBtn', 'click', () => {
      const dateEl = document.getElementById('noteFilterDate');
      if (dateEl) dateEl.value = '';
      renderNotes();
    });

    on('saveNoteBtn', 'click', () => {
      const id = document.getElementById('editNoteId').value;
      const titleEl = document.getElementById('noteTitle');
      const title = titleEl.value.trim();
      const date = document.getElementById('noteDate').value || getTodayStr();
      const sourceId = document.getElementById('noteSource').value || (state.sources[0] ? state.sources[0].id : '');
      const rawHtml = editorEl ? sanitizeNoteHtml(editorEl.innerHTML) : '';
      const content = noteHtmlToPlainText(rawHtml) ? rawHtml : '';

      if (!title) {
        titleEl.focus();
        return showToast('請輸入筆記主旨');
      }

      if (id) {
        const note = state.notes.find(n => n.id === id);
        if (!note) return;
        note.title = title;
        note.date = date;
        note.sourceId = sourceId;
        note.content = content;
        note.updatedAt = getTodayStr();
        showToast(`已更新筆記「${title}」`);
      } else {
        const newNote = {
          id: uid('note'),
          title,
          date,
          sourceId,
          content,
          updatedAt: getTodayStr()
        };
        state.notes.unshift(newNote);
        noteFsActiveId = newNote.id;
        showToast(`已新增筆記「${title}」`);
      }

      saveState();
      renderNotes();
      closeModal('noteModal');
    });

    on('duplicateNoteBtn', 'click', () => {
      const id = document.getElementById('editNoteId').value;
      const note = state.notes.find(n => n.id === id);
      if (note) duplicateNoteItem(note);
    });

    on('deleteNoteBtn', 'click', () => {
      const id = document.getElementById('editNoteId').value;
      const note = state.notes.find(n => n.id === id);
      if (!note) return;
      if (!confirm(`確定要刪除筆記「${note.title}」嗎？`)) return;
      state.notes = state.notes.filter(n => n.id !== id);
      saveState();
      renderNotes();
      closeModal('noteModal');
      showToast(`已刪除筆記「${note.title}」`);
    });
  }

  function renderNotes() {
    const listEl = document.getElementById('noteList');
    if (!listEl) return;

    const filterDate = document.getElementById('noteFilterDate').value;
    const clearDateBtn = document.getElementById('clearNoteDateBtn');
    if (clearDateBtn) clearDateBtn.classList.toggle('hidden', !filterDate);

    const allNotes = getSortedNotes();
    const countEl = document.getElementById('noteTotalCount');
    if (countEl) countEl.textContent = allNotes.length;

    const filtered = getFilteredNotes();
    listEl.innerHTML = '';

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="empty-state">目前沒有符合條件的筆記，點擊右上方「＋ 新增筆記」開始寫第一篇吧。</div>';
    } else {
      filtered.forEach(note => {
        const src = getSourceById(note.sourceId);
        const cleanText = noteHtmlToPlainText(note.content);
        const card = document.createElement('article');
        card.className = 'note-entry-card';
        card.style.borderLeftColor = src.color;
        card.innerHTML = `
          <div class="note-entry-meta">
            <span class="source-badge" style="background:${src.color};color:${getContrastColor(src.color)}">${escapeHtml(src.name)}</span>
            <span class="note-entry-meta-right">
              <span class="date-tag">${escapeHtml(note.date)}</span>
              <button type="button" class="note-card-fs-btn" data-note-fs title="全螢幕觀看此筆記" aria-label="全螢幕觀看此筆記">⛶</button>
            </span>
          </div>
          <h3 class="note-entry-title">${escapeHtml(note.title)}</h3>
          <div class="note-entry-excerpt${cleanText ? '' : ' is-empty'}">${cleanText ? escapeHtml(cleanText) : '（尚無內文，點擊開啟筆記本編輯）'}</div>
        `;
        card.querySelector('[data-note-fs]').addEventListener('click', (e) => {
          e.stopPropagation();
          openNoteFullscreen(note.id);
        });
        card.addEventListener('click', () => openNoteModal(note));
        listEl.appendChild(card);
      });
    }

    if (isNoteFsOpen) renderNoteFullscreen();
  }

  // ==================== 成績管理系統（教學進度平台附屬） ====================
  let lastGbViewportWidth = window.innerWidth;
  let gbResizeTimer = null;
  let activeAlertStudentId = null;

  function parsePassScore(rawVal) {
    if (rawVal === '' || rawVal === null || rawVal === undefined) return 60;
    const num = Number(rawVal);
    return Number.isFinite(num) && num >= 0 ? num : 60;
  }

  function getColPassScore(col) {
    return parsePassScore(col && col.passScore);
  }

  function createDefaultGradebook() {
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

  function normalizeGradebook(raw) {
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

  function getSubmissionStatuses() {
    if (!Array.isArray(state.teaching.gradebookStatuses) || state.teaching.gradebookStatuses.length === 0) {
      state.teaching.gradebookStatuses = [...DEFAULT_SUBMISSION_STATUSES];
    }
    return state.teaching.gradebookStatuses;
  }

  function getStatusAlertMap() {
    if (!state.teaching.gradebookStatusAlerts || typeof state.teaching.gradebookStatusAlerts !== 'object') {
      state.teaching.gradebookStatusAlerts = { ...DEFAULT_STATUS_ALERT_MAP };
    }
    Object.entries(DEFAULT_STATUS_ALERT_MAP).forEach(([k, v]) => {
      state.teaching.gradebookStatusAlerts[k] = v;
    });
    return state.teaching.gradebookStatusAlerts;
  }

  function getStatusColorMap() {
    if (!state.teaching.gradebookStatusColors || typeof state.teaching.gradebookStatusColors !== 'object') {
      state.teaching.gradebookStatusColors = { ...DEFAULT_STATUS_COLOR_MAP };
    }
    return state.teaching.gradebookStatusColors;
  }

  function getSubmissionStatusColor(status) {
    if (!status) return '';
    const map = getStatusColorMap();
    return map[status] || '#E7EDF5';
  }

  function isHwStatusRedLight(status) {
    if (!status) return false;
    const map = getStatusAlertMap();
    return !!map[status];
  }

  function ensureClassGradebook(cls) {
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

  function isAlertMuted(gb, kind, studentId, colId) {
    const map = kind === 'grades' ? gb.mutedGradeAlerts : gb.mutedHwAlerts;
    return !!((map && map[studentId]) && map[studentId][colId]);
  }

  function setAlertMuted(gb, kind, studentId, colId, muted) {
    const key = kind === 'grades' ? 'mutedGradeAlerts' : 'mutedHwAlerts';
    if (!gb[key] || typeof gb[key] !== 'object') gb[key] = {};
    if (muted) {
      if (!gb[key][studentId]) gb[key][studentId] = {};
      gb[key][studentId][colId] = true;
    } else if (gb[key][studentId]) {
      delete gb[key][studentId][colId];
      if (Object.keys(gb[key][studentId]).length === 0) {
        delete gb[key][studentId];
      }
    }
  }

  function parseNumericScore(rawVal) {
    if (rawVal === '' || rawVal === null || rawVal === undefined) return null;
    const num = Number(rawVal);
    return Number.isFinite(num) ? num : null;
  }

  function getScoreMeta(gb, studentId, colId) {
    const rec = ((gb.scoreMeta || {})[studentId] || {})[colId];
    if (!rec || typeof rec !== 'object') {
      return { absent: false, absentReason: '', makeupScore: null };
    }
    return {
      absent: !!rec.absent,
      absentReason: String(rec.absentReason || '').trim(),
      makeupScore: parseNumericScore(rec.makeupScore)
    };
  }

  function setScoreMeta(gb, studentId, colId, nextMeta) {
    if (!gb.scoreMeta || typeof gb.scoreMeta !== 'object') gb.scoreMeta = {};
    const absent = !!nextMeta.absent;
    const absentReason = absent ? String(nextMeta.absentReason || '').trim() : '';
    const makeupScore = parseNumericScore(nextMeta.makeupScore);

    if (!absent && makeupScore === null) {
      if (gb.scoreMeta[studentId]) {
        delete gb.scoreMeta[studentId][colId];
        if (Object.keys(gb.scoreMeta[studentId]).length === 0) {
          delete gb.scoreMeta[studentId];
        }
      }
      return;
    }

    if (!gb.scoreMeta[studentId]) gb.scoreMeta[studentId] = {};
    gb.scoreMeta[studentId][colId] = { absent, absentReason, makeupScore };
  }

  // 有效採計分數：有補考優先採計補考成績；否則若未到考不計入平均；否則採計原始分數
  function getEffectiveScore(gb, studentId, colId) {
    const meta = getScoreMeta(gb, studentId, colId);
    if (meta.makeupScore !== null) return meta.makeupScore;
    if (meta.absent) return null;
    return parseNumericScore((gb.scores[studentId] || {})[colId]);
  }

  function buildMakeupOriginLabel(origScore, meta) {
    if (origScore !== null) return `原 ${origScore} 分`;
    if (meta.absent) return meta.absentReason ? `原未到考：${meta.absentReason}` : '原未到考';
    return '補考';
  }

  // 取得單一學生的缺交及未達標考試明細（含已手動關燈項目）
  function getStudentAlertDetails(gb, studentId) {
    const failingExams = [];
    const stuScores = gb.scores[studentId] || {};
    const stuNotes = (gb.scoreNotes || {})[studentId] || {};

    gb.gradeColumns.forEach(col => {
      const passScore = getColPassScore(col);
      const origScore = parseNumericScore(stuScores[col.id]);
      const meta = getScoreMeta(gb, studentId, col.id);
      const effScore = getEffectiveScore(gb, studentId, col.id);

      if (meta.absent && meta.makeupScore === null) {
        failingExams.push({
          colId: col.id,
          title: col.title,
          date: col.date || '',
          score: null,
          passScore,
          isAbsent: true,
          absentReason: meta.absentReason || '',
          isMakeup: false,
          origLabel: '',
          note: stuNotes[col.id] || '',
          muted: isAlertMuted(gb, 'grades', studentId, col.id)
        });
      } else if (effScore !== null && effScore < passScore) {
        failingExams.push({
          colId: col.id,
          title: col.title,
          date: col.date || '',
          score: effScore,
          passScore,
          isAbsent: false,
          absentReason: '',
          isMakeup: meta.makeupScore !== null,
          origLabel: meta.makeupScore !== null ? buildMakeupOriginLabel(origScore, meta) : '',
          note: stuNotes[col.id] || '',
          muted: isAlertMuted(gb, 'grades', studentId, col.id)
        });
      }
    });

    const missingHws = [];
    const stuSubs = gb.submissions[studentId] || {};
    gb.hwColumns.forEach(col => {
      const rec = stuSubs[col.id] || { status: '', reason: '' };
      const st = rec.status || '';
      if (isHwStatusRedLight(st)) {
        missingHws.push({
          colId: col.id,
          title: col.title,
          date: col.date || '',
          status: st,
          reason: rec.reason || '',
          muted: isAlertMuted(gb, 'homework', studentId, col.id)
        });
      }
    });

    const activeExams = failingExams.filter(e => !e.muted);
    const activeHws = missingHws.filter(h => !h.muted);

    return {
      failingExams,
      missingHws,
      activeCount: activeExams.length + activeHws.length,
      totalAlertRecords: failingExams.length + missingHws.length,
      activeExamCount: activeExams.length,
      activeHwCount: activeHws.length
    };
  }

  function createStudentNameCellButton(gb, stu) {
    const details = getStudentAlertDetails(gb, stu.id);
    const hasLight = details.activeCount > 0;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `gb-stu-name-btn${hasLight ? ' has-red-light' : ''}`;

    if (hasLight) {
      const tipParts = [];
      if (details.activeExamCount > 0) tipParts.push(`考試未達標/未到考 ${details.activeExamCount} 項`);
      if (details.activeHwCount > 0) tipParts.push(`作業缺交/須訂正 ${details.activeHwCount} 項`);
      btn.title = `紅燈提醒：${tipParts.join('、')}（點擊查看明細或手動關燈）`;
      btn.innerHTML = `<span class="gb-red-light-dot" aria-hidden="true"></span><span>${escapeHtml(stu.name)}</span>`;
      btn.addEventListener('click', () => openGbStudentAlertModal(stu));
    } else if (details.totalAlertRecords > 0) {
      btn.title = '已有項目手動關燈｜點擊查看或編輯學生資料';
      btn.textContent = stu.name;
      btn.addEventListener('click', () => openGbStudentAlertModal(stu));
    } else {
      btn.title = '點擊編輯或刪除此學生';
      btn.textContent = stu.name;
      btn.addEventListener('click', () => openGbEditStudentModal(stu));
    }

    return btn;
  }

  function computeStudentAverage(gb, studentId) {
    let sum = 0;
    let count = 0;
    gb.gradeColumns.forEach(col => {
      const val = getEffectiveScore(gb, studentId, col.id);
      if (val !== null) {
        sum += val;
        count += 1;
      }
    });
    return count > 0 ? sum / count : null;
  }

  function computeStudentPassThreshold(gb, studentId) {
    let sum = 0;
    let count = 0;
    gb.gradeColumns.forEach(col => {
      const val = getEffectiveScore(gb, studentId, col.id);
      if (val !== null) {
        sum += getColPassScore(col);
        count += 1;
      }
    });
    return count > 0 ? sum / count : 60;
  }

  function compareByClassAndSeat(a, b) {
    const clsCmp = (a.className || '').localeCompare(b.className || '', 'zh-Hant', { numeric: true });
    if (clsCmp !== 0) return clsCmp;
    const seatA = parseInt(a.seatNo, 10);
    const seatB = parseInt(b.seatNo, 10);
    if (!Number.isNaN(seatA) && !Number.isNaN(seatB) && seatA !== seatB) {
      return seatA - seatB;
    }
    const seatCmp = (a.seatNo || '').localeCompare(b.seatNo || '', 'zh-Hant', { numeric: true });
    if (seatCmp !== 0) return seatCmp;
    return (a.name || '').localeCompare(b.name || '', 'zh-Hant');
  }

  function getSortedGradebookStudents(gb) {
    const avgMap = new Map();
    gb.students.forEach(stu => avgMap.set(stu.id, computeStudentAverage(gb, stu.id)));

    return gb.students.slice().sort((a, b) => {
      if (gb.sortBy === 'avg_desc' || gb.sortBy === 'avg_asc') {
        const avgA = avgMap.get(a.id);
        const avgB = avgMap.get(b.id);
        if (avgA === null && avgB === null) return compareByClassAndSeat(a, b);
        if (avgA === null) return 1;
        if (avgB === null) return -1;
        if (avgA !== avgB) {
          return gb.sortBy === 'avg_desc' ? avgB - avgA : avgA - avgB;
        }
      }
      return compareByClassAndSeat(a, b);
    });
  }

  function parseExcelStudentRows(rawText, defaultClass = '') {
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);

    const parsed = [];
    lines.forEach((line, idx) => {
      let parts = line.includes('\t')
        ? line.split('\t').map(p => p.trim())
        : line.split(/[,，\s]+/).map(p => p.trim()).filter(Boolean);

      while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
      if (parts.length === 0) return;

      if (idx === 0) {
        const joined = parts.join('');
        const looksLikeHeader = /(姓名|名字|學生)/.test(joined) && !parts.some(p => /^\d+$/.test(p));
        if (looksLikeHeader) return;
      }

      let className = '';
      let seatNo = '';
      let name = '';

      if (parts.length >= 3) {
        className = parts[0];
        seatNo = parts[1].replace(/號$/, '');
        name = parts.slice(2).join(' ');
      } else if (parts.length === 2) {
        if (/^\d+號?$/.test(parts[0])) {
          className = defaultClass;
          seatNo = parts[0].replace(/號$/, '');
          name = parts[1];
        } else {
          className = parts[0];
          name = parts[1];
        }
      } else {
        className = defaultClass;
        name = parts[0];
      }

      if (name) {
        parsed.push({ className: className.trim(), seatNo: seatNo.trim(), name: name.trim() });
      }
    });
    return parsed;
  }

  function getSubmissionStatusClass(status) {
    if (!status) return '';
    if (status === '已繳交' || status === '已訂正') return 'st-done';
    if (status === '未繳交') return 'st-missing';
    if (status === '須訂正') return 'st-fix';
    return 'st-custom';
  }

  function syncGradebookHScroll() {
    const container = document.getElementById('gbTableContainer');
    const bar = document.getElementById('gbHScrollBar');
    const range = document.getElementById('gbScrollRange');
    const leftBtn = document.getElementById('gbScrollLeftBtn');
    const rightBtn = document.getElementById('gbScrollRightBtn');
    if (!container || !bar || !range) return;

    const maxScroll = Math.max(0, Math.round(container.scrollWidth - container.clientWidth));
    if (maxScroll <= 4) {
      bar.classList.add('hidden');
      return;
    }

    bar.classList.remove('hidden');
    range.max = String(maxScroll);
    const cur = Math.min(maxScroll, Math.max(0, Math.round(container.scrollLeft)));
    range.value = String(cur);
    if (leftBtn) leftBtn.disabled = cur <= 2;
    if (rightBtn) rightBtn.disabled = cur >= maxScroll - 2;
  }

  function openGradebook() {
    isGradebookOpen = true;
    const overlay = document.getElementById('gradebookOverlay');
    if (overlay) overlay.classList.remove('hidden');
    document.body.classList.add('is-overview-open');
    lastGbViewportWidth = window.innerWidth;
    renderGradebook(true);
  }

  function closeGradebook() {
    isGradebookOpen = false;
    editingGradeColId = null;
    editingHwColId = null;
    activeAlertStudentId = null;
    const overlay = document.getElementById('gradebookOverlay');
    if (overlay) overlay.classList.add('hidden');
    if (!isOverviewOpen && !isNoteFsOpen) {
      document.body.classList.remove('is-overview-open');
    }
  }

  function openGbStudentAlertModal(stu) {
    activeAlertStudentId = stu.id;
    renderGbStudentAlertModal();
    openModal('gbStudentAlertModal');
  }

  function renderGbStudentAlertModal() {
    if (!activeAlertStudentId) return;
    const gb = ensureClassGradebook(getActiveClass());
    const stu = gb.students.find(s => s.id === activeAlertStudentId);
    if (!stu) {
      closeModal('gbStudentAlertModal');
      return;
    }

    const details = getStudentAlertDetails(gb, stu.id);
    const titleEl = document.getElementById('gbAlertModalTitle');
    const subEl = document.getElementById('gbAlertModalSub');
    if (titleEl) titleEl.textContent = `${stu.name}｜缺交及未達標明細`;
    const seatPrefix = [stu.className, stu.seatNo ? `${stu.seatNo}號` : ''].filter(Boolean).join(' ');
    if (subEl) {
      subEl.textContent = `${seatPrefix ? `${seatPrefix} ` : ''}${stu.name}｜目前亮燈 ${details.activeCount} 項`;
    }

    const examsSection = document.getElementById('gbAlertExamsSection');
    const examsList = document.getElementById('gbAlertExamsList');
    if (examsSection && examsList) {
      examsList.innerHTML = '';
      examsSection.classList.toggle('hidden', details.failingExams.length === 0);

      details.failingExams.forEach(item => {
        const row = document.createElement('div');
        row.className = `gb-alert-item-row${item.muted ? ' is-muted' : ''}`;
        const metaParts = item.isAbsent
          ? [
              item.date ? `日期：${item.date}` : '',
              '狀態：未到考',
              item.absentReason ? `原因：${item.absentReason}` : '',
              item.note ? `備註：${item.note}` : ''
            ].filter(Boolean)
          : [
              item.date ? `日期：${item.date}` : '',
              `成績：${item.score} 分（標準 ${item.passScore} 分）`,
              item.isMakeup ? `補考（${item.origLabel}）` : '',
              item.note ? `備註：${item.note}` : ''
            ].filter(Boolean);

        row.innerHTML = `
          <div class="gb-alert-item-info">
            <div class="gb-alert-item-title">
              <span>${escapeHtml(item.title)}</span>
              ${item.muted ? '<span class="date-tag">已手動關燈</span>' : ''}
            </div>
            <div class="gb-alert-item-meta">${escapeHtml(metaParts.join('｜'))}</div>
          </div>
          <button type="button" class="gb-alert-mute-btn${item.muted ? ' is-restore' : ''}">
            ${item.muted ? '🔔 恢復亮燈' : '🔕 關閉亮燈'}
          </button>
        `;

        row.querySelector('button').addEventListener('click', () => {
          setAlertMuted(gb, 'grades', stu.id, item.colId, !item.muted);
          saveState();
          renderGbStudentAlertModal();
          renderGradebook();
          showToast(item.muted ? `已恢復「${item.title}」紅燈提醒` : `已關閉「${item.title}」紅燈（考試紀錄仍保留）`);
        });

        examsList.appendChild(row);
      });
    }

    const hwSection = document.getElementById('gbAlertHwSection');
    const hwList = document.getElementById('gbAlertHwList');
    if (hwSection && hwList) {
      hwList.innerHTML = '';
      hwSection.classList.toggle('hidden', details.missingHws.length === 0);

      details.missingHws.forEach(item => {
        const row = document.createElement('div');
        row.className = `gb-alert-item-row${item.muted ? ' is-muted' : ''}`;
        const metaParts = [
          item.date ? `日期：${item.date}` : '',
          `狀態：${item.status}`,
          item.reason ? `原因：${item.reason}` : ''
        ].filter(Boolean);

        row.innerHTML = `
          <div class="gb-alert-item-info">
            <div class="gb-alert-item-title">
              <span>${escapeHtml(item.title)}</span>
              ${item.muted ? '<span class="date-tag">已手動關燈</span>' : ''}
            </div>
            <div class="gb-alert-item-meta">${escapeHtml(metaParts.join('｜'))}</div>
          </div>
          <button type="button" class="gb-alert-mute-btn${item.muted ? ' is-restore' : ''}">
            ${item.muted ? '🔔 恢復亮燈' : '🔕 關閉亮燈'}
          </button>
        `;

        row.querySelector('button').addEventListener('click', () => {
          setAlertMuted(gb, 'homework', stu.id, item.colId, !item.muted);
          saveState();
          renderGbStudentAlertModal();
          renderGradebook();
          showToast(item.muted ? `已恢復「${item.title}」紅燈提醒` : `已關閉「${item.title}」紅燈（作業紀錄仍保留為${item.status}）`);
        });

        hwList.appendChild(row);
      });
    }

    const emptyMsg = document.getElementById('gbAlertEmptyMsg');
    if (emptyMsg) {
      emptyMsg.classList.toggle('hidden', details.totalAlertRecords > 0);
    }
  }

  function openGbColumnModal(type, col = null) {
    const isEdit = !!col;
    const isGrade = type === 'grades';
    document.getElementById('gbColType').value = type;
    document.getElementById('gbColEditId').value = isEdit ? col.id : '';
    document.getElementById('gbColumnModalTitle').textContent = isEdit
      ? (isGrade ? '編輯考試資訊' : '編輯作業項目')
      : (isGrade ? '新增平時成績項目' : '新增作業繳交項目');
    document.getElementById('gbColTitleInput').value = isEdit ? col.title : '';
    document.getElementById('gbColDateInput').value = isEdit ? (col.date || '') : getTodayStr();

    const passField = document.getElementById('gbColPassField');
    const passInput = document.getElementById('gbColPassInput');
    if (passField) passField.classList.toggle('hidden', !isGrade);
    if (passInput) passInput.value = isEdit ? String(getColPassScore(col)) : '60';

    document.getElementById('gbDeleteColumnBtn').classList.toggle('hidden', !isEdit);
    openModal('gbColumnModal');
    setTimeout(() => {
      const el = document.getElementById('gbColTitleInput');
      if (el) el.focus();
    }, 60);
  }

  function openGbScoreNoteModal(stu, col) {
    const gb = ensureClassGradebook(getActiveClass());
    const curNote = ((gb.scoreNotes || {})[stu.id] || {})[col.id] || '';
    document.getElementById('gbScoreNoteStuId').value = stu.id;
    document.getElementById('gbScoreNoteColId').value = col.id;
    document.getElementById('gbScoreNoteTitle').textContent = `${stu.name}｜考試備註`;
    const seatPrefix = [stu.className, stu.seatNo ? `${stu.seatNo}號` : ''].filter(Boolean).join(' ');
    document.getElementById('gbScoreNoteSub').textContent = `${seatPrefix ? `${seatPrefix} ` : ''}${stu.name} — ${col.title}${col.date ? `（${col.date}）` : ''}`;
    const inputEl = document.getElementById('gbScoreNoteInput');
    if (inputEl) inputEl.value = curNote;
    openModal('gbScoreNoteModal');
    setTimeout(() => {
      if (inputEl) inputEl.focus();
    }, 60);
  }

  function openGbAbsentModal(stu, col) {
    const gb = ensureClassGradebook(getActiveClass());
    const meta = getScoreMeta(gb, stu.id, col.id);
    document.getElementById('gbAbsentStuId').value = stu.id;
    document.getElementById('gbAbsentColId').value = col.id;
    document.getElementById('gbAbsentTitle').textContent = `${stu.name}｜未到考登記`;
    const seatPrefix = [stu.className, stu.seatNo ? `${stu.seatNo}號` : ''].filter(Boolean).join(' ');
    document.getElementById('gbAbsentSub').textContent = `${seatPrefix ? `${seatPrefix} ` : ''}${stu.name} — ${col.title}${col.date ? `（${col.date}）` : ''}`;

    const reasonInput = document.getElementById('gbAbsentReasonInput');
    if (reasonInput) reasonInput.value = meta.absentReason || '';
    const cancelBtn = document.getElementById('gbCancelAbsentBtn');
    if (cancelBtn) cancelBtn.classList.toggle('hidden', !meta.absent);

    openModal('gbAbsentModal');
    setTimeout(() => {
      if (reasonInput) reasonInput.focus();
    }, 60);
  }

  function openGbMakeupModal(stu, col) {
    const gb = ensureClassGradebook(getActiveClass());
    const meta = getScoreMeta(gb, stu.id, col.id);
    const origScore = parseNumericScore((gb.scores[stu.id] || {})[col.id]);
    const passScore = getColPassScore(col);

    document.getElementById('gbMakeupStuId').value = stu.id;
    document.getElementById('gbMakeupColId').value = col.id;
    document.getElementById('gbMakeupTitle').textContent = `${stu.name}｜補考成績`;
    const seatPrefix = [stu.className, stu.seatNo ? `${stu.seatNo}號` : ''].filter(Boolean).join(' ');
    document.getElementById('gbMakeupSub').textContent = `${seatPrefix ? `${seatPrefix} ` : ''}${stu.name} — ${col.title}${col.date ? `（${col.date}）` : ''}｜及格標準 ${passScore} 分`;

    const origBox = document.getElementById('gbMakeupOrigInfo');
    if (origBox) {
      if (origScore !== null && meta.absent) {
        origBox.textContent = `原始紀錄：${origScore} 分（另登記未到考：${meta.absentReason || '未填'}）`;
      } else if (origScore !== null) {
        origBox.textContent = `原始成績紀錄：${origScore} 分（將永久保留）`;
      } else if (meta.absent) {
        origBox.textContent = `原始紀錄：未到考（原因：${meta.absentReason || '未填'}）`;
      } else {
        origBox.textContent = '原始成績紀錄：尚未登記';
      }
    }

    const scoreInput = document.getElementById('gbMakeupScoreInput');
    if (scoreInput) scoreInput.value = meta.makeupScore !== null ? String(meta.makeupScore) : '';
    const clearBtn = document.getElementById('gbClearMakeupBtn');
    if (clearBtn) clearBtn.classList.toggle('hidden', meta.makeupScore === null);

    openModal('gbMakeupModal');
    setTimeout(() => {
      if (scoreInput) {
        scoreInput.focus();
        scoreInput.select();
      }
    }, 60);
  }

  function openGbEditStudentModal(stu) {
    document.getElementById('gbEditStudentId').value = stu.id;
    document.getElementById('gbEditStuClass').value = stu.className || '';
    document.getElementById('gbEditStuSeat').value = stu.seatNo || '';
    document.getElementById('gbEditStuName').value = stu.name || '';
    openModal('gbEditStudentModal');
  }

  function applyGbStatusColor(statusName, newColor) {
    if (!statusName || !newColor) return;
    getStatusColorMap()[statusName] = newColor;
    saveState();
    renderGbStatusModalList();
    renderGradebook();
    showToast(`已更新狀態「${statusName}」的代表色`);
  }

  function openGbStatusColorModal(statusName) {
    const currentColor = getSubmissionStatusColor(statusName) || '#E7EDF5';
    document.getElementById('gbStatusColorTarget').value = statusName;
    document.getElementById('gbStatusColorModalTitle').textContent = `調整「${statusName}」代表色`;
    const customInput = document.getElementById('gbStatusCustomColorInput');
    if (customInput) customInput.value = currentColor;

    const swatchesEl = document.getElementById('gbStatusColorSwatches');
    if (swatchesEl) {
      swatchesEl.innerHTML = '';
      GB_STATUS_COLOR_PRESETS.forEach(hex => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `source-color-btn${currentColor.toLowerCase() === hex.toLowerCase() ? ' is-active' : ''}`;
        btn.style.backgroundColor = hex;
        btn.title = hex;
        btn.addEventListener('click', () => {
          applyGbStatusColor(statusName, hex);
          closeModal('gbStatusColorModal');
        });
        swatchesEl.appendChild(btn);
      });
    }

    openModal('gbStatusColorModal');
  }

  function renderGbStatusModalList() {
    const presetWrap = document.getElementById('gbNewStatusColorPresets');
    const newColorInput = document.getElementById('gbNewStatusColorInput');
    if (presetWrap && newColorInput) {
      const curHex = (newColorInput.value || '#E7EDF5').toLowerCase();
      presetWrap.innerHTML = '';
      GB_STATUS_COLOR_PRESETS.forEach(hex => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `swatch${hex.toLowerCase() === curHex ? ' active' : ''}`;
        btn.dataset.color = hex;
        btn.style.backgroundColor = hex;
        btn.title = hex;
        btn.addEventListener('click', () => {
          newColorInput.value = hex;
          presetWrap.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
          btn.classList.add('active');
        });
        presetWrap.appendChild(btn);
      });
    }

    const listEl = document.getElementById('gbStatusList');
    if (!listEl) return;
    const statuses = getSubmissionStatuses();
    const alertMap = getStatusAlertMap();
    const colorMap = getStatusColorMap();
    listEl.innerHTML = '';

    statuses.forEach(st => {
      const isDefault = DEFAULT_SUBMISSION_STATUSES.includes(st);
      const isAlert = !!alertMap[st];
      const stColor = colorMap[st] || getSubmissionStatusColor(st);
      const chip = document.createElement('span');
      chip.className = 'gb-status-chip';

      chip.innerHTML = `
        <button type="button" class="gb-status-color-dot" style="background:${escapeHtml(stColor)}" title="點擊調整「${escapeHtml(st)}」代表色"></button>
        <span>${escapeHtml(st)}</span>
        ${isDefault
          ? `<span class="gb-status-fixed-tag${isAlert ? ' is-on' : ''}">${isAlert ? '🔴 亮燈' : '不亮燈'}</span>`
          : `<button type="button" class="gb-status-light-toggle${isAlert ? ' is-on' : ''}" data-toggle-st-light title="點擊切換此狀態是否亮紅燈">${isAlert ? '🔴 亮燈' : '⚪ 不亮燈'}</button>
             <button type="button" class="gb-status-del-btn" data-del-st="${escapeHtml(st)}" title="刪除此自訂狀態">&times;</button>`
        }
      `;

      chip.querySelector('.gb-status-color-dot').addEventListener('click', () => {
        openGbStatusColorModal(st);
      });

      const lightBtn = chip.querySelector('[data-toggle-st-light]');
      if (lightBtn) {
        lightBtn.addEventListener('click', () => {
          state.teaching.gradebookStatusAlerts[st] = !isAlert;
          saveState();
          renderGbStatusModalList();
          renderGradebook();
          showToast(`狀態「${st}」已設為${!isAlert ? '亮紅燈' : '不亮燈'}`);
        });
      }

      const delBtn = chip.querySelector('[data-del-st]');
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          if (!confirm(`確定刪除自訂狀態「${st}」嗎？`)) return;
          state.teaching.gradebookStatuses = getSubmissionStatuses().filter(s => s !== st);
          if (state.teaching.gradebookStatusAlerts) delete state.teaching.gradebookStatusAlerts[st];
          if (state.teaching.gradebookStatusColors) delete state.teaching.gradebookStatusColors[st];
          saveState();
          renderGbStatusModalList();
          renderGradebook();
          showToast(`已刪除狀態「${st}」`);
        });
      }

      listEl.appendChild(chip);
    });
  }

  function openGbStatusModal(cellTarget = null) {
    pendingStatusCellTarget = cellTarget;
    const input = document.getElementById('gbNewStatusInput');
    if (input) input.value = '';
    const colorInput = document.getElementById('gbNewStatusColorInput');
    if (colorInput) colorInput.value = '#E7EDF5';
    const check = document.getElementById('gbNewStatusAlertCheck');
    if (check) check.checked = true;
    renderGbStatusModalList();
    openModal('gbStatusModal');
    setTimeout(() => {
      if (input) input.focus();
    }, 60);
  }

  function updateGradeAveragesInPlace(gb) {
    const table = document.querySelector('#gbTableContainer .gb-table');
    if (!table) return;

    const studentAvgs = [];
    const studentThresholds = [];
    gb.students.forEach(stu => {
      const avg = computeStudentAverage(gb, stu.id);
      const threshold = computeStudentPassThreshold(gb, stu.id);
      if (avg !== null) {
        studentAvgs.push(avg);
        studentThresholds.push(threshold);
      }
      const cell = table.querySelector(`[data-stu-avg-id="${stu.id}"]`);
      if (cell) {
        cell.textContent = avg !== null ? avg.toFixed(1) : '—';
        cell.classList.toggle('is-fail', avg !== null && avg < threshold);
      }

      // 即時更新該生姓名紅燈狀態
      const nameCell = table.querySelector(`[data-stu-name-cell="${stu.id}"]`);
      if (nameCell) {
        nameCell.innerHTML = '';
        nameCell.appendChild(createStudentNameCellButton(gb, stu));
      }
    });

    gb.gradeColumns.forEach(col => {
      const passScore = getColPassScore(col);
      let sum = 0;
      let count = 0;
      gb.students.forEach(stu => {
        const val = getEffectiveScore(gb, stu.id, col.id);
        if (val !== null) {
          sum += val;
          count += 1;
        }
      });
      const colAvg = count > 0 ? sum / count : null;
      const footCell = table.querySelector(`[data-col-avg-id="${col.id}"]`);
      if (footCell) {
        footCell.textContent = colAvg !== null ? colAvg.toFixed(1) : '—';
        footCell.classList.toggle('is-fail', colAvg !== null && colAvg < passScore);
      }
    });

    const overallEl = table.querySelector('[data-overall-avg]');
    if (overallEl) {
      const overall = studentAvgs.length > 0
        ? studentAvgs.reduce((a, b) => a + b, 0) / studentAvgs.length
        : null;
      const overallThreshold = studentThresholds.length > 0
        ? studentThresholds.reduce((a, b) => a + b, 0) / studentThresholds.length
        : 60;
      overallEl.textContent = overall !== null ? overall.toFixed(1) : '—';
      overallEl.classList.toggle('is-fail', overall !== null && overall < overallThreshold);
    }
  }

  // ---------- 成績／作業匯出（Excel .xlsx & A4 直式 PDF） ----------
  function getGbSortLabel(sortBy) {
    if (sortBy === 'avg_desc') return '平均分數（高 → 低）';
    if (sortBy === 'avg_asc') return '平均分數（低 → 高）';
    return '班級座號（小 → 大）';
  }

  function exportGradebookExcel(scope) {
    const cls = getActiveClass();
    const gb = ensureClassGradebook(cls);
    if (gb.students.length === 0) {
      return showToast('目前尚未建立學生名單，無法匯出');
    }

    const sortedStudents = getSortedGradebookStudents(gb);
    const rows = [];
    const colWidths = [{ wch: 7 }, { wch: 6 }, { wch: 10 }];

    if (scope === 'grades') {
      if (gb.gradeColumns.length === 0) {
        return showToast('目前尚未建立任何考試成績欄位');
      }

      const colHasDetails = gb.gradeColumns.map(col =>
        sortedStudents.some(stu => {
          const note = ((gb.scoreNotes || {})[stu.id] || {})[col.id];
          const meta = getScoreMeta(gb, stu.id, col.id);
          return !!(note || meta.absent || meta.makeupScore !== null);
        })
      );

      const header = ['班級', '座號', '姓名'];
      gb.gradeColumns.forEach((col, idx) => {
        const passScore = getColPassScore(col);
        const label = `${col.title}${col.date ? ` (${col.date})` : ''} [標準${passScore}]`;
        header.push(label);
        colWidths.push({ wch: Math.min(18, Math.max(12, label.length * 1.15)) });
        if (colHasDetails[idx]) {
          header.push(`${col.title}（原分／備註）`);
          colWidths.push({ wch: 18 });
        }
      });
      header.push('目前平均');
      colWidths.push({ wch: 10 });
      rows.push(header);

      const studentAvgs = [];
      sortedStudents.forEach(stu => {
        const row = [stu.className || '', stu.seatNo || '', stu.name || ''];
        const stuScores = gb.scores[stu.id] || {};
        const stuNotes = (gb.scoreNotes || {})[stu.id] || {};

        gb.gradeColumns.forEach((col, idx) => {
          const origScore = parseNumericScore(stuScores[col.id]);
          const meta = getScoreMeta(gb, stu.id, col.id);
          const note = stuNotes[col.id] || '';
          const detailParts = [];

          if (meta.makeupScore !== null) {
            row.push(meta.makeupScore);
            detailParts.push(`補考（${buildMakeupOriginLabel(origScore, meta)}）`);
          } else if (meta.absent) {
            row.push('未到考');
            detailParts.push(`未到考原因：${meta.absentReason || '未填'}`);
          } else {
            row.push(origScore !== null ? origScore : '');
          }

          if (note) detailParts.push(`備註：${note}`);
          if (colHasDetails[idx]) {
            row.push(detailParts.join('；'));
          }
        });

        const avg = computeStudentAverage(gb, stu.id);
        if (avg !== null) studentAvgs.push(avg);
        row.push(avg !== null ? Number(avg.toFixed(1)) : '');
        rows.push(row);
      });

      const foot = ['目前平均分數', '', ''];
      gb.gradeColumns.forEach((col, idx) => {
        let sum = 0;
        let count = 0;
        sortedStudents.forEach(stu => {
          const val = getEffectiveScore(gb, stu.id, col.id);
          if (val !== null) {
            sum += val;
            count += 1;
          }
        });
        foot.push(count > 0 ? Number((sum / count).toFixed(1)) : '');
        if (colHasDetails[idx]) foot.push('');
      });
      const overall = studentAvgs.length > 0
        ? studentAvgs.reduce((a, b) => a + b, 0) / studentAvgs.length
        : null;
      foot.push(overall !== null ? Number(overall.toFixed(1)) : '');
      rows.push(foot);
    } else {
      if (gb.hwColumns.length === 0) {
        return showToast('目前尚未建立任何作業繳交欄位');
      }

      const header = ['班級', '座號', '姓名'];
      gb.hwColumns.forEach(col => {
        const label = `${col.title}${col.date ? ` (${col.date})` : ''}`;
        header.push(label);
        colWidths.push({ wch: Math.min(18, Math.max(13, label.length * 1.25)) });
      });
      header.push('繳交統計');
      colWidths.push({ wch: 13 });
      rows.push(header);

      sortedStudents.forEach(stu => {
        const row = [stu.className || '', stu.seatNo || '', stu.name || ''];
        const stuSubs = gb.submissions[stu.id] || {};
        let doneCount = 0;
        let missingCount = 0;

        gb.hwColumns.forEach(col => {
          const rec = stuSubs[col.id] || { status: '', reason: '' };
          const st = rec.status || '';
          const reason = rec.reason || '';
          if (st === '已繳交' || st === '已訂正') doneCount += 1;
          if (st === '未繳交') missingCount += 1;
          row.push(st === '未繳交' && reason ? `未繳交（${reason}）` : st);
        });

        row.push(`已交 ${doneCount}/${gb.hwColumns.length}${missingCount > 0 ? `，未交 ${missingCount}` : ''}`);
        rows.push(row);
      });

      const foot = ['繳交人數統計', '', ''];
      gb.hwColumns.forEach(col => {
        let colDone = 0;
        let colMissing = 0;
        sortedStudents.forEach(stu => {
          const st = ((gb.submissions[stu.id] || {})[col.id] || {}).status || '';
          if (st === '已繳交' || st === '已訂正') colDone += 1;
          if (st === '未繳交') colMissing += 1;
        });
        foot.push(`已交 ${colDone}/${sortedStudents.length}${colMissing > 0 ? `（未交 ${colMissing}）` : ''}`);
      });
      foot.push(`共 ${gb.hwColumns.length} 項`);
      rows.push(foot);
    }

    const scopeLabel = scope === 'grades' ? '平時成績' : '作業繳交紀錄';
    const baseName = `${cls.name}_${scopeLabel}_${getTodayStr()}`;

    if (typeof XLSX !== 'undefined' && XLSX.utils) {
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = colWidths;
      ws['!margins'] = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 };
      ws['!pageSetup'] = { paperSize: 9, orientation: 'portrait', fitToWidth: 1, fitToHeight: 0 };
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, scopeLabel.slice(0, 31));
      XLSX.writeFile(wb, `${baseName}.xlsx`);
      closeModal('gbExportModal');
      showToast(`已匯出 A4 直式 Excel「${baseName}.xlsx」`);
    } else {
      const csv = '\uFEFF' + rows
        .map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
        .join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      closeModal('gbExportModal');
      showToast(`已匯出試算表「${baseName}.csv」`);
    }
  }

  function exportGradebookPdf(scope) {
    const cls = getActiveClass();
    const gb = ensureClassGradebook(cls);
    if (gb.students.length === 0) {
      return showToast('目前尚未建立學生名單，無法匯出');
    }
    if (scope === 'grades' && gb.gradeColumns.length === 0) {
      return showToast('目前尚未建立任何考試成績欄位');
    }
    if (scope === 'homework' && gb.hwColumns.length === 0) {
      return showToast('目前尚未建立任何作業繳交欄位');
    }

    const sortedStudents = getSortedGradebookStudents(gb);
    const scopeLabel = scope === 'grades' ? '平時成績表' : '作業繳交紀錄表';
    const docTitle = `${cls.name}｜${scopeLabel}（${getTodayStr()}）`;

    let tableHtml = '';

    if (scope === 'grades') {
      const minCols = 6;
      const blankCount = Math.max(0, minCols - gb.gradeColumns.length);
      const dataColStyle = blankCount > 0 ? ' style="width:84px;"' : '';

      const colGroupHtml = `
        <colgroup>
          <col style="width:44px;" />
          <col style="width:36px;" />
          <col style="width:68px;" />
          ${gb.gradeColumns.map(() => `<col${dataColStyle} />`).join('')}
          ${Array.from({ length: blankCount }, () => '<col style="width:84px;" />').join('')}
          <col style="width:66px;" />
        </colgroup>
      `;

      const headCols = gb.gradeColumns
        .map(col => {
          const passScore = getColPassScore(col);
          const subParts = [col.date || '', `標準 ${passScore}`].filter(Boolean).join('｜');
          return `<th>${escapeHtml(col.title)}<div class="sub">${escapeHtml(subParts)}</div></th>`;
        })
        .join('');
      const blankHeadCols = Array.from({ length: blankCount }, () => '<th class="blank-col">&nbsp;</th>').join('');

      const studentAvgs = [];
      const studentThresholds = [];
      const bodyRows = sortedStudents.map(stu => {
        const stuScores = gb.scores[stu.id] || {};
        const stuNotes = (gb.scoreNotes || {})[stu.id] || {};
        const scoreCells = gb.gradeColumns.map(col => {
          const passScore = getColPassScore(col);
          const origScore = parseNumericScore(stuScores[col.id]);
          const meta = getScoreMeta(gb, stu.id, col.id);
          const note = stuNotes[col.id] || '';

          if (meta.makeupScore !== null) {
            const isFail = meta.makeupScore < passScore;
            const origTag = buildMakeupOriginLabel(origScore, meta);
            return `<td class="${isFail ? 'fail-cell' : ''}">
              <div class="score-num${isFail ? ' fail' : ''}">${meta.makeupScore}</div>
              <div class="makeup-txt">補考（${escapeHtml(origTag)}）</div>
              ${note ? `<div class="note-txt">${escapeHtml(note)}</div>` : ''}
            </td>`;
          }

          if (meta.absent) {
            return `<td>
              <span class="absent-pill">未到考</span>
              ${meta.absentReason ? `<div class="reason-txt">${escapeHtml(meta.absentReason)}</div>` : ''}
              ${note ? `<div class="note-txt">${escapeHtml(note)}</div>` : ''}
            </td>`;
          }

          const isFail = origScore !== null && origScore < passScore;
          return `<td class="${isFail ? 'fail-cell' : ''}">
            <div class="score-num${isFail ? ' fail' : ''}">${origScore !== null ? origScore : '—'}</div>
            ${note ? `<div class="note-txt">${escapeHtml(note)}</div>` : ''}
          </td>`;
        }).join('');
        const blankBodyCells = Array.from({ length: blankCount }, () => '<td class="blank-col">&nbsp;</td>').join('');

        const avg = computeStudentAverage(gb, stu.id);
        const stuThreshold = computeStudentPassThreshold(gb, stu.id);
        if (avg !== null) {
          studentAvgs.push(avg);
          studentThresholds.push(stuThreshold);
        }
        const avgFail = avg !== null && avg < stuThreshold;

        return `<tr>
          <td>${escapeHtml(stu.className || '—')}</td>
          <td>${escapeHtml(stu.seatNo || '—')}</td>
          <td class="stu-name">${escapeHtml(stu.name)}</td>
          ${scoreCells}
          ${blankBodyCells}
          <td class="avg-col${avgFail ? ' fail' : ''}">${avg !== null ? avg.toFixed(1) : '—'}</td>
        </tr>`;
      }).join('');

      const footCols = gb.gradeColumns.map(col => {
        const passScore = getColPassScore(col);
        let sum = 0;
        let count = 0;
        sortedStudents.forEach(stu => {
          const val = getEffectiveScore(gb, stu.id, col.id);
          if (val !== null) {
            sum += val;
            count += 1;
          }
        });
        const colAvg = count > 0 ? sum / count : null;
        return `<td class="${colAvg !== null && colAvg < passScore ? 'fail' : ''}">${colAvg !== null ? colAvg.toFixed(1) : '—'}</td>`;
      }).join('');
      const blankFootCells = Array.from({ length: blankCount }, () => '<td class="blank-col">&nbsp;</td>').join('');

      const overall = studentAvgs.length > 0
        ? studentAvgs.reduce((a, b) => a + b, 0) / studentAvgs.length
        : null;
      const overallThreshold = studentThresholds.length > 0
        ? studentThresholds.reduce((a, b) => a + b, 0) / studentThresholds.length
        : 60;

      tableHtml = `
        <table>
          ${colGroupHtml}
          <thead>
            <tr>
              <th>班級</th>
              <th>座號</th>
              <th>姓名</th>
              ${headCols}
              ${blankHeadCols}
              <th class="avg-col">目前平均</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
          <tfoot>
            <tr>
              <td colspan="3" class="foot-label">目前平均分數</td>
              ${footCols}
              ${blankFootCells}
              <td class="avg-col${overall !== null && overall < overallThreshold ? ' fail' : ''}">${overall !== null ? overall.toFixed(1) : '—'}</td>
            </tr>
          </tfoot>
        </table>
      `;
    } else {
      const minCols = 5;
      const blankCount = Math.max(0, minCols - gb.hwColumns.length);
      const dataColStyle = blankCount > 0 ? ' style="width:99px;"' : '';

      const colGroupHtml = `
        <colgroup>
          <col style="width:44px;" />
          <col style="width:36px;" />
          <col style="width:68px;" />
          ${gb.hwColumns.map(() => `<col${dataColStyle} />`).join('')}
          ${Array.from({ length: blankCount }, () => '<col style="width:99px;" />').join('')}
          <col style="width:75px;" />
        </colgroup>
      `;

      const headCols = gb.hwColumns
        .map(col => `<th>${escapeHtml(col.title)}${col.date ? `<div class="sub">${escapeHtml(col.date)}</div>` : ''}</th>`)
        .join('');
      const blankHeadCols = Array.from({ length: blankCount }, () => '<th class="blank-col">&nbsp;</th>').join('');

      const bodyRows = sortedStudents.map(stu => {
        const stuSubs = gb.submissions[stu.id] || {};
        let doneCount = 0;
        let missingCount = 0;

        const hwCells = gb.hwColumns.map(col => {
          const rec = stuSubs[col.id] || { status: '', reason: '' };
          const st = rec.status || '';
          const reason = rec.reason || '';
          if (st === '已繳交' || st === '已訂正') doneCount += 1;
          if (st === '未繳交') missingCount += 1;
          const stColor = getSubmissionStatusColor(st);
          const stInk = stColor ? getContrastColor(stColor) : '';
          return `<td>
            ${st ? `<span class="hw-pill" style="background:${stColor};color:${stInk}">${escapeHtml(st)}</span>` : '<span class="muted">—</span>'}
            ${st === '未繳交' && reason ? `<div class="reason-txt">${escapeHtml(reason)}</div>` : ''}
          </td>`;
        }).join('');
        const blankBodyCells = Array.from({ length: blankCount }, () => '<td class="blank-col">&nbsp;</td>').join('');

        return `<tr>
          <td>${escapeHtml(stu.className || '—')}</td>
          <td>${escapeHtml(stu.seatNo || '—')}</td>
          <td class="stu-name">${escapeHtml(stu.name)}</td>
          ${hwCells}
          ${blankBodyCells}
          <td class="avg-col">已交 ${doneCount}/${gb.hwColumns.length}${missingCount > 0 ? `<div class="fail">未交 ${missingCount}</div>` : ''}</td>
        </tr>`;
      }).join('');

      const footCols = gb.hwColumns.map(col => {
        let colDone = 0;
        let colMissing = 0;
        sortedStudents.forEach(stu => {
          const st = ((gb.submissions[stu.id] || {})[col.id] || {}).status || '';
          if (st === '已繳交' || st === '已訂正') colDone += 1;
          if (st === '未繳交') colMissing += 1;
        });
        return `<td>已交 ${colDone}/${sortedStudents.length}${colMissing > 0 ? `<div class="fail">未交 ${colMissing}</div>` : ''}</td>`;
      }).join('');
      const blankFootCells = Array.from({ length: blankCount }, () => '<td class="blank-col">&nbsp;</td>').join('');

      tableHtml = `
        <table>
          ${colGroupHtml}
          <thead>
            <tr>
              <th>班級</th>
              <th>座號</th>
              <th>姓名</th>
              ${headCols}
              ${blankHeadCols}
              <th class="avg-col">繳交統計</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
          <tfoot>
            <tr>
              <td colspan="3" class="foot-label">繳交人數統計</td>
              ${footCols}
              ${blankFootCells}
              <td class="avg-col">共 ${gb.hwColumns.length} 項</td>
            </tr>
          </tfoot>
        </table>
      `;
    }

    const printWin = window.open('', '_blank');
    if (!printWin) {
      return showToast('瀏覽器封鎖了彈出視窗，請允許彈出視窗後再匯出 PDF');
    }

    const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(docTitle)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Iansui&family=Noto+Sans+TC:wght@400;600;700&display=swap" rel="stylesheet" />
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 18px 16px 32px;
      font-family: 'Iansui', 'Noto Sans TC', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #2E2B29;
      background: #ECE8E0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .no-print {
      max-width: 210mm;
      margin: 0 auto 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 10px 14px;
      background: #F5F1EA;
      border: 1px solid #DDD5C9;
      border-radius: 8px;
      font-size: 13px;
    }
    .no-print-actions { display: flex; gap: 8px; flex-shrink: 0; }
    .no-print button {
      padding: 6px 14px;
      border-radius: 6px;
      border: 1px solid #C8BFB3;
      background: #FFFFFF;
      color: #33302E;
      font-family: inherit;
      font-size: 13px;
      cursor: pointer;
    }
    .no-print button.primary {
      background: #5B6E5C;
      border-color: #5B6E5C;
      color: #FFFFFF;
    }
    .paper-sheet {
      width: 100%;
      max-width: 210mm;
      min-height: 297mm;
      margin: 0 auto;
      padding: 10mm;
      background: #FFFFFF;
      box-shadow: 0 4px 18px rgba(46, 43, 41, 0.12);
    }
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 10px;
      padding-bottom: 6px;
      border-bottom: 2px solid #5B6E5C;
    }
    .doc-header h1 {
      margin: 0;
      font-size: 18px;
      color: #2E2B29;
    }
    .doc-meta {
      font-size: 11.5px;
      color: #6E6760;
    }
    table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      font-size: 11.5px;
    }
    th, td {
      border: 1px solid #C9C1B6;
      padding: 5px 4px;
      text-align: center;
      vertical-align: middle;
      word-break: break-word;
    }
    thead th {
      background: #F4EFE6;
      font-weight: 600;
    }
    thead th.blank-col {
      background: #F8F5EF;
    }
    thead .sub {
      font-size: 9.5px;
      font-weight: 400;
      color: #776F67;
      margin-top: 2px;
    }
    tfoot td {
      background: #F4EFE6;
      font-weight: 700;
      border-top: 2px solid #8E857B;
    }
    .foot-label { text-align: right; padding-right: 10px; }
    .stu-name { font-weight: 600; white-space: nowrap; }
    .avg-col { background: #FAF7F2; font-weight: 600; }
    .fail { color: #C0392B; font-weight: 700; }
    .fail-cell { background: #FDF2F1; }
    .absent-pill {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 99px;
      font-size: 10.5px;
      font-weight: 600;
      background: #FDECEB;
      color: #B4382C;
    }
    .makeup-txt {
      font-size: 9.5px;
      color: #2E5A80;
      margin-top: 2px;
      word-break: break-word;
    }
    .note-txt {
      font-size: 9.5px;
      color: #6B6259;
      margin-top: 2px;
      word-break: break-word;
    }
    .muted { color: #A69F97; }
    .hw-pill {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 99px;
      font-size: 10.5px;
      font-weight: 600;
    }
    .hw-pill.st-done { background: #EEF4EC; color: #3B553D; }
    .hw-pill.st-missing { background: #FDECEB; color: #B4382C; }
    .hw-pill.st-fix { background: #FCF4E3; color: #8A6218; }
    .hw-pill.st-custom { background: #EDF2F7; color: #3E546B; }
    .reason-txt {
      font-size: 9.5px;
      color: #B4382C;
      margin-top: 2px;
      word-break: break-word;
    }
    tr { page-break-inside: avoid; }
    @media print {
      body {
        padding: 0;
        background: #FFFFFF;
      }
      .no-print { display: none !important; }
      .paper-sheet {
        max-width: none;
        min-height: 0;
        padding: 0;
        box-shadow: none;
      }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <span>已設定為 <strong>A4 直式</strong> 版面：在列印視窗中選擇「另存為 PDF」（iPad 請於預覽頁雙指縮放儲存）即可。</span>
    <div class="no-print-actions">
      <button type="button" class="primary" onclick="window.print()">🖨️ 列印 / 儲存為 A4 直式 PDF</button>
      <button type="button" onclick="window.close()">關閉</button>
    </div>
  </div>
  <div class="paper-sheet">
    <div class="doc-header">
      <h1>${escapeHtml(cls.name)}｜${escapeHtml(scopeLabel)}</h1>
      <div class="doc-meta">人數：${sortedStudents.length} 人｜排序：${escapeHtml(getGbSortLabel(gb.sortBy))}｜匯出日期：${escapeHtml(getTodayStr())}</div>
    </div>
    ${tableHtml}
  </div>
  <script>
    window.addEventListener('load', () => {
      setTimeout(() => { window.print(); }, 350);
    });
  <\/script>
</body>
</html>`;

    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
    closeModal('gbExportModal');
  }

  function renderGradebook(resetScroll = false) {
    const container = document.getElementById('gbTableContainer');
    if (!container) return;

    const prevScrollLeft = resetScroll ? 0 : container.scrollLeft;
    const prevScrollTop = resetScroll ? 0 : container.scrollTop;

    const cls = getActiveClass();
    const gb = ensureClassGradebook(cls);
    const statuses = getSubmissionStatuses();

    if (editingGradeColId && !gb.gradeColumns.some(c => c.id === editingGradeColId)) {
      editingGradeColId = null;
    }
    if (editingHwColId && !gb.hwColumns.some(c => c.id === editingHwColId)) {
      editingHwColId = null;
    }

    const classSelect = document.getElementById('gbClassSelect');
    if (classSelect) {
      classSelect.innerHTML = state.teaching.classes
        .map(c => `<option value="${c.id}"${c.id === cls.id ? ' selected' : ''}>${escapeHtml(c.name)}</option>`)
        .join('');
    }

    document.querySelectorAll('[data-gb-tab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.gbTab === currentGbTab);
    });

    const sortSelect = document.getElementById('gbSortSelect');
    if (sortSelect) sortSelect.value = gb.sortBy || 'seat_asc';

    const addColBtn = document.getElementById('gbAddColumnBtn');
    if (addColBtn) {
      addColBtn.textContent = currentGbTab === 'grades' ? '＋ 新增成績欄' : '＋ 新增作業欄';
    }
    const statusModalBtn = document.getElementById('gbOpenStatusModalBtn');
    if (statusModalBtn) {
      statusModalBtn.classList.toggle('hidden', currentGbTab !== 'homework');
    }

    const redLightStudentsCount = gb.students.filter(s => getStudentAlertDetails(gb, s.id).activeCount > 0).length;
    const statsEl = document.getElementById('gbStatsSummary');
    if (statsEl) {
      statsEl.innerHTML = `${escapeHtml(cls.name)}｜共 ${gb.students.length} 位學生・${gb.gradeColumns.length} 項平時成績・${gb.hwColumns.length} 項作業` +
        (redLightStudentsCount > 0 ? `・<span class="gb-stat-alert">🔴 亮燈 ${redLightStudentsCount} 人</span>` : '');
    }

    const hintEl = document.getElementById('gbHintText');
    if (hintEl) {
      hintEl.textContent = currentGbTab === 'grades'
        ? (editingGradeColId
          ? '編輯模式中：可輸入原始分數、登記「未到考」或「補考」、填寫備註，或點「⚙ 考試資訊」調整及格標準'
          : '提示：名字亮紅燈代表有缺交或未達標項目（點擊名字可查看明細或手動關燈）｜點「✎ 編輯」可修改成績')
        : '提示：名字亮紅燈代表有缺交或未達標項目（點擊名字可查看明細或手動關燈）｜選擇「未繳交」會展開原因欄';
    }

    container.innerHTML = '';

    if (gb.students.length === 0) {
      container.innerHTML = `
        <div class="gb-empty-box">
          <div>「${escapeHtml(cls.name)}」尚未建立學生名單。</div>
          <button type="button" id="gbEmptyAddStuBtn" class="btn-primary">＋ 手動輸入或從 Excel 批量貼上名單</button>
        </div>
      `;
      const btn = document.getElementById('gbEmptyAddStuBtn');
      if (btn) btn.addEventListener('click', () => openModal('gbStudentModal'));
      syncGradebookHScroll();
      return;
    }

    const sortedStudents = getSortedGradebookStudents(gb);
    const isNarrow = window.innerWidth <= 720;
    const fixedLeftWidth = isNarrow ? (52 + 46 + 82) : (68 + 58 + 104);
    const availWidth = Math.max(0, container.clientWidth - 2);

    // ---------- 分頁 1：平時成績（固定欄寬＋自動補齊空白欄） ----------
    if (currentGbTab === 'grades') {
      const stdColW = 126;
      const editColW = 168;
      const rightColW = 98;
      const dataColsWidth = gb.gradeColumns.reduce(
        (sum, col) => sum + (editingGradeColId === col.id ? editColW : stdColW),
        0
      );
      const remaining = availWidth - fixedLeftWidth - rightColW - dataColsWidth;
      const blankCount = remaining >= stdColW ? Math.floor(remaining / stdColW) : 0;
      const totalWidth = fixedLeftWidth + dataColsWidth + blankCount * stdColW + rightColW;

      const table = document.createElement('table');
      table.className = 'gb-table';
      table.style.width = `${totalWidth}px`;

      const thead = document.createElement('thead');
      const headTr = document.createElement('tr');
      headTr.innerHTML = `
        <th class="gb-col-class">班級</th>
        <th class="gb-col-seat">座號</th>
        <th class="gb-col-name">姓名</th>
      `;

      gb.gradeColumns.forEach(col => {
        const isEditing = editingGradeColId === col.id;
        const passScore = getColPassScore(col);
        const th = document.createElement('th');
        th.className = `gb-grade-col${isEditing ? ' is-editing-col' : ''}`;

        const metaHtml = `
          <div class="gb-col-meta-row">
            ${col.date ? `<span class="gb-col-date">${escapeHtml(col.date)}</span>` : ''}
            <span class="gb-col-pass-tag" title="此考試及格標準：${passScore} 分（低於此分標紅字）">標準 ${passScore}</span>
          </div>
        `;

        if (isEditing) {
          th.innerHTML = `
            <div class="gb-col-head-wrap">
              <div class="gb-col-head-title">${escapeHtml(col.title)}</div>
              ${metaHtml}
              <div class="gb-col-head-actions">
                <button type="button" class="gb-col-mini-btn" data-edit-col-info title="修改考試名稱、日期、及格標準或刪除此欄">⚙ 考試資訊</button>
                <button type="button" class="gb-col-mini-btn is-done-btn" data-exit-edit-col title="結束編輯此欄">✓ 完成</button>
              </div>
            </div>
          `;
          th.querySelector('[data-edit-col-info]').addEventListener('click', () => openGbColumnModal('grades', col));
          th.querySelector('[data-exit-edit-col]').addEventListener('click', () => {
            editingGradeColId = null;
            renderGradebook();
          });
        } else {
          th.innerHTML = `
            <div class="gb-col-head-wrap">
              <div class="gb-col-head-title">${escapeHtml(col.title)}</div>
              ${metaHtml}
              <div class="gb-col-head-actions">
                <button type="button" class="gb-col-mini-btn" data-enter-edit-col title="開啟編輯介面（修改分數、未到考、補考、備註與及格標準）">✎ 編輯</button>
              </div>
            </div>
          `;
          th.querySelector('[data-enter-edit-col]').addEventListener('click', () => {
            editingGradeColId = col.id;
            renderGradebook();
          });
        }

        headTr.appendChild(th);
      });

      for (let b = 0; b < blankCount; b++) {
        const thBlank = document.createElement('th');
        thBlank.className = 'gb-blank-col';
        thBlank.innerHTML = `<button type="button" class="gb-blank-head-btn${b === 0 ? ' is-first' : ''}" title="點擊新增考試項目">${b === 0 ? '＋ 新增考試' : '尚未建立'}</button>`;
        thBlank.querySelector('button').addEventListener('click', () => openGbColumnModal('grades', null));
        headTr.appendChild(thBlank);
      }

      const thAvg = document.createElement('th');
      thAvg.className = 'gb-col-avg-col';
      thAvg.textContent = '目前平均';
      headTr.appendChild(thAvg);
      thead.appendChild(headTr);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      sortedStudents.forEach((stu, rowIdx) => {
        const tr = document.createElement('tr');
        const tdClass = document.createElement('td');
        tdClass.className = 'gb-col-class';
        tdClass.textContent = stu.className || '—';

        const tdSeat = document.createElement('td');
        tdSeat.className = 'gb-col-seat';
        tdSeat.textContent = stu.seatNo || '—';

        const tdName = document.createElement('td');
        tdName.className = 'gb-col-name';
        tdName.dataset.stuNameCell = stu.id;
        tdName.appendChild(createStudentNameCellButton(gb, stu));

        tr.appendChild(tdClass);
        tr.appendChild(tdSeat);
        tr.appendChild(tdName);

        const stuScores = gb.scores[stu.id] || {};
        const stuNotes = (gb.scoreNotes || {})[stu.id] || {};

        gb.gradeColumns.forEach((col, colIdx) => {
          const isEditing = editingGradeColId === col.id;
          const passScore = getColPassScore(col);
          const td = document.createElement('td');
          td.className = `gb-score-cell${isEditing ? ' is-editing-col' : ''}`;
          const origScore = parseNumericScore(stuScores[col.id]);
          const meta = getScoreMeta(gb, stu.id, col.id);
          const noteText = stuNotes[col.id] || '';

          if (isEditing) {
            const editWrap = document.createElement('div');
            editWrap.className = 'gb-score-edit-wrap';

            const input = document.createElement('input');
            input.type = 'number';
            input.inputMode = 'decimal';
            input.step = 'any';
            input.min = '0';
            input.className = `gb-score-input${origScore !== null && origScore < passScore ? ' is-fail' : ''}`;
            input.value = origScore !== null ? String(origScore) : '';
            input.placeholder = meta.absent ? '已登記未到考' : '原始分數';
            input.disabled = meta.absent && origScore === null;
            if (meta.makeupScore !== null) {
              input.title = `此欄保留原始成績；目前檢視與平均已採計補考成績（${meta.makeupScore} 分）`;
            }
            input.dataset.rowIdx = rowIdx;
            input.dataset.colIdx = colIdx;

            input.addEventListener('input', () => {
              const parsed = parseNumericScore(input.value);
              if (!gb.scores[stu.id]) gb.scores[stu.id] = {};
              if (parsed === null) {
                delete gb.scores[stu.id][col.id];
              } else {
                gb.scores[stu.id][col.id] = parsed;
              }
              input.classList.toggle('is-fail', parsed !== null && parsed < passScore);
              updateGradeAveragesInPlace(gb);
              saveState();
            });

            input.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                for (let nextRow = rowIdx + 1; nextRow < sortedStudents.length; nextRow++) {
                  const nextInput = tbody.querySelector(`input[data-row-idx="${nextRow}"][data-col-idx="${colIdx}"]:not(:disabled)`);
                  if (nextInput) {
                    nextInput.focus();
                    nextInput.select();
                    break;
                  }
                }
              }
            });

            const btnRow = document.createElement('div');
            btnRow.className = 'gb-cell-btn-row';

            const absentBtn = document.createElement('button');
            absentBtn.type = 'button';
            absentBtn.className = `gb-cell-sub-btn${meta.absent ? ' is-absent-active' : ''}`;
            absentBtn.textContent = '未到考';
            absentBtn.title = meta.absent
              ? `未到考原因：${meta.absentReason || '未填'}\n點擊修改原因或取消未到考`
              : '登記未到考並填寫原因';
            absentBtn.addEventListener('click', () => openGbAbsentModal(stu, col));

            const makeupBtn = document.createElement('button');
            makeupBtn.type = 'button';
            makeupBtn.className = `gb-cell-sub-btn${meta.makeupScore !== null ? ' is-makeup-active' : ''}`;
            makeupBtn.textContent = meta.makeupScore !== null ? `補考 ${meta.makeupScore}` : '補考';
            makeupBtn.title = meta.makeupScore !== null
              ? `補考成績：${meta.makeupScore} 分（${buildMakeupOriginLabel(origScore, meta)}）\n點擊修改或清除`
              : '登記補考成績（保留原成績並以補考計平均）';
            makeupBtn.addEventListener('click', () => openGbMakeupModal(stu, col));

            btnRow.appendChild(absentBtn);
            btnRow.appendChild(makeupBtn);

            const noteBtn = document.createElement('button');
            noteBtn.type = 'button';
            noteBtn.className = `gb-note-btn${noteText ? ' has-note' : ''}`;
            noteBtn.textContent = noteText ? `📝 ${noteText}` : '＋ 備註';
            noteBtn.title = noteText ? `備註：${noteText}\n點擊編輯備註` : '新增此生此科備註';
            noteBtn.addEventListener('click', () => openGbScoreNoteModal(stu, col));

            editWrap.appendChild(input);
            editWrap.appendChild(btnRow);
            editWrap.appendChild(noteBtn);
            td.appendChild(editWrap);
          } else {
            const viewWrap = document.createElement('div');
            viewWrap.className = 'gb-score-view';

            if (meta.makeupScore !== null) {
              const valDiv = document.createElement('div');
              valDiv.className = `gb-score-val${meta.makeupScore < passScore ? ' is-fail' : ''}`;
              valDiv.textContent = String(meta.makeupScore);
              viewWrap.appendChild(valDiv);

              const makeupTag = document.createElement('div');
              makeupTag.className = 'gb-makeup-tag';
              const origLabel = buildMakeupOriginLabel(origScore, meta);
              makeupTag.textContent = `補考｜${origLabel}`;
              makeupTag.title = `補考成績：${meta.makeupScore} 分（${origLabel}）`;
              viewWrap.appendChild(makeupTag);
            } else if (meta.absent) {
              const absBadge = document.createElement('span');
              absBadge.className = 'gb-absent-badge';
              absBadge.textContent = '未到考';
              absBadge.title = meta.absentReason ? `未到考原因：${meta.absentReason}` : '未到考';
              viewWrap.appendChild(absBadge);

              if (meta.absentReason) {
                const reasonDiv = document.createElement('div');
                reasonDiv.className = 'gb-absent-reason';
                reasonDiv.textContent = meta.absentReason;
                reasonDiv.title = `未到考原因：${meta.absentReason}`;
                viewWrap.appendChild(reasonDiv);
              }
            } else {
              const valDiv = document.createElement('div');
              valDiv.className = `gb-score-val${origScore === null ? ' is-empty' : (origScore < passScore ? ' is-fail' : '')}`;
              valDiv.textContent = origScore !== null ? String(origScore) : '—';
              viewWrap.appendChild(valDiv);
            }

            if (noteText) {
              const noteDiv = document.createElement('div');
              noteDiv.className = 'gb-score-note-preview';
              noteDiv.textContent = noteText;
              noteDiv.title = `備註：${noteText}`;
              viewWrap.appendChild(noteDiv);
            }

            td.appendChild(viewWrap);
          }

          tr.appendChild(td);
        });

        for (let b = 0; b < blankCount; b++) {
          const tdBlank = document.createElement('td');
          tdBlank.className = 'gb-blank-col gb-blank-cell';
          tr.appendChild(tdBlank);
        }

        const avg = computeStudentAverage(gb, stu.id);
        const stuThreshold = computeStudentPassThreshold(gb, stu.id);
        const tdAvg = document.createElement('td');
        tdAvg.className = `gb-col-avg-col gb-avg-value${avg !== null && avg < stuThreshold ? ' is-fail' : ''}`;
        tdAvg.dataset.stuAvgId = stu.id;
        tdAvg.textContent = avg !== null ? avg.toFixed(1) : '—';
        tr.appendChild(tdAvg);

        tbody.appendChild(tr);
      });
      table.appendChild(tbody);

      const tfoot = document.createElement('tfoot');
      const footTr = document.createElement('tr');
      const tdFootLabel = document.createElement('td');
      tdFootLabel.colSpan = 3;
      tdFootLabel.className = 'gb-foot-label';
      tdFootLabel.textContent = '目前平均分數';
      footTr.appendChild(tdFootLabel);

      gb.gradeColumns.forEach(col => {
        const td = document.createElement('td');
        td.className = 'gb-avg-value';
        td.dataset.colAvgId = col.id;
        td.textContent = '—';
        footTr.appendChild(td);
      });

      for (let b = 0; b < blankCount; b++) {
        const tdBlank = document.createElement('td');
        tdBlank.className = 'gb-blank-col gb-blank-cell';
        tdBlank.textContent = '—';
        footTr.appendChild(tdBlank);
      }

      const tdOverall = document.createElement('td');
      tdOverall.className = 'gb-col-avg-col gb-avg-value';
      tdOverall.dataset.overallAvg = '1';
      tdOverall.textContent = '—';
      footTr.appendChild(tdOverall);

      tfoot.appendChild(footTr);
      table.appendChild(tfoot);
      container.appendChild(table);
      updateGradeAveragesInPlace(gb);

      container.scrollLeft = prevScrollLeft;
      container.scrollTop = prevScrollTop;
      requestAnimationFrame(syncGradebookHScroll);
      return;
    }

    // ---------- 分頁 2：作業繳交紀錄（固定欄寬＋自動補齊空白欄） ----------
    const hwColW = 162;
    const hwRightColW = 112;
    const hwDataWidth = gb.hwColumns.length * hwColW;
    const hwRemaining = availWidth - fixedLeftWidth - hwRightColW - hwDataWidth;
    const hwBlankCount = hwRemaining >= hwColW ? Math.floor(hwRemaining / hwColW) : 0;
    const hwTotalWidth = fixedLeftWidth + hwDataWidth + hwBlankCount * hwColW + hwRightColW;

    const table = document.createElement('table');
    table.className = 'gb-table';
    table.style.width = `${hwTotalWidth}px`;

    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    headTr.innerHTML = `
      <th class="gb-col-class">班級</th>
      <th class="gb-col-seat">座號</th>
      <th class="gb-col-name">姓名</th>
    `;

    gb.hwColumns.forEach(col => {
      const isEditing = editingHwColId === col.id;
      const th = document.createElement('th');
      th.className = `gb-hw-col${isEditing ? ' is-editing-col' : ''}`;

      if (isEditing) {
        const bulkOpts = ['<option value="">⚡ 全班一鍵設為...</option>']
          .concat(statuses.map(st => `<option value="${escapeHtml(st)}">全班設為：${escapeHtml(st)}</option>`))
          .concat(['<option value="__CLEAR__">全班清空為未登記</option>'])
          .join('');
        th.innerHTML = `
          <div class="gb-col-head-wrap">
            <div class="gb-col-head-title">${escapeHtml(col.title)}</div>
            ${col.date ? `<span class="gb-col-date">${escapeHtml(col.date)}</span>` : ''}
            <div class="gb-col-head-actions">
              <button type="button" class="gb-col-mini-btn" data-edit-hw-info title="修改作業名稱、日期或刪除此欄">⚙ 作業資訊</button>
              <button type="button" class="gb-col-mini-btn is-done-btn" data-exit-edit-hw title="結束編輯此欄">✓ 完成</button>
            </div>
            <select class="gb-hw-bulk-select" title="一鍵把本項作業全班學生設為同一狀態">${bulkOpts}</select>
          </div>
        `;
        th.querySelector('[data-edit-hw-info]').addEventListener('click', () => openGbColumnModal('homework', col));
        th.querySelector('[data-exit-edit-hw]').addEventListener('click', () => {
          editingHwColId = null;
          renderGradebook();
        });
        th.querySelector('.gb-hw-bulk-select').addEventListener('change', (e) => {
          const picked = e.target.value;
          e.target.value = '';
          if (!picked) return;
          const label = picked === '__CLEAR__' ? '未登記（清空）' : `「${picked}」`;
          if (!confirm(`確定要將「${col.title}」的全班 ${gb.students.length} 位學生全部設為 ${label} 嗎？`)) return;
          gb.students.forEach(stu => {
            if (!gb.submissions[stu.id]) gb.submissions[stu.id] = {};
            if (picked === '__CLEAR__') {
              delete gb.submissions[stu.id][col.id];
            } else {
              gb.submissions[stu.id][col.id] = { status: picked, reason: '' };
            }
          });
          saveState();
          renderGradebook();
          showToast(`已將「${col.title}」全班設為 ${label}`);
        });
      } else {
        th.innerHTML = `
          <div class="gb-col-head-wrap">
            <div class="gb-col-head-title">${escapeHtml(col.title)}</div>
            ${col.date ? `<span class="gb-col-date">${escapeHtml(col.date)}</span>` : ''}
            <div class="gb-col-head-actions">
              <button type="button" class="gb-col-mini-btn" data-enter-edit-hw title="開啟編輯模式（修改繳交狀態、未繳原因與全班一鍵套用）">✎ 編輯</button>
            </div>
          </div>
        `;
        th.querySelector('[data-enter-edit-hw]').addEventListener('click', () => {
          editingHwColId = col.id;
          renderGradebook();
        });
      }
      headTr.appendChild(th);
    });

    for (let b = 0; b < hwBlankCount; b++) {
      const thBlank = document.createElement('th');
      thBlank.className = 'gb-blank-col is-hw';
      thBlank.innerHTML = `<button type="button" class="gb-blank-head-btn${b === 0 ? ' is-first' : ''}" title="點擊新增作業項目">${b === 0 ? '＋ 新增作業' : '尚未建立'}</button>`;
      thBlank.querySelector('button').addEventListener('click', () => openGbColumnModal('homework', null));
      headTr.appendChild(thBlank);
    }

    const thStat = document.createElement('th');
    thStat.className = 'gb-hw-stat-cell';
    thStat.textContent = '繳交統計';
    headTr.appendChild(thStat);
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    sortedStudents.forEach(stu => {
      const tr = document.createElement('tr');
      const tdClass = document.createElement('td');
      tdClass.className = 'gb-col-class';
      tdClass.textContent = stu.className || '—';

      const tdSeat = document.createElement('td');
      tdSeat.className = 'gb-col-seat';
      tdSeat.textContent = stu.seatNo || '—';

      const tdName = document.createElement('td');
      tdName.className = 'gb-col-name';
      tdName.dataset.stuNameCell = stu.id;
      tdName.appendChild(createStudentNameCellButton(gb, stu));

      tr.appendChild(tdClass);
      tr.appendChild(tdSeat);
      tr.appendChild(tdName);

      const stuSubs = gb.submissions[stu.id] || {};
      let doneCount = 0;
      let missingCount = 0;

      gb.hwColumns.forEach(col => {
        const rec = stuSubs[col.id] || { status: '', reason: '' };
        const curStatus = rec.status || '';
        const curReason = rec.reason || '';
        const isMuted = isHwStatusRedLight(curStatus) && isAlertMuted(gb, 'homework', stu.id, col.id);
        if (curStatus === '已繳交' || curStatus === '已訂正') doneCount += 1;
        if (curStatus === '未繳交') missingCount += 1;

        const isEditing = editingHwColId === col.id;
        const td = document.createElement('td');
        td.className = `gb-hw-cell${isEditing ? ' is-editing-col' : ''}`;
        const stColor = getSubmissionStatusColor(curStatus);
        const stInk = stColor ? getContrastColor(stColor) : '';

        if (!isEditing) {
          const viewWrap = document.createElement('div');
          viewWrap.className = 'gb-hw-view-wrap';
          if (curStatus) {
            const pill = document.createElement('span');
            pill.className = 'gb-hw-pill';
            pill.style.backgroundColor = stColor;
            pill.style.color = stInk;
            pill.textContent = curStatus;
            viewWrap.appendChild(pill);
            if (curStatus === '未繳交' && curReason) {
              const rDiv = document.createElement('div');
              rDiv.className = 'gb-hw-reason-preview';
              rDiv.textContent = curReason;
              rDiv.title = curReason;
              viewWrap.appendChild(rDiv);
            }
          } else {
            viewWrap.innerHTML = '<span class="gb-score-val is-empty">—</span>';
          }
          if (isMuted) {
            const mutedTag = document.createElement('span');
            mutedTag.className = 'gb-hw-muted-tag';
            mutedTag.textContent = '🔕 已關燈';
            viewWrap.appendChild(mutedTag);
          }
          td.appendChild(viewWrap);
          tr.appendChild(td);
          return;
        }

        const inner = document.createElement('div');
        inner.className = 'gb-hw-cell-inner';

        const sel = document.createElement('select');
        sel.className = 'gb-hw-select';
        if (curStatus && stColor) {
          sel.style.backgroundColor = stColor;
          sel.style.color = stInk;
        }

        const optionsHtml = ['<option value="">— 未登記</option>']
          .concat(statuses.map(st => `<option value="${escapeHtml(st)}"${st === curStatus ? ' selected' : ''}>${escapeHtml(st)}</option>`));
        if (curStatus && !statuses.includes(curStatus)) {
          optionsHtml.push(`<option value="${escapeHtml(curStatus)}" selected>${escapeHtml(curStatus)}</option>`);
        }
        sel.innerHTML = optionsHtml.join('');
        sel.value = curStatus;

        const reasonInput = document.createElement('input');
        reasonInput.type = 'text';
        reasonInput.className = `gb-reason-input${curReason ? '' : ' is-missing'}${curStatus === '未繳交' ? '' : ' hidden'}`;
        reasonInput.value = curReason;
        reasonInput.placeholder = '請填寫未繳原因...';

        sel.addEventListener('change', () => {
          const picked = sel.value;
          if (picked === '__ADD_NEW__') {
            sel.value = curStatus;
            openGbStatusModal({ studentId: stu.id, colId: col.id });
            return;
          }

          if (!gb.submissions[stu.id]) gb.submissions[stu.id] = {};
          if (!picked) {
            delete gb.submissions[stu.id][col.id];
          } else {
            const prevReason = (gb.submissions[stu.id][col.id] && gb.submissions[stu.id][col.id].reason) || '';
            gb.submissions[stu.id][col.id] = {
              status: picked,
              reason: picked === '未繳交' ? prevReason : ''
            };
          }
          saveState();
          renderGradebook();

          if (picked === '未繳交') {
            setTimeout(() => {
              const targetInput = document.querySelector(`[data-reason-stu="${stu.id}"][data-reason-col="${col.id}"]`);
              if (targetInput) targetInput.focus();
            }, 30);
          }
        });

        reasonInput.dataset.reasonStu = stu.id;
        reasonInput.dataset.reasonCol = col.id;
        reasonInput.addEventListener('input', () => {
          if (!gb.submissions[stu.id]) gb.submissions[stu.id] = {};
          gb.submissions[stu.id][col.id] = {
            status: '未繳交',
            reason: reasonInput.value.trim()
          };
          reasonInput.classList.toggle('is-missing', !reasonInput.value.trim());
          saveState();
        });

        inner.appendChild(sel);
        inner.appendChild(reasonInput);

        if (isMuted) {
          const mutedTag = document.createElement('span');
          mutedTag.className = 'gb-hw-muted-tag';
          mutedTag.textContent = '🔕 已關燈';
          mutedTag.title = '已手動關閉此作業的紅燈警示（點擊學生名字可恢復亮燈）';
          inner.appendChild(mutedTag);
        }

        td.appendChild(inner);
        tr.appendChild(td);
      });

      for (let b = 0; b < hwBlankCount; b++) {
        const tdBlank = document.createElement('td');
        tdBlank.className = 'gb-blank-col is-hw gb-blank-cell';
        tr.appendChild(tdBlank);
      }

      const tdStat = document.createElement('td');
      tdStat.className = 'gb-hw-stat-cell';
      if (gb.hwColumns.length === 0) {
        tdStat.textContent = '—';
      } else {
        tdStat.innerHTML = `已交 ${doneCount}/${gb.hwColumns.length}` +
          (missingCount > 0 ? `<div class="gb-stat-alert">未交 ${missingCount}</div>` : '');
      }
      tr.appendChild(tdStat);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    const tfoot = document.createElement('tfoot');
    const footTr = document.createElement('tr');
    const tdFootLabel = document.createElement('td');
    tdFootLabel.colSpan = 3;
    tdFootLabel.className = 'gb-foot-label';
    tdFootLabel.textContent = '繳交人數統計';
    footTr.appendChild(tdFootLabel);

    gb.hwColumns.forEach(col => {
      let colDone = 0;
      let colMissing = 0;
      gb.students.forEach(stu => {
        const st = ((gb.submissions[stu.id] || {})[col.id] || {}).status || '';
        if (st === '已繳交' || st === '已訂正') colDone += 1;
        if (st === '未繳交') colMissing += 1;
      });
      const td = document.createElement('td');
      td.innerHTML = `已交 ${colDone}/${gb.students.length}` +
        (colMissing > 0 ? ` <span class="gb-stat-alert">(未交 ${colMissing})</span>` : '');
      footTr.appendChild(td);
    });

    for (let b = 0; b < hwBlankCount; b++) {
      const tdBlank = document.createElement('td');
      tdBlank.className = 'gb-blank-col is-hw gb-blank-cell';
      tdBlank.textContent = '—';
      footTr.appendChild(tdBlank);
    }

    const tdTotalFoot = document.createElement('td');
    tdTotalFoot.className = 'gb-hw-stat-cell';
    tdTotalFoot.textContent = `共 ${gb.hwColumns.length} 項`;
    footTr.appendChild(tdTotalFoot);

    tfoot.appendChild(footTr);
    table.appendChild(tfoot);
    container.appendChild(table);

    container.scrollLeft = prevScrollLeft;
    container.scrollTop = prevScrollTop;
    requestAnimationFrame(syncGradebookHScroll);
  }

  function initGradebook() {
    on('openGradebookBtn', 'click', openGradebook);
    on('closeGradebookBtn', 'click', closeGradebook);

    // 紅燈明細彈窗內「編輯學生資料」切換鈕
    on('gbAlertEditStuBtn', 'click', () => {
      if (!activeAlertStudentId) return;
      const gb = ensureClassGradebook(getActiveClass());
      const stu = gb.students.find(s => s.id === activeAlertStudentId);
      closeModal('gbStudentAlertModal');
      if (stu) openGbEditStudentModal(stu);
    });

    // 橫向拖曳捲動控制（滑桿＋左右鍵＋表格原生捲軸雙向同步）
    on('gbTableContainer', 'scroll', syncGradebookHScroll);
    on('gbScrollRange', 'input', (e) => {
      const container = document.getElementById('gbTableContainer');
      if (container) {
        container.scrollLeft = Number(e.target.value) || 0;
        syncGradebookHScroll();
      }
    });
    on('gbScrollLeftBtn', 'click', () => {
      const container = document.getElementById('gbTableContainer');
      if (container) container.scrollBy({ left: -260, behavior: 'smooth' });
    });
    on('gbScrollRightBtn', 'click', () => {
      const container = document.getElementById('gbTableContainer');
      if (container) container.scrollBy({ left: 260, behavior: 'smooth' });
    });

    window.addEventListener('resize', () => {
      if (!isGradebookOpen) return;
      if (window.innerWidth === lastGbViewportWidth) return;
      lastGbViewportWidth = window.innerWidth;
      clearTimeout(gbResizeTimer);
      gbResizeTimer = setTimeout(() => renderGradebook(false), 120);
    });

    on('gbClassSelect', 'change', (e) => {
      state.teaching.activeClassId = e.target.value;
      editingGradeColId = null;
      editingHwColId = null;
      activeAlertStudentId = null;
      selectedPlanIds.clear();
      movingPlanId = null;
      saveState();
      renderTeaching();
      renderGradebook(true);
    });

    document.querySelectorAll('[data-gb-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentGbTab = btn.dataset.gbTab;
        editingGradeColId = null;
        editingHwColId = null;
        renderGradebook(true);
      });
    });

    on('gbSortSelect', 'change', (e) => {
      const gb = ensureClassGradebook(getActiveClass());
      gb.sortBy = e.target.value;
      saveState();
      renderGradebook();
    });

    on('gbOpenStudentModalBtn', 'click', () => {
      const cls = getActiveClass();
      const defClassEl = document.getElementById('gbExcelDefaultClass');
      if (defClassEl && !defClassEl.value) defClassEl.value = '';
      const manualClassEl = document.getElementById('gbManualClass');
      if (manualClassEl && !manualClassEl.value && cls) manualClassEl.placeholder = `例如：${cls.name}`;
      openModal('gbStudentModal');
    });

    on('gbAddColumnBtn', 'click', () => openGbColumnModal(currentGbTab, null));
    on('gbOpenStatusModalBtn', 'click', () => openGbStatusModal(null));

    on('gbNewStatusColorInput', 'input', (e) => {
      const picked = (e.target.value || '').toLowerCase();
      document.querySelectorAll('#gbNewStatusColorPresets .swatch').forEach(s => {
        s.classList.toggle('active', (s.dataset.color || '').toLowerCase() === picked);
      });
    });

    on('gbStatusCustomColorInput', 'change', (e) => {
      const target = document.getElementById('gbStatusColorTarget').value;
      if (target) applyGbStatusColor(target, e.target.value);
    });

    // 匯出視窗（自動選取目前所在分頁）
    on('gbExportBtn', 'click', () => {
      const cls = getActiveClass();
      const clsEl = document.getElementById('gbExportClassName');
      if (clsEl) clsEl.textContent = cls.name;
      const radio = document.querySelector(`input[name="gbExportScope"][value="${currentGbTab}"]`);
      if (radio) radio.checked = true;
      openModal('gbExportModal');
    });

    on('gbExportExcelBtn', 'click', () => {
      const checked = document.querySelector('input[name="gbExportScope"]:checked');
      exportGradebookExcel(checked ? checked.value : currentGbTab);
    });

    on('gbExportPdfBtn', 'click', () => {
      const checked = document.querySelector('input[name="gbExportScope"]:checked');
      exportGradebookPdf(checked ? checked.value : currentGbTab);
    });

    // 單科考試備註儲存與清除
    on('gbSaveScoreNoteBtn', 'click', () => {
      const stuId = document.getElementById('gbScoreNoteStuId').value;
      const colId = document.getElementById('gbScoreNoteColId').value;
      const text = document.getElementById('gbScoreNoteInput').value.trim();
      const gb = ensureClassGradebook(getActiveClass());
      if (!gb.scoreNotes[stuId]) gb.scoreNotes[stuId] = {};
      if (text) {
        gb.scoreNotes[stuId][colId] = text;
      } else {
        delete gb.scoreNotes[stuId][colId];
      }
      saveState();
      renderGradebook();
      closeModal('gbScoreNoteModal');
      showToast(text ? '已儲存考試備註' : '已清除考試備註');
    });

    on('gbClearScoreNoteBtn', 'click', () => {
      const stuId = document.getElementById('gbScoreNoteStuId').value;
      const colId = document.getElementById('gbScoreNoteColId').value;
      const gb = ensureClassGradebook(getActiveClass());
      if (gb.scoreNotes[stuId]) delete gb.scoreNotes[stuId][colId];
      saveState();
      renderGradebook();
      closeModal('gbScoreNoteModal');
      showToast('已清除考試備註');
    });

    // 未到考登記（必填原因）與取消
    const saveAbsentRecord = () => {
      const stuId = document.getElementById('gbAbsentStuId').value;
      const colId = document.getElementById('gbAbsentColId').value;
      const reasonEl = document.getElementById('gbAbsentReasonInput');
      const reason = reasonEl.value.trim();
      if (!reason) {
        reasonEl.focus();
        return showToast('請輸入未到考原因');
      }
      const gb = ensureClassGradebook(getActiveClass());
      const curMeta = getScoreMeta(gb, stuId, colId);
      setScoreMeta(gb, stuId, colId, {
        absent: true,
        absentReason: reason,
        makeupScore: curMeta.makeupScore
      });
      saveState();
      renderGradebook();
      closeModal('gbAbsentModal');
      showToast('已登記未到考');
    };

    on('gbSaveAbsentBtn', 'click', saveAbsentRecord);
    on('gbAbsentReasonInput', 'keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveAbsentRecord();
      }
    });

    on('gbCancelAbsentBtn', 'click', () => {
      const stuId = document.getElementById('gbAbsentStuId').value;
      const colId = document.getElementById('gbAbsentColId').value;
      const gb = ensureClassGradebook(getActiveClass());
      const curMeta = getScoreMeta(gb, stuId, colId);
      setScoreMeta(gb, stuId, colId, {
        absent: false,
        absentReason: '',
        makeupScore: curMeta.makeupScore
      });
      saveState();
      renderGradebook();
      closeModal('gbAbsentModal');
      showToast('已取消未到考登記');
    });

    // 補考成績儲存（保留原成績與未到考紀錄）與清除
    const saveMakeupRecord = () => {
      const stuId = document.getElementById('gbMakeupStuId').value;
      const colId = document.getElementById('gbMakeupColId').value;
      const scoreEl = document.getElementById('gbMakeupScoreInput');
      const parsed = parseNumericScore(scoreEl.value);
      if (parsed === null) {
        scoreEl.focus();
        return showToast('請輸入有效的補考分數');
      }
      const gb = ensureClassGradebook(getActiveClass());
      const curMeta = getScoreMeta(gb, stuId, colId);
      setScoreMeta(gb, stuId, colId, {
        absent: curMeta.absent,
        absentReason: curMeta.absentReason,
        makeupScore: parsed
      });
      saveState();
      renderGradebook();
      closeModal('gbMakeupModal');
      showToast(`已登記補考成績 ${parsed} 分（已保留原始紀錄）`);
    };

    on('gbSaveMakeupBtn', 'click', saveMakeupRecord);
    on('gbMakeupScoreInput', 'keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveMakeupRecord();
      }
    });

    on('gbClearMakeupBtn', 'click', () => {
      const stuId = document.getElementById('gbMakeupStuId').value;
      const colId = document.getElementById('gbMakeupColId').value;
      const gb = ensureClassGradebook(getActiveClass());
      const curMeta = getScoreMeta(gb, stuId, colId);
      setScoreMeta(gb, stuId, colId, {
        absent: curMeta.absent,
        absentReason: curMeta.absentReason,
        makeupScore: null
      });
      saveState();
      renderGradebook();
      closeModal('gbMakeupModal');
      showToast('已清除補考成績，恢復原成績紀錄');
    });

    // 手動輸入／Excel 批量貼上模式切換
    document.querySelectorAll('[data-gb-stu-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.gbStuMode;
        document.querySelectorAll('[data-gb-stu-mode]').forEach(b => b.classList.toggle('active', b === btn));
        document.getElementById('gbStuManualPane').classList.toggle('hidden', mode !== 'manual');
        document.getElementById('gbStuExcelPane').classList.toggle('hidden', mode !== 'excel');
      });
    });

    // 手動新增單筆學生
    const addSingleStudent = () => {
      const cls = getActiveClass();
      const gb = ensureClassGradebook(cls);
      const classEl = document.getElementById('gbManualClass');
      const seatEl = document.getElementById('gbManualSeat');
      const nameEl = document.getElementById('gbManualName');
      const name = nameEl.value.trim();
      if (!name) {
        nameEl.focus();
        return showToast('請輸入學生姓名');
      }

      gb.students.push({
        id: uid('stu'),
        className: classEl.value.trim(),
        seatNo: seatEl.value.trim().replace(/號$/, ''),
        name
      });

      const seatNum = parseInt(seatEl.value.trim(), 10);
      seatEl.value = !Number.isNaN(seatNum) ? String(seatNum + 1) : '';
      nameEl.value = '';
      nameEl.focus();

      saveState();
      renderGradebook();
      showToast(`已新增學生「${name}」`);
    };

    on('gbAddSingleStudentBtn', 'click', addSingleStudent);
    on('gbManualName', 'keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addSingleStudent();
      }
    });

    // Excel 批量貼上即時筆數預覽與匯入
    const updateExcelHint = () => {
      const raw = document.getElementById('gbExcelTextarea').value;
      const defCls = document.getElementById('gbExcelDefaultClass').value.trim();
      const parsed = parseExcelStudentRows(raw, defCls);
      const hintEl = document.getElementById('gbExcelPreviewHint');
      if (hintEl) {
        hintEl.textContent = parsed.length > 0
          ? `已辨識出 ${parsed.length} 位學生（首筆：${parsed[0].className || '未填班級'} ${parsed[0].seatNo || '-'}號 ${parsed[0].name}）`
          : '系統會自動偵測 Tab / 逗號分隔，並略過表頭列。';
      }
    };

    on('gbExcelTextarea', 'input', updateExcelHint);
    on('gbExcelDefaultClass', 'input', updateExcelHint);

    on('gbImportExcelBtn', 'click', () => {
      const rawEl = document.getElementById('gbExcelTextarea');
      const defCls = document.getElementById('gbExcelDefaultClass').value.trim();
      const parsed = parseExcelStudentRows(rawEl.value, defCls);
      if (parsed.length === 0) {
        return showToast('請先貼上有效的學生名單');
      }

      const gb = ensureClassGradebook(getActiveClass());
      parsed.forEach(stu => {
        gb.students.push({
          id: uid('stu'),
          className: stu.className,
          seatNo: stu.seatNo,
          name: stu.name
        });
      });

      rawEl.value = '';
      updateExcelHint();
      saveState();
      renderGradebook();
      closeModal('gbStudentModal');
      showToast(`已批量匯入 ${parsed.length} 位學生`);
    });

    // 編輯／刪除單一學生
    on('gbSaveStudentBtn', 'click', () => {
      const id = document.getElementById('gbEditStudentId').value;
      const gb = ensureClassGradebook(getActiveClass());
      const stu = gb.students.find(s => s.id === id);
      if (!stu) return;
      const name = document.getElementById('gbEditStuName').value.trim();
      if (!name) return showToast('學生姓名不可為空');

      stu.className = document.getElementById('gbEditStuClass').value.trim();
      stu.seatNo = document.getElementById('gbEditStuSeat').value.trim().replace(/號$/, '');
      stu.name = name;
      saveState();
      renderGradebook();
      closeModal('gbEditStudentModal');
      showToast(`已更新學生「${name}」資料`);
    });

    on('gbDeleteStudentBtn', 'click', () => {
      const id = document.getElementById('gbEditStudentId').value;
      const gb = ensureClassGradebook(getActiveClass());
      const stu = gb.students.find(s => s.id === id);
      if (!stu) return;
      if (!confirm(`確定刪除學生「${stu.name}」及其所有成績與繳交紀錄嗎？`)) return;

      gb.students = gb.students.filter(s => s.id !== id);
      delete gb.scores[id];
      delete gb.scoreNotes[id];
      delete gb.scoreMeta[id];
      delete gb.submissions[id];
      delete gb.mutedGradeAlerts[id];
      delete gb.mutedHwAlerts[id];
      saveState();
      renderGradebook();
      closeModal('gbEditStudentModal');
      showToast(`已刪除學生「${stu.name}」`);
    });

    // 新增／編輯／刪除成績或作業項目欄
    on('gbSaveColumnBtn', 'click', () => {
      const type = document.getElementById('gbColType').value;
      const editId = document.getElementById('gbColEditId').value;
      const titleEl = document.getElementById('gbColTitleInput');
      const title = titleEl.value.trim();
      const date = document.getElementById('gbColDateInput').value || '';
      const passInput = document.getElementById('gbColPassInput');
      const passScore = type === 'grades' ? parsePassScore(passInput ? passInput.value : 60) : 60;
      if (!title) {
        titleEl.focus();
        return showToast('請輸入項目名稱');
      }

      const gb = ensureClassGradebook(getActiveClass());
      const list = type === 'grades' ? gb.gradeColumns : gb.hwColumns;

      if (editId) {
        const col = list.find(c => c.id === editId);
        if (col) {
          col.title = title;
          col.date = date;
          if (type === 'grades') col.passScore = passScore;
        }
        showToast(type === 'grades' ? `已更新「${title}」（標準 ${passScore} 分）` : `已更新項目「${title}」`);
      } else {
        const newCol = type === 'grades'
          ? { id: uid('gcol'), title, date, passScore }
          : { id: uid('hcol'), title, date };
        list.push(newCol);
        if (type === 'grades') {
          editingGradeColId = newCol.id;
          } else {
          editingHwColId = newCol.id;
        }
        showToast(type === 'grades' ? `已新增「${title}」（標準 ${passScore} 分）` : `已新增項目「${title}」`);
      }

      saveState();
      renderGradebook();
      closeModal('gbColumnModal');

      if (!editId) {
        const container = document.getElementById('gbTableContainer');
        if (container) {
          requestAnimationFrame(() => {
            container.scrollLeft = container.scrollWidth;
            syncGradebookHScroll();
          });
        }
      }
    });

    on('gbDeleteColumnBtn', 'click', () => {
      const type = document.getElementById('gbColType').value;
      const editId = document.getElementById('gbColEditId').value;
      if (!editId) return;

      const gb = ensureClassGradebook(getActiveClass());
      const list = type === 'grades' ? gb.gradeColumns : gb.hwColumns;
      const col = list.find(c => c.id === editId);
      if (!col) return;
      if (!confirm(`確定刪除「${col.title}」及其底下所有紀錄嗎？`)) return;

      if (type === 'grades') {
        gb.gradeColumns = gb.gradeColumns.filter(c => c.id !== editId);
        Object.keys(gb.scores).forEach(stuId => {
          if (gb.scores[stuId]) delete gb.scores[stuId][editId];
        });
        Object.keys(gb.scoreNotes).forEach(stuId => {
          if (gb.scoreNotes[stuId]) delete gb.scoreNotes[stuId][editId];
        });
        Object.keys(gb.scoreMeta).forEach(stuId => {
          if (gb.scoreMeta[stuId]) delete gb.scoreMeta[stuId][editId];
        });
        Object.keys(gb.mutedGradeAlerts).forEach(stuId => {
          if (gb.mutedGradeAlerts[stuId]) delete gb.mutedGradeAlerts[stuId][editId];
        });
        if (editingGradeColId === editId) editingGradeColId = null;
      } else {
        gb.hwColumns = gb.hwColumns.filter(c => c.id !== editId);
        Object.keys(gb.submissions).forEach(stuId => {
          if (gb.submissions[stuId]) delete gb.submissions[stuId][editId];
        });
        Object.keys(gb.mutedHwAlerts).forEach(stuId => {
          if (gb.mutedHwAlerts[stuId]) delete gb.mutedHwAlerts[stuId][editId];
        });
        if (editingHwColId === editId) editingHwColId = null; // ← 加這行
      }

      saveState();
      renderGradebook();
      closeModal('gbColumnModal');
      showToast(`已刪除項目「${col.title}」`);
    });

    // 新增自訂作業繳交狀態（含是否亮紅燈設定）
    const submitNewStatus = () => {
      const input = document.getElementById('gbNewStatusInput');
      const val = input.value.trim();
      if (!val) {
        input.focus();
        return showToast('請輸入狀態名稱');
      }

      const alertCheck = document.getElementById('gbNewStatusAlertCheck');
      const shouldAlert = alertCheck ? !!alertCheck.checked : false;

      const statuses = getSubmissionStatuses();
      if (!statuses.includes(val)) {
        statuses.push(val);
      }
      const alertMap = getStatusAlertMap();
      alertMap[val] = shouldAlert;
      const colorInputEl = document.getElementById('gbNewStatusColorInput');
      getStatusColorMap()[val] = (colorInputEl && colorInputEl.value) ? colorInputEl.value : '#E7EDF5';

      const fromCell = !!pendingStatusCellTarget;
      if (pendingStatusCellTarget) {
        const gb = ensureClassGradebook(getActiveClass());
        const { studentId, colId } = pendingStatusCellTarget;
        if (!gb.submissions[studentId]) gb.submissions[studentId] = {};
        gb.submissions[studentId][colId] = { status: val, reason: '' };
        pendingStatusCellTarget = null;
      }

      input.value = '';
      saveState();
      renderGbStatusModalList();
      renderGradebook();
      if (fromCell) closeModal('gbStatusModal');
      showToast(`已新增狀態「${val}」（${shouldAlert ? '亮紅燈' : '不亮燈'}）`);
    };

    on('gbSaveNewStatusBtn', 'click', submitNewStatus);
    on('gbNewStatusInput', 'keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitNewStatus();
      }
    });

    // Esc 鍵退出成績管理全螢幕
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !isGradebookOpen) return;
      if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
      closeGradebook();
    });
  }

// ==================== 第五部分：工作紀錄平台（統一歷史紀錄與統計圖表） ====================
  let wlRangeMode = 'month'; // 'week' | 'month' | 'quarter' | 'all' | 'custom'
  let wlTrendGranularity = 'week'; // 'week' | 'month'
  let wlCharts = { trend: null, weekday: null, source: null };

  function setWorklogRangeDates(mode) {
    wlRangeMode = mode;
    const today = getTodayStr();
    const startEl = document.getElementById('wlDateStart');
    const endEl = document.getElementById('wlDateEnd');
    if (!startEl || !endEl) return;

    if (mode === 'week') {
      startEl.value = getWeekMonday(today);
      endEl.value = today;
    } else if (mode === 'month') {
      startEl.value = `${today.slice(0, 7)}-01`;
      endEl.value = today;
    } else if (mode === 'quarter') {
      startEl.value = addDays(today, -89);
      endEl.value = today;
    } else if (mode === 'all') {
      startEl.value = '';
      endEl.value = '';
    }

    document.querySelectorAll('[data-wl-range]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.wlRange === mode);
    });
  }

  function collectWorklogEntries() {
    const today = getTodayStr();
    const entries = [];
    const teachingColor = getTeachingBriefingColor();

    // 1. 教學進度（完成日優先採計課表排定之上課日，讓趨勢圖、平日忙碌度與熱力圖對齊實際授課日）
    state.teaching.classes.forEach(cls => {
      (cls.items || []).forEach(item => {
        const isInCell = item.location && item.location.type === 'cell';
        const slotInfo = isInCell
          ? getSlotDateInfo(cls, item.location.week, item.location.period)
          : { date: '', shortDate: '', weekdayShort: '' };
        const scheduledDate = slotInfo.date || '';
        const dateSuffix = slotInfo.shortDate ? ` (${slotInfo.shortDate})` : '';
        const locText = isInCell
          ? `${cls.name}・W${item.location.week}-第${item.location.period}節${dateSuffix}`
          : `${cls.name}・待排區`;
        const isDone = !!item.completed;
        entries.push({
          platform: 'teaching',
          platformLabel: '教學進度',
          sourceId: '__TEACHING__',
          sourceName: '教學進度',
          sourceColor: teachingColor,
          title: item.name || '未命名進度',
          sub: [locText, item.type ? `屬性：${item.type}` : '', item.desc ? `備註：${item.desc}` : ''].filter(Boolean).join('｜'),
          createdAt: item.createdAt || '',
          completedAt: isDone ? (scheduledDate || item.completedAt || '') : '',
          isCompleted: isDone,
          searchText: `${cls.name} ${item.name} ${item.type || ''} ${item.desc || ''}`.toLowerCase(),
          ref: { cls, item }
        });
      });
    });

    // 2. 待辦事項
    (state.todos || []).forEach(todo => {
      const src = getSourceById(todo.sourceId);
      const isDone = todo.status === 'completed';
      entries.push({
        platform: 'todo',
        platformLabel: '待辦',
        sourceId: todo.sourceId,
        sourceName: src.name,
        sourceColor: src.color,
        title: todo.title || '未命名待辦',
        sub: [todo.content || '', todo.note ? `備註：${todo.note}` : ''].filter(Boolean).join('｜'),
        createdAt: todo.date || '',
        completedAt: isDone ? (todo.completedAt || '') : '',
        isCompleted: isDone,
        searchText: `${src.name} ${todo.title} ${todo.content || ''} ${todo.note || ''}`.toLowerCase(),
        ref: { todo }
      });
    });

    // 3. 活動提醒
    (state.events || []).forEach(evt => {
      const src = getSourceById(evt.sourceId);
      const endDate = getEventEndDate(evt);
      const isDone = !!evt.archived || endDate < today;
      const doneDate = evt.archived ? (evt.archivedAt || endDate) : (endDate < today ? endDate : '');
      entries.push({
        platform: 'event',
        platformLabel: '活動',
        sourceId: evt.sourceId,
        sourceName: src.name,
        sourceColor: src.color,
        title: evt.name || '未命名活動',
        sub: [
          `活動日：${formatEventDateRange(evt)}`,
          evt.time ? `時間：${evt.time}` : '',
          evt.location ? `地點：${evt.location}` : '',
          evt.note ? `備註：${evt.note}` : ''
        ].filter(Boolean).join('｜'),
        createdAt: evt.createdAt || '',
        completedAt: isDone ? doneDate : '',
        isCompleted: isDone,
        canRestore: !!evt.archived && endDate >= today,
        searchText: `${src.name} ${evt.name} ${evt.location || ''} ${evt.time || ''} ${evt.note || ''}`.toLowerCase(),
        ref: { evt }
      });
    });

    return entries;
  }

  function calcDurationDays(createdAt, completedAt) {
    if (!createdAt || !completedAt) return null;
    const d = diffDays(createdAt, completedAt);
    return Number.isFinite(d) && d >= 0 ? d : null;
  }

  function formatDurationLabel(days) {
    if (days === null || days === undefined) return '—';
    if (days === 0) return '當天完成';
    return `${days} 天`;
  }

  function isDateInRange(dateStr, startStr, endStr) {
    if (!dateStr) return false;
    if (startStr && dateStr < startStr) return false;
    if (endStr && dateStr > endStr) return false;
    return true;
  }

  function renderWorklogCharts(allEntries, startStr, endStr) {
    if (typeof Chart === 'undefined') return;

    const bucketKey = (dateStr) => {
      if (!dateStr) return '';
      if (wlTrendGranularity === 'month') return dateStr.slice(0, 7);
      const mon = getWeekMonday(dateStr);
      return mon ? mon.slice(5) : '';
    };

    const bucketMap = new Map();
    const ensureBucket = (key) => {
      if (!bucketMap.has(key)) bucketMap.set(key, { created: 0, completed: 0 });
      return bucketMap.get(key);
    };

    const weekdayCreated = [0, 0, 0, 0, 0, 0, 0]; // 週一=0 ... 週日=6
    const weekdayCompleted = [0, 0, 0, 0, 0, 0, 0];
    const sourceCounts = new Map();

    allEntries.forEach(e => {
      if (e.createdAt && isDateInRange(e.createdAt, startStr, endStr)) {
        const bk = bucketKey(e.createdAt);
        if (bk) ensureBucket(bk).created += 1;
        const [y, m, d] = e.createdAt.split('-').map(Number);
        const wd = (new Date(y, m - 1, d).getDay() + 6) % 7;
        weekdayCreated[wd] += 1;
      }
      if (e.isCompleted && e.completedAt && isDateInRange(e.completedAt, startStr, endStr)) {
        const bk = bucketKey(e.completedAt);
        if (bk) ensureBucket(bk).completed += 1;
        const [y, m, d] = e.completedAt.split('-').map(Number);
        const wd = (new Date(y, m - 1, d).getDay() + 6) % 7;
        weekdayCompleted[wd] += 1;

        const key = e.sourceName;
        const prev = sourceCounts.get(key) || { count: 0, color: e.sourceColor };
        prev.count += 1;
        sourceCounts.set(key, prev);
      }
    });

    const sortedKeys = Array.from(bucketMap.keys()).sort();
    const createdSeries = sortedKeys.map(k => bucketMap.get(k).created);
    const completedSeries = sortedKeys.map(k => bucketMap.get(k).completed);

    // 1. 趨勢圖
    const trendCtx = document.getElementById('wlTrendChart');
    if (trendCtx) {
      if (wlCharts.trend) wlCharts.trend.destroy();
      wlCharts.trend = new Chart(trendCtx, {
        type: 'bar',
        data: {
          labels: sortedKeys.length ? sortedKeys : ['無紀錄'],
          datasets: [
            { label: '成立數', data: sortedKeys.length ? createdSeries : [0], backgroundColor: '#C9D6DF', borderRadius: 4 },
            { label: '完成數', data: sortedKeys.length ? completedSeries : [0], backgroundColor: '#5B6E5C', borderRadius: 4 }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'top' } },
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
        }
      });
    }

    // 2. 平日忙碌度分布
    const wdCtx = document.getElementById('wlWeekdayChart');
    if (wdCtx) {
      if (wlCharts.weekday) wlCharts.weekday.destroy();
      wlCharts.weekday = new Chart(wdCtx, {
        type: 'bar',
        data: {
          labels: ['週一', '週二', '週三', '週四', '週五', '週六', '週日'],
          datasets: [
            { label: '成立', data: weekdayCreated, backgroundColor: '#D6B89A', borderRadius: 4 },
            { label: '完成', data: weekdayCompleted, backgroundColor: '#5B6E5C', borderRadius: 4 }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'top' } },
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
        }
      });
    }

    // 3. 業務來源佔比
    const srcCtx = document.getElementById('wlSourceChart');
    if (srcCtx) {
      if (wlCharts.source) wlCharts.source.destroy();
      const srcEntries = Array.from(sourceCounts.entries());
      wlCharts.source = new Chart(srcCtx, {
        type: 'doughnut',
        data: {
          labels: srcEntries.length ? srcEntries.map(([name]) => name) : ['尚無完成紀錄'],
          datasets: [{
            data: srcEntries.length ? srcEntries.map(([, v]) => v.count) : [1],
            backgroundColor: srcEntries.length ? srcEntries.map(([, v]) => v.color) : ['#E6E0D6'],
            borderWidth: 2,
            borderColor: '#FFFFFF'
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'right' } }
        }
      });
    }

    // 4. 近 16 週完成熱力圖
    const hmWrap = document.getElementById('wlHeatmapWrap');
    if (hmWrap) {
      const dayMap = new Map();
      allEntries.forEach(e => {
        if (e.isCompleted && e.completedAt) {
          dayMap.set(e.completedAt, (dayMap.get(e.completedAt) || 0) + 1);
        }
      });
      const today = getTodayStr();
      const totalDays = 16 * 7;
      const startDay = addDays(today, -(totalDays - 1));
      const grid = document.createElement('div');
      grid.className = 'wl-heatmap-grid';
      for (let i = 0; i < totalDays; i++) {
        const dStr = addDays(startDay, i);
        const cnt = dayMap.get(dStr) || 0;
        const lv = cnt === 0 ? 0 : cnt === 1 ? 1 : cnt <= 3 ? 2 : cnt <= 5 ? 3 : 4;
        const cell = document.createElement('span');
        cell.className = `wl-hm-cell lv-${lv}`;
        cell.title = `${dStr}：完成 ${cnt} 項`;
        grid.appendChild(cell);
      }
      hmWrap.innerHTML = '';
      hmWrap.appendChild(grid);
    }
  }

  function exportWorklogExcel(filteredEntries) {
    if (!filteredEntries.length) return showToast('目前篩選條件下沒有可匯出的紀錄');
    const rows = [['平台', '來源', '狀態', '項目主旨', '說明／備註', '成立時間', '完成／歸檔時間', '歷經時長']];
    filteredEntries.forEach(e => {
      const dur = calcDurationDays(e.createdAt, e.completedAt);
      rows.push([
        e.platformLabel,
        e.sourceName,
        e.isCompleted ? '已完成／歸檔' : '進行中',
        e.title,
        e.sub,
        e.createdAt || '—',
        e.completedAt || '—',
        formatDurationLabel(dur)
      ]);
    });
    const fileName = `工作紀錄報表_${getTodayStr()}`;
    if (typeof XLSX !== 'undefined' && XLSX.utils) {
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 24 }, { wch: 30 }, { wch: 12 }, { wch: 14 }, { wch: 10 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '工作紀錄');
      XLSX.writeFile(wb, `${fileName}.xlsx`);
      showToast(`已匯出「${fileName}.xlsx」`);
    }
  }

  let latestFilteredWorklog = [];

  function renderWorklog() {
    const tbody = document.getElementById('wlTableBody');
    if (!tbody) return;
    const today = getTodayStr();

    const startStr = document.getElementById('wlDateStart')?.value || '';
    const endStr = document.getElementById('wlDateEnd')?.value || '';
    const statusFilter = document.getElementById('wlFilterStatus')?.value || 'completed';
    const platformFilter = document.getElementById('wlFilterPlatform')?.value || 'all';
    const sourceFilter = document.getElementById('wlFilterSource')?.value || 'all';
    const keyword = (document.getElementById('wlSearchInput')?.value || '').trim().toLowerCase();

    const allEntries = collectWorklogEntries();

    // KPI 計算
    const completedInRange = allEntries.filter(e => e.isCompleted && (
      (!startStr && !endStr) || isDateInRange(e.completedAt, startStr, endStr)
    ));
    const tCnt = completedInRange.filter(e => e.platform === 'teaching').length;
    const oCnt = completedInRange.filter(e => e.platform === 'todo').length;
    const eCnt = completedInRange.filter(e => e.platform === 'event').length;

    const kpiCompEl = document.getElementById('wlKpiCompleted');
    const kpiCompSubEl = document.getElementById('wlKpiCompletedSub');
    if (kpiCompEl) kpiCompEl.textContent = completedInRange.length;
    if (kpiCompSubEl) kpiCompSubEl.textContent = `教學 ${tCnt}｜待辦 ${oCnt}｜活動 ${eCnt}`;

    const durations = completedInRange
      .map(e => calcDurationDays(e.createdAt, e.completedAt))
      .filter(d => d !== null);
    const avgDaysEl = document.getElementById('wlKpiAvgDays');
    if (avgDaysEl) {
      avgDaysEl.textContent = durations.length
        ? `${(durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(1)} 天`
        : '—';
    }

    const wdCounts = [0, 0, 0, 0, 0, 0, 0];
    completedInRange.forEach(e => {
      if (!e.completedAt) return;
      const [y, m, d] = e.completedAt.split('-').map(Number);
      wdCounts[(new Date(y, m - 1, d).getDay() + 6) % 7] += 1;
    });
    const maxWd = Math.max(...wdCounts);
    const wdLabels = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];
    const busyEl = document.getElementById('wlKpiBusyDay');
    const busySubEl = document.getElementById('wlKpiBusyDaySub');
    if (busyEl) busyEl.textContent = maxWd > 0 ? wdLabels[wdCounts.indexOf(maxWd)] : '—';
    if (busySubEl) busySubEl.textContent = maxWd > 0 ? `區間共完成 ${maxWd} 項` : '尚無完成紀錄';

    const todoPendingCount = (state.todos || []).filter(t => t.status !== 'completed').length;
    const futureEventsCount = (state.events || []).filter(e => !e.archived && getEventEndDate(e) >= today).length;
    const todoPendingEl = document.getElementById('wlKpiTodoPending');
    const futureEventsEl = document.getElementById('wlKpiFutureEvents');
    if (todoPendingEl) todoPendingEl.textContent = todoPendingCount;
    if (futureEventsEl) futureEventsEl.textContent = futureEventsCount;

    // 目標教學進度卡選單與剩餘天數計算
    const targetSelectEl = document.getElementById('wlTargetPlanSelect');
    const targetDaysEl = document.getElementById('wlKpiTargetDays');
    const targetSubEl = document.getElementById('wlKpiTargetSub');
    if (targetSelectEl && targetDaysEl && targetSubEl) {
      const scheduledOptions = [];
      state.teaching.classes.forEach(cls => {
        (cls.items || []).forEach(item => {
          if (!item.location || item.location.type !== 'cell') return;
          const info = getSlotDateInfo(cls, item.location.week, item.location.period);
          if (!info.date) return;
          scheduledOptions.push({
            id: item.id,
            clsName: cls.name,
            week: item.location.week,
            period: item.location.period,
            date: info.date,
            shortDate: info.shortDate,
            name: item.name || '未命名進度',
            completed: !!item.completed
          });
        });
      });
      scheduledOptions.sort((a, b) => a.date.localeCompare(b.date) || a.period - b.period);

      const savedId = state.teaching.targetPlanId || '';
      const validId = scheduledOptions.some(o => o.id === savedId) ? savedId : '';
      if (savedId && !validId) {
        state.teaching.targetPlanId = '';
      }

      const placeholderText = scheduledOptions.length > 0
        ? '請選擇目標進度卡...'
        : '（尚無已設定日期的排課項目）';
      targetSelectEl.innerHTML = `<option value="">${placeholderText}</option>` +
        scheduledOptions.map(o =>
          `<option value="${o.id}">${escapeHtml(o.clsName)}｜W${o.week}-第${o.period}節 (${o.shortDate}) ${escapeHtml(o.name)}${o.completed ? ' ✓' : ''}</option>`
        ).join('');
      targetSelectEl.value = validId;

      const selectedTarget = scheduledOptions.find(o => o.id === validId);
      targetDaysEl.classList.remove('is-today', 'is-past');
      if (!selectedTarget) {
        targetDaysEl.textContent = '—';
        targetSubEl.textContent = scheduledOptions.length > 0
          ? '點上方選單指定目標進度'
          : '請先於課表設定第一週日期與星期';
      } else {
        const leftDays = diffDays(today, selectedTarget.date);
        if (leftDays > 0) {
          targetDaysEl.textContent = `剩下 ${leftDays} 天`;
        } else if (leftDays === 0) {
          targetDaysEl.textContent = '就是今天';
          targetDaysEl.classList.add('is-today');
        } else {
          targetDaysEl.textContent = `已過 ${Math.abs(leftDays)} 天`;
          targetDaysEl.classList.add('is-past');
        }
        targetSubEl.textContent = `${selectedTarget.clsName}・${selectedTarget.date}（W${selectedTarget.week}-第${selectedTarget.period}節）`;
      }
    }

    // 繪製圖表
    renderWorklogCharts(allEntries, startStr, endStr);

    // 篩選明細表
    const filtered = allEntries.filter(e => {
      if (statusFilter === 'completed' && !e.isCompleted) return false;
      if (statusFilter === 'active' && e.isCompleted) return false;
      if (platformFilter !== 'all' && e.platform !== platformFilter) return false;
      if (sourceFilter !== 'all' && e.sourceId !== sourceFilter) return false;
      if (startStr || endStr) {
        const refDate = e.isCompleted ? e.completedAt : e.createdAt;
        if (refDate && !isDateInRange(refDate, startStr, endStr)) return false;
        if (!refDate) return false;
      }
      if (keyword && !e.searchText.includes(keyword)) return false;
      return true;
    });

    filtered.sort((a, b) => {
      const da = (a.completedAt || a.createdAt || '0000-00-00');
      const db = (b.completedAt || b.createdAt || '0000-00-00');
      return db.localeCompare(da);
    });

    latestFilteredWorklog = filtered;
    const totalEl = document.getElementById('wlTotalCount');
    if (totalEl) totalEl.textContent = filtered.length;

    tbody.innerHTML = '';
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-state">目前篩選條件下沒有工作紀錄。</td></tr>';
      return;
    }

    filtered.forEach(e => {
      const tr = document.createElement('tr');
      const dur = e.isCompleted ? calcDurationDays(e.createdAt, e.completedAt) : null;
      const canRestore = e.isCompleted && (e.platform !== 'event' || e.canRestore);

      tr.innerHTML = `
        <td>
          <span class="source-badge" style="background:${e.sourceColor};color:${getContrastColor(e.sourceColor)}">${escapeHtml(e.sourceName)}</span>
          ${e.platform !== 'teaching' ? `<span class="origin-tag origin-${e.platform}" style="margin-left:4px;">${e.platformLabel}</span>` : ''}
        </td>
        <td>
          <div class="wl-entry-title">
            ${escapeHtml(e.title)}
            ${!e.isCompleted ? '<span class="wl-status-active-pill">進行中</span>' : ''}
          </div>
          ${e.sub ? `<div class="wl-entry-sub">${escapeHtml(e.sub)}</div>` : ''}
        </td>
        <td>${escapeHtml(e.createdAt || '—')}</td>
        <td>${escapeHtml(e.completedAt || '—')}</td>
        <td><span class="wl-duration-pill">${formatDurationLabel(dur)}</span></td>
        <td>
          <div class="wl-row-actions">
            <button type="button" class="text-btn" data-wl-copy>建立副本</button>
            ${canRestore ? '<button type="button" class="text-btn" data-wl-restore>復原</button>' : ''}
          </div>
        </td>
      `;

      tr.querySelector('[data-wl-copy]').addEventListener('click', () => {
        if (e.platform === 'teaching') duplicateTeachingItemToStaging(e.ref.cls, e.ref.item);
        else if (e.platform === 'todo') duplicateTodoItem(e.ref.todo);
        else if (e.platform === 'event') duplicateEventItem(e.ref.evt);
      });

      const restoreBtn = tr.querySelector('[data-wl-restore]');
      if (restoreBtn) {
        restoreBtn.addEventListener('click', () => {
          if (e.platform === 'teaching') {
            e.ref.item.completed = false;
            e.ref.item.completedAt = null;
          } else if (e.platform === 'todo') {
            e.ref.todo.status = 'not_started';
            e.ref.todo.completedAt = null;
            e.ref.todo.todayDoneDate = null;
          } else if (e.platform === 'event') {
            e.ref.evt.archived = false;
            e.ref.evt.archivedAt = null;
            e.ref.evt.dismissedDate = null;
            e.ref.evt.snoozeUntil = null;
          }
          saveState();
          renderAll();
          showToast(`已復原「${e.title}」`);
        });
      }

      tbody.appendChild(tr);
    });
  }

  function initWorklog() {
    setWorklogRangeDates('month');

    document.querySelectorAll('[data-wl-range]').forEach(btn => {
      btn.addEventListener('click', () => {
        setWorklogRangeDates(btn.dataset.wlRange);
        renderWorklog();
      });
    });

    ['wlDateStart', 'wlDateEnd'].forEach(id => {
      on(id, 'change', () => {
        wlRangeMode = 'custom';
        document.querySelectorAll('[data-wl-range]').forEach(b => b.classList.remove('active'));
        renderWorklog();
      });
    });

    document.querySelectorAll('[data-wl-gran]').forEach(btn => {
      btn.addEventListener('click', () => {
        wlTrendGranularity = btn.dataset.wlGran;
        document.querySelectorAll('[data-wl-gran]').forEach(b => {
          b.classList.toggle('active-toggle', b.dataset.wlGran === wlTrendGranularity);
        });
        renderWorklog();
      });
    });

    ['wlFilterStatus', 'wlFilterPlatform', 'wlFilterSource', 'wlSearchInput'].forEach(id => {
      on(id, 'input', renderWorklog);
    });

    on('wlExportExcelBtn', 'click', () => exportWorklogExcel(latestFilteredWorklog));
    on('wlTargetPlanSelect', 'change', (e) => {
      state.teaching.targetPlanId = e.target.value || '';
      saveState();
      renderWorklog();
    });
  }

  // ==================== 啟動渲染（模組錯誤隔離） ====================
  function safeRun(label, fn) {
    try {
      fn();
    } catch (err) {
      console.error(`[${label}] 渲染發生錯誤:`, err);
    }
  }

  function renderAll() {
    safeRun('教學進度平台', renderTeaching);
    safeRun('教學屬性選擇器', renderAllTeachingTypePickers);
    safeRun('任務來源選項', renderSourceOptions);
    safeRun('待辦事項平台', renderTodos);
    safeRun('活動提醒平台', renderEvents);
    safeRun('線上筆記本', renderNotes);
    safeRun('今日簡報', renderBriefing);
    safeRun('工作紀錄平台', renderWorklog);
  }

  initHeader();
  initBriefing();
  initTeaching();
  initSourcePickers();
  initTeachingTypePickers();
  initTodo();
  initEvents();
  initNotes();
  initGradebook();
  initWorklog();
  initFirebaseAuth();
})();
