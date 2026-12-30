// ==================== 成績管理系統（教學進度平台附屬） ====================
import { DEFAULT_SUBMISSION_STATUSES, UNIFIED_COLOR_PRESETS } from './constants.js';
import {
  on,
  uid,
  getTodayStr,
  escapeHtml,
  getContrastColor,
  showToast,
  openModal,
  closeModal
} from './utils.js';
import {
  app,
  parsePassScore,
  getActiveClass,
  getSubmissionStatuses,
  getStatusAlertMap,
  getStatusColorMap,
  getSubmissionStatusColor,
  isHwStatusRedLight,
  ensureClassGradebook
} from './state.js';
import {
  renderGradebookAnalytics,
  destroyGradebookAnalyticsCharts
} from './gradebookAnalytics.js?v=1';

let currentGbTab = 'grades'; // 'grades' | 'homework' | 'analytics'
let editingGradeColId = null;
let editingHwColId = null;
let lastGbViewportWidth = window.innerWidth;
let gbResizeTimer = null;
let activeAlertStudentId = null;

function getColPassScore(col) {
  return parsePassScore(col && col.passScore);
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

export function openGradebook() {
  app.ui.isGradebookOpen = true;
  const overlay = document.getElementById('gradebookOverlay');
  if (overlay) overlay.classList.remove('hidden');
  document.body.classList.add('is-overview-open');
  lastGbViewportWidth = window.innerWidth;
  renderGradebook(true);
}

export function closeGradebook() {
  app.ui.isGradebookOpen = false;
  editingGradeColId = null;
  editingHwColId = null;
  activeAlertStudentId = null;
  destroyGradebookAnalyticsCharts();
  const overlay = document.getElementById('gradebookOverlay');
  if (overlay) overlay.classList.add('hidden');
  if (!app.ui.isOverviewOpen && !app.ui.isNoteFsOpen) {
    document.body.classList.remove('is-overview-open');
  }
}

function openAlertOrEditStudent(stu) {
  const gb = ensureClassGradebook(getActiveClass());
  const details = getStudentAlertDetails(gb, stu.id);
  if (details.totalAlertRecords > 0) {
    openGbStudentAlertModal(stu);
  } else {
    openGbEditStudentModal(stu);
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
        app.saveState();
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
        app.saveState();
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
  app.saveState();
  renderGbStatusModalList();
  renderGradebook();
  showToast(`已更新狀態「${statusName}」的代表色`);
}

function openGbStatusColorModal(statusName) {
  const currentColor = getSubmissionStatusColor(statusName) || '#C2E0FF';
  document.getElementById('gbStatusColorTarget').value = statusName;
  document.getElementById('gbStatusColorModalTitle').textContent = `調整「${statusName}」代表色`;
  const customInput = document.getElementById('gbStatusCustomColorInput');
  if (customInput) customInput.value = currentColor;

  const swatchesEl = document.getElementById('gbStatusColorSwatches');
  if (swatchesEl) {
    swatchesEl.innerHTML = '';
    UNIFIED_COLOR_PRESETS.forEach(hex => {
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
    const curHex = (newColorInput.value || '#C2E0FF').toLowerCase();
    presetWrap.innerHTML = '';
    UNIFIED_COLOR_PRESETS.forEach(hex => {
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
        app.state.teaching.gradebookStatusAlerts[st] = !isAlert;
        app.saveState();
        renderGbStatusModalList();
        renderGradebook();
        showToast(`狀態「${st}」已設為${!isAlert ? '亮紅燈' : '不亮燈'}`);
      });
    }

    const delBtn = chip.querySelector('[data-del-st]');
    if (delBtn) {
      delBtn.addEventListener('click', () => {
        if (!confirm(`確定刪除自訂狀態「${st}」嗎？`)) return;
        app.state.teaching.gradebookStatuses = getSubmissionStatuses().filter(s => s !== st);
        if (app.state.teaching.gradebookStatusAlerts) delete app.state.teaching.gradebookStatusAlerts[st];
        if (app.state.teaching.gradebookStatusColors) delete app.state.teaching.gradebookStatusColors[st];
        app.saveState();
        renderGbStatusModalList();
        renderGradebook();
        showToast(`已刪除狀態「${st}」`);
      });
    }

    listEl.appendChild(chip);
  });
}

function openGbStatusModal() {
  const input = document.getElementById('gbNewStatusInput');
  if (input) input.value = '';
  const colorInput = document.getElementById('gbNewStatusColorInput');
  if (colorInput) colorInput.value = '#C2E0FF';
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
  if (gb.students.length === 0) return showToast('目前尚未建立學生名單，無法匯出');
  if (scope === 'grades' && gb.gradeColumns.length === 0) return showToast('目前尚未建立任何考試成績欄位');
  if (scope === 'homework' && gb.hwColumns.length === 0) return showToast('目前尚未建立任何作業繳交欄位');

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
    .no-print button.primary { background: #5B6E5C; border-color: #5B6E5C; color: #FFFFFF; }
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
    .doc-header h1 { margin: 0; font-size: 18px; color: #2E2B29; }
    .doc-meta { font-size: 11.5px; color: #6E6760; }
    table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 11.5px; }
    th, td { border: 1px solid #C9C1B6; padding: 5px 4px; text-align: center; vertical-align: middle; word-break: break-word; }
    thead th { background: #F4EFE6; font-weight: 600; }
    thead th.blank-col { background: #F8F5EF; }
    thead .sub { font-size: 9.5px; font-weight: 400; color: #776F67; margin-top: 2px; }
    tfoot td { background: #F4EFE6; font-weight: 700; border-top: 2px solid #8E857B; }
    .foot-label { text-align: right; padding-right: 10px; }
    .stu-name { font-weight: 600; white-space: nowrap; }
    .avg-col { background: #FAF7F2; font-weight: 600; }
    .fail { color: #C0392B; font-weight: 700; }
    .fail-cell { background: #FDF2F1; }
    .absent-pill { display: inline-block; padding: 1px 6px; border-radius: 99px; font-size: 10.5px; font-weight: 600; background: #FDECEB; color: #B4382C; }
    .makeup-txt { font-size: 9.5px; color: #2E5A80; margin-top: 2px; word-break: break-word; }
    .note-txt { font-size: 9.5px; color: #6B6259; margin-top: 2px; word-break: break-word; }
    .muted { color: #A69F97; }
    .hw-pill { display: inline-block; padding: 1px 6px; border-radius: 99px; font-size: 10.5px; font-weight: 600; }
    .reason-txt { font-size: 9.5px; color: #B4382C; margin-top: 2px; word-break: break-word; }
    tr { page-break-inside: avoid; }
    @media print {
      body { padding: 0; background: #FFFFFF; }
      .no-print { display: none !important; }
      .paper-sheet { max-width: none; min-height: 0; padding: 0; box-shadow: none; }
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

export function renderGradebook(resetScroll = false) {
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
    classSelect.innerHTML = app.state.teaching.classes
      .map(c => `<option value="${c.id}"${c.id === cls.id ? ' selected' : ''}>${escapeHtml(c.name)}</option>`)
      .join('');
  }

  document.querySelectorAll('[data-gb-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.gbTab === currentGbTab);
  });

  const isAnalytics = currentGbTab === 'analytics';
  const analyticsContainer = document.getElementById('gbAnalyticsContainer');
  container.classList.toggle('hidden', isAnalytics);
  if (analyticsContainer) analyticsContainer.classList.toggle('hidden', !isAnalytics);

  const sortSelect = document.getElementById('gbSortSelect');
  if (sortSelect) {
    sortSelect.value = gb.sortBy || 'seat_asc';
    sortSelect.classList.toggle('hidden', isAnalytics);
  }

  const addColBtn = document.getElementById('gbAddColumnBtn');
  if (addColBtn) {
    addColBtn.classList.toggle('hidden', isAnalytics);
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
    hintEl.textContent = isAnalytics
      ? '提示：可自由勾選考試與最多 20 位學生生成對比圖表（20 色區分）｜點擊學生姓名或象限圓點可查看明細'
      : (currentGbTab === 'grades'
        ? (editingGradeColId
          ? '編輯模式中：可輸入原始分數、登記「未到考」或「補考」、填寫備註，或點「⚙ 考試資訊」調整及格標準'
          : '提示：名字亮紅燈代表有缺交或未達標項目（點擊名字可查看明細或手動關燈）｜點「✎ 編輯」可修改成績')
        : '提示：名字亮紅燈代表有缺交或未達標項目（點擊名字可查看明細或手動關燈）｜選擇「未繳交」會展開原因欄');
  }

  if (isAnalytics) {
    const bar = document.getElementById('gbHScrollBar');
    if (bar) bar.classList.add('hidden');
    if (analyticsContainer) {
      if (resetScroll) analyticsContainer.scrollTop = 0;
      renderGradebookAnalytics(analyticsContainer, {
        cls,
        gb,
        helpers: {
          getColPassScore,
          parseNumericScore,
          getScoreMeta,
          getEffectiveScore,
          computeStudentAverage,
          computeStudentPassThreshold,
          getStudentAlertDetails,
          getSortedGradebookStudents,
          openAlertOrEditStudent
        }
      });
    }
    return;
  }

  destroyGradebookAnalyticsCharts();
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

  // ---------- 分頁 1：平時成績 ----------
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
            if (parsed === null) delete gb.scores[stu.id][col.id];
            else gb.scores[stu.id][col.id] = parsed;
            input.classList.toggle('is-fail', parsed !== null && parsed < passScore);
            updateGradeAveragesInPlace(gb);
            app.saveState();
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

  // ---------- 分頁 2：作業繳交紀錄 ----------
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
          if (picked === '__CLEAR__') delete gb.submissions[stu.id][col.id];
          else gb.submissions[stu.id][col.id] = { status: picked, reason: '' };
        });
        app.saveState();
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
        app.saveState();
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
        app.saveState();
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

export function initGradebook() {
  app.actions.closeGradebook = closeGradebook;

  on('openGradebookBtn', 'click', openGradebook);
  on('closeGradebookBtn', 'click', closeGradebook);

  on('gbAlertEditStuBtn', 'click', () => {
    if (!activeAlertStudentId) return;
    const gb = ensureClassGradebook(getActiveClass());
    const stu = gb.students.find(s => s.id === activeAlertStudentId);
    closeModal('gbStudentAlertModal');
    if (stu) openGbEditStudentModal(stu);
  });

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
    if (!app.ui.isGradebookOpen) return;
    if (window.innerWidth === lastGbViewportWidth) return;
    lastGbViewportWidth = window.innerWidth;
    clearTimeout(gbResizeTimer);
    gbResizeTimer = setTimeout(() => renderGradebook(false), 120);
  });

  on('gbClassSelect', 'change', (e) => {
    app.state.teaching.activeClassId = e.target.value;
    editingGradeColId = null;
    editingHwColId = null;
    activeAlertStudentId = null;
    app.actions.resetTeachingSelection?.();
    app.saveState();
    app.renderers.teaching?.();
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
    app.saveState();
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
  on('gbOpenStatusModalBtn', 'click', openGbStatusModal);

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

  on('gbExportBtn', 'click', () => {
    const cls = getActiveClass();
    const clsEl = document.getElementById('gbExportClassName');
    if (clsEl) clsEl.textContent = cls.name;
    const defaultScope = currentGbTab === 'homework' ? 'homework' : 'grades';
    const radio = document.querySelector(`input[name="gbExportScope"][value="${defaultScope}"]`);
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

  on('gbSaveScoreNoteBtn', 'click', () => {
    const stuId = document.getElementById('gbScoreNoteStuId').value;
    const colId = document.getElementById('gbScoreNoteColId').value;
    const text = document.getElementById('gbScoreNoteInput').value.trim();
    const gb = ensureClassGradebook(getActiveClass());
    if (!gb.scoreNotes[stuId]) gb.scoreNotes[stuId] = {};
    if (text) gb.scoreNotes[stuId][colId] = text;
    else delete gb.scoreNotes[stuId][colId];
    app.saveState();
    renderGradebook();
    closeModal('gbScoreNoteModal');
    showToast(text ? '已儲存考試備註' : '已清除考試備註');
  });

  on('gbClearScoreNoteBtn', 'click', () => {
    const stuId = document.getElementById('gbScoreNoteStuId').value;
    const colId = document.getElementById('gbScoreNoteColId').value;
    const gb = ensureClassGradebook(getActiveClass());
    if (gb.scoreNotes[stuId]) delete gb.scoreNotes[stuId][colId];
    app.saveState();
    renderGradebook();
    closeModal('gbScoreNoteModal');
    showToast('已清除考試備註');
  });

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
    app.saveState();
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
    app.saveState();
    renderGradebook();
    closeModal('gbAbsentModal');
    showToast('已取消未到考登記');
  });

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
    app.saveState();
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
    app.saveState();
    renderGradebook();
    closeModal('gbMakeupModal');
    showToast('已清除補考成績，恢復原成績紀錄');
  });

  document.querySelectorAll('[data-gb-stu-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.gbStuMode;
      document.querySelectorAll('[data-gb-stu-mode]').forEach(b => b.classList.toggle('active', b === btn));
      document.getElementById('gbStuManualPane').classList.toggle('hidden', mode !== 'manual');
      document.getElementById('gbStuExcelPane').classList.toggle('hidden', mode !== 'excel');
    });
  });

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

    app.saveState();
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
    app.saveState();
    renderGradebook();
    closeModal('gbStudentModal');
    showToast(`已批量匯入 ${parsed.length} 位學生`);
  });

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
    app.saveState();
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
    app.saveState();
    renderGradebook();
    closeModal('gbEditStudentModal');
    showToast(`已刪除學生「${stu.name}」`);
  });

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
      if (type === 'grades') editingGradeColId = newCol.id;
      else editingHwColId = newCol.id;
      showToast(type === 'grades' ? `已新增「${title}」（標準 ${passScore} 分）` : `已新增項目「${title}」`);
    }

    app.saveState();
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
      if (editingHwColId === editId) editingHwColId = null;
    }

    app.saveState();
    renderGradebook();
    closeModal('gbColumnModal');
    showToast(`已刪除項目「${col.title}」`);
  });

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
    if (!statuses.includes(val)) statuses.push(val);
    const alertMap = getStatusAlertMap();
    alertMap[val] = shouldAlert;
    const colorInputEl = document.getElementById('gbNewStatusColorInput');
    getStatusColorMap()[val] = (colorInputEl && colorInputEl.value) ? colorInputEl.value : '#C2E0FF';

    input.value = '';
    app.saveState();
    renderGbStatusModalList();
    renderGradebook();
    showToast(`已新增狀態「${val}」（${shouldAlert ? '亮紅燈' : '不亮燈'}）`);
  };

  on('gbSaveNewStatusBtn', 'click', submitNewStatus);
  on('gbNewStatusInput', 'keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitNewStatus();
    }
  });
}
