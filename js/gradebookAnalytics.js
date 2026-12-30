// ==================== 成績管理：數據統計與學習狀況視覺化分析 ====================
import { escapeHtml, getTodayStr, showToast } from './utils.js';
import { getSubmissionStatuses, getSubmissionStatusColor } from './state.js';

const MAX_SELECTED_STUDENTS = 20;

// 20 組高辨識度、白底可讀的獨立色票（針對最多 20 位學生同時繪製優化）
const STUDENT_20_COLORS = [
  '#1F77B4', // 1 經典藍
  '#D62728', // 2 鮮紅
  '#2CA02C', // 3 翠綠
  '#FF7F0E', // 4 亮橘
  '#9467BD', // 5 紫羅蘭
  '#009999', // 6 深藍綠
  '#E05297', // 7 玫瑰粉
  '#8C564B', // 8 暖褐
  '#B89600', // 9 芥末金
  '#393B79', // 10 靛藍
  '#E05A47', // 11 珊瑚紅
  '#00A3E0', // 12 天藍
  '#5B6E5C', // 13 鼠尾草綠
  '#A51B6D', // 14 洋紅
  '#636363', // 15 石墨灰
  '#6B8E23', // 16 橄欖綠
  '#C96A00', // 17 琥珀棕
  '#5C7CFA', // 18 鈷藍
  '#B84A27', // 19 磚紅
  '#7A5195'  // 20 深薰衣草
];

const POINT_STYLES = ['circle', 'rect', 'triangle', 'rectRot', 'star'];

const analyticsCharts = {
  compare: null,
  examTrend: null,
  distribution: null,
  quadrant: null,
  progress: null,
  homework: null
};

const classUiStateMap = new Map();

function getClassAnalyticsState(clsId, gb) {
  let st = classUiStateMap.get(clsId);
  const validExamIds = new Set(gb.gradeColumns.map(c => c.id));
  const validStuIds = new Set(gb.students.map(s => s.id));

  if (!st) {
    // 預設勾選全部考試、前 5 位學生（方便一進頁面就看到清晰的折線對比，不會太雜亂）
    const defaultStuIds = gb.students.slice(0, Math.min(5, MAX_SELECTED_STUDENTS)).map(s => s.id);
    st = {
      selectedExamIds: gb.gradeColumns.map(c => c.id),
      selectedStudentIds: defaultStuIds,
      chartType: 'line', // 'line' | 'bar' | 'radar'
      scoreMode: 'effective', // 'effective' | 'raw'
      showClassAvg: true,
      showPassLine: true,
      studentSearch: '',
      distTarget: '__AVG__', // '__AVG__' or gradeColId
      progressMode: 'recent2', // 'recent2' | 'halves'
      tableFilter: 'all' // 'all' | 'alert' | 'up' | 'down'
    };
    classUiStateMap.set(clsId, st);
  } else {
    st.selectedExamIds = st.selectedExamIds.filter(id => validExamIds.has(id));
    st.selectedStudentIds = st.selectedStudentIds
      .filter(id => validStuIds.has(id))
      .slice(0, MAX_SELECTED_STUDENTS);
    if (st.distTarget !== '__AVG__' && !validExamIds.has(st.distTarget)) {
      st.distTarget = '__AVG__';
    }
  }
  return st;
}

export function destroyGradebookAnalyticsCharts() {
  Object.keys(analyticsCharts).forEach(key => {
    if (analyticsCharts[key]) {
      try {
        analyticsCharts[key].destroy();
      } catch {}
      analyticsCharts[key] = null;
    }
  });
}

function getScoreByMode(gb, studentId, colId, mode, helpers) {
  if (mode === 'raw') {
    const meta = helpers.getScoreMeta(gb, studentId, colId);
    const orig = helpers.parseNumericScore((gb.scores[studentId] || {})[colId]);
    if (orig !== null) return orig;
    if (meta.absent) return null;
    return null;
  }
  return helpers.getEffectiveScore(gb, studentId, colId);
}

function computeAvgForCols(gb, studentId, cols, mode, helpers) {
  let sum = 0;
  let count = 0;
  cols.forEach(col => {
    const v = getScoreByMode(gb, studentId, col.id, mode, helpers);
    if (v !== null) {
      sum += v;
      count += 1;
    }
  });
  return count > 0 ? sum / count : null;
}

function computeStudentHwRate(gb, studentId) {
  const total = gb.hwColumns.length;
  if (total === 0) return { done: 0, missing: 0, recorded: 0, total: 0, rate: null };
  const stuSubs = gb.submissions[studentId] || {};
  let done = 0;
  let missing = 0;
  let recorded = 0;
  gb.hwColumns.forEach(col => {
    const st = ((stuSubs[col.id] || {}).status || '').trim();
    if (st) recorded += 1;
    if (st === '已繳交' || st === '已訂正') done += 1;
    if (st === '未繳交') missing += 1;
  });
  return {
    done,
    missing,
    recorded,
    total,
    rate: total > 0 ? (done / total) * 100 : null
  };
}

function computeStudentProgressDelta(gb, studentId, mode, progressMode, helpers) {
  const cols = gb.gradeColumns;
  if (cols.length < 2) return null;

  if (progressMode === 'recent2') {
    const validScores = [];
    cols.forEach(col => {
      const v = getScoreByMode(gb, studentId, col.id, mode, helpers);
      if (v !== null) validScores.push(v);
    });
    if (validScores.length < 2) return null;
    return validScores[validScores.length - 1] - validScores[validScores.length - 2];
  }

  // 前後半段平均差
  const mid = Math.floor(cols.length / 2);
  const firstHalf = cols.slice(0, mid);
  const secondHalf = cols.slice(mid);
  const avg1 = computeAvgForCols(gb, studentId, firstHalf, mode, helpers);
  const avg2 = computeAvgForCols(gb, studentId, secondHalf, mode, helpers);
  if (avg1 === null || avg2 === null) return null;
  return avg2 - avg1;
}

function formatStuShortLabel(stu) {
  const seat = stu.seatNo ? `${stu.seatNo}號 ` : '';
  return `${seat}${stu.name}`;
}

function downloadChartCanvasPng(canvasId, fileName) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return showToast('目前沒有可下載的圖表');
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = canvas.width;
  exportCanvas.height = canvas.height;
  const ctx = exportCanvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
  ctx.drawImage(canvas, 0, 0);
  const url = exportCanvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileName}_${getTodayStr()}.png`;
  a.click();
  showToast('已下載圖表圖片（PNG）');
}

export function renderGradebookAnalytics(container, context) {
  if (!container) return;
  destroyGradebookAnalyticsCharts();

  const { cls, gb, helpers } = context;
  const ui = getClassAnalyticsState(cls.id, gb);

  if (gb.students.length === 0) {
    container.innerHTML = `
      <div class="gb-empty-box">
        <div>「${escapeHtml(cls.name)}」尚未建立學生名單，尚無法產生統計圖表。</div>
      </div>
    `;
    return;
  }

  const sortedStudents = helpers.getSortedGradebookStudents(gb);
  const allExams = gb.gradeColumns;
  const selectedExams = allExams.filter(c => ui.selectedExamIds.includes(c.id));

  // 建立顏色對照表（依勾選順序固定配發 20 色）
  const colorByStudentId = new Map();
  const styleIdxByStudentId = new Map();
  ui.selectedStudentIds.forEach((stuId, idx) => {
    colorByStudentId.set(stuId, STUDENT_20_COLORS[idx % STUDENT_20_COLORS.length]);
    styleIdxByStudentId.set(stuId, idx);
  });

  // 計算班級整體 KPI
  const studentMetrics = sortedStudents.map(stu => {
    const avg = computeAvgForCols(gb, stu.id, allExams, ui.scoreMode, helpers);
    const threshold = helpers.computeStudentPassThreshold(gb, stu.id);
    const alert = helpers.getStudentAlertDetails(gb, stu.id);
    const hw = computeStudentHwRate(gb, stu.id);
    const delta = computeStudentProgressDelta(gb, stu.id, ui.scoreMode, ui.progressMode, helpers);

    let makeupCount = 0;
    let absentCount = 0;
    let failExamCount = 0;
    let takenExamCount = 0;
    allExams.forEach(col => {
      const meta = helpers.getScoreMeta(gb, stu.id, col.id);
      if (meta.makeupScore !== null) makeupCount += 1;
      if (meta.absent && meta.makeupScore === null) absentCount += 1;
      const val = getScoreByMode(gb, stu.id, col.id, ui.scoreMode, helpers);
      if (val !== null) {
        takenExamCount += 1;
        if (val < helpers.getColPassScore(col)) failExamCount += 1;
      }
    });

    return {
      stu,
      avg,
      threshold,
      alert,
      hw,
      delta,
      makeupCount,
      absentCount,
      failExamCount,
      takenExamCount
    };
  });

  const validAvgs = studentMetrics.filter(m => m.avg !== null).map(m => m.avg);
  const overallAvg = validAvgs.length ? validAvgs.reduce((a, b) => a + b, 0) / validAvgs.length : null;
  const maxStuAvg = validAvgs.length ? Math.max(...validAvgs) : null;
  const minStuAvg = validAvgs.length ? Math.min(...validAvgs) : null;

  let totalScoreRecords = 0;
  let totalPassRecords = 0;
  let totalMakeups = 0;
  let totalAbsents = 0;
  studentMetrics.forEach(m => {
    totalScoreRecords += m.takenExamCount;
    totalPassRecords += (m.takenExamCount - m.failExamCount);
    totalMakeups += m.makeupCount;
    totalAbsents += m.absentCount;
  });
  const overallPassRate = totalScoreRecords > 0 ? (totalPassRecords / totalScoreRecords) * 100 : null;

  let totalHwDone = 0;
  let totalHwMissing = 0;
  let totalHwCells = gb.students.length * gb.hwColumns.length;
  studentMetrics.forEach(m => {
    totalHwDone += m.hw.done;
    totalHwMissing += m.hw.missing;
  });
  const overallHwRate = totalHwCells > 0 ? (totalHwDone / totalHwCells) * 100 : null;

  const redLightCount = studentMetrics.filter(m => m.alert.activeCount > 0).length;
  const deltaList = studentMetrics.filter(m => m.delta !== null);
  const topImprover = deltaList.length
    ? deltaList.slice().sort((a, b) => b.delta - a.delta)[0]
    : null;

  // 渲染整體 Dashboard 骨架
  container.innerHTML = `
    <div class="gba-dashboard">
      <!-- 1. KPI 總覽 -->
      <div class="gba-kpi-grid">
        <div class="gba-kpi-card">
          <span class="gba-kpi-label">班級整體平均（${ui.scoreMode === 'effective' ? '含補考' : '原始初考'}）</span>
          <strong class="gba-kpi-value">${overallAvg !== null ? overallAvg.toFixed(1) : '—'}</strong>
          <span class="gba-kpi-sub">${validAvgs.length ? `最高 ${maxStuAvg.toFixed(1)}｜最低 ${minStuAvg.toFixed(1)}` : '尚未登記成績'}</span>
        </div>
        <div class="gba-kpi-card">
          <span class="gba-kpi-label">考試累計達標率</span>
          <strong class="gba-kpi-value">${overallPassRate !== null ? `${overallPassRate.toFixed(0)}%` : '—'}</strong>
          <span class="gba-kpi-sub">${totalScoreRecords ? `達標 ${totalPassRecords}/${totalScoreRecords} 人次｜補考 ${totalMakeups}・未到 ${totalAbsents}` : '尚未建立考試紀錄'}</span>
        </div>
        <div class="gba-kpi-card">
          <span class="gba-kpi-label">作業整體完成率</span>
          <strong class="gba-kpi-value">${overallHwRate !== null ? `${overallHwRate.toFixed(0)}%` : '—'}</strong>
          <span class="gba-kpi-sub">${totalHwCells ? `已交／已訂正 ${totalHwDone}/${totalHwCells}｜未繳 ${totalHwMissing}` : '尚未建立作業項目'}</span>
        </div>
        <div class="gba-kpi-card${redLightCount > 0 ? ' is-alert' : ''}">
          <span class="gba-kpi-label">學習關注與進步亮點</span>
          <strong class="gba-kpi-value${redLightCount > 0 ? ' is-danger' : ''}">${redLightCount > 0 ? `🔴 亮燈 ${redLightCount} 人` : '✓ 全班達標'}</strong>
          <span class="gba-kpi-sub">${topImprover && topImprover.delta > 0 ? `進步最多：${escapeHtml(topImprover.stu.name)} (+${topImprover.delta.toFixed(1)} 分)` : '依目前考試與作業狀態即時計算'}</span>
        </div>
      </div>

      <!-- 2. 核心互動區：自訂考試 × 學生（最多 20 人）多圖表對比 -->
      <section class="gba-card gba-studio-card">
        <div class="gba-card-head">
          <div>
            <h3>自訂考試與學生表現對比圖表</h3>
            <p class="gba-card-sub">自由勾選要比較的考試與學生（最多 20 人，每人配發獨立高對比代表色），支援折線圖、長條圖與雷達圖。</p>
          </div>
          <div class="gba-head-controls">
            <div class="gba-pill-group" role="group" aria-label="圖表類型">
              <button type="button" class="gba-pill-btn${ui.chartType === 'line' ? ' active' : ''}" data-gba-chart-type="line">📈 折線圖</button>
              <button type="button" class="gba-pill-btn${ui.chartType === 'bar' ? ' active' : ''}" data-gba-chart-type="bar">📊 長條圖</button>
              <button type="button" class="gba-pill-btn${ui.chartType === 'radar' ? ' active' : ''}" data-gba-chart-type="radar">🕸️ 雷達圖</button>
            </div>
            <div class="gba-pill-group" role="group" aria-label="成績採計模式">
              <button type="button" class="gba-pill-btn${ui.scoreMode === 'effective' ? ' active' : ''}" data-gba-score-mode="effective" title="以補考後成績計算">有效成績</button>
              <button type="button" class="gba-pill-btn${ui.scoreMode === 'raw' ? ' active' : ''}" data-gba-score-mode="raw" title="只看補考前的原始初考成績">原始成績</button>
            </div>
            <button type="button" id="gbaDownloadCompareBtn" class="btn-ghost-sm" title="將目前圖表存成 PNG 圖片">📷 下載圖表</button>
          </div>
        </div>

        <div class="gba-selector-panel">
          <!-- 考試挑選 -->
          <div class="gba-selector-block">
            <div class="gba-selector-head">
              <span class="gba-selector-title">① 選擇考試 <span class="gba-count-badge">${selectedExams.length} / ${allExams.length}</span></span>
              <div class="gba-quick-btns">
                <button type="button" class="gba-mini-btn" id="gbaExamAllBtn">全選</button>
                <button type="button" class="gba-mini-btn" id="gbaExamLast5Btn">近 5 次</button>
                <button type="button" class="gba-mini-btn" id="gbaExamClearBtn">清空</button>
              </div>
            </div>
            <div id="gbaExamChips" class="gba-chip-list"></div>
          </div>

          <!-- 學生挑選（上限 20 位） -->
          <div class="gba-selector-block">
            <div class="gba-selector-head">
              <span class="gba-selector-title">② 選擇學生 <span class="gba-count-badge${ui.selectedStudentIds.length >= MAX_SELECTED_STUDENTS ? ' is-full' : ''}">${ui.selectedStudentIds.length} / ${MAX_SELECTED_STUDENTS}</span></span>
              <div class="gba-quick-btns">
                <input type="text" id="gbaStuSearchInput" class="gba-search-input" value="${escapeHtml(ui.studentSearch)}" placeholder="搜尋座號或姓名..." />
                <button type="button" class="gba-mini-btn" id="gbaStuTop5Btn" title="依目前平均選取前 5 名">前 5 名</button>
                <button type="button" class="gba-mini-btn" id="gbaStuAlertBtn" title="選取亮紅燈或平均較低的學生">需關注</button>
                <button type="button" class="gba-mini-btn" id="gbaStuFirst10Btn">前 10 位</button>
                <button type="button" class="gba-mini-btn" id="gbaStuMax20Btn">全選(上限20)</button>
                <button type="button" class="gba-mini-btn" id="gbaStuClearBtn">清空</button>
              </div>
            </div>
            <div id="gbaStudentChips" class="gba-chip-list gba-stu-chip-list"></div>
          </div>
        </div>

        <div class="gba-chart-options-bar">
          <label class="gba-check-opt">
            <input type="checkbox" id="gbaShowAvgCheck" ${ui.showClassAvg ? 'checked' : ''} />
            <span>顯示班級平均線（黑虛線）</span>
          </label>
          <label class="gba-check-opt">
            <input type="checkbox" id="gbaShowPassCheck" ${ui.showPassLine ? 'checked' : ''} />
            <span>顯示各考試標準線（紅虛線）</span>
          </label>
          ${ui.chartType === 'radar' && selectedExams.length < 3 ? '<span class="gba-inline-tip">💡 雷達圖建議勾選 3 項以上考試，辨識度最佳</span>' : ''}
          <span class="gba-inline-tip">提示：點圖表上方學生名字可暫時隱藏／顯示該曲線</span>
        </div>

        <div class="gba-main-chart-wrap" id="gbaCompareChartWrap">
          <canvas id="gbaCompareCanvas"></canvas>
        </div>
      </section>

      <!-- 3. 進階班級學習洞察圖表（2 欄格線） -->
      <div class="gba-charts-grid">
        <!-- 圖表 A：各次考試班級平均 vs 達標率 -->
        <section class="gba-card">
          <div class="gba-card-head">
            <div>
              <h3>各次考試難度與達標趨勢</h3>
              <p class="gba-card-sub">長條為班級平均（低於標準標暖紅），折線為達標率（%）。</p>
            </div>
          </div>
          <div class="gba-chart-wrap" id="gbaExamTrendWrap">
            <canvas id="gbaExamTrendCanvas"></canvas>
          </div>
        </section>

        <!-- 圖表 B：分數區間分布（可切換總平均或單次考試） -->
        <section class="gba-card">
          <div class="gba-card-head">
            <div>
              <h3>分數區間人數分布</h3>
              <p class="gba-card-sub">滑鼠移到柱狀可查看該分數段的學生名單。</p>
            </div>
            <select id="gbaDistTargetSelect" class="gba-inline-select" aria-label="選擇檢視考試">
              <option value="__AVG__"${ui.distTarget === '__AVG__' ? ' selected' : ''}>全部考試平均</option>
              ${allExams.map(c => `<option value="${escapeHtml(c.id)}"${ui.distTarget === c.id ? ' selected' : ''}>${escapeHtml(c.title)}</option>`).join('')}
            </select>
          </div>
          <div class="gba-chart-wrap" id="gbaDistWrap">
            <canvas id="gbaDistCanvas"></canvas>
          </div>
        </section>

        <!-- 圖表 C：學習診斷四象限（作業完成率 vs 考試平均） -->
        <section class="gba-card">
          <div class="gba-card-head">
            <div>
              <h3>學習診斷象限：作業完成率 vs. 考試平均</h3>
              <p class="gba-card-sub">快速辨識「認真寫作業但考試卡關」與「需優先雙重關注」學生（點擊圓點查看明細）。</p>
            </div>
          </div>
          <div class="gba-chart-wrap gba-chart-tall" id="gbaQuadrantWrap">
            <canvas id="gbaQuadrantCanvas"></canvas>
          </div>
        </section>

        <!-- 圖表 D：進步與退步幅度排行 -->
        <section class="gba-card">
          <div class="gba-card-head">
            <div>
              <h3>個人成績進步／退步排行</h3>
              <p class="gba-card-sub">綠色往右為進步（表揚名單），紅色往左為下滑（即時預警）。</p>
            </div>
            <div class="gba-pill-group" role="group">
              <button type="button" class="gba-pill-btn${ui.progressMode === 'recent2' ? ' active' : ''}" data-gba-prog-mode="recent2">近兩次考試</button>
              <button type="button" class="gba-pill-btn${ui.progressMode === 'halves' ? ' active' : ''}" data-gba-prog-mode="halves">前後半段</button>
            </div>
          </div>
          <div class="gba-chart-wrap gba-chart-tall" id="gbaProgressWrap">
            <canvas id="gbaProgressCanvas"></canvas>
          </div>
        </section>

        <!-- 圖表 E：作業繳交狀態分布（全寬） -->
        <section class="gba-card gba-card-wide">
          <div class="gba-card-head">
            <div>
              <h3>各項作業繳交狀態分布</h3>
              <p class="gba-card-sub">沿用「狀態管理」設定的代表色，一眼看出哪項作業缺交或待訂正最多。</p>
            </div>
          </div>
          <div class="gba-chart-wrap" id="gbaHwChartWrap">
            <canvas id="gbaHwCanvas"></canvas>
          </div>
        </section>
      </div>

      <!-- 4. 學生學習診斷摘要表 -->
      <section class="gba-card">
        <div class="gba-card-head">
          <div>
            <h3>學生學習狀況速覽與一鍵加入比較</h3>
            <p class="gba-card-sub">整合平均分數、近期趨勢、補考／未到次數與作業完成率，點「＋圖表」可立即加入上方折線圖對比。</p>
          </div>
          <div class="gba-pill-group" role="group">
            <button type="button" class="gba-pill-btn${ui.tableFilter === 'all' ? ' active' : ''}" data-gba-tbl-filter="all">全部 (${studentMetrics.length})</button>
            <button type="button" class="gba-pill-btn${ui.tableFilter === 'alert' ? ' active' : ''}" data-gba-tbl-filter="alert">🔴 需關注 (${redLightCount})</button>
            <button type="button" class="gba-pill-btn${ui.tableFilter === 'up' ? ' active' : ''}" data-gba-tbl-filter="up">📈 進步中</button>
            <button type="button" class="gba-pill-btn${ui.tableFilter === 'down' ? ' active' : ''}" data-gba-tbl-filter="down">📉 有下滑</button>
          </div>
        </div>
        <div id="gbaDiagTableWrap" class="gba-diag-table-wrap"></div>
      </section>
    </div>
  `;

  // ---------- 渲染考試勾選 Chips ----------
  const examChipsEl = document.getElementById('gbaExamChips');
  if (examChipsEl) {
    if (allExams.length === 0) {
      examChipsEl.innerHTML = '<span class="gba-muted-note">目前尚未建立任何平時成績欄位</span>';
    } else {
      allExams.forEach(col => {
        const checked = ui.selectedExamIds.includes(col.id);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `gba-chip${checked ? ' is-selected' : ''}`;
        btn.innerHTML = `<span>${escapeHtml(col.title)}</span>${col.date ? `<span class="gba-chip-date">${escapeHtml(col.date.slice(5))}</span>` : ''}`;
        btn.addEventListener('click', () => {
          if (checked) {
            ui.selectedExamIds = ui.selectedExamIds.filter(id => id !== col.id);
          } else {
            ui.selectedExamIds = allExams
              .filter(c => ui.selectedExamIds.includes(c.id) || c.id === col.id)
              .map(c => c.id);
          }
          renderGradebookAnalytics(container, context);
        });
        examChipsEl.appendChild(btn);
      });
    }
  }

  // ---------- 渲染學生勾選 Chips（含獨立色點與 20 人上限，搜尋時不重繪圖表也不中斷中文輸入法） ----------
  const renderStudentChipsOnly = () => {
    const stuChipsEl = document.getElementById('gbaStudentChips');
    if (!stuChipsEl) return;
    stuChipsEl.innerHTML = '';

    const kw = (ui.studentSearch || '').trim().toLowerCase();
    const isFull = ui.selectedStudentIds.length >= MAX_SELECTED_STUDENTS;
    const visibleStudents = sortedStudents.filter(stu => {
      if (!kw) return true;
      const text = `${stu.className || ''} ${stu.seatNo || ''} ${stu.name || ''}`.toLowerCase();
      return text.includes(kw);
    });

    if (visibleStudents.length === 0) {
      stuChipsEl.innerHTML = '<span class="gba-muted-note">找不到符合條件的學生</span>';
      return;
    }

    visibleStudents.forEach(stu => {
      const isSelected = ui.selectedStudentIds.includes(stu.id);
      const color = colorByStudentId.get(stu.id) || '';
      const hasRed = helpers.getStudentAlertDetails(gb, stu.id).activeCount > 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `gba-chip gba-stu-chip${isSelected ? ' is-selected' : ''}${!isSelected && isFull ? ' is-capped' : ''}`;
      if (isSelected && color) {
        btn.style.borderColor = color;
        btn.style.backgroundColor = `${color}16`;
      }
      btn.innerHTML = `
        ${isSelected ? `<span class="gba-color-dot" style="background:${color}"></span>` : ''}
        ${hasRed ? '<span class="gba-mini-red" title="亮紅燈提醒"></span>' : ''}
        <span>${escapeHtml(formatStuShortLabel(stu))}</span>
      `;
      btn.addEventListener('click', () => {
        const prevTop = container.scrollTop;
        if (isSelected) {
          ui.selectedStudentIds = ui.selectedStudentIds.filter(id => id !== stu.id);
        } else {
          if (ui.selectedStudentIds.length >= MAX_SELECTED_STUDENTS) {
            return showToast(`最多同時選取 ${MAX_SELECTED_STUDENTS} 位學生以保持圖表清晰`);
          }
          ui.selectedStudentIds.push(stu.id);
        }
        renderGradebookAnalytics(container, context);
        container.scrollTop = prevTop;
      });
      stuChipsEl.appendChild(btn);
    });
  };
  renderStudentChipsOnly();

  // ---------- 綁定互動控制項 ----------
  container.querySelectorAll('[data-gba-chart-type]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.chartType = btn.dataset.gbaChartType;
      renderGradebookAnalytics(container, context);
    });
  });

  container.querySelectorAll('[data-gba-score-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.scoreMode = btn.dataset.gbaScoreMode;
      renderGradebookAnalytics(container, context);
    });
  });

  container.querySelectorAll('[data-gba-prog-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.progressMode = btn.dataset.gbaProgMode;
      renderGradebookAnalytics(container, context);
    });
  });

  container.querySelectorAll('[data-gba-tbl-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.tableFilter = btn.dataset.gbaTblFilter;
      renderGradebookAnalytics(container, context);
    });
  });

  const bindBtn = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  };

  bindBtn('gbaExamAllBtn', () => {
    ui.selectedExamIds = allExams.map(c => c.id);
    renderGradebookAnalytics(container, context);
  });
  bindBtn('gbaExamLast5Btn', () => {
    ui.selectedExamIds = allExams.slice(-5).map(c => c.id);
    renderGradebookAnalytics(container, context);
  });
  bindBtn('gbaExamClearBtn', () => {
    ui.selectedExamIds = [];
    renderGradebookAnalytics(container, context);
  });

  bindBtn('gbaStuTop5Btn', () => {
    ui.selectedStudentIds = studentMetrics
      .filter(m => m.avg !== null)
      .sort((a, b) => b.avg - a.avg)
      .slice(0, 5)
      .map(m => m.stu.id);
    if (ui.selectedStudentIds.length === 0) showToast('目前尚未有已登記的平均成績');
    renderGradebookAnalytics(container, context);
  });
  bindBtn('gbaStuAlertBtn', () => {
    const alertIds = studentMetrics
      .filter(m => m.alert.activeCount > 0)
      .sort((a, b) => (a.avg ?? -1) - (b.avg ?? -1))
      .slice(0, MAX_SELECTED_STUDENTS)
      .map(m => m.stu.id);
    if (alertIds.length > 0) {
      ui.selectedStudentIds = alertIds;
    } else {
      ui.selectedStudentIds = studentMetrics
        .filter(m => m.avg !== null)
        .sort((a, b) => a.avg - b.avg)
        .slice(0, 5)
        .map(m => m.stu.id);
      showToast('目前沒有紅燈學生，已自動挑選平均分數較低的 5 位學生');
    }
    renderGradebookAnalytics(container, context);
  });
  bindBtn('gbaStuFirst10Btn', () => {
    ui.selectedStudentIds = sortedStudents.slice(0, 10).map(s => s.id);
    renderGradebookAnalytics(container, context);
  });
  bindBtn('gbaStuMax20Btn', () => {
    ui.selectedStudentIds = sortedStudents.slice(0, MAX_SELECTED_STUDENTS).map(s => s.id);
    if (sortedStudents.length > MAX_SELECTED_STUDENTS) {
      showToast(`全班共 ${sortedStudents.length} 人，已依序選取前 ${MAX_SELECTED_STUDENTS} 位`);
    }
    renderGradebookAnalytics(container, context);
  });
  bindBtn('gbaStuClearBtn', () => {
    ui.selectedStudentIds = [];
    renderGradebookAnalytics(container, context);
  });

  const searchInput = document.getElementById('gbaStuSearchInput');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      ui.studentSearch = searchInput.value;
      renderStudentChipsOnly();
    });
  }

  const avgCheck = document.getElementById('gbaShowAvgCheck');
  if (avgCheck) {
    avgCheck.addEventListener('change', () => {
      ui.showClassAvg = !!avgCheck.checked;
      renderGradebookAnalytics(container, context);
    });
  }
  const passCheck = document.getElementById('gbaShowPassCheck');
  if (passCheck) {
    passCheck.addEventListener('change', () => {
      ui.showPassLine = !!passCheck.checked;
      renderGradebookAnalytics(container, context);
    });
  }
  const distSel = document.getElementById('gbaDistTargetSelect');
  if (distSel) {
    distSel.addEventListener('change', () => {
      ui.distTarget = distSel.value;
      renderGradebookAnalytics(container, context);
    });
  }
  bindBtn('gbaDownloadCompareBtn', () => {
    downloadChartCanvasPng('gbaCompareCanvas', `${cls.name}_成績統計對比`);
  });

  // ---------- 繪製 6 大統計圖表 ----------
  renderCompareChart(gb, ui, selectedExams, sortedStudents, colorByStudentId, styleIdxByStudentId, helpers);
  renderExamTrendChart(gb, ui, allExams, sortedStudents, helpers);
  renderDistributionChart(gb, ui, allExams, sortedStudents, helpers);
  renderQuadrantChart(gb, studentMetrics, helpers);
  renderProgressChart(studentMetrics);
  renderHomeworkChart(gb, sortedStudents);
  renderDiagnosticTable(gb, ui, studentMetrics, colorByStudentId, container, context);
}

function showEmptyChartMsg(wrapId, msg) {
  const wrap = document.getElementById(wrapId);
  if (wrap) {
    wrap.innerHTML = `<div class="gba-chart-empty">${escapeHtml(msg)}</div>`;
  }
}

// ---------- 圖表 1：自訂考試 × 學生多色對比圖 ----------
function renderCompareChart(gb, ui, selectedExams, sortedStudents, colorMap, styleIdxMap, helpers) {
  if (typeof Chart === 'undefined') return showEmptyChartMsg('gbaCompareChartWrap', '圖表元件載入中，請稍候重整頁面');
  if (selectedExams.length === 0) return showEmptyChartMsg('gbaCompareChartWrap', '請在上方①至少勾選 1 項考試');
  if (ui.selectedStudentIds.length === 0 && !ui.showClassAvg) {
    return showEmptyChartMsg('gbaCompareChartWrap', '請在上方②勾選至少 1 位學生（最多 20 位）或開啟班級平均線');
  }

  const canvas = document.getElementById('gbaCompareCanvas');
  if (!canvas) return;

  const labels = selectedExams.map(c => c.date ? `${c.title} (${c.date.slice(5)})` : c.title);
  const datasets = [];

  // 學生資料集
  const stuMap = new Map(sortedStudents.map(s => [s.id, s]));
  ui.selectedStudentIds.forEach(stuId => {
    const stu = stuMap.get(stuId);
    if (!stu) return;
    const color = colorMap.get(stuId) || '#1F77B4';
    const idx = styleIdxMap.get(stuId) || 0;
    const data = selectedExams.map(col => getScoreByMode(gb, stuId, col.id, ui.scoreMode, helpers));

    if (ui.chartType === 'bar') {
      datasets.push({
        label: formatStuShortLabel(stu),
        data,
        backgroundColor: `${color}CC`,
        borderColor: color,
        borderWidth: 1.5,
        borderRadius: 4,
        _stuId: stuId
      });
    } else if (ui.chartType === 'radar') {
      datasets.push({
        label: formatStuShortLabel(stu),
        data: data.map(v => v ?? 0),
        borderColor: color,
        backgroundColor: `${color}22`,
        pointBackgroundColor: color,
        pointBorderColor: '#FFFFFF',
        pointRadius: 4,
        borderWidth: 2.2,
        _stuId: stuId
      });
    } else {
      const pointStyle = POINT_STYLES[idx % POINT_STYLES.length];
      datasets.push({
        label: formatStuShortLabel(stu),
        data,
        borderColor: color,
        backgroundColor: color,
        pointBackgroundColor: color,
        pointBorderColor: '#FFFFFF',
        pointBorderWidth: 1.5,
        pointStyle,
        pointRadius: ui.selectedStudentIds.length > 10 ? 4 : 5,
        pointHoverRadius: 7,
        borderWidth: ui.selectedStudentIds.length > 12 ? 2 : 2.5,
        tension: 0.22,
        spanGaps: true,
        borderDash: idx >= 10 ? [6, 3] : [],
        segment: {
          borderDash: ctx => (ctx.p0.skip || ctx.p1.skip ? [4, 4] : (idx >= 10 ? [6, 3] : undefined))
        },
        _stuId: stuId
      });
    }
  });

  // 班級平均參考線
  if (ui.showClassAvg) {
    const avgData = selectedExams.map(col => {
      let sum = 0;
      let count = 0;
      sortedStudents.forEach(s => {
        const v = getScoreByMode(gb, s.id, col.id, ui.scoreMode, helpers);
        if (v !== null) {
          sum += v;
          count += 1;
        }
      });
      return count > 0 ? Number((sum / count).toFixed(1)) : null;
    });

    datasets.push({
      type: ui.chartType === 'radar' ? 'radar' : 'line',
      label: '班級平均',
      data: ui.chartType === 'radar' ? avgData.map(v => v ?? 0) : avgData,
      borderColor: '#33302E',
      backgroundColor: ui.chartType === 'radar' ? 'rgba(51,48,46,0.06)' : 'transparent',
      borderWidth: 2.5,
      borderDash: [7, 5],
      pointRadius: 3.5,
      pointBackgroundColor: '#33302E',
      tension: 0.15,
      spanGaps: true,
      order: -2
    });
  }

  // 及格標準參考線
  if (ui.showPassLine) {
    const passData = selectedExams.map(col => helpers.getColPassScore(col));
    datasets.push({
      type: ui.chartType === 'radar' ? 'radar' : 'line',
      label: '及格標準',
      data: passData,
      borderColor: '#C94A38',
      backgroundColor: 'transparent',
      borderWidth: 1.8,
      borderDash: [3, 4],
      pointRadius: 2.5,
      pointBackgroundColor: '#C94A38',
      tension: 0,
      order: -1
    });
  }

  const isRadar = ui.chartType === 'radar';
  analyticsCharts.compare = new Chart(canvas, {
    type: ui.chartType,
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: ui.chartType === 'line' ? 'index' : 'nearest',
        intersect: false
      },
      plugins: {
        legend: {
          position: 'top',
          labels: {
            usePointStyle: true,
            boxWidth: 10,
            padding: 12,
            font: { size: 12, family: "'Iansui', 'Noto Sans TC', sans-serif" }
          }
        },
        tooltip: {
          backgroundColor: 'rgba(46, 43, 41, 0.94)',
          padding: 10,
          titleFont: { size: 13 },
          bodyFont: { size: 12 },
          callbacks: {
            label(ctx) {
              const ds = ctx.dataset;
              const col = selectedExams[ctx.dataIndex];
              const rawVal = ctx.raw;
              if (!ds._stuId) {
                return ` ${ds.label}：${rawVal !== null && rawVal !== undefined ? `${rawVal} 分` : '—'}`;
              }
              const actualScore = getScoreByMode(gb, ds._stuId, col.id, ui.scoreMode, helpers);
              const meta = helpers.getScoreMeta(gb, ds._stuId, col.id);
              const orig = helpers.parseNumericScore((gb.scores[ds._stuId] || {})[col.id]);
              const pass = helpers.getColPassScore(col);
              if (actualScore === null) {
                return ` ${ds.label}：${meta.absent ? `未到考${meta.absentReason ? `（${meta.absentReason}）` : ''}` : '未登記'}`;
              }
              const tagParts = [];
              if (ui.scoreMode === 'effective' && meta.makeupScore !== null) {
                tagParts.push(orig !== null ? `補考，原 ${orig} 分` : '補考');
              }
              if (actualScore < pass) tagParts.push(`未達標 ${pass}`);
              return ` ${ds.label}：${actualScore} 分${tagParts.length ? `（${tagParts.join('｜')}）` : ''}`;
            }
          }
        }
      },
      scales: isRadar
        ? {
            r: {
              min: 0,
              max: 100,
              ticks: { stepSize: 20, backdropColor: 'transparent' },
              grid: { color: '#E6E0D6' },
              angleLines: { color: '#E6E0D6' }
            }
          }
        : {
            y: {
              min: 0,
              suggestedMax: 100,
              grid: { color: '#F0EBE2' },
              ticks: { stepSize: 10 }
            },
            x: {
              grid: { display: false }
            }
          }
    }
  });
}

// ---------- 圖表 2：各次考試班級平均 vs 達標率 ----------
function renderExamTrendChart(gb, ui, allExams, sortedStudents, helpers) {
  if (typeof Chart === 'undefined') return;
  if (allExams.length === 0) return showEmptyChartMsg('gbaExamTrendWrap', '尚無平時成績欄位');
  const canvas = document.getElementById('gbaExamTrendCanvas');
  if (!canvas) return;

  const stats = allExams.map(col => {
    const pass = helpers.getColPassScore(col);
    const vals = [];
    let passCnt = 0;
    sortedStudents.forEach(s => {
      const v = getScoreByMode(gb, s.id, col.id, ui.scoreMode, helpers);
      if (v !== null) {
        vals.push(v);
        if (v >= pass) passCnt += 1;
      }
    });
    const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    const rate = vals.length ? (passCnt / vals.length) * 100 : null;
    return {
      col,
      pass,
      avg: avg !== null ? Number(avg.toFixed(1)) : null,
      rate: rate !== null ? Number(rate.toFixed(1)) : null,
      max: vals.length ? Math.max(...vals) : null,
      min: vals.length ? Math.min(...vals) : null,
      count: vals.length
    };
  });

  analyticsCharts.examTrend = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: stats.map(s => s.col.title),
      datasets: [
        {
          type: 'bar',
          label: '班級平均',
          data: stats.map(s => s.avg),
          backgroundColor: stats.map(s => (s.avg !== null && s.avg < s.pass ? '#D97B6C' : '#7E9A7F')),
          borderRadius: 6,
          yAxisID: 'y',
          maxBarThickness: 42
        },
        {
          type: 'line',
          label: '達標率 (%)',
          data: stats.map(s => s.rate),
          borderColor: '#3B82C4',
          backgroundColor: '#3B82C4',
          borderWidth: 2.5,
          pointRadius: 4.5,
          tension: 0.25,
          yAxisID: 'y1'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'top' },
        tooltip: {
          callbacks: {
            afterBody(items) {
              if (!items.length) return '';
              const s = stats[items[0].dataIndex];
              if (!s || !s.count) return '尚未登記成績';
              return `標準 ${s.pass} 分｜最高 ${s.max}｜最低 ${s.min}｜應考 ${s.count} 人`;
            }
          }
        }
      },
      scales: {
        y: {
          min: 0,
          max: 100,
          position: 'left',
          title: { display: true, text: '平均分數' },
          grid: { color: '#F0EBE2' }
        },
        y1: {
          min: 0,
          max: 100,
          position: 'right',
          title: { display: true, text: '達標率 (%)' },
          grid: { drawOnChartArea: false }
        }
      }
    }
  });
}

// ---------- 圖表 3：分數區間人數分布 ----------
function renderDistributionChart(gb, ui, allExams, sortedStudents, helpers) {
  if (typeof Chart === 'undefined') return;
  if (allExams.length === 0) return showEmptyChartMsg('gbaDistWrap', '尚無平時成績欄位');
  const canvas = document.getElementById('gbaDistCanvas');
  if (!canvas) return;

  const buckets = [
    { label: '90–100', min: 90, max: 999, color: '#4E7A51', names: [] },
    { label: '80–89', min: 80, max: 89.999, color: '#7EA17E', names: [] },
    { label: '70–79', min: 70, max: 79.999, color: '#A9C2A2', names: [] },
    { label: '60–69', min: 60, max: 69.999, color: '#E3B96A', names: [] },
    { label: '50–59', min: 50, max: 59.999, color: '#DE8F5F', names: [] },
    { label: '0–49', min: -999, max: 49.999, color: '#C85A4D', names: [] }
  ];

  sortedStudents.forEach(stu => {
    const val = ui.distTarget === '__AVG__'
      ? computeAvgForCols(gb, stu.id, allExams, ui.scoreMode, helpers)
      : getScoreByMode(gb, stu.id, ui.distTarget, ui.scoreMode, helpers);
    if (val === null) return;
    const b = buckets.find(item => val >= item.min && val <= item.max);
    if (b) b.names.push(`${stu.name}(${Number(val.toFixed(1))})`);
  });

  const totalCounted = buckets.reduce((sum, b) => sum + b.names.length, 0);
  if (totalCounted === 0) return showEmptyChartMsg('gbaDistWrap', '此項目尚未有已登記的分數');

  analyticsCharts.distribution = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: buckets.map(b => b.label),
      datasets: [{
        label: '學生人數',
        data: buckets.map(b => b.names.length),
        backgroundColor: buckets.map(b => b.color),
        borderRadius: 6,
        maxBarThickness: 46
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(ctx) {
              return ` 人數：${ctx.raw} 人`;
            },
            afterLabel(ctx) {
              const names = buckets[ctx.dataIndex].names;
              if (!names.length) return '';
              const lines = [];
              for (let i = 0; i < names.length; i += 4) {
                lines.push(' ' + names.slice(i, i + 4).join('、'));
              }
              return lines;
            }
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: { precision: 0 },
          title: { display: true, text: '人數' },
          grid: { color: '#F0EBE2' }
        },
        x: { grid: { display: false } }
      }
    }
  });
}

// ---------- 圖表 4：學習診斷四象限（作業完成率 vs 考試平均） ----------
function renderQuadrantChart(gb, studentMetrics, helpers) {
  if (typeof Chart === 'undefined') return;
  if (gb.gradeColumns.length === 0 || gb.hwColumns.length === 0) {
    return showEmptyChartMsg('gbaQuadrantWrap', '需同時具備「平時成績」與「作業繳交」紀錄才會產生學習象限圖');
  }
  const canvas = document.getElementById('gbaQuadrantCanvas');
  if (!canvas) return;

  const pts = studentMetrics
    .filter(m => m.avg !== null && m.hw.rate !== null)
    .map(m => ({
      x: Number(m.hw.rate.toFixed(1)),
      y: Number(m.avg.toFixed(1)),
      metric: m
    }));

  if (pts.length === 0) return showEmptyChartMsg('gbaQuadrantWrap', '目前尚無可對應的成績與作業資料');

  const avgPassThreshold = Math.round(
    gb.gradeColumns.reduce((sum, c) => sum + helpers.getColPassScore(c), 0) / gb.gradeColumns.length
  );
  const hwCut = 80;

  const quadrantGuidePlugin = {
    id: 'gbaQuadrantGuides',
    beforeDatasetsDraw(chart) {
      const { ctx, chartArea, scales } = chart;
      if (!chartArea || !scales.x || !scales.y) return;
      const xPos = scales.x.getPixelForValue(hwCut);
      const yPos = scales.y.getPixelForValue(avgPassThreshold);

      ctx.save();
      // 右上：穩定區（淡綠）
      ctx.fillStyle = 'rgba(91, 110, 92, 0.05)';
      ctx.fillRect(xPos, chartArea.top, chartArea.right - xPos, yPos - chartArea.top);
      // 左下：雙重關注區（淡紅）
      ctx.fillStyle = 'rgba(200, 90, 77, 0.06)';
      ctx.fillRect(chartArea.left, yPos, xPos - chartArea.left, chartArea.bottom - yPos);

      // 十字基準虛線
      ctx.strokeStyle = 'rgba(130, 122, 113, 0.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(xPos, chartArea.top);
      ctx.lineTo(xPos, chartArea.bottom);
      ctx.moveTo(chartArea.left, yPos);
      ctx.lineTo(chartArea.right, yPos);
      ctx.stroke();
      ctx.setLineDash([]);

      // 四象限文字提示
      ctx.font = "11px 'Iansui', 'Noto Sans TC', sans-serif";
      ctx.fillStyle = 'rgba(111, 105, 99, 0.85)';
      ctx.textAlign = 'right';
      ctx.fillText('穩定表現', chartArea.right - 6, chartArea.top + 14);
      ctx.fillText('認真但考試待加強', chartArea.right - 6, chartArea.bottom - 8);
      ctx.textAlign = 'left';
      ctx.fillText('潛力但缺作業', chartArea.left + 6, chartArea.top + 14);
      ctx.fillText('雙重關注區', chartArea.left + 6, chartArea.bottom - 8);
      ctx.restore();
    }
  };

  analyticsCharts.quadrant = new Chart(canvas, {
    type: 'scatter',
    plugins: [quadrantGuidePlugin],
    data: {
      datasets: [{
        label: '學生分布',
        data: pts,
        pointRadius: 6.5,
        pointHoverRadius: 9,
        pointBackgroundColor: pts.map(p => {
          const m = p.metric;
          if (m.alert.activeCount > 0 || (p.y < avgPassThreshold && p.x < hwCut)) return '#D64545';
          if (p.y < avgPassThreshold) return '#E08E36';
          if (p.x < hwCut) return '#4A89C7';
          return '#4E7A51';
        }),
        pointBorderColor: '#FFFFFF',
        pointBorderWidth: 1.5
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      onClick(_evt, elements) {
        if (!elements.length) return;
        const p = pts[elements[0].index];
        if (p && p.metric && helpers.openAlertOrEditStudent) {
          helpers.openAlertOrEditStudent(p.metric.stu);
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(ctx) {
              const p = pts[ctx.dataIndex];
              const m = p.metric;
              return [
                ` ${formatStuShortLabel(m.stu)}`,
                ` 考試平均：${p.y} 分｜作業完成率：${p.x}% (${m.hw.done}/${m.hw.total})`,
                m.alert.activeCount > 0 ? ` 🔴 亮燈提醒：${m.alert.activeCount} 項（點擊可看明細）` : ' 點擊可查看學生資料'
              ];
            }
          }
        }
      },
      scales: {
        x: {
          min: 0,
          max: 105,
          title: { display: true, text: '作業完成率 (%)' },
          grid: { color: '#F0EBE2' }
        },
        y: {
          min: 0,
          max: 105,
          title: { display: true, text: '考試平均分數' },
          grid: { color: '#F0EBE2' }
        }
      }
    }
  });
}

// ---------- 圖表 5：個人進步／退步排行 ----------
function renderProgressChart(studentMetrics) {
  if (typeof Chart === 'undefined') return;
  const withDelta = studentMetrics
    .filter(m => m.delta !== null)
    .sort((a, b) => b.delta - a.delta);

  if (withDelta.length === 0) {
    return showEmptyChartMsg('gbaProgressWrap', '至少需要 2 次以上考試成績才能計算進步／退步幅度');
  }
  const canvas = document.getElementById('gbaProgressCanvas');
  if (!canvas) return;

  // 若全班超過 16 人，顯示進步前 8 名與退步前 8 名以保持長條清晰可讀
  let displayList = withDelta;
  if (withDelta.length > 16) {
    const topPart = withDelta.slice(0, 8);
    const botPart = withDelta.slice(-8);
    const seen = new Set(topPart.map(m => m.stu.id));
    displayList = [...topPart, ...botPart.filter(m => !seen.has(m.stu.id))];
  }

  analyticsCharts.progress = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: displayList.map(m => m.stu.name),
      datasets: [{
        label: '分數變化',
        data: displayList.map(m => Number(m.delta.toFixed(1))),
        backgroundColor: displayList.map(m => (m.delta > 0 ? '#5D9B6B' : m.delta < 0 ? '#D96B5C' : '#B5ADA4')),
        borderRadius: 4
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(ctx) {
              const v = ctx.raw;
              return v > 0 ? ` 進步 +${v} 分` : v < 0 ? ` 退步 ${v} 分` : ' 持平 0 分';
            }
          }
        }
      },
      scales: {
        x: {
          title: { display: true, text: '分數變化（分）' },
          grid: { color: '#F0EBE2' }
        },
        y: { grid: { display: false } }
      }
    }
  });
}

// ---------- 圖表 6：作業繳交狀態堆疊分布 ----------
function renderHomeworkChart(gb, sortedStudents) {
  if (typeof Chart === 'undefined') return;
  if (gb.hwColumns.length === 0) {
    return showEmptyChartMsg('gbaHwChartWrap', '目前尚未建立任何作業繳交項目');
  }
  const canvas = document.getElementById('gbaHwCanvas');
  if (!canvas) return;

  const statuses = getSubmissionStatuses();
  const extraStatuses = new Set();
  gb.hwColumns.forEach(col => {
    sortedStudents.forEach(stu => {
      const st = ((gb.submissions[stu.id] || {})[col.id] || {}).status || '';
      if (st && !statuses.includes(st)) extraStatuses.add(st);
    });
  });

  const allStatuses = [...statuses, ...Array.from(extraStatuses), '未登記'];
  const datasets = [];

  allStatuses.forEach(stName => {
    const counts = gb.hwColumns.map(col => {
      let c = 0;
      sortedStudents.forEach(stu => {
        const cur = ((gb.submissions[stu.id] || {})[col.id] || {}).status || '';
        if (stName === '未登記') {
          if (!cur) c += 1;
        } else if (cur === stName) {
          c += 1;
        }
      });
      return c;
    });

    if (counts.some(n => n > 0)) {
      datasets.push({
        label: stName,
        data: counts,
        backgroundColor: stName === '未登記' ? '#E4DED5' : (getSubmissionStatusColor(stName) || '#C2E0FF'),
        borderColor: '#FFFFFF',
        borderWidth: 1,
        borderRadius: 3,
        maxBarThickness: 48
      });
    }
  });

  analyticsCharts.homework = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: gb.hwColumns.map(c => c.date ? `${c.title} (${c.date.slice(5)})` : c.title),
      datasets
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'top' }
      },
      scales: {
        x: { stacked: true, grid: { display: false } },
        y: {
          stacked: true,
          beginAtZero: true,
          max: sortedStudents.length,
          ticks: { precision: 0 },
          title: { display: true, text: '學生人數' },
          grid: { color: '#F0EBE2' }
        }
      }
    }
  });
}

// ---------- 區塊 7：學生學習狀況速覽表 ----------
function renderDiagnosticTable(gb, ui, studentMetrics, colorMap, container, context) {
  const wrap = document.getElementById('gbaDiagTableWrap');
  if (!wrap) return;

  const filtered = studentMetrics.filter(m => {
    if (ui.tableFilter === 'alert') return m.alert.activeCount > 0;
    if (ui.tableFilter === 'up') return m.delta !== null && m.delta >= 5;
    if (ui.tableFilter === 'down') return m.delta !== null && m.delta <= -5;
    return true;
  });

  if (filtered.length === 0) {
    wrap.innerHTML = '<div class="gba-chart-empty" style="min-height:90px;">此篩選條件下目前沒有學生。</div>';
    return;
  }

  const rowsHtml = filtered.map(m => {
    const isSelected = ui.selectedStudentIds.includes(m.stu.id);
    const color = colorMap.get(m.stu.id) || '';
    const avgFail = m.avg !== null && m.avg < m.threshold;

    let trendHtml = '<span class="gba-trend-flat">—</span>';
    if (m.delta !== null) {
      if (m.delta >= 5) trendHtml = `<span class="gba-trend-up">↗ +${m.delta.toFixed(1)}</span>`;
      else if (m.delta <= -5) trendHtml = `<span class="gba-trend-down">↘ ${m.delta.toFixed(1)}</span>`;
      else trendHtml = `<span class="gba-trend-flat">→ ${m.delta >= 0 ? '+' : ''}${m.delta.toFixed(1)}</span>`;
    }

    const tags = [];
    if (m.alert.activeCount > 0) tags.push(`<span class="gba-tag is-danger">🔴 亮燈 ${m.alert.activeCount}</span>`);
    if (m.delta !== null && m.delta >= 10) tags.push('<span class="gba-tag is-good">📈 顯著進步</span>');
    if (m.delta !== null && m.delta <= -10) tags.push('<span class="gba-tag is-warn">⚠️ 分數下滑</span>');
    if (m.avg !== null && m.avg >= 90 && m.alert.activeCount === 0) tags.push('<span class="gba-tag is-good">🌟 表現優異</span>');
    if (m.avg !== null && m.avg < m.threshold && m.hw.rate !== null && m.hw.rate >= 80) {
      tags.push('<span class="gba-tag is-info">📝 認真待加強</span>');
    }
    if (tags.length === 0) tags.push('<span class="gba-tag">穩定</span>');

    return `
      <tr>
        <td>${escapeHtml(m.stu.className || '—')}</td>
        <td>${escapeHtml(m.stu.seatNo || '—')}</td>
        <td>
          <button type="button" class="gba-stu-link-btn" data-gba-open-stu="${escapeHtml(m.stu.id)}">
            ${escapeHtml(m.stu.name)}
          </button>
        </td>
        <td class="${avgFail ? 'is-fail-txt' : 'is-strong-txt'}">${m.avg !== null ? m.avg.toFixed(1) : '—'}</td>
        <td>${trendHtml}</td>
        <td>${m.makeupCount > 0 || m.absentCount > 0 ? `補 ${m.makeupCount} / 缺 ${m.absentCount}` : '—'}</td>
        <td>${m.hw.rate !== null ? `${m.hw.done}/${m.hw.total} (${m.hw.rate.toFixed(0)}%)` : '—'}</td>
        <td><div class="gba-tag-row">${tags.join('')}</div></td>
        <td>
          <button type="button" class="gba-toggle-stu-btn${isSelected ? ' is-in' : ''}" data-gba-toggle-stu="${escapeHtml(m.stu.id)}"${isSelected && color ? ` style="border-color:${color};color:${color};"` : ''}>
            ${isSelected ? '✓ 已在圖表' : '＋ 加入圖表'}
          </button>
        </td>
      </tr>
    `;
  }).join('');

  wrap.innerHTML = `
    <table class="gba-diag-table">
      <thead>
        <tr>
          <th style="width:62px;">班級</th>
          <th style="width:54px;">座號</th>
          <th style="width:94px;">姓名</th>
          <th style="width:84px;">目前平均</th>
          <th style="width:88px;">近期趨勢</th>
          <th style="width:96px;">補考／未到</th>
          <th style="width:116px;">作業完成</th>
          <th>學習狀態判讀</th>
          <th style="width:104px;">圖表對比</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;

  wrap.querySelectorAll('[data-gba-open-stu]').forEach(btn => {
    btn.addEventListener('click', () => {
      const stu = gb.students.find(s => s.id === btn.dataset.gbaOpenStu);
      if (stu && context.helpers.openAlertOrEditStudent) {
        context.helpers.openAlertOrEditStudent(stu);
      }
    });
  });

  wrap.querySelectorAll('[data-gba-toggle-stu]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.gbaToggleStu;
      const stu = gb.students.find(s => s.id === id);
      const exists = ui.selectedStudentIds.includes(id);
      const prevTop = container.scrollTop;
      if (exists) {
        ui.selectedStudentIds = ui.selectedStudentIds.filter(s => s !== id);
        if (stu) showToast(`已將「${stu.name}」移出對比圖表`);
      } else {
        if (ui.selectedStudentIds.length >= MAX_SELECTED_STUDENTS) {
          return showToast(`最多同時選取 ${MAX_SELECTED_STUDENTS} 位學生以保持圖表清晰`);
        }
        ui.selectedStudentIds.push(id);
        if (stu) showToast(`已將「${stu.name}」加入上方對比圖表（${ui.selectedStudentIds.length}/${MAX_SELECTED_STUDENTS}）`);
      }
      renderGradebookAnalytics(container, context);
      container.scrollTop = prevTop;
    });
  });
}
