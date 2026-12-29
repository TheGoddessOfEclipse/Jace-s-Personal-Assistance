// ==================== 通用工具與 UI 輔助函式 ====================
import { WEEKDAY_NAMES, WEEKDAY_SHORT } from './constants.js';

export function isMobileOrTouch() {
  return window.matchMedia('(max-width: 960px), (pointer: coarse)').matches;
}

export function on(id, eventName, handler) {
  const el = document.getElementById(id);
  if (el) el.addEventListener(eventName, handler);
}

let uidSeq = 0;
export function uid(prefix = 'id') {
  uidSeq += 1;
  return `${prefix}_${Date.now()}_${uidSeq}_${Math.random().toString(36).slice(2, 6)}`;
}

export function toArray(val) {
  if (Array.isArray(val)) return val.filter(Boolean);
  if (val && typeof val === 'object') return Object.values(val).filter(Boolean);
  return [];
}

export function getTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, '0');
  const nd = String(dt.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export function diffDays(dateStrA, dateStrB) {
  const a = new Date(`${dateStrA}T00:00:00`);
  const b = new Date(`${dateStrB}T00:00:00`);
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

export function getEventEndDate(evt) {
  if (!evt || !evt.date) return '';
  return (evt.endDate && evt.endDate >= evt.date) ? evt.endDate : evt.date;
}

export function formatEventDateRange(evt) {
  if (!evt || !evt.date) return '';
  const end = getEventEndDate(evt);
  return end > evt.date ? `${evt.date} ～ ${end}` : evt.date;
}

export function normalizePeriodWeekdays(raw, periods) {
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

export function getWeekMonday(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const day = new Date(y, m - 1, d).getDay(); // 0=日, 1=一 ... 6=六
  const isoDay = day === 0 ? 7 : day;
  return addDays(dateStr, -(isoDay - 1));
}

export function formatShortDate(dateStr) {
  if (!dateStr) return '';
  const [, m, d] = dateStr.split('-');
  return `${parseInt(m, 10)}/${parseInt(d, 10)}`;
}

export function getSlotDateInfo(cls, week, period) {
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

export function getTimeGreeting() {
  const h = new Date().getHours();
  if (h < 12) return '早安';
  if (h < 18) return '午安';
  return '晚安';
}

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getContrastColor(hex = '#BFE8C8') {
  const clean = String(hex || '').replace('#', '');
  if (clean.length !== 6) return '#33302E';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#33302E' : '#FFFFFF';
}

export function showToast(msg) {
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

export function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('hidden');
}

export function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}

export function closeAllModals() {
  document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach(el => {
    el.classList.add('hidden');
  });
}

export function openCardMoreModal(title, actions) {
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

export function bindCardDetailsToggle(card) {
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
