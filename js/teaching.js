// ==================== 第一部分：教學進度平台與全螢幕課表總覽 ====================
import { CELL_BG_PRESETS, WEEKDAY_NAMES } from './constants.js';
import {
  isMobileOrTouch,
  on,
  uid,
  getTodayStr,
  addDays,
  normalizePeriodWeekdays,
  getWeekMonday,
  formatShortDate,
  getSlotDateInfo,
  escapeHtml,
  getContrastColor,
  showToast,
  openModal,
  closeModal
} from './utils.js';
import {
  app,
  createDefaultClass,
  getActiveClass,
  getTeachingBriefingColor,
  getBoundColorForTeachingType,
  findTeachingTypeIdByName,
  resolveTeachingTypeById,
  getClassLessonBriefing
} from './state.js';
import {
  openTeachingColorModal,
  setTeachingTypePickerValue,
  renderTeachingTypesManager
} from './pickers.js';

let isMultiSelectMode = false;
let selectedPlanIds = new Set();
let movingPlanId = null;
let isStagingDockCollapsed = false;
let overviewFitScreen = true;
let overviewShowDesc = true;
let clickTracker = { id: null, timer: null };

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
    if (color) cls.cellColors[key] = color;
    else delete cls.cellColors[key];
  });

  app.saveState();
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
  if (customInput) customInput.value = currentColor || CELL_BG_PRESETS[0].color;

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
  app.saveState();
  renderTeaching();
  app.renderers.briefing?.();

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
  const targetCls = app.state.teaching.classes.find(c => c.id === targetClassId) || sourceCls;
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

  app.saveState();
  renderTeaching();
  app.renderers.briefing?.();

  if (itemsToCopy.length === 1) {
    showToast(`已複製「${itemsToCopy[0].name}」至「${targetCls.name}」待排區`);
  } else {
    showToast(`已一次複製 ${itemsToCopy.length} 個項目至「${targetCls.name}」待排區`);
  }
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

function togglePlanCompleted(itemId) {
  const cls = getActiveClass();
  const item = cls.items.find(i => i.id === itemId);
  if (!item || !item.location || item.location.type !== 'cell') return;
  item.completed = !item.completed;
  item.completedAt = item.completed ? getTodayStr() : null;
  app.saveState();
  renderTeaching();
  app.renderers.briefing?.();
}

export function openPlanEditModal(itemId) {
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

  // 保留無縫往左跑馬燈效果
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
      if (selectedPlanIds.has(itemId)) selectedPlanIds.delete(itemId);
      else selectedPlanIds.add(itemId);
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

// ==================== 全螢幕課表總覽模式 ====================
export function openScheduleOverview() {
  app.ui.isOverviewOpen = true;
  const overlay = document.getElementById('scheduleOverviewOverlay');
  if (overlay) overlay.classList.remove('hidden');
  document.body.classList.add('is-overview-open');
  renderScheduleOverview();
}

export function closeScheduleOverview() {
  app.ui.isOverviewOpen = false;
  const overlay = document.getElementById('scheduleOverviewOverlay');
  if (overlay) overlay.classList.add('hidden');
  if (!app.ui.isNoteFsOpen && !app.ui.isGradebookOpen) {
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

export function renderScheduleOverview() {
  const grid = document.getElementById('overviewGrid');
  const body = document.getElementById('overviewBody');
  if (!grid || !body) return;

  const cls = getActiveClass();
  const { todaySlots } = getClassLessonBriefing(cls);
  const week1Monday = getWeekMonday(cls.startDate);
  cls.periodWeekdays = normalizePeriodWeekdays(cls.periodWeekdays, cls.periods);

  const classSelect = document.getElementById('overviewClassSelect');
  if (classSelect) {
    classSelect.innerHTML = app.state.teaching.classes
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

        // 保留全螢幕課表無縫往左跑馬燈效果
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

export function initTeaching() {
  app.actions.closeScheduleOverview = closeScheduleOverview;
  app.actions.resetTeachingSelection = () => {
    selectedPlanIds.clear();
    movingPlanId = null;
  };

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
    app.saveState();
    renderTeaching();
    app.renderers.briefing?.();
    showToast(`已刪除「${item.name}」`);
  });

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

  on('openFullscreenOverviewBtn', 'click', openScheduleOverview);
  on('closeOverviewBtn', 'click', closeScheduleOverview);

  on('overviewClassSelect', 'change', (e) => {
    app.state.teaching.activeClassId = e.target.value;
    selectedPlanIds.clear();
    movingPlanId = null;
    app.saveState();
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
        if (app.ui.isOverviewOpen) renderScheduleOverview();
      });
    }
  }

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
    app.saveState();
    renderTeaching();
    app.renderers.briefing?.();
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
    app.saveState();
    renderTeaching();
    app.renderers.briefing?.();
    showToast(`已刪除 ${ids.length} 個項目`);
  });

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
      app.state.teaching.classes.push(newCls);
      app.state.teaching.activeClassId = newCls.id;
      selectedPlanIds.clear();
      movingPlanId = null;
      showToast(`已新增班級「${name}」`);
    } else {
      const cls = getActiveClass();
      cls.name = name;
      showToast(`班級已更名為「${name}」`);
    }

    app.saveState();
    closeModal('classModal');
    renderTeaching();
    app.renderers.briefing?.();
  });

  on('deleteClassBtn', 'click', () => {
    if (app.state.teaching.classes.length <= 1) {
      return showToast('至少需保留一個班級');
    }
    const cls = getActiveClass();
    if (!confirm(`確定要刪除「${cls.name}」及其所有排課資料嗎？`)) return;
    app.state.teaching.classes = app.state.teaching.classes.filter(c => c.id !== cls.id);
    app.state.teaching.activeClassId = app.state.teaching.classes[0].id;
    selectedPlanIds.clear();
    movingPlanId = null;
    app.saveState();
    renderTeaching();
    app.renderers.briefing?.();
    showToast(`已刪除班級「${cls.name}」`);
  });

  on('week1StartDateInput', 'change', (e) => {
    const cls = getActiveClass();
    cls.startDate = e.target.value || '';
    cls.pinnedSlot = null;
    app.saveState();
    renderTeaching();
    app.renderers.briefing?.();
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

    app.saveState();
    renderTeaching();
    app.renderers.briefing?.();
    showToast(
      returnedCount > 0
        ? `「${cls.name}」表格已更新，${returnedCount} 項超出範圍事項已退回待排區`
        : `已更新「${cls.name}」為 ${w} 週 × 每週 ${p} 堂`
    );
    closeModal('scheduleConfigModal');
  });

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
    app.saveState();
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

    app.saveState();
    renderTeaching();
    app.renderers.briefing?.();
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
    app.saveState();
    renderTeaching();
    app.renderers.briefing?.();
    closeModal('planModal');
    showToast('已刪除事項');
  });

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

export function renderTeaching() {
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
  targetSelect.innerHTML = app.state.teaching.classes
    .map(c => `<option value="${c.id}">${escapeHtml(c.name)}${c.id === cls.id ? '（本班）' : ''}</option>`)
    .join('');
  targetSelect.value = app.state.teaching.classes.some(c => c.id === prevTarget) ? prevTarget : cls.id;

  const tabsWrap = document.getElementById('classTabsContainer');
  if (tabsWrap) {
    tabsWrap.innerHTML = '';
    app.state.teaching.classes.forEach(c => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `class-tab-btn${c.id === cls.id ? ' active' : ''}`;
      btn.textContent = c.name;
      btn.addEventListener('click', () => {
        app.state.teaching.activeClassId = c.id;
        selectedPlanIds.clear();
        movingPlanId = null;
        app.saveState();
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
        app.saveState();
        renderTeaching();
        app.renderers.briefing?.();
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
        app.saveState();
        renderTeaching();
        app.renderers.briefing?.();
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

  if (app.ui.isOverviewOpen) renderScheduleOverview();
  if (app.ui.isGradebookOpen) app.renderers.gradebook?.();
}
