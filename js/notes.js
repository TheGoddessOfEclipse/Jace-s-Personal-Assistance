// ==================== 第四部分：線上筆記本 ====================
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
import { app, getSourceById, duplicateNoteItem } from './state.js';
import { setSourcePickerValue, renderSourceManager } from './pickers.js';

const ALLOWED_NOTE_TAGS = new Set(['b', 'strong', 'u', 'i', 'em', 'br', 'div', 'p', 'ul', 'ol', 'li', 'blockquote']);

let noteFsActiveId = '';
let noteFsFontSize = 16;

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

export function updateNoteModalRibbon() {
  const card = document.getElementById('noteModalCard');
  const sourceInput = document.getElementById('noteSource');
  if (!card || !sourceInput) return;
  const src = getSourceById(sourceInput.value);
  card.style.setProperty('--note-accent', src.color);
}

export function openNoteModal(note = null) {
  const isEdit = !!note;
  document.getElementById('editNoteId').value = isEdit ? note.id : '';
  document.getElementById('noteModalHeading').textContent = isEdit ? 'NOTEBOOK ENTRY｜編輯筆記' : 'NEW ENTRY｜新增筆記';
  document.getElementById('noteDate').value = isEdit ? note.date : getTodayStr();
  setSourcePickerValue('noteSource', isEdit ? note.sourceId : (app.state.sources[0] ? app.state.sources[0].id : ''));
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

function getSortedNotes() {
  return (app.state.notes || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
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

export function openNoteFullscreen(noteId = null) {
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
  app.ui.isNoteFsOpen = true;
  const overlay = document.getElementById('noteFullscreenOverlay');
  if (overlay) overlay.classList.remove('hidden');
  document.body.classList.add('is-overview-open');
  renderNoteFullscreen();
}

export function closeNoteFullscreen() {
  app.ui.isNoteFsOpen = false;
  const overlay = document.getElementById('noteFullscreenOverlay');
  if (overlay) overlay.classList.add('hidden');
  if (!app.ui.isOverviewOpen && !app.ui.isGradebookOpen) {
    document.body.classList.remove('is-overview-open');
  }
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
}

export function renderNoteFullscreen() {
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

export function initNotes() {
  app.actions.updateNoteModalRibbon = updateNoteModalRibbon;
  app.actions.closeNoteModal = () => closeModal('noteModal');
  app.actions.closeNoteFullscreen = closeNoteFullscreen;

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

      const note = (app.state.notes || []).find(n => n.id === noteFsActiveId);
      if (!note) return;
      const fsBody = document.querySelector('.note-fs-body');
      const prevTop = fsBody ? fsBody.scrollTop : 0;
      note.content = sanitizeNoteHtml(fsContentEl.innerHTML);
      note.updatedAt = getTodayStr();
      app.saveState();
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
    const note = (app.state.notes || []).find(n => n.id === noteFsActiveId);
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
    const sourceId = document.getElementById('noteSource').value || (app.state.sources[0] ? app.state.sources[0].id : '');
    const rawHtml = editorEl ? sanitizeNoteHtml(editorEl.innerHTML) : '';
    const content = noteHtmlToPlainText(rawHtml) ? rawHtml : '';

    if (!title) {
      titleEl.focus();
      return showToast('請輸入筆記主旨');
    }

    if (id) {
      const note = app.state.notes.find(n => n.id === id);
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
      app.state.notes.unshift(newNote);
      noteFsActiveId = newNote.id;
      showToast(`已新增筆記「${title}」`);
    }

    app.saveState();
    renderNotes();
    closeModal('noteModal');
  });

  on('duplicateNoteBtn', 'click', () => {
    const id = document.getElementById('editNoteId').value;
    const note = app.state.notes.find(n => n.id === id);
    if (note) duplicateNoteItem(note);
  });

  on('deleteNoteBtn', 'click', () => {
    const id = document.getElementById('editNoteId').value;
    const note = app.state.notes.find(n => n.id === id);
    if (!note) return;
    if (!confirm(`確定要刪除筆記「${note.title}」嗎？`)) return;
    app.state.notes = app.state.notes.filter(n => n.id !== id);
    app.saveState();
    renderNotes();
    closeModal('noteModal');
    showToast(`已刪除筆記「${note.title}」`);
  });
}

export function renderNotes() {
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

  if (app.ui.isNoteFsOpen) renderNoteFullscreen();
}
