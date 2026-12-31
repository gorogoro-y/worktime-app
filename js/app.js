import {
  calcMonth,
  calcNextDayEligibility,
  formatSecHM,
  formatSecHMS,
  getCourseRouteType,
  getDaysInMonth,
  getWeekdayJa,
  normalizeTimeInput,
  parseTimeToSec,
} from './calc.js?v=20270101-3';
import {
  getAllowedEmail,
  isFirebaseConfigured,
  loginWithGoogle,
  logoutGoogle,
  subscribeAuth,
} from './firebase.js';
import { AppStore } from './store.js';

const store = new AppStore();

const ui = {
  tab: 'input', // input | shifts | copy | interval | courses | masters
  ym: '2026-12',
  day: 1,
  onlyWorking: true,
  search: '',
  expandedStaffId: null,
  copyPreview: 'work', // work | bind
  copyFormat: 'hms', // hms | hm
  copyIncludeNames: true,
  intervalSubTab: 'daily', // daily | report | pace | extra
  paceSortBy: 'order', // order | workDiffAsc | workDiffDesc | finishDiffAsc | finishDiffDesc
  washHideZero: true,
  selectedOvertimeLabel: '',
  courseSource: 'prev', // prev | current
  masterSubTab: 'ref001', // ref001 | ref002 | staff | backup
  ref001Pattern: '1',
};

// --- DOM refs ---
const authScreen = document.getElementById('auth-screen');
const authError = document.getElementById('auth-error');
const btnGoogleLogin = document.getElementById('btn-google-login');
const appShell = document.getElementById('app-shell');
const selectMonth = document.getElementById('select-month');
const btnPrevMonth = document.getElementById('btn-prev-month');
const btnNextMonth = document.getElementById('btn-next-month');
const saveBadge = document.getElementById('save-badge');
const modeBadge = document.getElementById('mode-badge');
const btnLogout = document.getElementById('btn-logout');
const mainContent = document.getElementById('main-content');
const appDialog = document.getElementById('app-dialog');
const dialogTitle = document.getElementById('dialog-title');
const dialogBody = document.getElementById('dialog-body');
const dialogFooter = document.getElementById('dialog-footer');
const toastEl = document.getElementById('toast');

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2600);
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getActiveMonth() {
  return store.state.months[ui.ym];
}

function isStaffVisibleInMonth(st, ym) {
  if (st.active === false) return false;
  if (st.joinYm && ym < st.joinYm) return false;
  if (st.leaveYm && ym > st.leaveYm) return false;
  return true;
}

function isCourseIncluded(courseName) {
  return store.state.courseSettings?.[courseName]?.includeInCoursePage !== false;
}

function getAllStaffSorted() {
  return [...(store.state.staff || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
}

function getActiveStaff(ym = ui.ym) {
  return getAllStaffSorted().filter((s) => isStaffVisibleInMonth(s, ym));
}

function normalizeStaffOrders(staffArr) {
  staffArr.forEach((s, i) => {
    s.order = i + 1;
  });
}

function cloneStartTimes(src) {
  return JSON.parse(JSON.stringify(src || { '1': {}, '2': {}, '3': {}, '4': {} }));
}

function getStartTimesForMonth(ym = ui.ym) {
  const m = store.state.months?.[ym];
  if (m && m.startTimes) return m.startTimes;
  // 未設定の月は直近過去月の設定があれば引き継ぎ、なければ共通マスタを使用
  const earlierKeys = Object.keys(store.state.months || {})
    .filter((k) => k < ym && store.state.months[k]?.startTimes)
    .sort();
  if (earlierKeys.length > 0) {
    return store.state.months[earlierKeys[earlierKeys.length - 1]].startTimes;
  }
  return store.state.startTimes || { '1': {}, '2': {}, '3': {}, '4': {} };
}

function ensureMonthStartTimes(state, ym) {
  const m = state.months[ym];
  if (!m.startTimes) {
    m.startTimes = cloneStartTimes(getStartTimesForMonth(ym));
  }
  for (const p of ['1', '2', '3', '4']) {
    m.startTimes[p] = m.startTimes[p] || {};
  }
  return m.startTimes;
}

function getRef002DisplayLabel() {
  const lbl = (store.state.ref002Label || '').trim();
  return lbl ? `${lbl}（基準実績平均）` : '基準実績平均';
}

function computeCurrentMonth() {
  const m = getActiveMonth();
  return calcMonth({
    year: m.year,
    month: m.month,
    staffList: getActiveStaff(ui.ym),
    dayPatterns: m.dayPatterns,
    prevMonthFinish: m.prevMonthFinish,
    shifts: m.shifts,
    records: m.records,
    startTimes: getStartTimesForMonth(ui.ym),
    prevMonthAvg: store.state.prevMonthAvg,
    courseOrder: store.state.courseOrder,
  });
}

function updateBadges() {
  if (store.saveStatus === 'saving') {
    saveBadge.textContent = '保存中...';
    saveBadge.className = 'badge badge-saving';
  } else if (store.saveStatus === 'error') {
    saveBadge.textContent = '保存エラー';
    saveBadge.className = 'badge badge-error';
    saveBadge.title = store.lastError || '';
  } else {
    saveBadge.textContent = '保存済み';
    saveBadge.className = 'badge badge-saved';
  }

  if (store.mode === 'firebase') {
    modeBadge.textContent = `☁️ ${getAllowedEmail()}`;
    modeBadge.className = 'badge badge-cloud';
    btnLogout.classList.remove('hidden');
  } else {
    modeBadge.textContent = 'ローカル試用モード';
    modeBadge.className = 'badge badge-local';
    btnLogout.classList.add('hidden');
  }
}

function shiftYearMonth(ym, deltaMonths) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1 + deltaMonths, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function renderMonthSelector() {
  selectMonth.value = ui.ym;
}

function render() {
  if (!store.state) return;

  // 再描画前のスクロール位置（ウィンドウ＆テーブル内）を保持
  const winX = window.scrollX;
  const winY = window.scrollY;
  const prevScrolls = Array.from(mainContent.querySelectorAll('.table-wrap')).map((el) => ({
    top: el.scrollTop,
    left: el.scrollLeft,
  }));

  updateBadges();
  renderMonthSelector();

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === ui.tab);
  });

  if (ui.tab === 'input') renderDailyInput();
  else if (ui.tab === 'shifts') renderShiftsTab();
  else if (ui.tab === 'copy') renderCopyTab();
  else if (ui.tab === 'interval') renderIntervalTab();
  else if (ui.tab === 'courses') renderCoursesTab();
  else if (ui.tab === 'masters') renderMastersTab();

  // 再描画後にスクロール位置を復元
  const nextWraps = mainContent.querySelectorAll('.table-wrap');
  nextWraps.forEach((el, idx) => {
    if (prevScrolls[idx]) {
      el.scrollTop = prevScrolls[idx].top;
      el.scrollLeft = prevScrolls[idx].left;
    }
  });
  window.scrollTo(winX, winY);
}

// ============================================================
// 1. 実績入力（メイン画面：1人ずつ手入力しやすいUI）
// ============================================================
function renderDailyInput() {
  const m = getActiveMonth();
  const calc = computeCurrentMonth();
  const staff = getActiveStaff();
  const dKey = String(ui.day);
  const daysInMonth = calc.daysInMonth;
  if (ui.day > daysInMonth) ui.day = daysInMonth;

  const pat = m.dayPatterns[dKey] || '1';
  const courseList = store.state.courseOrder || [];

  // サマリー集計
  let workingCount = 0;
  let enteredCount = 0;
  let under9Today = 0;
  for (const st of staff) {
    const r = calc.matrix[st.id][dKey];
    if (r.course) workingCount++;
    if (r.workTime !== null) enteredCount++;
    if (r.isUnder9h) under9Today++;
  }

  const dayOptions = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const wd = getWeekdayJa(m.year, m.month, d);
    dayOptions.push(`<option value="${d}" ${d === ui.day ? 'selected' : ''}>${m.month}月${d}日 (${wd})</option>`);
  }

  const filteredStaff = staff.filter((st) => {
    if (ui.search && !st.name.includes(ui.search)) return false;
    if (ui.onlyWorking) {
      const r = calc.matrix[st.id][dKey];
      const rec = m.records[st.id]?.[dKey];
      const hasRec = rec && Object.values(rec).some((v) => v && v !== false);
      return Boolean(r.course || hasRec);
    }
    return true;
  });

  const rowsHtml = filteredStaff
    .map((st, idx) => {
      const r = calc.matrix[st.id][dKey];
      const rec = m.records[st.id]?.[dKey] || {};
      const isExpanded = ui.expandedStaffId === st.id;

      const extraCount = [
        rec.overtimeRule, rec.customStart2, rec.customStart3, rec.preStart, rec.preEnd,
        rec.post2Start, rec.post2End, rec.post3Start, rec.post3End,
        rec.wash2, rec.wash3, rec.early2, rec.early3,
      ].filter(Boolean).length + (rec.exclude ? 1 : 0);

      let startCellHtml = '';
      if (r.courseKind === 'custom') {
        startCellHtml = `
          <div style="display:inline-flex;gap:4px;align-items:center;">
            <input type="text" inputmode="numeric" class="time-input ${rec.customStart2 ? 'filled' : ''}" style="width:62px;"
              data-action="rec" data-field="customStart2" data-staff="${esc(st.id)}"
              value="${esc(formatTimeForInput(rec.customStart2))}" placeholder="2出" title="特殊コース 2便出社（手入力・加算なし）" />
            <input type="text" inputmode="numeric" class="time-input ${rec.customStart3 ? 'filled' : ''}" style="width:62px;"
              data-action="rec" data-field="customStart3" data-staff="${esc(st.id)}"
              value="${esc(formatTimeForInput(rec.customStart3))}" placeholder="3出" title="特殊コース 3便出社（手入力・加算なし）" />
          </div>`;
      } else {
        const startLabel = [
          r.start2 !== null ? `2:${formatSecHM(r.start2)}` : '',
          r.start3 !== null ? `3:${formatSecHM(r.start3)}` : '',
        ].filter(Boolean).join(' / ') || '—';
        const comboTag = r.courseKind === 'combo' ? ' <span class="badge badge-saving" title="変則組み合わせ（平均集計外）">組合</span>' : '';
        startCellHtml = `<span class="mono cell-muted">${startLabel}</span>${comboTag}`;
      }

      const workDisp = r.workTime !== null
        ? `<span class="mono">${formatSecHM(r.workTime)}</span>`
        : r.predWork !== null
          ? `<span class="mono cell-pred" title="予測値（参照002）">${formatSecHM(r.predWork)}*</span>`
          : '<span class="cell-muted">—</span>';

      const bindDisp = r.bindTime !== null
        ? `<span class="mono">${formatSecHM(r.bindTime)}</span>`
        : r.predBind !== null
          ? `<span class="mono cell-pred" title="予測値（参照002）">${formatSecHM(r.predBind)}*</span>`
          : '<span class="cell-muted">—</span>';

      const intDisp = r.intervalSec !== null
        ? `<span class="mono">${formatSecHM(r.intervalSec)}</span>`
        : '<span class="cell-muted">—</span>';

      const has2 = r.start2 !== null || r.courseKind === 'custom';
      const has3 = r.start3 !== null || r.courseKind === 'custom';
      const mainRow = `
        <tr data-staff="${esc(st.id)}">
          <td class="sticky-col">${idx + 1}. ${esc(st.name)}${rec.exclude ? ' <span class="badge badge-error">除外</span>' : ''}</td>
          <td class="cell-center">
            <input type="text" class="course-input" list="course-datalist"
              data-action="shift" data-staff="${esc(st.id)}" value="${esc(r.course)}" placeholder="-" />
          </td>
          <td>${startCellHtml}</td>
          <td class="cell-center">
            <input type="text" inputmode="numeric" class="time-input ${rec.end2 ? 'filled' : ''}"
              data-action="rec" data-field="end2" data-staff="${esc(st.id)}"
              value="${esc(formatTimeForInput(rec.end2))}"
              placeholder="${has2 ? '例 851' : '—'}" />
          </td>
          <td class="cell-center">
            <input type="text" inputmode="numeric" class="time-input ${rec.end3 ? 'filled' : ''}"
              data-action="rec" data-field="end3" data-staff="${esc(st.id)}"
              value="${esc(formatTimeForInput(rec.end3))}"
              placeholder="${has3 ? '例 1646' : '—'}" />
          </td>
          <td class="cell-right">${workDisp}</td>
          <td class="cell-right">${bindDisp}</td>
          <td class="cell-right ${r.isUnder9h ? 'cell-under9' : ''}">${intDisp}</td>
          <td class="cell-center">
            <button type="button" class="btn-detail ${extraCount > 0 ? 'has-extra' : ''}"
              data-action="toggle-detail" data-staff="${esc(st.id)}">
              ${isExpanded ? '▲ 閉じる' : extraCount > 0 ? `詳細 (${extraCount})` : '詳細'}
            </button>
          </td>
        </tr>`;

      if (!isExpanded) return mainRow;

      const pmfVal = m.prevMonthFinish?.[st.id] || '';
      const detailRow = `
        <tr class="detail-row">
          <td colspan="9">
            <div class="detail-grid">
              <div class="detail-field">
                <label>前出（2便前開始）</label>
                <input type="text" inputmode="numeric" data-action="rec" data-field="preStart" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(rec.preStart))}" placeholder="例 2:00" />
              </div>
              <div class="detail-field">
                <label>前退（2便前終了）</label>
                <input type="text" inputmode="numeric" data-action="rec" data-field="preEnd" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(rec.preEnd))}" placeholder="例 2:30" />
              </div>
              <div class="detail-field">
                <label>2便後開始</label>
                <input type="text" inputmode="numeric" data-action="rec" data-field="post2Start" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(rec.post2Start))}" />
              </div>
              <div class="detail-field">
                <label>2便後終了</label>
                <input type="text" inputmode="numeric" data-action="rec" data-field="post2End" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(rec.post2End))}" />
              </div>
              <div class="detail-field">
                <label>3便後開始</label>
                <input type="text" inputmode="numeric" data-action="rec" data-field="post3Start" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(rec.post3Start))}" />
              </div>
              <div class="detail-field">
                <label>3便後終了</label>
                <input type="text" inputmode="numeric" data-action="rec" data-field="post3End" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(rec.post3End))}" />
              </div>
              <div class="detail-field">
                <label>2便後洗車（時間）</label>
                <input type="text" inputmode="numeric" data-action="rec" data-field="wash2" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(rec.wash2))}" placeholder="例 0:30" />
              </div>
              <div class="detail-field">
                <label>3便後洗車（時間）</label>
                <input type="text" inputmode="numeric" data-action="rec" data-field="wash3" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(rec.wash3))}" placeholder="例 0:30" />
              </div>
              <div class="detail-field">
                <label>2便早出（時間）</label>
                <input type="text" inputmode="numeric" data-action="rec" data-field="early2" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(rec.early2))}" placeholder="例 0:15" />
              </div>
              <div class="detail-field">
                <label>3便早出（時間）</label>
                <input type="text" inputmode="numeric" data-action="rec" data-field="early3" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(rec.early3))}" placeholder="例 0:15" />
              </div>
              <div class="detail-field">
                <label>時間外摘要（候補選択・自由入力）</label>
                <input type="text" list="overtime-datalist" data-action="rec-text" data-field="overtimeRule" data-staff="${esc(st.id)}" value="${esc(rec.overtimeRule || '')}" placeholder="例 MTG / 運転訓練" />
              </div>
              ${ui.day === 1 ? `
              <div class="detail-field">
                <label>先月末 Finish（1日目の前日から用）</label>
                <input type="text" inputmode="numeric" data-action="pmf" data-staff="${esc(st.id)}" value="${esc(formatTimeForInput(pmfVal))}" placeholder="例 17:30" />
              </div>` : ''}
              <div class="detail-field">
                <label>
                  <input type="checkbox" data-action="rec-bool" data-field="exclude" data-staff="${esc(st.id)}" ${rec.exclude ? 'checked' : ''} />
                  コース平均集計から除外
                </label>
              </div>
            </div>
            <div class="detail-summary mono">
              <span>2便実際: <strong>${formatSecHM(r.actualStart2) || '—'}〜${formatSecHM(r.actualEnd2) || '—'} (${formatSecHM(r.dur2) || '—'})</strong></span>
              <span>3便実際: <strong>${formatSecHM(r.actualStart3) || '—'}〜${formatSecHM(r.actualEnd3) || '—'} (${formatSecHM(r.dur3) || '—'})</strong></span>
              <span>配送外計: <strong>${formatSecHM(r.extraTotal) || '—'}</strong></span>
              <span>Start〜Finish: <strong>${formatSecHM(r.startTime) || '—'}〜${formatSecHM(r.finishTime) || '—'}</strong></span>
            </div>
          </td>
        </tr>`;
      return mainRow + detailRow;
    })
    .join('');

  const overtimeSuggestions = Array.from(new Set([
    '運転訓練', 'BH', 'シフト', '4t', 'MTG', '臨時', '事務所', 'マニュアル',
    ...calc.overtimeSummary.map((x) => x.label).filter((l) => l && l !== '（摘要未入力）'),
  ]));

  mainContent.innerHTML = `
    <datalist id="course-datalist">
      ${courseList.map((c) => `<option value="${esc(c)}"></option>`).join('')}
    </datalist>
    <datalist id="overtime-datalist">
      ${overtimeSuggestions.map((o) => `<option value="${esc(o)}"></option>`).join('')}
    </datalist>

    <div class="toolbar">
      <div class="toolbar-group">
        <div class="day-nav">
          <button type="button" class="btn btn-sm" id="btn-prev-day" ${ui.day <= 1 ? 'disabled' : ''}>◀ 前日</button>
          <select id="select-day" aria-label="対象日">${dayOptions.join('')}</select>
          <button type="button" class="btn btn-sm" id="btn-next-day" ${ui.day >= daysInMonth ? 'disabled' : ''}>翌日 ▶</button>
        </div>
        <label style="display:inline-flex;align-items:center;gap:6px;font-weight:600;font-size:13px;">
          参照番号:
          <select id="select-pattern">
            ${['1', '2', '3', '4'].map((p) => `<option value="${p}" ${pat === p ? 'selected' : ''}>パターン ${p}</option>`).join('')}
          </select>
        </label>
      </div>

      <div class="toolbar-group">
        <div class="stat-pills">
          <span class="stat-pill">出勤<strong>${workingCount}名</strong></span>
          <span class="stat-pill">入力済<strong>${enteredCount}名</strong></span>
          <span class="stat-pill ${under9Today > 0 ? 'danger' : ''}">9h未満<strong>${under9Today}名</strong></span>
        </div>
      </div>

      <div class="toolbar-group">
        <input type="text" id="input-search" class="search-input" placeholder="氏名で絞り込み..." value="${esc(ui.search)}" />
        <label style="display:inline-flex;align-items:center;gap:5px;font-size:13px;cursor:pointer;">
          <input type="checkbox" id="chk-only-working" ${ui.onlyWorking ? 'checked' : ''} />
          出勤者のみ
        </label>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <span class="hint">💡 時刻は <strong>851 → 8:51</strong>、<strong>1646 → 16:46</strong> のように数字だけでも入力できます（Enterで次へ移動）。<code>*</code>は先月実績ベースの予測値です。</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th class="sticky-col">氏名</th>
              <th class="cell-center">コース</th>
              <th>基準出社</th>
              <th class="cell-center">2便退社</th>
              <th class="cell-center">3便退社</th>
              <th class="cell-right">実働時間</th>
              <th class="cell-right">実質拘束</th>
              <th class="cell-right">前日から</th>
              <th class="cell-center">配送外・洗車等</th>
            </tr>
          </thead>
          <tbody id="daily-tbody">${rowsHtml || '<tr><td colspan="9" class="cell-center cell-muted" style="padding:28px;">該当するスタッフがいません（「出勤者のみ」を外すと全員表示されます）</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `;

  // Event bindings
  document.getElementById('btn-prev-day').onclick = () => { if (ui.day > 1) { ui.day--; ui.expandedStaffId = null; render(); } };
  document.getElementById('btn-next-day').onclick = () => { if (ui.day < daysInMonth) { ui.day++; ui.expandedStaffId = null; render(); } };
  document.getElementById('select-day').onchange = (e) => { ui.day = Number(e.target.value); ui.expandedStaffId = null; render(); };
  document.getElementById('select-pattern').onchange = (e) => {
    const val = e.target.value;
    store.mutate((s) => { s.months[ui.ym].dayPatterns[dKey] = val; }, ui.ym);
  };
  document.getElementById('input-search').oninput = (e) => { ui.search = e.target.value; render(); };
  document.getElementById('chk-only-working').onchange = (e) => { ui.onlyWorking = e.target.checked; render(); };

  const tbody = document.getElementById('daily-tbody');
  tbody.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="toggle-detail"]');
    if (!btn) return;
    const sid = btn.dataset.staff;
    ui.expandedStaffId = ui.expandedStaffId === sid ? null : sid;
    render();
  });

  tbody.addEventListener('change', (e) => {
    const el = e.target;
    const action = el.dataset.action;
    const sid = el.dataset.staff;
    if (!action || !sid) return;

    if (action === 'shift') {
      const val = el.value.trim();
      store.mutate((s) => {
        s.months[ui.ym].shifts[sid] = s.months[ui.ym].shifts[sid] || {};
        if (val) s.months[ui.ym].shifts[sid][dKey] = val;
        else delete s.months[ui.ym].shifts[sid][dKey];

        // 未登録の特殊コース（/組み合わせでもない）を新しく入力した場合、時間外摘要が空ならコース名を自動反映
        const patMap = getStartTimesForMonth(ui.ym)[m.dayPatterns[dKey] || '1'] || {};
        const isRegistered = Boolean(val && patMap[val]);
        let isCombo = false;
        if (!isRegistered && val.includes('/')) {
          const [c2, c3] = val.split('/').map((x) => x.trim());
          if ((c2 && patMap[c2]) || (c3 && patMap[c3])) isCombo = true;
        }
        if (val && !isRegistered && !isCombo) {
          s.months[ui.ym].records[sid] = s.months[ui.ym].records[sid] || {};
          s.months[ui.ym].records[sid][dKey] = s.months[ui.ym].records[sid][dKey] || {};
          if (!s.months[ui.ym].records[sid][dKey].overtimeRule) {
            s.months[ui.ym].records[sid][dKey].overtimeRule = val;
          }
        }
      }, ui.ym);
    } else if (action === 'rec') {
      const field = el.dataset.field;
      const norm = normalizeTimeInput(el.value);
      el.value = norm;
      store.mutate((s) => {
        s.months[ui.ym].records[sid] = s.months[ui.ym].records[sid] || {};
        s.months[ui.ym].records[sid][dKey] = s.months[ui.ym].records[sid][dKey] || {};
        s.months[ui.ym].records[sid][dKey][field] = norm;

        // 特殊コースの手入力出社を入力した際、時間外摘要が空ならコース名を自動反映
        if ((field === 'customStart2' || field === 'customStart3') && norm) {
          const curCourse = (s.months[ui.ym].shifts[sid]?.[dKey] || '').trim();
          if (curCourse && !s.months[ui.ym].records[sid][dKey].overtimeRule) {
            s.months[ui.ym].records[sid][dKey].overtimeRule = curCourse;
          }
        }
      }, ui.ym);
    } else if (action === 'rec-text') {
      const field = el.dataset.field;
      store.mutate((s) => {
        s.months[ui.ym].records[sid] = s.months[ui.ym].records[sid] || {};
        s.months[ui.ym].records[sid][dKey] = s.months[ui.ym].records[sid][dKey] || {};
        s.months[ui.ym].records[sid][dKey][field] = el.value.trim();
      }, ui.ym);
    } else if (action === 'rec-bool') {
      const field = el.dataset.field;
      store.mutate((s) => {
        s.months[ui.ym].records[sid] = s.months[ui.ym].records[sid] || {};
        s.months[ui.ym].records[sid][dKey] = s.months[ui.ym].records[sid][dKey] || {};
        s.months[ui.ym].records[sid][dKey][field] = el.checked;
      }, ui.ym);
    } else if (action === 'pmf') {
      const norm = normalizeTimeInput(el.value);
      el.value = norm;
      store.mutate((s) => {
        s.months[ui.ym].prevMonthFinish = s.months[ui.ym].prevMonthFinish || {};
        if (norm) s.months[ui.ym].prevMonthFinish[sid] = norm;
        else delete s.months[ui.ym].prevMonthFinish[sid];
      }, ui.ym);
    }
  });

  // Enterキー: 2便退社→隣の3便退社へ移動、3便退社→確定のみ（移動しない）
  tbody.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    const field = e.target.dataset.field;
    if (field === 'end2') {
      e.preventDefault();
      const curStaff = e.target.dataset.staff;
      e.target.dispatchEvent(new Event('change', { bubbles: true }));
      const nextInput = document.querySelector(`#daily-tbody input[data-field="end3"][data-staff="${curStaff}"]`);
      if (nextInput) {
        nextInput.focus({ preventScroll: true });
        nextInput.select();
      }
    } else if (field === 'end3') {
      e.preventDefault();
      e.target.dispatchEvent(new Event('change', { bubbles: true }));
      e.target.blur();
    }
  });
}

function formatTimeForInput(val) {
  if (!val) return '';
  const sec = parseTimeToSec(val);
  return sec !== null ? formatSecHM(sec) : val;
}

// ============================================================
// 2. 実績用シフト
// ============================================================
function renderShiftsTab() {
  const m = getActiveMonth();
  const staff = getActiveStaff();
  const days = getDaysInMonth(m.year, m.month);

  const thDays = [];
  for (let d = 1; d <= days; d++) {
    const wd = getWeekdayJa(m.year, m.month, d);
    const cls = wd === '土' ? 'col-sat' : wd === '日' ? 'col-sun' : '';
    thDays.push(`<th class="cell-center ${cls}">${d}<br><span style="font-weight:500;">${wd}</span></th>`);
  }

  const rows = staff
    .map((st, idx) => {
      const sMap = m.shifts[st.id] || {};
      const cells = [];
      for (let d = 1; d <= days; d++) {
        const val = sMap[String(d)] || '';
        cells.push(`<td class="cell-center" style="padding:2px;">
          <input type="text" class="shift-cell-input" data-staff="${esc(st.id)}" data-day="${d}" value="${esc(val)}" />
        </td>`);
      }
      return `<tr><td class="sticky-col">${idx + 1}. ${esc(st.name)}</td>${cells.join('')}</tr>`;
    })
    .join('');

  mainContent.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <strong>実績用シフト（${m.year}年${m.month}月）</strong>
        <span class="hint">各セルをクリックしてコース記号を直接編集できます。</span>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-primary btn-sm" id="btn-paste-shifts">📋 シフト一括貼り付け</button>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th class="sticky-col">氏名</th>
              ${thDays.join('')}
            </tr>
          </thead>
          <tbody id="shift-tbody">${rows}</tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('shift-tbody').addEventListener('change', (e) => {
    const el = e.target;
    if (!el.classList.contains('shift-cell-input')) return;
    const sid = el.dataset.staff;
    const dKey = el.dataset.day;
    const val = el.value.trim();
    store.mutate((s) => {
      s.months[ui.ym].shifts[sid] = s.months[ui.ym].shifts[sid] || {};
      if (val) s.months[ui.ym].shifts[sid][dKey] = val;
      else delete s.months[ui.ym].shifts[sid][dKey];
    }, ui.ym);
  });

  document.getElementById('btn-paste-shifts').onclick = openShiftPasteDialog;
}

function openShiftPasteDialog() {
  const m = getActiveMonth();
  const daysInMonth = getDaysInMonth(m.year, m.month);
  const dayOptions = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const wd = getWeekdayJa(m.year, m.month, d);
    dayOptions.push(`<option value="${d}">${m.month}月${d}日 (${wd}) から</option>`);
  }

  dialogTitle.textContent = 'シフト一括貼り付け（Excel / スプレッドシートから）';
  dialogBody.innerHTML = `
    <p class="hint">スプレッドシート等からコピーした範囲を下に貼り付けてください。<strong>指定した開始日から貼り付け列数分だけ</strong>上書きされ、それ以外の日付はそのまま残ります。</p>
    <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;">
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;">
        貼り付け開始日:
        <select id="paste-start-day">${dayOptions.join('')}</select>
      </label>
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;">
        <input type="checkbox" id="paste-has-name" checked />
        1列目に氏名が含まれている（氏名で自動マッチ）
      </label>
    </div>
    <textarea id="paste-textarea" rows="10" placeholder="谷口リーダー&#9;A&#9;P&#9;T&#9;...&#10;（先頭行に「氏名  16日(水)  17日(木)...」を含めて貼り付けると開始日を自動判別します）"></textarea>
  `;
  dialogFooter.innerHTML = `
    <button class="btn" value="cancel">キャンセル</button>
    <button class="btn btn-primary" id="btn-apply-paste" type="button">反映する</button>
  `;
  appDialog.showModal();

  const startDaySelect = document.getElementById('paste-start-day');
  const textarea = document.getElementById('paste-textarea');

  // 先頭行に「16日(水)」等の日付見出しが含まれていたら開始日を自動セット
  textarea.addEventListener('input', () => {
    const firstLine = textarea.value.split(/\r?\n/).find((l) => l.trim() !== '');
    if (!firstLine) return;
    const cols = firstLine.split('\t');
    for (let i = 0; i < Math.min(cols.length, 3); i++) {
      const match = cols[i].trim().match(/^(\d{1,2})\s*日/);
      if (match) {
        const dNum = Number(match[1]);
        if (dNum >= 1 && dNum <= daysInMonth) {
          startDaySelect.value = String(dNum);
          break;
        }
      }
    }
  });

  document.getElementById('btn-apply-paste').onclick = () => {
    const raw = textarea.value;
    const hasName = document.getElementById('paste-has-name').checked;
    const startDay = Number(startDaySelect.value) || 1;
    const lines = raw.split(/\r?\n/).filter((l) => l.trim() !== '');
    const staff = getActiveStaff();
    const nameMap = new Map(staff.map((s) => [s.name.replace(/\s+/g, ''), s.id]));

    // 先頭行がヘッダー行（「氏名」や「○日」など）なら自動スキップ
    let dataLines = lines;
    if (dataLines.length > 0) {
      const firstCols = dataLines[0].split('\t').map((c) => c.trim());
      const looksLikeHeader =
        firstCols[0] === '氏名' ||
        firstCols.some((c) => /^\d{1,2}\s*日/.test(c));
      if (looksLikeHeader) {
        dataLines = dataLines.slice(1);
      }
    }

    let applied = 0;
    let maxDayWritten = startDay;
    store.mutate((s) => {
      dataLines.forEach((line, rIdx) => {
        const cols = line.split('\t');
        let sid = null;
        let offset = 0;
        if (hasName) {
          const key = (cols[0] || '').trim().replace(/\s+/g, '');
          sid = nameMap.get(key) || null;
          offset = 1;
        } else if (rIdx < staff.length) {
          sid = staff[rIdx].id;
        }
        if (!sid) return;
        s.months[ui.ym].shifts[sid] = s.months[ui.ym].shifts[sid] || {};
        for (let cIdx = offset; cIdx < cols.length; cIdx++) {
          const dayNum = startDay + (cIdx - offset);
          if (dayNum > daysInMonth) break;
          const v = cols[cIdx].trim();
          if (v) s.months[ui.ym].shifts[sid][String(dayNum)] = v;
          else delete s.months[ui.ym].shifts[sid][String(dayNum)];
          if (dayNum > maxDayWritten) maxDayWritten = dayNum;
        }
        applied++;
      });
    }, ui.ym);

    appDialog.close();
    showToast(`${applied}名分のシフト（${startDay}日〜${maxDayWritten}日）を反映しました`);
  };
}

// ============================================================
// 3. コピー出力（入力システム労働 / 入力システム拘束）
// ============================================================
function buildSystemTsv(kind) {
  const calc = computeCurrentMonth();
  const staff = getActiveStaff();
  const fmt = ui.copyFormat === 'hms' ? formatSecHMS : formatSecHM;
  const lines = [];

  // 1行目に日付番号（1, 2, 3, ...）の見出し行を出力
  const headerCols = [];
  if (ui.copyIncludeNames) headerCols.push('氏名');
  for (let d = 1; d <= calc.daysInMonth; d++) {
    headerCols.push(String(d));
  }
  lines.push(headerCols.join('\t'));

  for (const st of staff) {
    const cols = [];
    if (ui.copyIncludeNames) cols.push(st.name);
    for (let d = 1; d <= calc.daysInMonth; d++) {
      const row = calc.matrix[st.id][String(d)];
      const sec = kind === 'work' ? row.workTime : row.bindTime;
      cols.push(sec !== null ? fmt(sec) : '');
    }
    lines.push(cols.join('\t'));
  }
  return lines.join('\n');
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`✅ ${label} をクリップボードにコピーしました`);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(`✅ ${label} をクリップボードにコピーしました`);
  }
}

function renderCopyTab() {
  const calc = computeCurrentMonth();
  const staff = getActiveStaff();
  const fmt = ui.copyFormat === 'hms' ? formatSecHMS : formatSecHM;

  const thDays = [];
  for (let d = 1; d <= calc.daysInMonth; d++) {
    thDays.push(`<th class="cell-center">${d}</th>`);
  }

  const rows = staff
    .map((st, idx) => {
      const tds = [];
      for (let d = 1; d <= calc.daysInMonth; d++) {
        const r = calc.matrix[st.id][String(d)];
        const sec = ui.copyPreview === 'work' ? r.workTime : r.bindTime;
        tds.push(`<td class="mono cell-right">${sec !== null ? fmt(sec) : ''}</td>`);
      }
      return `<tr><td class="sticky-col">${idx + 1}. ${esc(st.name)}</td>${tds.join('')}</tr>`;
    })
    .join('');

  mainContent.innerHTML = `
    <div class="copy-grid">
      <div class="copy-card">
        <h3>📋 入力システム労働（実働時間）</h3>
        <p>全${staff.length}名（氏名＋${calc.daysInMonth}日分）の実働時間をタブ区切り（Excel / スプレッドシート貼り付け対応）でコピーします。</p>
        <button type="button" class="btn btn-primary" id="btn-copy-work">労働時間をコピー</button>
      </div>
      <div class="copy-card">
        <h3>📋 入力システム拘束（実質拘束時間）</h3>
        <p>全${staff.length}名（氏名＋${calc.daysInMonth}日分）の実質拘束時間をタブ区切りでコピーします。</p>
        <button type="button" class="btn btn-success" id="btn-copy-bind">拘束時間をコピー</button>
      </div>
    </div>

    <div class="toolbar">
      <div class="toolbar-group">
        <label style="font-size:13px;font-weight:600;">出力形式:
          <select id="sel-copy-fmt">
            <option value="hms" ${ui.copyFormat === 'hms' ? 'selected' : ''}>H:MM:SS（スプレッドシート標準）</option>
            <option value="hm" ${ui.copyFormat === 'hm' ? 'selected' : ''}>H:MM</option>
          </select>
        </label>
        <label style="display:inline-flex;align-items:center;gap:5px;font-size:13px;cursor:pointer;">
          <input type="checkbox" id="chk-copy-names" ${ui.copyIncludeNames ? 'checked' : ''} />
          1列目に氏名を含める
        </label>
      </div>
      <div class="toolbar-group">
        <span class="hint">プレビュー切替:</span>
        <button type="button" class="sub-tab ${ui.copyPreview === 'work' ? 'active' : ''}" id="btn-prev-work">労働時間</button>
        <button type="button" class="sub-tab ${ui.copyPreview === 'bind' ? 'active' : ''}" id="btn-prev-bind">拘束時間</button>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th class="sticky-col">氏名</th>${thDays.join('')}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('btn-copy-work').onclick = () => copyText(buildSystemTsv('work'), `入力システム労働（1〜${calc.daysInMonth}日見出し付）`);
  document.getElementById('btn-copy-bind').onclick = () => copyText(buildSystemTsv('bind'), `入力システム拘束（1〜${calc.daysInMonth}日見出し付）`);
  document.getElementById('sel-copy-fmt').onchange = (e) => { ui.copyFormat = e.target.value; render(); };
  document.getElementById('chk-copy-names').onchange = (e) => { ui.copyIncludeNames = e.target.checked; render(); };
  document.getElementById('btn-prev-work').onclick = () => { ui.copyPreview = 'work'; render(); };
  document.getElementById('btn-prev-bind').onclick = () => { ui.copyPreview = 'bind'; render(); };
}

// ============================================================
// 4. 前日から（日別一覧）＆ 前日から報告用（月次推移）
// ============================================================
function parseHistoryMonthKey(key) {
  const s = String(key).trim();
  const ymMatch = s.match(/^(\d{4})[-/](\d{1,2})/);
  if (ymMatch) {
    const y = Number(ymMatch[1]);
    const m = Number(ymMatch[2]);
    return { key, year: y, month: m, sortVal: y * 100 + m, label: `${y}/${m}月` };
  }
  const mOnly = s.match(/^(\d{1,2})\s*月?$/);
  if (mOnly) {
    const m = Number(mOnly[1]);
    // 2025年度基準（4〜12月 = 2025年、1〜3月 = 2026年）
    const y = m >= 4 ? 2025 : 2026;
    return { key, year: y, month: m, sortVal: y * 100 + m, label: `${y}/${m}月` };
  }
  return { key, year: 9999, month: 99, sortVal: 999999, label: s };
}

function formatSignedHMS(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  if (sec === 0) return '0:00:00';
  return (sec > 0 ? '+' : '') + formatSecHMS(sec);
}

function renderIntervalTab() {
  const calc = computeCurrentMonth();
  const staff = getActiveStaff();

  const subTabs = `
    <div class="sub-tabs">
      <button type="button" class="sub-tab ${ui.intervalSubTab === 'daily' ? 'active' : ''}" data-agg-sub="daily">日別「前日から」</button>
      <button type="button" class="sub-tab ${ui.intervalSubTab === 'report' ? 'active' : ''}" data-agg-sub="report">【報告】月別9h未満推移</button>
      <button type="button" class="sub-tab ${ui.intervalSubTab === 'pace' ? 'active' : ''}" data-agg-sub="pace">⏱️ 配送ペース（コース平均差）</button>
      <button type="button" class="sub-tab ${ui.intervalSubTab === 'extra' ? 'active' : ''}" data-agg-sub="extra">🧼 洗車・時間外摘要</button>
    </div>
  `;

  if (ui.intervalSubTab === 'daily') {
    const thDays = [];
    for (let d = 1; d <= calc.daysInMonth; d++) {
      thDays.push(`<th class="cell-center">${d}日</th>`);
    }

    let monthUnder9GrandTotal = 0;
    const rows = staff
      .map((st, idx) => {
        const tot = calc.staffTotals[st.id];
        monthUnder9GrandTotal += tot.under9Count;
        const tds = [];
        for (let d = 1; d <= calc.daysInMonth; d++) {
          const r = calc.matrix[st.id][String(d)];
          const disp = r.intervalSec !== null ? formatSecHM(r.intervalSec) : '';
          tds.push(`<td class="mono cell-center ${r.isUnder9h ? 'cell-under9' : ''}" title="コース: ${esc(r.course)}">${disp}</td>`);
        }
        return `<tr>
          <td class="sticky-col">${idx + 1}. ${esc(st.name)}</td>
          <td class="mono cell-center ${tot.under9Count >= 4 ? 'cell-under9' : ''}">${tot.under9Count}</td>
          ${tds.join('')}
        </tr>`;
      })
      .join('');

    const totalRow = `<tr class="total-row">
      <td class="sticky-col">総計（9h未満）</td>
      <td class="mono cell-center">${monthUnder9GrandTotal}</td>
      <td colspan="${calc.daysInMonth}"></td>
    </tr>`;

    mainContent.innerHTML = `
      ${subTabs}
      <div class="card">
        <div class="card-header">
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <h2 class="card-title">前日から（勤務間インターバル）— ${calc.year}年${calc.month}月</h2>
            <span class="stat-pill ${monthUnder9GrandTotal > 0 ? 'danger' : ''}">月間9h未満 総計<strong>${monthUnder9GrandTotal}回</strong></span>
          </div>
          <span class="hint">9時間未満のセルを自動で赤ハイライトします（実績優先・未入力日は予測Finishを使用）。</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="sticky-col">氏名</th>
                <th class="cell-center">9h未満計</th>
                ${thDays.join('')}
              </tr>
            </thead>
            <tbody>${totalRow}${rows}${totalRow}</tbody>
          </table>
        </div>
      </div>
    `;
  } else if (ui.intervalSubTab === 'report') {
    // 報告用（過去月 + アプリ内計算月を 2025/4月〜最新月 の時系列昇順で統合）
    const hist = store.state.intervalHistory || {};
    const appMonths = (store.state.monthList || Object.keys(store.state.months || {}))
      .filter((ym) => store.state.months[ym])
      .sort();

    const appCalcMap = {};
    for (const ym of appMonths) {
      const mm = store.state.months[ym];
      appCalcMap[ym] = calcMonth({
        year: mm.year,
        month: mm.month,
        staffList: getActiveStaff(ym),
        dayPatterns: mm.dayPatterns,
        prevMonthFinish: mm.prevMonthFinish,
        shifts: mm.shifts,
        records: mm.records,
        startTimes: getStartTimesForMonth(ym),
        prevMonthAvg: store.state.prevMonthAvg,
        courseOrder: store.state.courseOrder,
      });
    }

    // 時系列カラムリストを構築（同一 ym はアプリ自動計算を優先）
    const colMap = new Map();
    for (const hk of Object.keys(hist)) {
      const parsed = parseHistoryMonthKey(hk);
      colMap.set(parsed.sortVal, {
        type: 'hist',
        key: hk,
        sortVal: parsed.sortVal,
        label: parsed.label,
      });
    }
    for (const ym of appMonths) {
      const [y, m] = ym.split('-').map(Number);
      const sortVal = y * 100 + m;
      colMap.set(sortVal, {
        type: 'app',
        key: ym,
        sortVal,
        label: `${y}/${m}月`,
      });
    }
    const columns = Array.from(colMap.values()).sort((a, b) => a.sortVal - b.sortVal);

    const headers = columns.map((col) =>
      col.type === 'app'
        ? `<th class="cell-center" style="background:#eff6ff;color:#1d4ed8;">${esc(col.label)}(自動)</th>`
        : `<th class="cell-center">${esc(col.label)}</th>`
    );

    const latestYm = appMonths.length > 0 && appMonths[appMonths.length - 1] > ui.ym
      ? appMonths[appMonths.length - 1]
      : ui.ym;
    const reportStaff = getActiveStaff(latestYm);

    const colTotals = columns.map(() => 0);

    const rows = reportStaff
      .map((st, idx) => {
        const cells = columns.map((col, cIdx) => {
          if (col.type === 'hist') {
            const rawVal = hist[col.key]?.[st.id];
            const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
            if (rawVal !== undefined && rawVal !== '' && Number.isFinite(num)) {
              colTotals[cIdx] += num;
              return `<td class="mono cell-center ${num >= 4 ? 'cell-under9' : ''}">${num}</td>`;
            }
            return `<td class="mono cell-center cell-muted"></td>`;
          } else {
            const c = appCalcMap[col.key].staffTotals[st.id]?.under9Count;
            if (c === undefined) return `<td class="mono cell-center cell-muted">—</td>`;
            colTotals[cIdx] += c;
            return `<td class="mono cell-center ${c >= 4 ? 'cell-under9' : ''}">${c}</td>`;
          }
        });
        return `<tr><td class="sticky-col">${idx + 1}. ${esc(st.name)}</td>${cells.join('')}</tr>`;
      })
      .join('');

    const totalRow = `<tr class="total-row">
      <td class="sticky-col">総計（月間合計）</td>
      ${colTotals.map((t) => `<td class="mono cell-center">${t}</td>`).join('')}
    </tr>`;

    mainContent.innerHTML = `
      ${subTabs}
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">【報告】前日から9時間未満 回数推移（時系列順）</h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btn-paste-report-hist">📋 過去月データ貼り付け（氏名マッチ）</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-copy-report">📋 報告表をコピー</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th class="sticky-col">氏名</th>${headers.join('')}</tr></thead>
            <tbody>${totalRow}${rows}${totalRow}</tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('btn-copy-report').onclick = () => {
      const head = ['氏名', ...columns.map((c) => c.label)].join('\t');
      const body = reportStaff.map((st) => {
        const vals = columns.map((col) => {
          if (col.type === 'hist') return hist[col.key]?.[st.id] ?? '';
          return appCalcMap[col.key].staffTotals[st.id]?.under9Count ?? '';
        });
        return [st.name, ...vals].join('\t');
      });
      const totalLine = ['総計', ...colTotals].join('\t');
      copyText([head, ...body, totalLine].join('\n'), '前日から報告用テーブル');
    };
    document.getElementById('btn-paste-report-hist').onclick = openReportHistoryPasteDialog;
  } else if (ui.intervalSubTab === 'pace') {
    const items = staff.map((st, idx) => ({
      st,
      origIdx: idx + 1,
      tot: calc.staffTotals[st.id],
    }));

    const sortedItems = [...items].sort((a, b) => {
      if (ui.paceSortBy === 'workDiffAsc') return (a.tot.workDiffSum ?? 0) - (b.tot.workDiffSum ?? 0);
      if (ui.paceSortBy === 'workDiffDesc') return (b.tot.workDiffSum ?? 0) - (a.tot.workDiffSum ?? 0);
      if (ui.paceSortBy === 'finishDiffAsc') return (a.tot.finishDiffSum ?? 0) - (b.tot.finishDiffSum ?? 0);
      if (ui.paceSortBy === 'finishDiffDesc') return (b.tot.finishDiffSum ?? 0) - (a.tot.finishDiffSum ?? 0);
      return a.origIdx - b.origIdx;
    });

    const diffCls = (sec) => (sec === null || sec === 0 ? 'cell-muted' : sec < 0 ? 'cell-fast' : 'cell-slow');

    const rows = sortedItems
      .map(({ st, origIdx, tot }) => `<tr>
        <td class="sticky-col">${origIdx}. ${esc(st.name)}</td>
        <td class="mono cell-center">${tot.workDiffCount}日</td>
        <td class="mono cell-right ${tot.workDiffCount > 0 ? diffCls(tot.workDiffSum) : 'cell-muted'}">${tot.workDiffCount > 0 ? formatSignedHMS(tot.workDiffSum) : '—'}</td>
        <td class="mono cell-right ${tot.workDiffCount > 0 ? diffCls(tot.workDiffAvg) : 'cell-muted'}">${tot.workDiffCount > 0 ? formatSignedHMS(tot.workDiffAvg) : '—'}</td>
        <td class="mono cell-center">${tot.finishDiffCount}日</td>
        <td class="mono cell-right ${tot.finishDiffCount > 0 ? diffCls(tot.finishDiffSum) : 'cell-muted'}">${tot.finishDiffCount > 0 ? formatSignedHMS(tot.finishDiffSum) : '—'}</td>
        <td class="mono cell-right ${tot.finishDiffCount > 0 ? diffCls(tot.finishDiffAvg) : 'cell-muted'}">${tot.finishDiffCount > 0 ? formatSignedHMS(tot.finishDiffAvg) : '—'}</td>
      </tr>`)
      .join('');

    mainContent.innerHTML = `
      ${subTabs}
      <div class="toolbar">
        <div class="toolbar-group">
          <strong>${calc.year}年${calc.month}月 配送ペース差異（基準：${esc(getRef002DisplayLabel())}）</strong>
          <span class="hint">マイナス（緑）＝平均より早い ／ プラス（赤）＝平均より遅い</span>
        </div>
        <div class="toolbar-group">
          <label style="font-size:13px;font-weight:600;">並び順:
            <select id="sel-pace-sort">
              <option value="order" ${ui.paceSortBy === 'order' ? 'selected' : ''}>スタッフ順</option>
              <option value="workDiffAsc" ${ui.paceSortBy === 'workDiffAsc' ? 'selected' : ''}>実働差（早い順）</option>
              <option value="workDiffDesc" ${ui.paceSortBy === 'workDiffDesc' ? 'selected' : ''}>実働差（遅い順）</option>
              <option value="finishDiffAsc" ${ui.paceSortBy === 'finishDiffAsc' ? 'selected' : ''}>退社時刻差（早い順）</option>
              <option value="finishDiffDesc" ${ui.paceSortBy === 'finishDiffDesc' ? 'selected' : ''}>退社時刻差（遅い順）</option>
            </select>
          </label>
          <button type="button" class="btn btn-primary btn-sm" id="btn-copy-pace">📋 配送ペース表をコピー</button>
        </div>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="sticky-col">氏名</th>
                <th class="cell-center">実働対象</th>
                <th class="cell-right">実働差（月間計）</th>
                <th class="cell-right">実働差（1日平均）</th>
                <th class="cell-center">退社対象</th>
                <th class="cell-right">退社時刻差（月間計）</th>
                <th class="cell-right">退社時刻差（1日平均）</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('sel-pace-sort').onchange = (e) => { ui.paceSortBy = e.target.value; render(); };
    document.getElementById('btn-copy-pace').onclick = () => {
      const head = ['氏名', '実働対象日数', '実働差(月間計)', '実働差(1日平均)', '退社対象日数', '退社時刻差(月間計)', '退社時刻差(1日平均)'].join('\t');
      const body = sortedItems.map(({ st, tot }) => [
        st.name,
        tot.workDiffCount,
        tot.workDiffCount > 0 ? formatSecHMS(tot.workDiffSum) : '',
        tot.workDiffCount > 0 ? formatSecHMS(tot.workDiffAvg) : '',
        tot.finishDiffCount,
        tot.finishDiffCount > 0 ? formatSecHMS(tot.finishDiffSum) : '',
        tot.finishDiffCount > 0 ? formatSecHMS(tot.finishDiffAvg) : '',
      ].join('\t'));
      copyText([head, ...body].join('\n'), '配送ペース差異テーブル');
    };
  } else {
    // ④ 洗車・時間外摘要（1画面にまとめて表示）
    const wg = calc.washGrandTotal;
    const washStaff = staff
      .map((st, idx) => ({ st, origIdx: idx + 1, tot: calc.staffTotals[st.id] }))
      .filter((x) => !ui.washHideZero || x.tot.washSum > 0);

    const washRows = washStaff
      .map(({ st, origIdx, tot }) => `<tr>
        <td class="sticky-col">${origIdx}. ${esc(st.name)}</td>
        <td class="mono cell-center">${tot.washCount}回</td>
        <td class="mono cell-right">${tot.wash2Sum > 0 ? formatSecHM(tot.wash2Sum) : '—'}</td>
        <td class="mono cell-right">${tot.wash3Sum > 0 ? formatSecHM(tot.wash3Sum) : '—'}</td>
        <td class="mono cell-right"><strong>${tot.washSum > 0 ? formatSecHM(tot.washSum) : '0:00'}</strong></td>
      </tr>`)
      .join('');

    const otTotalSec = calc.overtimeSummary.reduce((a, b) => a + b.totalSec, 0);
    const otTotalCount = calc.overtimeSummary.reduce((a, b) => a + b.count, 0);
    const staffNameMap = new Map(staff.map((s) => [s.id, s.name]));

    const otRows = calc.overtimeSummary
      .map((item) => {
        const pct = otTotalSec > 0 ? Math.round((item.totalSec / otTotalSec) * 100) : 0;
        const isSel = ui.selectedOvertimeLabel === item.label;
        const staffDetails = Object.entries(item.byStaff)
          .sort((a, b) => b[1].totalSec - a[1].totalSec)
          .map(([sid, v]) => `${staffNameMap.get(sid) || sid}: ${formatSecHM(v.totalSec)} (${v.count}件)`)
          .join(' / ');
        return `
          <tr style="cursor:pointer;${isSel ? 'background:#eff6ff;' : ''}" data-ot-label="${esc(item.label)}">
            <td class="sticky-col">${esc(item.label)}</td>
            <td class="mono cell-center">${item.count}件</td>
            <td class="mono cell-right"><strong>${formatSecHM(item.totalSec)}</strong></td>
            <td class="mono cell-right cell-muted">${pct}%</td>
          </tr>
          ${isSel ? `<tr class="detail-row"><td colspan="4" class="hint" style="white-space:normal;"><strong>スタッフ内訳:</strong> ${esc(staffDetails) || 'なし'}</td></tr>` : ''}
        `;
      })
      .join('');

    const staffOtRows = staff
      .map((st, idx) => {
        const tot = calc.staffTotals[st.id];
        const parts = [];
        for (const item of calc.overtimeSummary) {
          const entry = item.byStaff[st.id];
          if (entry && (entry.totalSec > 0 || entry.count > 0)) {
            parts.push(`${item.label}: ${formatSecHM(entry.totalSec)} (${entry.count}件)`);
          }
        }
        return { st, origIdx: idx + 1, tot, parts };
      })
      .filter((x) => !ui.washHideZero || x.tot.extraNoWashSum > 0 || x.parts.length > 0);

    const staffOtHtml = staffOtRows
      .map(({ st, origIdx, tot, parts }) => `<tr>
        <td class="sticky-col">${origIdx}. ${esc(st.name)}</td>
        <td class="mono cell-right"><strong>${formatSecHM(tot.extraNoWashSum)}</strong></td>
        <td class="hint" style="white-space:normal;">${esc(parts.join(' / ')) || '—'}</td>
      </tr>`)
      .join('');

    mainContent.innerHTML = `
      ${subTabs}
      <div class="summary-split">
        <div class="card">
          <div class="card-header">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <h2 class="card-title">🧼 洗車集計（${calc.year}年${calc.month}月）</h2>
              <span class="stat-pill">月間計<strong>${formatSecHM(wg.totalSec)}</strong>（${wg.count}回）</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <label style="font-size:12px;display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                <input type="checkbox" id="chk-wash-hide-zero" ${ui.washHideZero ? 'checked' : ''} />
                0件を隠す
              </label>
              <button type="button" class="btn btn-primary btn-sm" id="btn-copy-wash">📋 コピー</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th class="sticky-col">氏名</th>
                  <th class="cell-center">回数</th>
                  <th class="cell-right">2便後</th>
                  <th class="cell-right">3便後</th>
                  <th class="cell-right">洗車計</th>
                </tr>
              </thead>
              <tbody>
                <tr class="total-row">
                  <td class="sticky-col">総計</td>
                  <td class="mono cell-center">${wg.count}回</td>
                  <td class="mono cell-right">${formatSecHM(wg.wash2Sec)}</td>
                  <td class="mono cell-right">${formatSecHM(wg.wash3Sec)}</td>
                  <td class="mono cell-right">${formatSecHM(wg.totalSec)}</td>
                </tr>
                ${washRows || '<tr><td colspan="5" class="cell-center cell-muted" style="padding:20px;">洗車記録はありません</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <h2 class="card-title">🕒 時間外摘要集計（配外洗車除）</h2>
              <span class="stat-pill">月間計<strong>${formatSecHM(otTotalSec)}</strong>（${otTotalCount}件）</span>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-copy-ot">📋 コピー</button>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th class="sticky-col">時間外摘要（クリックで内訳）</th>
                  <th class="cell-center">件数</th>
                  <th class="cell-right">合計時間</th>
                  <th class="cell-right">割合</th>
                </tr>
              </thead>
              <tbody id="ot-summary-tbody">
                <tr class="total-row">
                  <td class="sticky-col">総計</td>
                  <td class="mono cell-center">${otTotalCount}件</td>
                  <td class="mono cell-right">${formatSecHM(otTotalSec)}</td>
                  <td class="mono cell-right">100%</td>
                </tr>
                ${otRows || '<tr><td colspan="4" class="cell-center cell-muted" style="padding:20px;">時間外摘要の記録はありません</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <h2 class="card-title">👤 スタッフ別 時間外集計（配外洗車除）</h2>
            <span class="hint">各スタッフの月間合計と摘要ごとの内訳を表示します</span>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-copy-staff-ot">📋 コピー</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="sticky-col">氏名</th>
                <th class="cell-right">時間外計</th>
                <th>摘要内訳</th>
              </tr>
            </thead>
            <tbody>
              <tr class="total-row">
                <td class="sticky-col">総計</td>
                <td class="mono cell-right">${formatSecHM(otTotalSec)}</td>
                <td class="hint">${otTotalCount}件</td>
              </tr>
              ${staffOtHtml || '<tr><td colspan="3" class="cell-center cell-muted" style="padding:20px;">時間外記録はありません</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('chk-wash-hide-zero').onchange = (e) => { ui.washHideZero = e.target.checked; render(); };
    document.getElementById('btn-copy-wash').onclick = () => {
      const head = ['氏名', '洗車回数', '2便後洗車', '3便後洗車', '洗車合計'].join('\t');
      const body = staff.map((st) => {
        const t = calc.staffTotals[st.id];
        return [st.name, t.washCount, formatSecHMS(t.wash2Sum), formatSecHMS(t.wash3Sum), formatSecHMS(t.washSum)].join('\t');
      });
      const tot = ['総計', wg.count, formatSecHMS(wg.wash2Sec), formatSecHMS(wg.wash3Sec), formatSecHMS(wg.totalSec)].join('\t');
      copyText([head, ...body, tot].join('\n'), '洗車集計テーブル');
    };
    document.getElementById('btn-copy-ot').onclick = () => {
      const head = ['時間外摘要', '件数', '合計時間'].join('\t');
      const body = calc.overtimeSummary.map((item) => [item.label, item.count, formatSecHMS(item.totalSec)].join('\t'));
      const tot = ['総計', otTotalCount, formatSecHMS(otTotalSec)].join('\t');
      copyText([head, ...body, tot].join('\n'), '時間外摘要集計テーブル');
    };
    document.getElementById('btn-copy-staff-ot').onclick = () => {
      const head = ['氏名', '時間外合計', '摘要内訳'].join('\t');
      const body = staffOtRows.map(({ st, tot, parts }) => [st.name, formatSecHMS(tot.extraNoWashSum), parts.join(' / ')].join('\t'));
      const tot = ['総計', formatSecHMS(otTotalSec), `${otTotalCount}件`].join('\t');
      copyText([head, ...body, tot].join('\n'), 'スタッフ別時間外集計テーブル');
    };
    document.getElementById('ot-summary-tbody').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-ot-label]');
      if (!tr) return;
      const lbl = tr.dataset.otLabel;
      ui.selectedOvertimeLabel = ui.selectedOvertimeLabel === lbl ? '' : lbl;
      render();
    });
  }

  mainContent.querySelectorAll('[data-agg-sub]').forEach((b) => {
    b.onclick = () => { ui.intervalSubTab = b.dataset.aggSub; render(); };
  });
}

// ============================================================
// 5. コースごと（9時間後＆対応可能コース判定）
// ============================================================
function renderCoursesTab() {
  const calc = computeCurrentMonth();
  const courses = (store.state.courseOrder || []).filter((c) => isCourseIncluded(c));
  const prevAvg = store.state.prevMonthAvg || {};
  const refCourses = store.state.eligibleCoursesRef || [];

  const rows = courses
    .map((c) => {
      const p = prevAvg[c] || {};
      const cur = calc.courseStats[c] || {};
      const useCur = ui.courseSource === 'current';

      const w23Sec = useCur ? cur.work23Avg : parseTimeToSec(p.work23);
      const bindSec = useCur ? cur.bindAvg : parseTimeToSec(p.bind);
      const finSec = useCur ? cur.finishAvg : parseTimeToSec(p.finish);
      const elig = calcNextDayEligibility(finSec, refCourses);

      const after9Disp = elig.after9hSec !== null
        ? (elig.isSameDay ? `当日 ${formatSecHMS(elig.after9hSec)}` : formatSecHMS(elig.after9hSec))
        : '—';

      return `<tr>
        <td class="sticky-col cell-center">${esc(c)}</td>
        <td class="mono cell-right">${formatSecHMS(w23Sec) || '—'}</td>
        <td class="mono cell-right">${formatSecHMS(bindSec) || '—'}</td>
        <td class="mono cell-right">${formatSecHMS(finSec) || '—'}</td>
        <td class="mono cell-right">${after9Disp}</td>
        <td class="${elig.label === 'すべてOK' ? 'cell-ok' : ''}">${esc(elig.label) || '—'}</td>
        <td class="mono cell-right cell-muted">${cur.count || 0}件</td>
      </tr>`;
    })
    .join('');

  mainContent.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <button type="button" class="sub-tab ${ui.courseSource === 'prev' ? 'active' : ''}" id="btn-src-prev">${esc(getRef002DisplayLabel())}で判定</button>
        <button type="button" class="sub-tab ${ui.courseSource === 'current' ? 'active' : ''}" id="btn-src-cur">今月の実質平均（${calc.month}月）で判定</button>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-primary btn-sm" id="btn-promote-avg">今月の実質平均を「基準実績平均」へ反映</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">コースごと実績平均・翌日対応可能コース</h2>
        <span class="hint">退社平均から「9時間後」と対応可能コースを自動判定します（表示コース・順番は「⚙️ マスタ・設定 → コース管理」で変更可能）。</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th class="sticky-col cell-center">コース</th>
              <th class="cell-right">2,3便平均</th>
              <th class="cell-right">拘束平均</th>
              <th class="cell-right">退社平均</th>
              <th class="cell-right">9時間後</th>
              <th>対応コース</th>
              <th class="cell-right">今月件数</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('btn-src-prev').onclick = () => { ui.courseSource = 'prev'; render(); };
  document.getElementById('btn-src-cur').onclick = () => { ui.courseSource = 'current'; render(); };
  document.getElementById('btn-promote-avg').onclick = () => {
    if (!confirm(`${calc.year}年${calc.month}月のコース別実績平均を「基準実績平均」へ上書き反映しますか？（実績件数が0のコースは既存値を維持します）`)) return;
    store.mutate((s) => {
      s.ref002Label = `${calc.year}年${calc.month}月実績`;
      for (const c of courses) {
        const cur = calc.courseStats[c];
        if (cur && cur.count > 0) {
          s.prevMonthAvg[c] = {
            work23: formatSecHMS(cur.work23Avg),
            bind: formatSecHMS(cur.bindAvg),
            finish: formatSecHMS(cur.finishAvg),
          };
        }
      }
    });
    showToast('今月の実質平均を「基準実績平均」へ反映しました');
  };
}

// ============================================================
// 6. マスタ・設定（参照001 / 参照002 / スタッフ / バックアップ）
// ============================================================
function renderMastersTab() {
  const courseCount = (store.state.courseOrder || []).length;
  const activeM = getActiveMonth();
  const ymLabel = `${activeM.year}年${activeM.month}月`;
  const subTabs = `
    <div class="sub-tabs">
      <button type="button" class="sub-tab ${ui.masterSubTab === 'ref001' ? 'active' : ''}" data-msub="ref001">${ymLabel}の出社時刻</button>
      <button type="button" class="sub-tab ${ui.masterSubTab === 'ref002' ? 'active' : ''}" data-msub="ref002">基準実績平均</button>
      <button type="button" class="sub-tab ${ui.masterSubTab === 'currentAvg' ? 'active' : ''}" data-msub="currentAvg">今月の実質平均</button>
      <button type="button" class="sub-tab ${ui.masterSubTab === 'courses' ? 'active' : ''}" data-msub="courses">コース管理（${courseCount}件）</button>
      <button type="button" class="sub-tab ${ui.masterSubTab === 'staff' ? 'active' : ''}" data-msub="staff">スタッフ管理（${store.state.staff.length}名）</button>
      <button type="button" class="sub-tab ${ui.masterSubTab === 'backup' ? 'active' : ''}" data-msub="backup">バックアップ・初期化</button>
    </div>
  `;

  let bodyHtml = '';

  if (ui.masterSubTab === 'ref001') {
    const pat = ui.ref001Pattern;
    const monthST = getStartTimesForMonth(ui.ym);
    const hasOwn = Boolean(activeM.startTimes);
    const patMap = monthST[pat] || {};
    const rows = (store.state.courseOrder || [])
      .map((c) => {
        const item = patMap[c] || { start2: '', start3: '' };
        const rt = getCourseRouteType(item.start2, item.start3);
        const rtCls = rt === '2+3便' ? 'badge-cloud' : rt === '2便のみ' ? 'badge-saved' : rt === '3便のみ' ? 'badge-saving' : 'badge-local';
        return `<tr>
          <td class="sticky-col cell-center">${esc(c)}</td>
          <td class="cell-center"><span class="badge ${rtCls}">${rt}</span></td>
          <td class="cell-center"><input type="text" class="time-input" data-ref1="${esc(c)}" data-f="start2" value="${esc(formatTimeForInput(item.start2))}" /></td>
          <td class="cell-center"><input type="text" class="time-input" data-ref1="${esc(c)}" data-f="start3" value="${esc(formatTimeForInput(item.start3))}" /></td>
        </tr>`;
      })
      .join('');

    bodyHtml = `
      <div class="toolbar">
        <div class="toolbar-group">
          <strong>${ymLabel} パターン:</strong>
          ${['1', '2', '3', '4'].map((p) => `<button type="button" class="sub-tab ${pat === p ? 'active' : ''}" data-pat="${p}">パターン ${p}</button>`).join('')}
          <span class="badge ${hasOwn ? 'badge-cloud' : 'badge-local'}">${hasOwn ? `${ymLabel}専用設定` : '過去設定を引き継ぎ中（編集でこの月専用になります）'}</span>
        </div>
        <div class="toolbar-group">
          ${pat !== '1' ? `<button type="button" class="btn btn-sm" id="btn-copy-to-pat1">パターン1にコピー</button>` : ''}
          <button type="button" class="btn btn-sm" id="btn-copy-prev-ref1">前の月からコピー</button>
          <input type="text" id="new-course-name" placeholder="新規コース名" style="width:120px;" />
          <button type="button" class="btn btn-primary btn-sm" id="btn-add-course">＋ コース追加</button>
          <button type="button" class="btn btn-sm" id="btn-paste-ref001">📋 一括貼り付け</button>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th class="sticky-col cell-center">コース</th><th class="cell-center">区分（自動判定）</th><th class="cell-center">2便出社</th><th class="cell-center">3便出社</th></tr></thead>
            <tbody id="ref1-tbody">${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  } else if (ui.masterSubTab === 'ref002') {
    const rows = (store.state.courseOrder || [])
      .map((c) => {
        const item = store.state.prevMonthAvg[c] || { work23: '', bind: '', finish: '' };
        return `<tr>
          <td class="sticky-col cell-center">${esc(c)}</td>
          <td class="cell-center"><input type="text" class="time-input" style="width:96px;" data-ref2="${esc(c)}" data-f="work23" value="${esc(item.work23 || '')}" /></td>
          <td class="cell-center"><input type="text" class="time-input" style="width:96px;" data-ref2="${esc(c)}" data-f="bind" value="${esc(item.bind || '')}" /></td>
          <td class="cell-center"><input type="text" class="time-input" style="width:96px;" data-ref2="${esc(c)}" data-f="finish" value="${esc(item.finish || '')}" /></td>
        </tr>`;
      })
      .join('');

    bodyHtml = `
      <div class="toolbar">
        <div class="toolbar-group">
          <label style="display:inline-flex;align-items:center;gap:8px;font-weight:600;font-size:13px;">
            いつの実績か（基準時期メモ）:
            <input type="text" id="input-ref002-label" value="${esc(store.state.ref002Label || '')}" placeholder="例: 2026年11月実績 / 2026年10〜11月平均" style="width:260px;" />
          </label>
        </div>
        <div class="toolbar-group">
          <button type="button" class="btn btn-primary btn-sm" id="btn-paste-ref002">📋 スプレッドシートから一括貼り付け</button>
        </div>
      </div>
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">${esc(getRef002DisplayLabel())}（予測値・配送ペースの基準）</h2>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th class="sticky-col cell-center">コース</th><th class="cell-center">2便3便Ave</th><th class="cell-center">拘束Ave</th><th class="cell-center">退社Ave</th></tr></thead>
            <tbody id="ref2-tbody">${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  } else if (ui.masterSubTab === 'currentAvg') {
    const calc = computeCurrentMonth();
    const list = store.state.courseOrder || [];
    const rows = list
      .map((c) => {
        const cur = calc.courseStats[c] || { count: 0, work23Avg: null, bindAvg: null, finishAvg: null };
        return `<tr>
          <td class="sticky-col cell-center"><strong>${esc(c)}</strong></td>
          <td class="mono cell-right">${formatSecHMS(cur.work23Avg) || '—'}</td>
          <td class="mono cell-right">${formatSecHMS(cur.bindAvg) || '—'}</td>
          <td class="mono cell-right">${formatSecHMS(cur.finishAvg) || '—'}</td>
          <td class="mono cell-right cell-muted">${cur.count || 0}件</td>
        </tr>`;
      })
      .join('');

    bodyHtml = `
      <div class="toolbar">
        <div class="toolbar-group">
          <strong>${ymLabel} のコース別実質平均</strong>
          <span class="hint">選択中の月の実績から自動集計（除外フラグのある日は除外）。</span>
        </div>
        <div class="toolbar-group">
          <button type="button" class="btn btn-primary btn-sm" id="btn-copy-cur-avg">📋 スプレッドシート形式でコピー</button>
          <button type="button" class="btn btn-sm" id="btn-promote-cur-avg">「基準実績平均」へ反映</button>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="sticky-col cell-center">コース</th>
                <th class="cell-right">2便3便Ave</th>
                <th class="cell-right">拘束Ave</th>
                <th class="cell-right">退社Ave</th>
                <th class="cell-right">対象件数</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  } else if (ui.masterSubTab === 'courses') {
    const list = store.state.courseOrder || [];
    const rows = list
      .map((c, idx) => {
        const inc = isCourseIncluded(c);
        return `<tr draggable="true" data-c-drag="${esc(c)}">
          <td class="cell-center">
            <div class="order-controls">
              <span class="drag-handle" title="ドラッグして並び替え">☰</span>
              <input type="number" min="1" max="${list.length}" class="order-num-input mono" data-c-order="${esc(c)}" value="${idx + 1}" />
              <button type="button" class="btn btn-sm" data-c-up="${esc(c)}" ${idx === 0 ? 'disabled' : ''} title="1つ上へ">▲</button>
              <button type="button" class="btn btn-sm" data-c-down="${esc(c)}" ${idx === list.length - 1 ? 'disabled' : ''} title="1つ下へ">▼</button>
            </div>
          </td>
          <td class="cell-center"><strong>${esc(c)}</strong></td>
          <td class="cell-center">
            <label style="cursor:pointer;">
              <input type="checkbox" data-c-inc="${esc(c)}" ${inc ? 'checked' : ''} />
              ${inc ? '含める' : '<span class="cell-muted">含めない</span>'}
            </label>
          </td>
          <td class="cell-center">
            <button type="button" class="btn btn-sm" data-c-rename="${esc(c)}">名前変更</button>
            <button type="button" class="btn btn-sm btn-ghost" style="color:var(--danger);" data-c-del="${esc(c)}">削除</button>
          </td>
        </tr>`;
      })
      .join('');

    bodyHtml = `
      <div class="toolbar">
        <div class="toolbar-group">
          <input type="text" id="new-course-manage" placeholder="新規コース名" style="width:130px;" />
          <label style="display:inline-flex;align-items:center;gap:5px;font-size:13px;">
            <input type="checkbox" id="new-course-inc" checked />
            コースごとページに含める
          </label>
          <button type="button" class="btn btn-primary btn-sm" id="btn-add-course-manage">＋ コース追加</button>
        </div>
        <div class="toolbar-group">
          <span class="hint">※ ここで変更した順番は「コースごと」「参照001」「参照002」すべてに反映されます。</span>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="cell-center">順番（並び替え）</th>
                <th class="cell-center">コース名</th>
                <th class="cell-center">コースごとページに含める</th>
                <th class="cell-center">操作</th>
              </tr>
            </thead>
            <tbody id="course-manage-tbody">${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  } else if (ui.masterSubTab === 'staff') {
    const sorted = getAllStaffSorted();
    const rows = sorted
      .map((st, idx) => {
        const visibleNow = isStaffVisibleInMonth(st, ui.ym);
        let statusBadge = '<span class="badge badge-saved">表示中</span>';
        if (st.active === false) statusBadge = '<span class="badge badge-local">非表示</span>';
        else if (st.joinYm && ui.ym < st.joinYm) statusBadge = '<span class="badge badge-saving">入社前</span>';
        else if (st.leaveYm && ui.ym > st.leaveYm) statusBadge = '<span class="badge badge-error">退職済</span>';
        else if (!visibleNow) statusBadge = '<span class="badge badge-local">対象外</span>';

        return `<tr draggable="true" data-drag-id="${esc(st.id)}">
        <td class="cell-center">
          <div class="order-controls">
            <span class="drag-handle" title="ドラッグして並び替え">☰</span>
            <input type="number" min="1" max="${sorted.length}" class="order-num-input mono" data-st-order="${esc(st.id)}" value="${idx + 1}" />
            <button type="button" class="btn btn-sm" data-move-up="${esc(st.id)}" ${idx === 0 ? 'disabled' : ''} title="1つ上へ">▲</button>
            <button type="button" class="btn btn-sm" data-move-down="${esc(st.id)}" ${idx === sorted.length - 1 ? 'disabled' : ''} title="1つ下へ">▼</button>
          </div>
        </td>
        <td><input type="text" data-st-name="${esc(st.id)}" value="${esc(st.name)}" style="width:170px;" /></td>
        <td class="cell-center">
          <input type="month" class="month-mini-input" data-st-join="${esc(st.id)}" value="${esc(st.joinYm || '')}" />
          ${st.joinYm ? `<button type="button" class="btn-icon" data-clear-join="${esc(st.id)}" title="入社年月をクリア">✕</button>` : ''}
        </td>
        <td class="cell-center">
          <input type="month" class="month-mini-input" data-st-leave="${esc(st.id)}" value="${esc(st.leaveYm || '')}" />
          ${st.leaveYm ? `<button type="button" class="btn-icon" data-clear-leave="${esc(st.id)}" title="退社年月をクリア">✕</button>` : ''}
        </td>
        <td class="cell-center">${statusBadge}</td>
        <td class="cell-center">
          <label><input type="checkbox" data-st-active="${esc(st.id)}" ${st.active !== false ? 'checked' : ''} /> 有効</label>
        </td>
      </tr>`;
      })
      .join('');

    bodyHtml = `
      <div class="toolbar">
        <div class="toolbar-group">
          <input type="text" id="new-staff-name" placeholder="新規スタッフ氏名" />
          <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:600;">
            入社年月:
            <input type="month" id="new-staff-join" class="month-mini-input" value="${esc(ui.ym)}" />
          </label>
          <button type="button" class="btn btn-primary btn-sm" id="btn-add-staff">＋ スタッフ追加</button>
        </div>
        <div class="toolbar-group">
          <span class="hint">※ 入社年月から表示／退社年月の翌月から非表示（現在表示月: <strong>${esc(ui.ym)}</strong>）。順番は ☰ドラッグ・▲▼・番号入力で自由に変更できます。</span>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="cell-center">順番（並び替え）</th>
                <th>氏名</th>
                <th class="cell-center">入社年月（この月から表示）</th>
                <th class="cell-center">退社年月（翌月から非表示）</th>
                <th class="cell-center">${esc(ui.ym)}の状態</th>
                <th class="cell-center">有効</th>
              </tr>
            </thead>
            <tbody id="staff-tbody">${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="copy-grid">
        <div class="copy-card">
          <h3>💾 データバックアップ（JSON出力）</h3>
          <p>現在の全データ（マスタ・シフト・実績・報告履歴）を JSON ファイルとして保存します。</p>
          <button type="button" class="btn btn-primary" id="btn-export-json">JSON をダウンロード</button>
        </div>
        <div class="copy-card">
          <h3>📂 バックアップから復元</h3>
          <p>保存した JSON ファイルを選択してデータを復元します。</p>
          <input type="file" id="file-import-json" accept="application/json" />
        </div>
        <div class="copy-card">
          <h3>🔄 初期データ（2026年12月）に戻す</h3>
          <p>スプレッドシートから抽出した初期状態へリセットします。</p>
          <button type="button" class="btn btn-danger" id="btn-reset-seed">初期データへリセット</button>
        </div>
      </div>
    `;
  }

  mainContent.innerHTML = subTabs + bodyHtml;

  mainContent.querySelectorAll('[data-msub]').forEach((b) => {
    b.onclick = () => { ui.masterSubTab = b.dataset.msub; render(); };
  });

  if (ui.masterSubTab === 'ref001') {
    mainContent.querySelectorAll('[data-pat]').forEach((b) => {
      b.onclick = () => { ui.ref001Pattern = b.dataset.pat; render(); };
    });
    document.getElementById('ref1-tbody').addEventListener('change', (e) => {
      const c = e.target.dataset.ref1;
      const f = e.target.dataset.f;
      if (!c || !f) return;
      const norm = normalizeTimeInput(e.target.value);
      e.target.value = norm;
      store.mutate((s) => {
        const stMap = ensureMonthStartTimes(s, ui.ym);
        stMap[ui.ref001Pattern][c] = stMap[ui.ref001Pattern][c] || { start2: '', start3: '' };
        stMap[ui.ref001Pattern][c][f] = norm;
      }, ui.ym);
    });
    const btnCopyToPat1 = document.getElementById('btn-copy-to-pat1');
    if (btnCopyToPat1) {
      btnCopyToPat1.onclick = () => {
        const srcPat = ui.ref001Pattern;
        if (!confirm(`${ymLabel} の「パターン ${srcPat}」の内容を「パターン 1」にコピー（上書き）しますか？`)) return;
        store.mutate((s) => {
          const stMap = ensureMonthStartTimes(s, ui.ym);
          stMap['1'] = JSON.parse(JSON.stringify(stMap[srcPat] || {}));
        }, ui.ym);
        showToast(`${ymLabel} のパターン ${srcPat} を パターン 1 にコピーしました`);
      };
    }
    document.getElementById('btn-copy-prev-ref1').onclick = async () => {
      const prevYm = shiftYearMonth(ui.ym, -1);
      await store.ensureMonthLoaded(prevYm);
      const prevST = getStartTimesForMonth(prevYm);
      store.mutate((s) => {
        s.months[ui.ym].startTimes = cloneStartTimes(prevST);
      }, ui.ym);
      showToast(`${prevYm} の参照001パターンを ${ui.ym} へコピーしました`);
    };
    document.getElementById('btn-add-course').onclick = () => {
      const name = document.getElementById('new-course-name').value.trim();
      if (!name) return;
      store.mutate((s) => {
        if (!s.courseOrder.includes(name)) s.courseOrder.push(name);
        const stMap = ensureMonthStartTimes(s, ui.ym);
        for (const p of ['1', '2', '3', '4']) {
          stMap[p][name] = stMap[p][name] || { start2: '', start3: '' };
        }
      }, ui.ym);
      showToast(`コース「${name}」を追加しました`);
    };
    document.getElementById('btn-paste-ref001').onclick = openRef001PasteDialog;
  } else if (ui.masterSubTab === 'ref002') {
    document.getElementById('input-ref002-label').onchange = (e) => {
      const v = e.target.value.trim();
      store.mutate((s) => { s.ref002Label = v; });
    };
    document.getElementById('btn-paste-ref002').onclick = openRef002PasteDialog;
    document.getElementById('ref2-tbody').addEventListener('change', (e) => {
      const c = e.target.dataset.ref2;
      const f = e.target.dataset.f;
      if (!c || !f) return;
      const v = e.target.value.trim();
      store.mutate((s) => {
        s.prevMonthAvg[c] = s.prevMonthAvg[c] || { work23: '', bind: '', finish: '' };
        s.prevMonthAvg[c][f] = v;
      });
    });
  } else if (ui.masterSubTab === 'currentAvg') {
    const calc = computeCurrentMonth();
    const list = store.state.courseOrder || [];
    document.getElementById('btn-copy-cur-avg').onclick = () => {
      const head = ['コース', '2便3便Ave', '拘束Ave', '退社Ave'].join('\t');
      const body = list.map((c) => {
        const cur = calc.courseStats[c] || {};
        return [
          c,
          formatSecHMS(cur.work23Avg) || '',
          formatSecHMS(cur.bindAvg) || '',
          formatSecHMS(cur.finishAvg) || '',
        ].join('\t');
      });
      copyText([head, ...body].join('\n'), `${ymLabel}の実質平均（スプレッドシート形式）`);
    };
    document.getElementById('btn-promote-cur-avg').onclick = () => {
      if (!confirm(`${ymLabel} の実質平均を「基準実績平均」へ上書き反映しますか？（対象件数が0のコースは既存値を維持します）`)) return;
      store.mutate((s) => {
        s.ref002Label = `${ymLabel}実績`;
        for (const c of list) {
          const cur = calc.courseStats[c];
          if (cur && cur.count > 0) {
            s.prevMonthAvg[c] = {
              work23: formatSecHMS(cur.work23Avg),
              bind: formatSecHMS(cur.bindAvg),
              finish: formatSecHMS(cur.finishAvg),
            };
          }
        }
      });
      showToast(`${ymLabel} の実質平均を「基準実績平均」へ反映しました`);
    };
  } else if (ui.masterSubTab === 'courses') {
    const tbody = document.getElementById('course-manage-tbody');

    const moveCourseToIndex = (courseName, targetIdx) => {
      store.mutate((s) => {
        const list = [...(s.courseOrder || [])];
        const fromIdx = list.indexOf(courseName);
        if (fromIdx < 0) return;
        const clamped = Math.max(0, Math.min(list.length - 1, targetIdx));
        list.splice(fromIdx, 1);
        list.splice(clamped, 0, courseName);
        s.courseOrder = list;
      });
    };

    tbody.addEventListener('change', (e) => {
      const el = e.target;
      if (el.dataset.cOrder) {
        const newPos = Number(el.value);
        if (Number.isFinite(newPos) && newPos >= 1) {
          moveCourseToIndex(el.dataset.cOrder, newPos - 1);
        }
        return;
      }
      if (el.dataset.cInc) {
        const c = el.dataset.cInc;
        store.mutate((s) => {
          s.courseSettings = s.courseSettings || {};
          s.courseSettings[c] = { ...(s.courseSettings[c] || {}), includeInCoursePage: el.checked };
        });
      }
    });

    tbody.addEventListener('click', (e) => {
      const upBtn = e.target.closest('[data-c-up]');
      if (upBtn) {
        const list = store.state.courseOrder || [];
        const idx = list.indexOf(upBtn.dataset.cUp);
        if (idx > 0) moveCourseToIndex(upBtn.dataset.cUp, idx - 1);
        return;
      }
      const downBtn = e.target.closest('[data-c-down]');
      if (downBtn) {
        const list = store.state.courseOrder || [];
        const idx = list.indexOf(downBtn.dataset.cDown);
        if (idx >= 0 && idx < list.length - 1) moveCourseToIndex(downBtn.dataset.cDown, idx + 1);
        return;
      }
      const renameBtn = e.target.closest('[data-c-rename]');
      if (renameBtn) {
        openCourseRenameDialog(renameBtn.dataset.cRename);
        return;
      }
      const delBtn = e.target.closest('[data-c-del]');
      if (delBtn) {
        const c = delBtn.dataset.cDel;
        if (!confirm(`コース「${c}」をマスタ（参照001・参照002・コース一覧）から削除しますか？\n※入力済みの過去シフト記録自体は消えません。`)) return;
        store.mutate((s) => {
          s.courseOrder = (s.courseOrder || []).filter((x) => x !== c);
          if (s.courseSettings) delete s.courseSettings[c];
          if (s.prevMonthAvg) delete s.prevMonthAvg[c];
          for (const p of ['1', '2', '3', '4']) {
            if (s.startTimes?.[p]) delete s.startTimes[p][c];
          }
          if (Array.isArray(s.eligibleCoursesRef)) {
            s.eligibleCoursesRef = s.eligibleCoursesRef.filter((item) => item.course !== c);
          }
        });
        showToast(`コース「${c}」を削除しました`);
      }
    });

    let dragCourse = null;
    tbody.addEventListener('dragstart', (e) => {
      const tr = e.target.closest('tr[data-c-drag]');
      if (!tr) return;
      dragCourse = tr.dataset.cDrag;
      tr.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    tbody.addEventListener('dragend', () => {
      dragCourse = null;
      tbody.querySelectorAll('tr').forEach((r) => r.classList.remove('dragging', 'drag-over'));
    });
    tbody.addEventListener('dragover', (e) => {
      e.preventDefault();
      const tr = e.target.closest('tr[data-c-drag]');
      if (!tr || tr.dataset.cDrag === dragCourse) return;
      tbody.querySelectorAll('tr.drag-over').forEach((r) => r.classList.remove('drag-over'));
      tr.classList.add('drag-over');
    });
    tbody.addEventListener('drop', (e) => {
      e.preventDefault();
      const tr = e.target.closest('tr[data-c-drag]');
      if (!tr || !dragCourse || tr.dataset.cDrag === dragCourse) return;
      const list = store.state.courseOrder || [];
      const targetIdx = list.indexOf(tr.dataset.cDrag);
      if (targetIdx >= 0) moveCourseToIndex(dragCourse, targetIdx);
    });

    document.getElementById('btn-add-course-manage').onclick = () => {
      const name = document.getElementById('new-course-manage').value.trim();
      const inc = document.getElementById('new-course-inc').checked;
      if (!name) return;
      store.mutate((s) => {
        if (!s.courseOrder.includes(name)) s.courseOrder.push(name);
        s.courseSettings = s.courseSettings || {};
        s.courseSettings[name] = { includeInCoursePage: inc };
        const stMap = ensureMonthStartTimes(s, ui.ym);
        for (const p of ['1', '2', '3', '4']) {
          s.startTimes[p] = s.startTimes[p] || {};
          s.startTimes[p][name] = s.startTimes[p][name] || { start2: '', start3: '' };
          stMap[p][name] = stMap[p][name] || { start2: '', start3: '' };
        }
      }, ui.ym);
      showToast(`コース「${name}」を追加しました`);
    };
  } else if (ui.masterSubTab === 'staff') {
    const tbody = document.getElementById('staff-tbody');

    const moveStaffToIndex = (staffId, targetIdx) => {
      store.mutate((s) => {
        const list = [...s.staff].sort((a, b) => (a.order || 0) - (b.order || 0));
        const fromIdx = list.findIndex((x) => x.id === staffId);
        if (fromIdx < 0) return;
        const clamped = Math.max(0, Math.min(list.length - 1, targetIdx));
        const [item] = list.splice(fromIdx, 1);
        list.splice(clamped, 0, item);
        normalizeStaffOrders(list);
        s.staff = list;
      });
    };

    tbody.addEventListener('change', (e) => {
      const el = e.target;
      if (el.dataset.stOrder) {
        const newPos = Number(el.value);
        if (Number.isFinite(newPos) && newPos >= 1) {
          moveStaffToIndex(el.dataset.stOrder, newPos - 1);
        }
        return;
      }
      const sid = el.dataset.stName || el.dataset.stActive || el.dataset.stJoin || el.dataset.stLeave;
      if (!sid) return;
      store.mutate((s) => {
        const target = s.staff.find((x) => x.id === sid);
        if (!target) return;
        if (el.dataset.stName) target.name = el.value.trim();
        if (el.dataset.stActive) target.active = el.checked;
        if (el.dataset.stJoin) target.joinYm = el.value || '';
        if (el.dataset.stLeave) target.leaveYm = el.value || '';
      });
    });

    tbody.addEventListener('click', (e) => {
      const upBtn = e.target.closest('[data-move-up]');
      if (upBtn) {
        const list = getAllStaffSorted();
        const idx = list.findIndex((x) => x.id === upBtn.dataset.moveUp);
        if (idx > 0) moveStaffToIndex(upBtn.dataset.moveUp, idx - 1);
        return;
      }
      const downBtn = e.target.closest('[data-move-down]');
      if (downBtn) {
        const list = getAllStaffSorted();
        const idx = list.findIndex((x) => x.id === downBtn.dataset.moveDown);
        if (idx >= 0 && idx < list.length - 1) moveStaffToIndex(downBtn.dataset.moveDown, idx + 1);
        return;
      }
      const clrJoin = e.target.closest('[data-clear-join]');
      if (clrJoin) {
        store.mutate((s) => {
          const target = s.staff.find((x) => x.id === clrJoin.dataset.clearJoin);
          if (target) target.joinYm = '';
        });
        return;
      }
      const clrLeave = e.target.closest('[data-clear-leave]');
      if (clrLeave) {
        store.mutate((s) => {
          const target = s.staff.find((x) => x.id === clrLeave.dataset.clearLeave);
          if (target) target.leaveYm = '';
        });
      }
    });

    // ドラッグ＆ドロップで順番変更
    let dragId = null;
    tbody.addEventListener('dragstart', (e) => {
      const tr = e.target.closest('tr[data-drag-id]');
      if (!tr) return;
      dragId = tr.dataset.dragId;
      tr.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    tbody.addEventListener('dragend', () => {
      dragId = null;
      tbody.querySelectorAll('tr').forEach((r) => r.classList.remove('dragging', 'drag-over'));
    });
    tbody.addEventListener('dragover', (e) => {
      e.preventDefault();
      const tr = e.target.closest('tr[data-drag-id]');
      if (!tr || tr.dataset.dragId === dragId) return;
      tbody.querySelectorAll('tr.drag-over').forEach((r) => r.classList.remove('drag-over'));
      tr.classList.add('drag-over');
    });
    tbody.addEventListener('drop', (e) => {
      e.preventDefault();
      const tr = e.target.closest('tr[data-drag-id]');
      if (!tr || !dragId || tr.dataset.dragId === dragId) return;
      const list = getAllStaffSorted();
      const targetIdx = list.findIndex((x) => x.id === tr.dataset.dragId);
      if (targetIdx >= 0) moveStaffToIndex(dragId, targetIdx);
    });

    document.getElementById('btn-add-staff').onclick = () => {
      const name = document.getElementById('new-staff-name').value.trim();
      const joinYm = document.getElementById('new-staff-join').value || '';
      if (!name) return;
      store.mutate((s) => {
        const list = [...s.staff].sort((a, b) => (a.order || 0) - (b.order || 0));
        const nextNum = list.length + 1;
        list.push({
          id: `staff_${String(nextNum).padStart(2, '0')}_${Date.now()}`,
          name,
          order: nextNum,
          active: true,
          joinYm,
          leaveYm: '',
        });
        normalizeStaffOrders(list);
        s.staff = list;
      });
      showToast(`スタッフ「${name}」を追加しました`);
    };
  } else {
    document.getElementById('btn-export-json').onclick = () => {
      const blob = new Blob([store.exportBackupJson()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `worktime-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    };
    document.getElementById('file-import-json').onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        await store.importBackupJson(await file.text());
        showToast('バックアップから復元しました');
      } catch (err) {
        alert(err.message);
      }
    };
    document.getElementById('btn-reset-seed').onclick = async () => {
      if (!confirm('現在のデータを初期データ（2026年12月）で上書きリセットしますか？')) return;
      await store.resetToSeed();
      showToast('初期データへリセットしました');
    };
  }
}

function openReportHistoryPasteDialog() {
  dialogTitle.textContent = '過去月「9時間未満回数」一括貼り付け（氏名で自動マッチ）';
  dialogBody.innerHTML = `
    <p class="hint">スプレッドシートの「【報告】前日から報告用」から <strong>月見出し行（4月・5月…）とスタッフ行</strong> をコピーして下に貼り付けてください。<br>行番号ではなく <strong>氏名で自動照合</strong> して正しいスタッフに紐づけます（「合計」「総計」行は自動スキップ）。</p>
    <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;">
      <input type="checkbox" id="chk-replace-hist" checked />
      既存の過去月データを一度クリアしてから置き換える（ズレ修復におすすめ）
    </label>
    <textarea id="paste-hist-text" rows="10" placeholder="&#9;4月&#9;5月&#9;6月&#9;...&#10;谷口リーダー&#9;3&#9;2&#9;2&#9;..."></textarea>
  `;
  dialogFooter.innerHTML = `
    <button class="btn" value="cancel">キャンセル</button>
    <button class="btn btn-primary" id="btn-apply-hist" type="button">反映する</button>
  `;
  appDialog.showModal();

  document.getElementById('btn-apply-hist').onclick = () => {
    const raw = document.getElementById('paste-hist-text').value;
    const replaceAll = document.getElementById('chk-replace-hist').checked;
    const lines = raw.split(/\r?\n/).filter((l) => l.trim() !== '');
    if (lines.length < 2) {
      alert('1行目に月見出し（4月, 5月...）、2行目以降にスタッフ行を含めて貼り付けてください。');
      return;
    }

    // 見出し行を特定（「○月」や「YYYY/M」を含む最初の行）
    let headerIdx = lines.findIndex((l) => l.split('\t').slice(1).some((c) => /\d+\s*月|^\d{4}[-/]\d{1,2}/.test(c.trim())));
    if (headerIdx < 0) headerIdx = 0;

    const headerCols = lines[headerIdx].split('\t').map((c) => c.trim());
    const monthCols = []; // { colIdx, key }
    for (let i = 1; i < headerCols.length; i++) {
      if (headerCols[i]) {
        const parsed = parseHistoryMonthKey(headerCols[i]);
        const normKey = parsed.year < 9999 ? `${parsed.year}-${String(parsed.month).padStart(2, '0')}` : headerCols[i];
        monthCols.push({ colIdx: i, key: normKey });
      }
    }
    if (monthCols.length === 0) {
      alert('月の見出し列が見つかりませんでした。');
      return;
    }

    // 全スタッフ（退職済・入社前含む）を氏名（空白除去）でマップ化
    const nameToId = new Map();
    for (const st of store.state.staff || []) {
      const k = st.name.replace(/\s+/g, '');
      if (k) nameToId.set(k, st.id);
    }

    let matchedStaff = 0;
    const unmatchedNames = [];

    store.mutate((s) => {
      if (replaceAll || !s.intervalHistory) s.intervalHistory = {};
      for (const mc of monthCols) {
        s.intervalHistory[mc.key] = s.intervalHistory[mc.key] || {};
      }

      for (let r = headerIdx + 1; r < lines.length; r++) {
        const cols = lines[r].split('\t').map((c) => c.trim());
        const rawName = cols[0] || '';
        const keyName = rawName.replace(/\s+/g, '');
        if (!keyName || keyName === '合計' || keyName === '総計' || keyName === '氏名') continue;

        const sid = nameToId.get(keyName);
        if (!sid) {
          unmatchedNames.push(rawName);
          continue;
        }
        matchedStaff++;
        for (const mc of monthCols) {
          const val = cols[mc.colIdx] ?? '';
          if (val !== '' && !Number.isNaN(Number(val))) {
            s.intervalHistory[mc.key][sid] = Number(val);
          }
        }
      }
    });

    appDialog.close();
    const msg = unmatchedNames.length > 0
      ? `${matchedStaff}名分を氏名マッチで反映しました（未一致: ${unmatchedNames.join(', ')}）`
      : `${matchedStaff}名分の過去月データを氏名マッチで正しく反映しました`;
    showToast(msg);
  };
}

function openCourseRenameDialog(oldName) {
  dialogTitle.textContent = `コース名を変更（${oldName}）`;
  dialogBody.innerHTML = `
    <p class="hint">マスタ（全月の参照001・参照002・コース設定・対応コース判定）および、登録済みの全月の「実績用シフト」に入力されている <strong>${esc(oldName)}</strong> を一括で新しいコース名へ変更します。</p>
    <label style="display:flex;flex-direction:column;gap:6px;font-weight:600;font-size:13px;">
      新しいコース名:
      <input type="text" id="input-rename-course" value="${esc(oldName)}" />
    </label>
    <p id="rename-course-err" class="auth-error hidden" style="margin:0;"></p>
  `;
  dialogFooter.innerHTML = `
    <button class="btn" value="cancel">キャンセル</button>
    <button class="btn btn-primary" id="btn-confirm-rename-course" type="button">変更する</button>
  `;
  appDialog.showModal();

  const inputEl = document.getElementById('input-rename-course');
  const errEl = document.getElementById('rename-course-err');
  inputEl.focus();
  inputEl.select();

  const applyRename = async () => {
    const newName = inputEl.value.trim();
    errEl.classList.add('hidden');
    if (!newName) {
      errEl.textContent = '新しいコース名を入力してください。';
      errEl.classList.remove('hidden');
      return;
    }
    if (newName === oldName) {
      appDialog.close();
      return;
    }
    if ((store.state.courseOrder || []).includes(newName)) {
      errEl.textContent = `コース「${newName}」はすでに存在します。別の名前を入力してください。`;
      errEl.classList.remove('hidden');
      return;
    }

    // クラウド上の全月データを読み込んで漏れなく一括置換
    const allMonthKeys = Array.from(
      new Set([...(store.state.monthList || []), ...Object.keys(store.state.months || {})])
    );
    for (const ym of allMonthKeys) {
      await store.ensureMonthLoaded(ym);
    }

    let replacedShifts = 0;
    const touchedMonths = [];

    store.mutate((s) => {
      // 1. courseOrder
      s.courseOrder = (s.courseOrder || []).map((c) => (c === oldName ? newName : c));

      // 2. courseSettings
      if (s.courseSettings && Object.prototype.hasOwnProperty.call(s.courseSettings, oldName)) {
        s.courseSettings[newName] = s.courseSettings[oldName];
        delete s.courseSettings[oldName];
      }

      // 3. 共通 startTimes
      for (const p of ['1', '2', '3', '4']) {
        if (s.startTimes?.[p] && Object.prototype.hasOwnProperty.call(s.startTimes[p], oldName)) {
          s.startTimes[p][newName] = s.startTimes[p][oldName];
          delete s.startTimes[p][oldName];
        }
      }

      // 4. prevMonthAvg (参照002)
      if (s.prevMonthAvg && Object.prototype.hasOwnProperty.call(s.prevMonthAvg, oldName)) {
        s.prevMonthAvg[newName] = s.prevMonthAvg[oldName];
        delete s.prevMonthAvg[oldName];
      }

      // 5. eligibleCoursesRef
      if (Array.isArray(s.eligibleCoursesRef)) {
        s.eligibleCoursesRef.forEach((item) => {
          if (item.course === oldName) item.course = newName;
        });
      }

      // 6. 全月の startTimes および shifts を置換
      for (const ym of Object.keys(s.months || {})) {
        const m = s.months[ym];
        let changed = false;
        if (m.startTimes) {
          for (const p of ['1', '2', '3', '4']) {
            if (m.startTimes[p] && Object.prototype.hasOwnProperty.call(m.startTimes[p], oldName)) {
              m.startTimes[p][newName] = m.startTimes[p][oldName];
              delete m.startTimes[p][oldName];
              changed = true;
            }
          }
        }
        if (m.shifts) {
          for (const sid of Object.keys(m.shifts)) {
            const stShifts = m.shifts[sid];
            for (const dKey of Object.keys(stShifts || {})) {
              if (stShifts[dKey] === oldName) {
                stShifts[dKey] = newName;
                replacedShifts++;
                changed = true;
              }
            }
          }
        }
        if (changed) touchedMonths.push(ym);
      }
    });

    // 変更があった全月を確実に保存
    if (touchedMonths.length > 0) {
      await store.flushSave(touchedMonths);
    }

    appDialog.close();
    showToast(`コース「${oldName}」を「${newName}」に変更しました（シフト置換: ${replacedShifts}件）`);
  };

  document.getElementById('btn-confirm-rename-course').onclick = applyRename;
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyRename();
    }
  });
}

function openRef001PasteDialog() {
  const activeM = getActiveMonth();
  const ymLabel = `${activeM.year}年${activeM.month}月`;
  dialogTitle.textContent = `${ymLabel}の出社時刻 一括貼り付け`;
  dialogBody.innerHTML = `
    <p class="hint"><strong>${ymLabel}</strong> 専用の出社時刻として反映します。スプレッドシートから <strong>1パターン分（3列：コース・2便出社・3便出社）</strong> または <strong>全4パターン横並び（12列：A5:L...）</strong> をコピーして貼り付けてください。</p>
    <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;">
      3列貼り付け時の反映先:
      <select id="paste-ref1-pat">
        ${['1', '2', '3', '4'].map((p) => `<option value="${p}" ${ui.ref001Pattern === p ? 'selected' : ''}>パターン ${p}</option>`).join('')}
      </select>
    </label>
    <textarea id="paste-ref1-text" rows="10" placeholder="A&#9;2:40:00&#9;11:10:00&#10;B&#9;2:40:00&#9;11:40:00&#10;..."></textarea>
  `;
  dialogFooter.innerHTML = `
    <button class="btn" value="cancel">キャンセル</button>
    <button class="btn btn-primary" id="btn-apply-ref1" type="button">反映する</button>
  `;
  appDialog.showModal();

  document.getElementById('btn-apply-ref1').onclick = () => {
    const raw = document.getElementById('paste-ref1-text').value;
    const targetPat = document.getElementById('paste-ref1-pat').value || '1';
    const lines = raw.split(/\r?\n/).filter((l) => l.trim() !== '');
    let updated = 0;

    store.mutate((s) => {
      const stMap = ensureMonthStartTimes(s, ui.ym);
      for (const line of lines) {
        const cols = line.split('\t').map((c) => c.trim());
        // 見出し行をスキップ
        if (cols.some((c) => c.includes('2便出社') || c.includes('出社時間一覧'))) continue;

        if (cols.length >= 10) {
          // 4パターン横並び（12列）
          for (let idx = 0; idx < 4; idx++) {
            const pat = String(idx + 1);
            const cName = cols[idx * 3] || '';
            const t2 = cols[idx * 3 + 1] || '';
            const t3 = cols[idx * 3 + 2] || '';
            if (!cName || /^[1-4]$/.test(cName)) continue;
            if (!s.courseOrder.includes(cName)) s.courseOrder.push(cName);
            stMap[pat] = stMap[pat] || {};
            stMap[pat][cName] = {
              start2: normalizeTimeInput(t2),
              start3: normalizeTimeInput(t3),
            };
            updated++;
          }
        } else {
          // 単一パターン（3列：コース, 2便出社, 3便出社）
          const cName = cols[0] || '';
          if (!cName || /^[1-4]$/.test(cName)) continue;
          const t2 = cols[1] || '';
          const t3 = cols[2] || '';
          if (!s.courseOrder.includes(cName)) s.courseOrder.push(cName);
          stMap[targetPat] = stMap[targetPat] || {};
          stMap[targetPat][cName] = {
            start2: normalizeTimeInput(t2),
            start3: normalizeTimeInput(t3),
          };
          updated++;
        }
      }
    }, ui.ym);

    appDialog.close();
    showToast(`${ymLabel} の参照001を ${updated}件 反映しました`);
  };
}

function openRef002PasteDialog() {
  dialogTitle.textContent = '基準実績平均 一括貼り付け';
  dialogBody.innerHTML = `
    <p class="hint">スプレッドシートから <strong>4列（コース・2便3便Ave・拘束Ave・退社Ave）</strong> をコピーして貼り付けてください。</p>
    <textarea id="paste-ref2-text" rows="10" placeholder="A&#9;12:21:28&#9;14:30:38&#9;17:10:38&#10;B&#9;12:10:26&#9;13:55:18&#9;16:35:18&#10;..."></textarea>
  `;
  dialogFooter.innerHTML = `
    <button class="btn" value="cancel">キャンセル</button>
    <button class="btn btn-primary" id="btn-apply-ref2" type="button">反映する</button>
  `;
  appDialog.showModal();

  document.getElementById('btn-apply-ref2').onclick = () => {
    const raw = document.getElementById('paste-ref2-text').value;
    const lines = raw.split(/\r?\n/).filter((l) => l.trim() !== '');
    let updated = 0;

    store.mutate((s) => {
      for (const line of lines) {
        const cols = line.split('\t').map((c) => c.trim());
        if (cols.some((c) => c.includes('2便3便') || c.includes('拘束Ave') || c.includes('実績値'))) continue;
        const cName = cols[0] || '';
        if (!cName) continue;
        if (!s.courseOrder.includes(cName)) s.courseOrder.push(cName);
        s.prevMonthAvg[cName] = {
          work23: cols[1] || '',
          bind: cols[2] || '',
          finish: cols[3] || '',
        };
        updated++;
      }
    });

    appDialog.close();
    showToast(`参照002を ${updated}件 反映しました`);
  };
}

// ============================================================
// 共通イベント & 起動シーケンス
// ============================================================
document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.onclick = () => {
    ui.tab = btn.dataset.tab;
    render();
  };
});

async function switchMonth(nextYm) {
  if (!/^\d{4}-\d{2}$/.test(nextYm)) return;
  ui.ym = nextYm;
  ui.day = 1;
  ui.expandedStaffId = null;
  await store.ensureMonthLoaded(ui.ym);
  render();
}

selectMonth.onchange = (e) => switchMonth(e.target.value);
btnPrevMonth.onclick = () => switchMonth(shiftYearMonth(ui.ym, -1));
btnNextMonth.onclick = () => switchMonth(shiftYearMonth(ui.ym, 1));

btnGoogleLogin.onclick = async () => {
  authError.classList.add('hidden');
  try {
    await loginWithGoogle();
  } catch (err) {
    authError.textContent = `ログインに失敗しました: ${err.message}`;
    authError.classList.remove('hidden');
  }
};

btnLogout.onclick = async () => {
  await logoutGoogle();
};

store.subscribe((_, reason) => {
  if (reason === 'status') {
    updateBadges();
  } else {
    render();
  }
});

async function boot() {
  if (!isFirebaseConfigured()) {
    authScreen.classList.add('hidden');
    appShell.classList.remove('hidden');
    await store.init('local');
    await store.ensureMonthLoaded(ui.ym);
    render();
    return;
  }

  await subscribeAuth(async ({ user, error }) => {
    if (error) {
      authError.textContent = error;
      authError.classList.remove('hidden');
    }
    if (!user) {
      appShell.classList.add('hidden');
      authScreen.classList.remove('hidden');
      return;
    }
    authScreen.classList.add('hidden');
    appShell.classList.remove('hidden');
    await store.init('firebase');
    await store.ensureMonthLoaded(ui.ym);
    render();
  });
}

boot().catch((err) => {
  console.error(err);
  mainContent.innerHTML = `<div class="card"><div class="card-body">初期化エラー: ${esc(err.message)}</div></div>`;
  appShell.classList.remove('hidden');
});
