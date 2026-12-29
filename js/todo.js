// ==================== 第二部分：待辦事項平台 ====================
import {
  on,
  uid,
  getTodayStr,
  escapeHtml,
  getContrastColor,
  showToast,
  openModal,
  closeModal,
  openCardMoreModal,
  bindCardDetailsToggle
} from './utils.js';
import { app, getSourceById, duplicateTodoItem } from './state.js';
import {
  setSourcePickerValue,
  renderSourceOptions,
  renderSourceManager
} from './pickers.js';

export function openTodoEditModal(todo) {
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

export function initTodo() {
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
    app.state.sources.push({ id: uid('src'), name, color: colorEl.value });
    nameEl.value = '';
    app.saveState();
    renderSourceOptions();
    renderSourceManager();
    renderTodos();
    app.renderers.events?.();
    app.renderers.notes?.();
    app.renderers.briefing?.();
    showToast(`已新增來源「${name}」`);
  });

  on('addTodoBtn', 'click', () => {
    const titleEl = document.getElementById('todoTitle');
    const title = titleEl.value.trim();
    if (!title) {
      titleEl.focus();
      return showToast('請輸入事項名稱');
    }
    app.state.todos.unshift({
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
    app.saveState();
    renderTodos();
    app.renderers.briefing?.();
    closeModal('addTodoModal');
    showToast('已新增待辦事項');
  });

  ['todoFilterSource', 'todoFilterStatus', 'todoSearchInput'].forEach(id => {
    on(id, 'input', renderTodos);
  });

  on('saveTodoEditBtn', 'click', () => {
    const id = document.getElementById('editTodoId').value;
    const todo = app.state.todos.find(t => t.id === id);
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
    app.saveState();
    renderTodos();
    app.renderers.briefing?.();
    closeModal('todoEditModal');
    showToast('已更新待辦事項');
  });
}

export function renderTodos() {
  const activeContainer = document.getElementById('todoActiveList');
  if (!activeContainer) return;

  const filterSource = document.getElementById('todoFilterSource').value;
  const filterStatus = document.getElementById('todoFilterStatus').value;
  const keyword = document.getElementById('todoSearchInput').value.trim().toLowerCase();

  const activeAll = app.state.todos.filter(t => t.status !== 'completed');
  document.getElementById('todoActiveCount').textContent = activeAll.length;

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
  activeContainer.innerHTML = '';

  if (activeFiltered.length === 0) {
    activeContainer.innerHTML = '<div class="empty-state">目前沒有符合條件的待辦事項。</div>';
    return;
  }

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
        app.saveState();
        renderTodos();
        app.renderers.briefing?.();
      });
    });

    const deleteActiveTodo = () => {
      if (!confirm(`確定刪除「${todo.title}」？`)) return;
      app.state.todos = app.state.todos.filter(t => t.id !== todo.id);
      app.saveState();
      renderTodos();
      app.renderers.briefing?.();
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
