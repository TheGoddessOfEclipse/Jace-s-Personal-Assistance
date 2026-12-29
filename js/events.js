// ==================== 第三部分：活動提醒平台 ====================
import {
  on,
  uid,
  getTodayStr,
  addDays,
  diffDays,
  getEventEndDate,
  formatEventDateRange,
  escapeHtml,
  getContrastColor,
  showToast,
  openModal,
  closeModal,
  openCardMoreModal,
  bindCardDetailsToggle
} from './utils.js';
import { app, getSourceById, duplicateEventItem } from './state.js';
import { setSourcePickerValue, renderSourceManager } from './pickers.js';

const initNow = new Date();
let calYear = initNow.getFullYear();
let calMonth = initNow.getMonth();
let calSelectedDate = getTodayStr();

export function syncCalendarToToday() {
  const now = new Date();
  calYear = now.getFullYear();
  calMonth = now.getMonth();
  calSelectedDate = getTodayStr();
}

export function openEventEditModal(evt) {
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

export function initEvents() {
  app.actions.openEventEditModal = openEventEditModal;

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

    app.state.events.push({
      createdAt: getTodayStr(),
      id: uid('evt'),
      name,
      sourceId: document.getElementById('eventSource').value || (app.state.sources[0] ? app.state.sources[0].id : ''),
      date: dateEl.value,
      endDate,
      remindDate,
      time: document.getElementById('eventTime').value.trim(),
      location: document.getElementById('eventLocation').value.trim(),
      note: document.getElementById('eventNote').value.trim(),
      archived: false,
      archivedAt: null,
      dismissedDate: null,
      snoozeUntil: null
    });

    nameEl.value = '';
    document.getElementById('eventTime').value = '';
    document.getElementById('eventLocation').value = '';
    document.getElementById('eventNote').value = '';
    isAddRemindManuallySet = false;
    if (remindEl) remindEl.value = addDays(dateEl.value, -7);

    app.saveState();
    renderEvents();
    app.renderers.briefing?.();
    closeModal('addEventModal');
    showToast(endDate < getTodayStr() ? '活動日期已過，已自動收錄於工作紀錄平台' : '已加入活動提醒');
  });

  on('eventSearchInput', 'input', renderEvents);
  on('eventFilterSource', 'input', renderEvents);

  on('saveEventEditBtn', 'click', () => {
    const id = document.getElementById('editEventId').value;
    const evt = app.state.events.find(e => e.id === id);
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

    app.saveState();
    renderEvents();
    app.renderers.briefing?.();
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
    syncCalendarToToday();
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

export function renderEvents() {
  const container = document.getElementById('eventUpcomingList');
  if (!container) return;

  const today = getTodayStr();
  const filterSourceEl = document.getElementById('eventFilterSource');
  const filterSource = filterSourceEl ? filterSourceEl.value : 'all';
  const keyword = document.getElementById('eventSearchInput').value.trim().toLowerCase();

  const upcomingAll = app.state.events
    .filter(e => !e.archived && getEventEndDate(e) >= today)
    .sort((a, b) => a.date.localeCompare(b.date));

  document.getElementById('eventUpcomingCount').textContent = upcomingAll.length;

  const hasActiveReminder = upcomingAll.some(
    e => e.dismissedDate !== today && (!e.snoozeUntil || today >= e.snoozeUntil) && today >= e.remindDate && today <= getEventEndDate(e)
  );
  document.getElementById('eventAlertBadge').classList.toggle('hidden', !hasActiveReminder);

  const filtered = upcomingAll.filter(e => {
    if (filterSource !== 'all' && e.sourceId !== filterSource) return false;
    if (!keyword) return true;
    const srcName = getSourceById(e.sourceId).name.toLowerCase();
    return (
      e.name.toLowerCase().includes(keyword) ||
      (e.location || '').toLowerCase().includes(keyword) ||
      (e.note || '').toLowerCase().includes(keyword) ||
      srcName.includes(keyword)
    );
  });

  container.innerHTML = '';
  if (filtered.length === 0) {
    container.innerHTML = '<div class="empty-state">目前沒有即將到來的活動。</div>';
  } else {
    filtered.forEach(evt => {
      const src = getSourceById(evt.sourceId);
      const endDate = getEventEndDate(evt);
      const totalDays = diffDays(evt.date, endDate) + 1;
      const isOngoing = today >= evt.date && today <= endDate;
      const daysLeft = diffDays(today, evt.date);
      const isSnoozed = evt.dismissedDate === today || (evt.snoozeUntil && today < evt.snoozeUntil);
      const isReminding = !isSnoozed && today >= evt.remindDate;

      let badgeHtml = '';
      if (isOngoing) {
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
            <button type="button" class="text-btn" data-archive="${evt.id}">標記已處理</button>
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
        app.saveState();
        renderEvents();
        app.renderers.briefing?.();
        showToast(`已恢復「${evt.name}」於 Today's Briefing 顯示`);
      };

      const archiveEvent = () => {
        evt.archived = true;
        evt.archivedAt = getTodayStr();
        evt.snoozeUntil = null;
        app.saveState();
        renderEvents();
        app.renderers.briefing?.();
        showToast(`「${evt.name}」已納入歷史備查`);
      };

      const deleteEvent = () => {
        if (!confirm(`確定刪除活動「${evt.name}」？`)) return;
        app.state.events = app.state.events.filter(e => e.id !== evt.id);
        app.saveState();
        renderEvents();
        app.renderers.briefing?.();
      };

      const unsnoozeBtn = card.querySelector('[data-unsnooze]');
      if (unsnoozeBtn) unsnoozeBtn.addEventListener('click', unsnoozeEvent);
      card.querySelector('[data-copy]').addEventListener('click', () => duplicateEventItem(evt));
      card.querySelector('[data-archive]').addEventListener('click', archiveEvent);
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
        actions.push(
          { title: '❐ 建立副本', desc: '建立一筆相同內容的新活動副本並設定日期。', onClick: () => duplicateEventItem(evt) },
          { title: '✓ 標記已處理', desc: '從即將到來移除，並歸檔至歷史備查。', onClick: archiveEvent },
          { title: '✎ 編輯活動', desc: '修改名稱、日期、時間、地點或備註。', onClick: () => openEventEditModal(evt) },
          { title: '刪除活動', desc: '永久刪除此筆活動紀錄。', danger: true, onClick: deleteEvent }
        );
        openCardMoreModal(evt.name, actions);
      });

      bindCardDetailsToggle(card);
      container.appendChild(card);
    });
  }

  renderEventCalendar();
}

export function renderEventCalendar() {
  const grid = document.getElementById('calGrid');
  const monthLabel = document.getElementById('calMonthLabel');
  if (!grid || !monthLabel) return;

  const today = getTodayStr();
  monthLabel.textContent = `${calYear} 年 ${calMonth + 1} 月`;

  const eventMap = {};
  app.state.events.forEach(evt => {
    const endDate = getEventEndDate(evt);
    const isUpcoming = !evt.archived && endDate >= today;
    const totalDays = Math.min(365, Math.max(0, diffDays(evt.date, endDate)));
    for (let i = 0; i <= totalDays; i++) {
      const dStr = addDays(evt.date, i);
      if (!eventMap[dStr]) eventMap[dStr] = { upcoming: 0, past: 0 };
      if (isUpcoming) eventMap[dStr].upcoming += 1;
      else eventMap[dStr].past += 1;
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

  const dayEvents = app.state.events.filter(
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
