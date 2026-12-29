// ==================== Firebase Auth、分節點差異同步與安全登出 ====================
import {
  FIREBASE_CONFIG,
  ALLOWED_EMAILS,
  FIREBASE_PATH,
  SCHEMA_VERSION,
  CLIENT_ID
} from './constants.js';
import { on, showToast, closeAllModals } from './utils.js';
import {
  app,
  loadLocalState,
  saveLocalState,
  clearLocalState,
  migrateAndNormalizeState,
  normalizeDailyStates,
  renderAll
} from './state.js';

const SYNC_SECTIONS = ['secretary', 'teaching', 'sources', 'todos', 'events', 'notes', 'briefing'];

let dbRef = null;
let isCloudConnected = false;
let saveTimer = null;
let localSyncSeq = 0;
let lastSyncedSections = {};
let lastSyncedAvatar = null;

function stripSecretaryAvatar(sec) {
  const { avatar, ...rest } = sec || {};
  return rest;
}

function captureSyncedBaseline(targetState) {
  const next = {};
  SYNC_SECTIONS.forEach(key => {
    const val = key === 'secretary' ? stripSecretaryAvatar(targetState.secretary) : targetState[key];
    next[key] = JSON.stringify(val);
  });
  lastSyncedSections = next;
  lastSyncedAvatar = (targetState.secretary && targetState.secretary.avatar) || '';
}

function resetSyncBaseline() {
  lastSyncedSections = {};
  lastSyncedAvatar = null;
}

export function setSyncStatus(statusType, text) {
  const badge = document.getElementById('syncStatusBadge');
  if (!badge) return;
  badge.className = `sync-pill ${statusType}`;
  badge.textContent = text;
}

export function showAuthError(msg) {
  const el = document.getElementById('authErrorMsg');
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
  } else {
    el.textContent = msg;
    el.classList.remove('hidden');
  }
}

// 僅上傳有異動的模組節點，且將 Base64 頭像獨立存於 avatarData，避免多裝置互蓋與重複上傳圖片
export function pushToCloud(forceFull = false) {
  if (!isCloudConnected || !dbRef) return;

  const patch = {};
  const nextSections = { ...lastSyncedSections };

  SYNC_SECTIONS.forEach(key => {
    const val = key === 'secretary' ? stripSecretaryAvatar(app.state.secretary) : app.state[key];
    const serialized = JSON.stringify(val);
    if (forceFull || serialized !== lastSyncedSections[key]) {
      patch[key] = JSON.parse(serialized);
      nextSections[key] = serialized;
    }
  });

  const curAvatar = (app.state.secretary && app.state.secretary.avatar) || '';
  let nextAvatar = lastSyncedAvatar;
  if (forceFull || curAvatar !== lastSyncedAvatar) {
    patch.avatarData = curAvatar;
    nextAvatar = curAvatar;
  }

  if (Object.keys(patch).length === 0) return;

  setSyncStatus('syncing', '↻ 同步中...');
  localSyncSeq += 1;
  patch._syncClient = CLIENT_ID;
  patch._syncSeq = localSyncSeq;
  patch._schemaVersion = SCHEMA_VERSION;

  const prevSections = lastSyncedSections;
  const prevAvatar = lastSyncedAvatar;
  lastSyncedSections = nextSections;
  lastSyncedAvatar = nextAvatar;

  dbRef.update(patch)
    .then(() => {
      setSyncStatus('synced', '☁️ 雲端已同步');
    })
    .catch((err) => {
      console.error('Firebase 寫入失敗:', err);
      lastSyncedSections = prevSections;
      lastSyncedAvatar = prevAvatar;
      setSyncStatus('error', '⚠️ 權限或連線錯誤');
      showToast('寫入雲端失敗，請確認 Database 規則是否已允許你的 Gmail');
    });
}

export function saveState() {
  saveLocalState(app.state);
  if (isCloudConnected && dbRef) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => pushToCloud(false), 220);
  }
}

export function stopCloudSync() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (dbRef) {
    dbRef.off();
    dbRef = null;
  }
  isCloudConnected = false;
  resetSyncBaseline();
}

export function startCloudSync() {
  if (dbRef) dbRef.off();
  dbRef = firebase.database().ref(FIREBASE_PATH);
  isCloudConnected = true;
  setSyncStatus('syncing', '連線雲端中...');

  dbRef.on(
    'value',
    (snapshot) => {
      const cloudData = snapshot.val();
      if (!cloudData) {
        pushToCloud(true);
        return;
      }
      if ((cloudData._schemaVersion || 1) > SCHEMA_VERSION) {
        stopCloudSync();
        setSyncStatus('error', '⚠️ 偵測到新版資料，請重新整理');
        showToast('雲端已有較新版本資料，已鎖定同步避免覆蓋，請按 Ctrl+Shift+R 重新整理');
        return;
      }

      if (cloudData._syncClient === CLIENT_ID && cloudData._syncSeq <= localSyncSeq) {
        setSyncStatus('synced', '☁️ 雲端已同步');
        return;
      }

      const needsAvatarMigration =
        cloudData.avatarData === undefined &&
        !!(cloudData.secretary && cloudData.secretary.avatar);

      app.state = migrateAndNormalizeState(cloudData);
      const dailyChanged = normalizeDailyStates(app.state);

      if (!needsAvatarMigration) {
        captureSyncedBaseline(app.state);
      } else {
        // 首次自動將舊版 secretary.avatar 遷移到獨立 avatarData，避免日後每次儲存重傳圖檔
        captureSyncedBaseline(app.state);
        lastSyncedAvatar = null;
        lastSyncedSections.secretary = '';
      }

      saveLocalState(app.state);
      renderAll();
      setSyncStatus('synced', '☁️ 雲端已同步');

      if (dailyChanged || needsAvatarMigration || (cloudData._schemaVersion || 1) < SCHEMA_VERSION) {
        pushToCloud(false);
      }
    },
    (err) => {
      console.error('Firebase 讀取錯誤:', err);
      setSyncStatus('error', '⚠️ 雲端權限不足');
      showToast('讀取雲端失敗：請確認 Database 規則中的 Email 與登入帳號一致');
    }
  );
}

function purgeSensitiveSessionUI() {
  closeAllModals();
  app.actions.closeGradebook?.();
  app.actions.closeScheduleOverview?.();
  app.actions.closeNoteFullscreen?.();
  app.actions.resetBriefingAutoRefresh?.();
  clearLocalState();
  renderAll();
}

export function initFirebaseAuth() {
  app.saveState = saveState;

  if (typeof firebase === 'undefined') {
    showAuthError('Firebase SDK 載入失敗，請確認網路連線。');
    return;
  }

  if (!firebase.apps.length) {
    firebase.initializeApp(FIREBASE_CONFIG);
  }

  const auth = firebase.auth();
  const provider = new firebase.auth.GoogleAuthProvider();
  const authGate = document.getElementById('authGate');
  const userControls = document.getElementById('userControls');
  const userEmailDisplay = document.getElementById('userEmailDisplay');

  on('googleLoginBtn', 'click', () => {
    showAuthError('');
    auth.signInWithPopup(provider).catch((err) => {
      console.error('Google 登入錯誤:', err);
      if (err.code === 'auth/unauthorized-domain') {
        showAuthError('此網址尚未加入授權網域，請到 Firebase Console → Authentication → Settings → Authorized domains 新增目前網址。');
      } else if (err.code === 'auth/operation-not-supported-in-this-environment') {
        showAuthError('請透過 VS Code 的 Live Server（或 GitHub Pages）開啟，不能直接雙擊 HTML 檔案進行 Google 登入。');
      } else if (err.code !== 'auth/popup-closed-by-user') {
        showAuthError(`登入失敗：${err.message}`);
      }
    });
  });

  on('logoutBtn', 'click', () => {
    if (!confirm('確定要登出嗎？（將同時清除本機暫存的學生名單、成績與筆記，保障公用電腦隱私）')) return;
    stopCloudSync();
    purgeSensitiveSessionUI();
    auth.signOut();
    showToast('已安全登出並清除本機暫存資料');
  });

  auth.onAuthStateChanged((user) => {
    if (!user) {
      stopCloudSync();
      if (authGate) authGate.classList.remove('hidden');
      if (userControls) userControls.classList.add('hidden');
      if (userEmailDisplay) userEmailDisplay.textContent = '';
      setSyncStatus('local', '等待登入');
      return;
    }

    const activeWhitelist = ALLOWED_EMAILS
      .map(e => e.trim().toLowerCase())
      .filter(e => e && !e.includes('你的gmail'));

    const userEmail = (user.email || '').toLowerCase();
    if (activeWhitelist.length > 0 && !activeWhitelist.includes(userEmail)) {
      auth.signOut();
      showAuthError(`帳號 ${user.email} 不在授權清單內，請改用授權的 Google 帳號登入。`);
      return;
    }

    showAuthError('');
    if (authGate) authGate.classList.add('hidden');
    if (userControls) userControls.classList.remove('hidden');
    if (userEmailDisplay) {
      userEmailDisplay.textContent = user.email;
      userEmailDisplay.title = user.email;
    }

    // 驗證通過後再載入本機快取並啟動雲端同步
    app.state = loadLocalState();
    startCloudSync();
    renderAll();
  });
}
