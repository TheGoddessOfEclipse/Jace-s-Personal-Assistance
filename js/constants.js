// ==================== 全域常數與統一色盤 ====================
export const STORAGE_KEY = 'teacher_admin_journal_v1';
export const AVATAR_STORAGE_KEY = 'teacher_admin_journal_v1_avatar';

// Firebase 設定（共用 Jace's Teaching Lab）
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyAp9o7K0rBQgwSMg58e4C1FXy2UZjfCSv4",
  authDomain: "jace-s-teaching-lab.firebaseapp.com",
  databaseURL: "https://jace-s-teaching-lab-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "jace-s-teaching-lab",
  storageBucket: "jace-s-teaching-lab.firebasestorage.app",
  messagingSenderId: "222352360644",
  appId: "1:222352360644:web:693d06971123e5afbcf591"
};

// 允許登入此線上秘書的 Gmail 白名單（請同時於 Firebase Database Rules 強制鎖定）
export const ALLOWED_EMAILS = [
  "jwls0202@gmail.com"
];

// 本平台獨立的雲端路徑，不影響 Jace's Teaching Lab 原有資料
export const FIREBASE_PATH = 'jace_personal_assistant/state';
export const SCHEMA_VERSION = 9;
export const CLIENT_ID = `client_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

export const DEFAULT_SECRETARY_PERSONA =
  '你是一位幹練、溫暖又帶點機智的個人秘書（RPG 夥伴風格），協助身為國中英文老師兼衛生組長的 Jace 掌握每日節奏。請用繁體中文、自然口語的 2～4 句話（約 80～130 字，不要使用條列符號或 Markdown 星號）彙報今天最該優先處理的事項：主動點出近期急迫活動的時間與地點、今日課堂重點或備註，以及關鍵待辦，最後給一句簡短提振士氣的話。';

// ==================== 全平台統一預設調色盤（18 色・微鮮明協調色系） ====================
// 統一套用於：任務／活動／筆記來源、首頁標籤色、首頁事項標籤、教學屬性調色盤、作業繳交狀態
export const UNIFIED_COLOR_PRESETS = [
  // 第一列：飽和鮮明主色（高識別度・白字反差清晰）
  '#2E8B67', '#E05A47', '#3B82C4', '#DC7F22', '#8661C1', '#D95B82',
  // 第二列：明亮活潑中調色（鮮明卻不刺眼）
  '#1F9D97', '#65A34E', '#F2C14E', '#E8744F', '#5B6FE6', '#B565A7',
  // 第三列：清透鮮嫩粉彩色（適合課表進度方塊與作業狀態膠囊）
  '#BFE8C8', '#FFCBCB', '#FFE49E', '#C2E0FF', '#DFC8FF', '#FFD3B6'
];

// 課表節次底色（維持柔和透亮，確保上層進度方塊清晰易讀）
export const CELL_BG_PRESETS = [
  { name: '清新草綠', color: '#E4F3E5' },
  { name: '暖陽奶油', color: '#FDF0D9' },
  { name: '粉嫩櫻桃', color: '#FCE5E5' },
  { name: '晴空淡藍', color: '#E2EFFA' },
  { name: '淡薰衣草', color: '#EFE5FA' },
  { name: '嫩鵝黃', color: '#FCF4CE' },
  { name: '薄荷冰藍', color: '#DFF4F0' },
  { name: '溫潤淺灰', color: '#EFECE6' }
];

export const DEFAULT_SUBMISSION_STATUSES = ['已繳交', '未繳交', '須訂正', '已訂正'];

export const DEFAULT_STATUS_ALERT_MAP = {
  '已繳交': false,
  '未繳交': true,
  '須訂正': true,
  '已訂正': false
};

export const DEFAULT_STATUS_COLOR_MAP = {
  '已繳交': '#BFE8C8',
  '未繳交': '#FFCBCB',
  '須訂正': '#FFE49E',
  '已訂正': '#BFE8C8'
};

export const WEEKDAY_NAMES = ['', '週一', '週二', '週三', '週四', '週五', '週六', '週日'];
export const WEEKDAY_SHORT = ['', '一', '二', '三', '四', '五', '六', '日'];
