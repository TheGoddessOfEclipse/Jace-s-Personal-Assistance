// ==================== 來源與教學屬性選擇器、統一調色盤管理 ====================
import { UNIFIED_COLOR_PRESETS } from './constants.js';
import { on, uid, escapeHtml, showToast, openModal, closeModal } from './utils.js';
import {
  app,
  getSourceById,
  getTeachingBriefingColor,
  getTeachingTypes,
  getNoTypeColor,
  resolveTeachingTypeById
} from './state.js';

let colorModalTargetType = 'source'; // 'source' | 'teaching'

export function applyTeachingBriefingColor(newColor) {
  if (!newColor) return;
  app.state.teaching.briefingColor = newColor;
  app.saveState();
  app.renderers.teaching?.();
  app.renderers.briefing?.();
  showToast('已更新教學進度在首頁的統一標籤顏色');
}

export function openTeachingColorModal() {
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
  UNIFIED_COLOR_PRESETS.forEach(colorHex => {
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

export function openSourceColorModal(sourceId) {
  const src = app.state.sources.find(s => s.id === sourceId);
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
  if (customInput) customInput.value = src.color || UNIFIED_COLOR_PRESETS[0];

  swatchesEl.innerHTML = '';
  UNIFIED_COLOR_PRESETS.forEach(colorHex => {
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

export function applySourceColorChange(sourceId, newColor) {
  const src = app.state.sources.find(s => s.id === sourceId);
  if (!src || !newColor) return;
  src.color = newColor;
  app.saveState();
  renderSourceOptions();
  renderSourceManager();
  app.renderers.todos?.();
  app.renderers.events?.();
  app.renderers.notes?.();
  app.renderers.briefing?.();
  app.actions.updateNoteModalRibbon?.();
  showToast(`已更新「${src.name}」的代表顏色`);
}

export function closeAllSourcePickers(exceptPicker = null) {
  document.querySelectorAll('.source-picker.is-open').forEach(p => {
    if (p !== exceptPicker) p.classList.remove('is-open');
  });
}

export function setSourcePickerValue(inputId, sourceId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const validId = app.state.sources.some(s => s.id === sourceId)
    ? sourceId
    : (app.state.sources[0] ? app.state.sources[0].id : '');
  input.value = validId;
  const picker = input.closest('[data-source-picker]');
  if (picker) renderSingleSourcePicker(picker);
  if (inputId === 'noteSource') app.actions.updateNoteModalRibbon?.();
}

export function renderSingleSourcePicker(picker) {
  const inputId = picker.dataset.sourcePicker;
  const hiddenInput = document.getElementById(inputId);
  if (!hiddenInput) return;

  const wasOpen = picker.classList.contains('is-open');
  const validId = app.state.sources.some(s => s.id === hiddenInput.value)
    ? hiddenInput.value
    : (app.state.sources[0] ? app.state.sources[0].id : '');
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

  app.state.sources.forEach(src => {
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
      if (inputId === 'noteSource') app.actions.updateNoteModalRibbon?.();
    });

    listEl.appendChild(opt);
  });

  menu.appendChild(listEl);

  const addRow = document.createElement('div');
  addRow.className = 'source-picker-add-row';
  const nextColor = UNIFIED_COLOR_PRESETS[app.state.sources.length % UNIFIED_COLOR_PRESETS.length];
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
    const newSrc = { id: uid('src'), name, color: colorInput.value || UNIFIED_COLOR_PRESETS[0] };
    app.state.sources.push(newSrc);
    hiddenInput.value = newSrc.id;
    picker.classList.remove('is-open');
    app.saveState();
    renderSourceOptions();
    renderSourceManager();
    app.renderers.todos?.();
    app.renderers.events?.();
    app.renderers.notes?.();
    app.renderers.briefing?.();
    if (inputId === 'noteSource') app.actions.updateNoteModalRibbon?.();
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
  UNIFIED_COLOR_PRESETS.forEach(hex => {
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

export function renderAllSourcePickers() {
  document.querySelectorAll('[data-source-picker]').forEach(renderSingleSourcePicker);
}

export function initSourcePickers() {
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

// ==================== 教學進度專用：屬性與調色盤綁定（獨立於任務來源，共用統一 18 色） ====================
export function applyTeachingTypeColor(typeId, newColor) {
  if (!newColor) return;
  if (typeId === '__NO_TYPE__') {
    app.state.teaching.noTypeColor = newColor;
    app.state.teaching.classes.forEach(cls => {
      (cls.items || []).forEach(it => {
        if (!(it.type && it.type.trim())) it.color = newColor;
      });
    });
    app.saveState();
    renderAllTeachingTypePickers();
    renderTeachingTypesManager();
    app.renderers.teaching?.();
    app.renderers.briefing?.();
    showToast('已更新「無標籤（收發／一般）」的綁定顏色');
    return;
  }

  const t = getTeachingTypes().find(x => x.id === typeId);
  if (!t) return;
  t.color = newColor;
  app.state.teaching.classes.forEach(cls => {
    (cls.items || []).forEach(it => {
      if ((it.type || '').trim() === t.name) it.color = newColor;
    });
  });
  app.saveState();
  renderAllTeachingTypePickers();
  renderTeachingTypesManager();
  app.renderers.teaching?.();
  app.renderers.briefing?.();
  showToast(`已更新屬性「${t.name}」的綁定顏色，並同步套用至全部課表項目`);
}

export function openTeachingTypeColorModal(typeId) {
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
    UNIFIED_COLOR_PRESETS.forEach(hex => {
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

export function setTeachingTypePickerValue(inputId, typeId) {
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

export function renderSingleTeachingTypePicker(picker) {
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
  const nextColor = UNIFIED_COLOR_PRESETS[types.length % UNIFIED_COLOR_PRESETS.length];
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
    const newType = { id: uid('ttype'), name, color: colorInput.value || '#C2E0FF' };
    getTeachingTypes().push(newType);
    hiddenInput.value = newType.id;
    picker.classList.remove('is-open');
    app.saveState();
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
  UNIFIED_COLOR_PRESETS.forEach(hex => {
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

export function renderAllTeachingTypePickers() {
  document.querySelectorAll('[data-teaching-type-picker]').forEach(renderSingleTeachingTypePicker);
}

export function renderTeachingTypesManager() {
  const presetWrap = document.getElementById('newTeachingTypeColorPresets');
  const newColorInput = document.getElementById('newTeachingTypeColor');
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
      app.state.teaching.classes.forEach(cls => {
        (cls.items || []).forEach(it => {
          if ((it.type || '').trim() === oldName) it.type = nextName;
        });
      });
      app.saveState();
      renderAllTeachingTypePickers();
      app.renderers.teaching?.();
      app.renderers.briefing?.();
      showToast(`已更名為「${nextName}」`);
    });

    row.querySelector('[data-ttype-del]').addEventListener('click', () => {
      if (!confirm(`確定刪除屬性「${t.name}」嗎？（已排入課表的項目會保留原有文字與顏色）`)) return;
      app.state.teaching.types = getTeachingTypes().filter(item => item.id !== t.id);
      app.saveState();
      renderAllTeachingTypePickers();
      renderTeachingTypesManager();
    });

    listEl.appendChild(row);
  });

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

export function initTeachingTypePickers() {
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
      color: colorEl ? colorEl.value : '#C2E0FF'
    });
    nameEl.value = '';
    app.saveState();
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

export function renderSourceOptions() {
  renderAllSourcePickers();

  ['todoFilterSource', 'eventFilterSource', 'noteFilterSource', 'wlFilterSource'].forEach(selId => {
    const filterSel = document.getElementById(selId);
    if (!filterSel) return;
    const prevFilter = filterSel.value;
    filterSel.innerHTML = '<option value="all">全部來源</option>' +
      app.state.sources.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
    filterSel.value = app.state.sources.some(s => s.id === prevFilter) ? prevFilter : 'all';
  });
}

export function renderNewSourceColorPresets() {
  const wrap = document.getElementById('newSourceColorPresets');
  const colorInput = document.getElementById('newSourceColor');
  if (!wrap || !colorInput) return;

  const currentColor = (colorInput.value || UNIFIED_COLOR_PRESETS[0]).toLowerCase();
  wrap.innerHTML = '';
  UNIFIED_COLOR_PRESETS.forEach(hex => {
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

export function renderSourceManager() {
  renderNewSourceColorPresets();

  const list = document.getElementById('sourceManagerList');
  if (!list) return;
  list.innerHTML = '';
  app.state.sources.forEach(src => {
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
      app.saveState();
      renderSourceOptions();
      app.renderers.todos?.();
      app.renderers.events?.();
      app.renderers.notes?.();
      app.renderers.briefing?.();
    });

    row.querySelector('[data-src-del]').addEventListener('click', () => {
      if (app.state.sources.length <= 1) return showToast('至少需保留一個來源');
      if (!confirm(`確定刪除來源「${src.name}」嗎？`)) return;
      app.state.sources = app.state.sources.filter(s => s.id !== src.id);
      app.saveState();
      renderSourceOptions();
      renderSourceManager();
      app.renderers.todos?.();
      app.renderers.events?.();
      app.renderers.notes?.();
      app.renderers.briefing?.();
      app.actions.updateNoteModalRibbon?.();
    });

    list.appendChild(row);
  });
}
