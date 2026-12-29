// ==================== 第五部分：工作紀錄平台（統一歷史紀錄與統計圖表） ====================
import {
  on,
  getTodayStr,
  addDays,
  diffDays,
  getEventEndDate,
  formatEventDateRange,
  getWeekMonday,
  getSlotDateInfo,
  escapeHtml,
  getContrastColor,
  showToast
} from './utils.js';
import {
  app,
  getSourceById,
  getTeachingBriefingColor,
  duplicateTeachingItemToStaging,
  duplicateTodoItem,
  duplicateEventItem,
  renderAll
} from './state.js';

let wlRangeMode = 'month'; // 'week' | 'month' | 'quarter' | 'all' | 'custom'
let wlTrendGranularity = 'week'; // 'week' | 'month'
const wlCharts = { trend: null, weekday: null, source: null };
let latestFilteredWorklog = [];

export function setWorklogRangeDates(mode) {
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

export function refreshWorklogDefaultDatesIfPreset() {
  if (wlRangeMode !== 'custom') {
    setWorklogRangeDates(wlRangeMode);
  }
}

function collectWorklogEntries() {
  const today = getTodayStr();
  const entries = [];
  const teachingColor = getTeachingBriefingColor();

  app.state.teaching.classes.forEach(cls => {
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

  (app.state.todos || []).forEach(todo => {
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

  (app.state.events || []).forEach(evt => {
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

  const weekdayCreated = [0, 0, 0, 0, 0, 0, 0];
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

  const trendCtx = document.getElementById('wlTrendChart');
  if (trendCtx) {
    if (wlCharts.trend) wlCharts.trend.destroy();
    wlCharts.trend = new Chart(trendCtx, {
      type: 'bar',
      data: {
        labels: sortedKeys.length ? sortedKeys : ['無紀錄'],
        datasets: [
          { label: '成立數', data: sortedKeys.length ? createdSeries : [0], backgroundColor: '#9CC6EB', borderRadius: 4 },
          { label: '完成數', data: sortedKeys.length ? completedSeries : [0], backgroundColor: '#2E8B67', borderRadius: 4 }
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

  const wdCtx = document.getElementById('wlWeekdayChart');
  if (wdCtx) {
    if (wlCharts.weekday) wlCharts.weekday.destroy();
    wlCharts.weekday = new Chart(wdCtx, {
      type: 'bar',
      data: {
        labels: ['週一', '週二', '週三', '週四', '週五', '週六', '週日'],
        datasets: [
          { label: '成立', data: weekdayCreated, backgroundColor: '#F2B880', borderRadius: 4 },
          { label: '完成', data: weekdayCompleted, backgroundColor: '#2E8B67', borderRadius: 4 }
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

export function renderWorklog() {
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

  const todoPendingCount = (app.state.todos || []).filter(t => t.status !== 'completed').length;
  const futureEventsCount = (app.state.events || []).filter(e => !e.archived && getEventEndDate(e) >= today).length;
  const todoPendingEl = document.getElementById('wlKpiTodoPending');
  const futureEventsEl = document.getElementById('wlKpiFutureEvents');
  if (todoPendingEl) todoPendingEl.textContent = todoPendingCount;
  if (futureEventsEl) futureEventsEl.textContent = futureEventsCount;

  const targetSelectEl = document.getElementById('wlTargetPlanSelect');
  const targetDaysEl = document.getElementById('wlKpiTargetDays');
  const targetSubEl = document.getElementById('wlKpiTargetSub');
  if (targetSelectEl && targetDaysEl && targetSubEl) {
    const scheduledOptions = [];
    app.state.teaching.classes.forEach(cls => {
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

    const savedId = app.state.teaching.targetPlanId || '';
    const validId = scheduledOptions.some(o => o.id === savedId) ? savedId : '';
    if (savedId && !validId) {
      app.state.teaching.targetPlanId = '';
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

  renderWorklogCharts(allEntries, startStr, endStr);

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
        app.saveState();
        renderAll();
        showToast(`已復原「${e.title}」`);
      });
    }

    tbody.appendChild(tr);
  });
}

export function initWorklog() {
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
    app.state.teaching.targetPlanId = e.target.value || '';
    app.saveState();
    renderWorklog();
  });
}
