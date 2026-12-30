// ==================== 傑森的線上秘書：ES Module 入口點 ====================
import { on, getTodayStr, showToast, closeModal } from './js/utils.js';
import { app, migrateAndNormalizeState, normalizeDailyStates, renderAll } from './js/state.js';
import { initFirebaseAuth } from './js/firebaseSync.js';
import {
  initSourcePickers,
  initTeachingTypePickers,
  renderSourceOptions,
  renderAllTeachingTypePickers,
  closeAllSourcePickers
} from './js/pickers.js';
import { initBriefing, renderBriefing, resetBriefingAutoRefresh } from './js/briefing.js';
import { initTeaching, renderTeaching, closeScheduleOverview } from './js/teaching.js';
import { initTodo, renderTodos } from './js/todo.js';
import { initEvents, renderEvents, syncCalendarToToday } from './js/events.js';
import { initNotes, renderNotes, closeNoteFullscreen } from './js/notes.js';
import { initGradebook, renderGradebook, closeGradebook } from './js/gradebook.js?v=2';
import { initWorklog, renderWorklog, refreshWorklogDefaultDatesIfPreset } from './js/worklog.js';

let lastKnownDate = getTodayStr();

function updateHeaderDateDisplay() {
  const today = new Date();
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const todayEl = document.getElementById('todayDateDisplay');
  if (todayEl) {
    todayEl.textContent =
      `${today.getFullYear()} 年 ${today.getMonth() + 1} 月 ${today.getDate()} 日（週${weekdays[today.getDay()]}）`;
  }
}

function checkDateRollover() {
  const nowDate = getTodayStr();
  if (nowDate === lastKnownDate) return;
  lastKnownDate = nowDate;

  updateHeaderDateDisplay();
  syncCalendarToToday();
  refreshWorklogDefaultDatesIfPreset();
  resetBriefingAutoRefresh();

  const changed = normalizeDailyStates(app.state);
  if (changed) app.saveState();
  renderAll();
  showToast(`已跨日更新至 ${nowDate}`);
}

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

function initHeaderAndGlobalShortcuts() {
  updateHeaderDateDisplay();

  // 跨午夜自動更新（切回分頁、視窗重新取得焦點、或每分鐘檢查）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkDateRollover();
  });
  window.addEventListener('focus', checkDateRollover);
  setInterval(checkDateRollover, 60 * 1000);

  document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-jump-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.jumpTab));
  });

  // 匯出 JSON 備份（安全起見預設移除 Gemini API Key，不以明碼打包）
  on('exportDataBtn', 'click', () => {
    const safeSnapshot = JSON.parse(JSON.stringify(app.state));
    if (safeSnapshot.secretary) {
      safeSnapshot.secretary.apiKey = '';
    }
    const blob = new Blob([JSON.stringify(safeSnapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `傑森的線上秘書備份_${getTodayStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出 JSON 備份檔案（已自動略過 API Key 以保安全）');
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
          const existingApiKey = (app.state.secretary && app.state.secretary.apiKey) || '';
          const nextState = migrateAndNormalizeState(imported);
          // 若備份檔未包含 API Key，保留目前使用中的金鑰
          if (!nextState.secretary.apiKey && existingApiKey) {
            nextState.secretary.apiKey = existingApiKey;
          }
          normalizeDailyStates(nextState);
          app.state = nextState;
          app.saveState();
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

  // 統一支援 Esc 關閉最上層彈窗／選單／全螢幕模式
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;

    const openPicker = document.querySelector('.source-picker.is-open');
    if (openPicker) {
      closeAllSourcePickers();
      return;
    }

    const openModals = Array.from(document.querySelectorAll('.modal-backdrop:not(.hidden)'));
    if (openModals.length > 0) {
      // 依實際 z-index 排序，關閉最上層彈窗
      openModals.sort((a, b) => {
        const za = parseInt(getComputedStyle(a).zIndex, 10) || 0;
        const zb = parseInt(getComputedStyle(b).zIndex, 10) || 0;
        return za - zb;
      });
      openModals[openModals.length - 1].classList.add('hidden');
      return;
    }

    if (app.ui.isGradebookOpen) {
      closeGradebook();
    } else if (app.ui.isOverviewOpen) {
      closeScheduleOverview();
    } else if (app.ui.isNoteFsOpen) {
      closeNoteFullscreen();
    }
  });
}

// 註冊各模組渲染函式與共用動作
app.actions.resetBriefingAutoRefresh = resetBriefingAutoRefresh;
app.renderers = {
  teaching: renderTeaching,
  teachingTypePickers: renderAllTeachingTypePickers,
  sourceOptions: renderSourceOptions,
  todos: renderTodos,
  events: renderEvents,
  notes: renderNotes,
  briefing: renderBriefing,
  gradebook: renderGradebook,
  worklog: renderWorklog
};

initHeaderAndGlobalShortcuts();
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
