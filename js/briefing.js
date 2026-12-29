// ==================== 首頁：RPG 個人秘書、AI 簡報快取、整合條列與多選標籤 ====================
import { DEFAULT_SECRETARY_PERSONA, UNIFIED_COLOR_PRESETS } from './constants.js';
import {
  on,
  uid,
  toArray,
  getTodayStr,
  addDays,
  diffDays,
  getEventEndDate,
  formatEventDateRange,
  getTimeGreeting,
  escapeHtml,
  getContrastColor,
  showToast,
  openModal,
  closeModal
} from './utils.js';
import {
  app,
  getSourceById,
  getTeachingBriefingColor,
  getBriefingState,
  getBriefingItemTagIds,
  getClassLessonBriefing,
  renderAll
} from './state.js';

let briefingTeachingCollapsed = { today: true, next: true };
let activeBriefingTagKey = '';
let briefingExpandedKeys = new Set();
let pendingPlanResolveItems = [];

let isGeneratingAiBriefing = false;
let hasAutoRefreshedOnLoad = false;
let latestBriefingPayload = null;
let aiAutoTimer = null;

export function resetBriefingAutoRefresh() {
  hasAutoRefreshedOnLoad = false;
  clearTimeout(aiAutoTimer);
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
  const apiKey = (app.state.secretary.apiKey || '').trim();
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
    `你的角色稱呼：${app.state.secretary.name || '傑森的線上秘書'}`,
    `人設與回覆規則：${app.state.secretary.persona || DEFAULT_SECRETARY_PERSONA}`,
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

  const model = app.state.secretary.model || 'gemini-2.5-flash';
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

    app.state.secretary.lastBriefingText = aiText;
    app.state.secretary.lastBriefingHash = payload.hash;
    app.saveState();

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
      dialogueEl.textContent = app.state.secretary.lastBriefingText || buildFallbackDialogue(payload);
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

export function renderSecretaryBox(payload = null) {
  const imgEl = document.getElementById('rpgPortraitImg');
  const placeholderEl = document.getElementById('rpgPortraitPlaceholder');
  const resetBtn = document.getElementById('rpgResetAvatarBtn');
  const aiBadge = document.getElementById('rpgAiBadge');

  const nameEl = document.getElementById('rpgNameDisplay');
  if (nameEl) nameEl.textContent = app.state.secretary.name || '傑森的線上秘書';

  if (app.state.secretary.avatar) {
    imgEl.src = app.state.secretary.avatar;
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

  const hasApiKey = !!(app.state.secretary.apiKey && app.state.secretary.apiKey.trim());
  if (aiBadge) aiBadge.classList.toggle('hidden', !hasApiKey);

  if (!hasApiKey) {
    dialogueEl.classList.remove('is-loading');
    dialogueEl.textContent = buildFallbackDialogue(payload);
    return;
  }

  // 比對雜湊值：資料與時段皆未變動時直接沿用快取，避免每次重整頁面浪費 API 額度
  const hasMatchingCache =
    app.state.secretary.lastBriefingHash === payload.hash &&
    !!(app.state.secretary.lastBriefingText && app.state.secretary.lastBriefingText.trim());

  if (!hasAutoRefreshedOnLoad) {
    dialogueEl.classList.remove('is-loading');
    dialogueEl.textContent = app.state.secretary.lastBriefingText || buildFallbackDialogue(payload);
    if (hasMatchingCache) {
      hasAutoRefreshedOnLoad = true;
      return;
    }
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
    dialogueEl.textContent = app.state.secretary.lastBriefingText || buildFallbackDialogue(payload);
  }
}

// ---------- Today's Briefing：排序與多選標籤 ----------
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
  (app.state.todos || []).forEach(t => {
    if (t.status !== 'completed') validSet.add(`todo__${t.id}`);
  });
  (app.state.events || []).forEach(e => {
    if (!e.archived) validSet.add(`event__${e.id}`);
  });
  const hiddenKeys = bf.order.filter(k => !visibleSet.has(k) && validSet.has(k));
  bf.order = [...visibleKeys, ...hiddenKeys];
  app.saveState();
}

function applyBriefingTagColor(tagId, newColor) {
  const tag = getBriefingState().tags.find(t => t.id === tagId);
  if (!tag || !newColor) return;
  tag.color = newColor;
  app.saveState();
  renderBriefingTagsManager();
  renderBriefingItemTagModal();
  renderBriefing();
  showToast(`已更新標籤「${tag.name}」的顏色`);
}

function openBriefingTagColorModal(tagId) {
  const tag = getBriefingState().tags.find(t => t.id === tagId);
  if (!tag) return;
  const currentColor = tag.color || UNIFIED_COLOR_PRESETS[1];
  document.getElementById('briefingTagColorTargetId').value = tag.id;
  document.getElementById('briefingTagColorModalTitle').textContent = `調整「${tag.name}」顏色`;
  const customInput = document.getElementById('briefingTagCustomColorInput');
  if (customInput) customInput.value = currentColor;

  const swatchesEl = document.getElementById('briefingTagColorSwatches');
  if (swatchesEl) {
    swatchesEl.innerHTML = '';
    UNIFIED_COLOR_PRESETS.forEach(hex => {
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
    const curHex = (colorInput.value || UNIFIED_COLOR_PRESETS[1]).toLowerCase();
    presetWrap.innerHTML = '';
    UNIFIED_COLOR_PRESETS.forEach(hex => {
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
      app.saveState();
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
      app.saveState();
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
      app.saveState();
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
      app.saveState();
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
      color: colorEl ? colorEl.value : UNIFIED_COLOR_PRESETS[1]
    });
    nameEl.value = '';
    app.saveState();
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

export function initBriefing() {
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
            app.state.secretary.avatar = c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.88);
            app.saveState();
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
    app.state.secretary.avatar = cropCanvas.toDataURL(cropState.mime, 0.88);
    app.saveState();
    renderSecretaryBox();
    closeModal('avatarCropModal');
    showToast('已裁切並更新個人秘書頭像');
  });

  // ---------- AI 秘書設定與重新彙報 ----------
  function openSecretarySettingsModal() {
    document.getElementById('secNameInput').value = app.state.secretary.name || '傑森的線上秘書';
    const apiKeyInput = document.getElementById('secApiKeyInput');
    apiKeyInput.value = app.state.secretary.apiKey || '';
    apiKeyInput.classList.add('api-key-masked');
    document.getElementById('toggleApiKeyVisBtn').textContent = '顯示';
    document.getElementById('secModelSelect').value = app.state.secretary.model || 'gemini-2.5-flash';
    document.getElementById('secPersonaInput').value = app.state.secretary.persona || DEFAULT_SECRETARY_PERSONA;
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

    app.state.secretary.name = name;
    app.state.secretary.apiKey = apiKey;
    app.state.secretary.model = model;
    app.state.secretary.persona = persona;
    app.state.secretary.lastBriefingHash = '';

    app.saveState();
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
    if (!app.state.secretary.apiKey) {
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
    app.state.secretary.avatar = '';
    app.saveState();
    renderSecretaryBox();
    showToast('已移除秘書圖像');
  });

  // ---------- 教學進度處理詢問視窗 ----------
  on('resolvePlanSeenBtn', 'click', () => {
    if (!pendingPlanResolveItems.length) return;
    const today = getTodayStr();
    const title = document.getElementById('resolvePlanTitleDisplay').textContent;
    pendingPlanResolveItems.forEach(({ item }) => {
      item.dismissedDate = today;
    });
    pendingPlanResolveItems = [];
    app.saveState();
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
    app.saveState();
    closeModal('planResolveModal');
    renderAll();
    showToast(count > 1 ? `已將「${title}」全部標記為完成並同步至教學進度` : `已標記「${title}」為完成`);
  });

  // ---------- 待辦處理詢問視窗（3 選項） ----------
  on('resolveCompleteBtn', 'click', () => {
    const id = document.getElementById('resolveTodoId').value;
    const todo = app.state.todos.find(t => t.id === id);
    if (!todo) return;
    todo.status = 'completed';
    todo.completedAt = getTodayStr();
    todo.todayDoneDate = null;
    app.saveState();
    closeModal('todoResolveModal');
    renderAll();
    showToast(`「${todo.title}」已完成並移入歷史備查`);
  });

  on('resolveTodayDoneBtn', 'click', () => {
    const id = document.getElementById('resolveTodoId').value;
    const todo = app.state.todos.find(t => t.id === id);
    if (!todo) return;
    todo.status = 'today_done';
    todo.todayDoneDate = getTodayStr();
    app.saveState();
    closeModal('todoResolveModal');
    renderAll();
    showToast(`「${todo.title}」今日不再顯示，明日將自動恢復提醒`);
  });

  on('resolveTodoCustomBtn', 'click', () => {
    const id = document.getElementById('resolveTodoId').value;
    const todo = app.state.todos.find(t => t.id === id);
    if (!todo) return;
    const picked = document.getElementById('resolveTodoCustomDate').value;
    const today = getTodayStr();
    if (!picked || picked <= today) {
      return showToast('請選擇明天之後的日期');
    }
    todo.remindDate = picked;
    todo.status = 'not_started';
    todo.todayDoneDate = null;
    app.saveState();
    closeModal('todoResolveModal');
    renderAll();
    showToast(`已將「${todo.title}」的提醒日期設為 ${picked}，屆時將於首頁顯示`);
  });

  // ---------- 活動提醒處理視窗（3 選項） ----------
  on('resolveEventArchiveBtn', 'click', () => {
    const id = document.getElementById('resolveEventId').value;
    const evt = app.state.events.find(e => e.id === id);
    if (!evt) return;
    evt.archived = true;
    evt.archivedAt = getTodayStr();
    evt.snoozeUntil = null;
    evt.dismissedDate = null;
    app.saveState();
    closeModal('eventResolveModal');
    renderAll();
    showToast(`活動「${evt.name}」已完成並納入歷史備查`);
  });

  on('resolveEventKeepBtn', 'click', () => {
    const id = document.getElementById('resolveEventId').value;
    const evt = app.state.events.find(e => e.id === id);
    if (!evt) return;
    evt.dismissedDate = getTodayStr();
    evt.snoozeUntil = null;
    app.saveState();
    closeModal('eventResolveModal');
    renderAll();
    showToast(`「${evt.name}」今日不再顯示，明日將自動恢復提醒`);
  });

  on('resolveEventCustomBtn', 'click', () => {
    const id = document.getElementById('resolveEventId').value;
    const evt = app.state.events.find(e => e.id === id);
    if (!evt) return;
    const picked = document.getElementById('resolveEventCustomDate').value;
    const today = getTodayStr();
    if (!picked || picked <= today) {
      return showToast('請選擇明天之後的日期');
    }
    evt.remindDate = picked;
    evt.snoozeUntil = null;
    evt.dismissedDate = null;
    app.saveState();
    closeModal('eventResolveModal');
    renderAll();
    showToast(`已將「${evt.name}」的提醒日期設為 ${picked}，屆時將於首頁顯示`);
  });

  initBriefingTags();
  initBriefingDragSort();
}

export function renderBriefing() {
  const today = getTodayStr();
  const listEl = document.getElementById('briefingUnifiedList');
  if (!listEl) return;
  listEl.innerHTML = '';

  let teachingPending = 0;
  let rowCount = 0;
  let hiddenDismissedPlansCount = 0;
  const briefingEntries = [];

  // 1. 教學進度（合併為「今日教學進度」1 則 ＋「下堂課教學進度」1 則）
  const todayTeachingGroups = [];
  const nextTeachingGroups = [];

  app.state.teaching.classes.forEach(cls => {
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
      app.saveState();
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
          app.saveState();
          app.renderers.teaching?.();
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

  // 2. 已到提醒日的活動
  const activeWindowEvents = app.state.events.filter(e => {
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

  const hiddenFutureRemindEventsCount = app.state.events.filter(e => {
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

  // 3. 待辦事項
  const visibleTodos = app.state.todos.filter(t => {
    if (t.status === 'completed') return false;
    if (t.status === 'today_done' && t.todayDoneDate === today) return false;
    if (t.remindDate && today < t.remindDate) return false;
    return true;
  });
  const hiddenTodayDoneCount = app.state.todos.filter(
    t => t.status === 'today_done' && t.todayDoneDate === today
  ).length;
  const hiddenFutureRemindTodosCount = app.state.todos.filter(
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
        app.state.teaching.classes.forEach(cls => {
          cls.items.forEach(item => {
            if (item.dismissedDate === today) item.dismissedDate = null;
          });
        });
        app.saveState();
        renderBriefing();
        showToast('已恢復今日隱藏的教學進度提醒');
      });
    }
  } else {
    footnote.classList.add('hidden');
  }

  // 組裝三大平台摘要供 AI 秘書檢視
  const teachingSummary = [];
  app.state.teaching.classes.forEach(cls => {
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
    n: app.state.secretary.name,
    p: app.state.secretary.persona,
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
}
