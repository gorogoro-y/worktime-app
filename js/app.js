import {
  calcMonth,
  calcNextDayEligibility,
  formatSecHM,
  formatSecHMS,
  getDaysInMonth,
  getWeekdayJa,
  normalizeTimeInput,
  parseTimeToSec,
} from './calc.js';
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
  copyIncludeNames: false,
  intervalSubTab: 'daily', // daily | report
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
const btnAddMonth = document.getElementById('btn-add-month');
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

function getActiveStaff() {
  return (store.state.staff || [])
    .filter((s) => s.active !== false)
    .sort((a, b) => (a.order || 0) - (b.order || 0));
}

function computeCurrentMonth() {
  const m = getActiveMonth();
  return calcMonth({
    year: m.year,
    month: m.month,
    staffList: getActiveStaff(),
    dayPatterns: m.dayPatterns,
    prevMonthFinish: m.prevMonthFinish,
    shifts: m.shifts,
    records: m.records,
    startTimes: store.state.startTimes,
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

function renderMonthSelector() {
  const keys = Array.from(new Set([...(store.state.monthList || []), ...Object.keys(store.state.months || {})])).sort();
  selectMonth.innerHTML = keys
    .map((k) => {
      const [y, m] = k.split('-');
      return `<option value="${esc(k)}" ${k === ui.ym ? 'selected' : ''}>${y}年${Number(m)}月</option>`;
    })
    .join('');
}

function render() {
  if (!store.state) return;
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
        rec.overtimeRule, rec.preStart, rec.preEnd,
        rec.post2Start, rec.post2End, rec.post3Start, rec.post3End,
        rec.wash2, rec.wash3, rec.early2, rec.early3,
      ].filter(Boolean).length + (rec.exclude ? 1 : 0);

      const startLabel = [
        r.start2 !== null ? `2:${formatSecHM(r.start2)}` : '',
        r.start3 !== null ? `3:${formatSecHM(r.start3)}` : '',
      ].filter(Boolean).join(' / ') || '—';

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

      const has2 = r.start2 !== null;
      const mainRow = `
        <tr data-staff="${esc(st.id)}">
          <td class="sticky-col">${idx + 1}. ${esc(st.name)}${rec.exclude ? ' <span class="badge badge-error">除外</span>' : ''}</td>
          <td class="cell-center">
            <input type="text" class="course-input" list="course-datalist"
              data-action="shift" data-staff="${esc(st.id)}" value="${esc(r.course)}" placeholder="-" />
          </td>
          <td class="mono cell-muted">${startLabel}</td>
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
              placeholder="例 1646" />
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
                <label>時間外適用（メモ）</label>
                <input type="text" data-action="rec-text" data-field="overtimeRule" data-staff="${esc(st.id)}" value="${esc(rec.overtimeRule || '')}" />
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

  mainContent.innerHTML = `
    <datalist id="course-datalist">
      ${courseList.map((c) => `<option value="${esc(c)}"></option>`).join('')}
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
      }, ui.ym);
    } else if (action === 'rec') {
      const field = el.dataset.field;
      const norm = normalizeTimeInput(el.value);
      el.value = norm;
      store.mutate((s) => {
        s.months[ui.ym].records[sid] = s.months[ui.ym].records[sid] || {};
        s.months[ui.ym].records[sid][dKey] = s.months[ui.ym].records[sid][dKey] || {};
        s.months[ui.ym].records[sid][dKey][field] = norm;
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

  // Enterキーで次の同じ列（または右隣）の入力欄にフォーカス移動
  tbody.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    const field = e.target.dataset.field;
    if (field === 'end2' || field === 'end3') {
      e.preventDefault();
      e.target.dispatchEvent(new Event('change', { bubbles: true }));
      const inputs = Array.from(document.querySelectorAll(`#daily-tbody input[data-field="${field}"]`));
      const curIdx = inputs.findIndex((i) => i.dataset.staff === e.target.dataset.staff);
      if (curIdx >= 0 && curIdx + 1 < inputs.length) {
        inputs[curIdx + 1].focus();
        inputs[curIdx + 1].select();
      }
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
  dialogTitle.textContent = 'シフト一括貼り付け（Excel / スプレッドシートから）';
  dialogBody.innerHTML = `
    <p class="hint">スプレッドシートの「実績用シフト」から <strong>1日〜月末のコース領域（46名分）</strong> をコピーして下に貼り付けてください。1列目に氏名が入っている場合はチェックを入れてください。</p>
    <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;">
      <input type="checkbox" id="paste-has-name" checked />
      1列目に氏名が含まれている（氏名で自動マッチ）
    </label>
    <textarea id="paste-textarea" rows="10" placeholder="谷口リーダー&#9;A&#9;P&#9;T&#9;..."></textarea>
  `;
  dialogFooter.innerHTML = `
    <button class="btn" value="cancel">キャンセル</button>
    <button class="btn btn-primary" id="btn-apply-paste" type="button">反映する</button>
  `;
  appDialog.showModal();

  document.getElementById('btn-apply-paste').onclick = () => {
    const raw = document.getElementById('paste-textarea').value;
    const hasName = document.getElementById('paste-has-name').checked;
    const lines = raw.split(/\r?\n/).filter((l) => l.trim() !== '');
    const staff = getActiveStaff();
    const nameMap = new Map(staff.map((s) => [s.name.replace(/\s+/g, ''), s.id]));

    let applied = 0;
    store.mutate((s) => {
      lines.forEach((line, rIdx) => {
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
        for (let d = 1; d <= 31; d++) {
          const cIdx = offset + d - 1;
          if (cIdx < cols.length) {
            const v = cols[cIdx].trim();
            if (v) s.months[ui.ym].shifts[sid][String(d)] = v;
            else delete s.months[ui.ym].shifts[sid][String(d)];
          }
        }
        applied++;
      });
    }, ui.ym);

    appDialog.close();
    showToast(`${applied}名分のシフトを反映しました`);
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
        <p>全${staff.length}名 × ${calc.daysInMonth}日分の実働時間をタブ区切り（Excel / スプレッドシート貼り付け対応）でコピーします。</p>
        <button type="button" class="btn btn-primary" id="btn-copy-work">労働時間をコピー</button>
      </div>
      <div class="copy-card">
        <h3>📋 入力システム拘束（実質拘束時間）</h3>
        <p>全${staff.length}名 × ${calc.daysInMonth}日分の実質拘束時間をタブ区切りでコピーします。</p>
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

  document.getElementById('btn-copy-work').onclick = () => copyText(buildSystemTsv('work'), '入力システム労働');
  document.getElementById('btn-copy-bind').onclick = () => copyText(buildSystemTsv('bind'), '入力システム拘束');
  document.getElementById('sel-copy-fmt').onchange = (e) => { ui.copyFormat = e.target.value; render(); };
  document.getElementById('chk-copy-names').onchange = (e) => { ui.copyIncludeNames = e.target.checked; render(); };
  document.getElementById('btn-prev-work').onclick = () => { ui.copyPreview = 'work'; render(); };
  document.getElementById('btn-prev-bind').onclick = () => { ui.copyPreview = 'bind'; render(); };
}

// ============================================================
// 4. 前日から（日別一覧）＆ 前日から報告用（月次推移）
// ============================================================
function renderIntervalTab() {
  const calc = computeCurrentMonth();
  const staff = getActiveStaff();

  const subTabs = `
    <div class="sub-tabs">
      <button type="button" class="sub-tab ${ui.intervalSubTab === 'daily' ? 'active' : ''}" id="sub-int-daily">日別「前日から」一覧</button>
      <button type="button" class="sub-tab ${ui.intervalSubTab === 'report' ? 'active' : ''}" id="sub-int-report">【報告】月別9時間未満回数</button>
    </div>
  `;

  if (ui.intervalSubTab === 'daily') {
    const thDays = [];
    for (let d = 1; d <= calc.daysInMonth; d++) {
      thDays.push(`<th class="cell-center">${d}日</th>`);
    }
    const rows = staff
      .map((st, idx) => {
        const tot = calc.staffTotals[st.id];
        const tds = [];
        for (let d = 1; d <= calc.daysInMonth; d++) {
          const r = calc.matrix[st.id][String(d)];
          const disp = r.intervalSec !== null ? formatSecHM(r.intervalSec) : '';
          tds.push(`<td class="mono cell-center ${r.isUnder9h ? 'cell-under9' : ''}" title="コース: ${esc(r.course)}">${disp}</td>`);
        }
        return `<tr>
          <td class="sticky-col">${idx + 1}. ${esc(st.name)}</td>
          <td class="mono cell-center ${tot.under9Count > 0 ? 'cell-under9' : ''}">${tot.under9Count}</td>
          ${tds.join('')}
        </tr>`;
      })
      .join('');

    mainContent.innerHTML = `
      ${subTabs}
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">前日から（勤務間インターバル）— ${calc.year}年${calc.month}月</h2>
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
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  } else {
    // 報告用（過去月 + アプリ内計算月）
    const hist = store.state.intervalHistory || {};
    const histMonths = Object.keys(hist); // 例: 4月..11月
    const appMonths = Object.keys(store.state.months || {}).sort();
    const appCalcMap = {};
    for (const ym of appMonths) {
      const mm = store.state.months[ym];
      appCalcMap[ym] = calcMonth({
        year: mm.year,
        month: mm.month,
        staffList: staff,
        dayPatterns: mm.dayPatterns,
        prevMonthFinish: mm.prevMonthFinish,
        shifts: mm.shifts,
        records: mm.records,
        startTimes: store.state.startTimes,
        prevMonthAvg: store.state.prevMonthAvg,
        courseOrder: store.state.courseOrder,
      });
    }

    const headers = [
      ...histMonths.map((h) => `<th class="cell-center">${esc(h)}</th>`),
      ...appMonths.map((ym) => `<th class="cell-center" style="background:#eff6ff;color:#1d4ed8;">${Number(ym.split('-')[1])}月(自動)</th>`),
    ];

    const rows = staff
      .map((st, idx) => {
        const hCells = histMonths.map((hm) => {
          const v = hist[hm]?.[st.id] ?? '';
          return `<td class="mono cell-center">${v}</td>`;
        });
        const aCells = appMonths.map((ym) => {
          const c = appCalcMap[ym].staffTotals[st.id]?.under9Count ?? 0;
          return `<td class="mono cell-center ${c > 0 ? 'cell-under9' : ''}">${c}</td>`;
        });
        return `<tr><td class="sticky-col">${idx + 1}. ${esc(st.name)}</td>${hCells.join('')}${aCells.join('')}</tr>`;
      })
      .join('');

    mainContent.innerHTML = `
      ${subTabs}
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">【報告】前日から9時間未満 回数推移</h2>
          <button type="button" class="btn btn-primary btn-sm" id="btn-copy-report">📋 報告表をコピー</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th class="sticky-col">氏名</th>${headers.join('')}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('btn-copy-report').onclick = () => {
      const head = ['氏名', ...histMonths, ...appMonths.map((ym) => `${Number(ym.split('-')[1])}月`)].join('\t');
      const body = staff.map((st) => {
        const cols = [
          st.name,
          ...histMonths.map((hm) => hist[hm]?.[st.id] ?? ''),
          ...appMonths.map((ym) => appCalcMap[ym].staffTotals[st.id]?.under9Count ?? 0),
        ];
        return cols.join('\t');
      });
      copyText([head, ...body].join('\n'), '前日から報告用テーブル');
    };
  }

  document.getElementById('sub-int-daily').onclick = () => { ui.intervalSubTab = 'daily'; render(); };
  document.getElementById('sub-int-report').onclick = () => { ui.intervalSubTab = 'report'; render(); };
}

// ============================================================
// 5. コースごと（9時間後＆対応可能コース判定）
// ============================================================
function renderCoursesTab() {
  const calc = computeCurrentMonth();
  const courses = store.state.courseOrder || [];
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

      return `<tr>
        <td class="sticky-col cell-center">${esc(c)}</td>
        <td class="mono cell-right">${formatSecHMS(w23Sec) || '—'}</td>
        <td class="mono cell-right">${formatSecHMS(bindSec) || '—'}</td>
        <td class="mono cell-right">${formatSecHMS(finSec) || '—'}</td>
        <td class="mono cell-right">${elig.after9hSec !== null ? formatSecHMS(elig.after9hSec) : '—'}</td>
        <td class="${elig.label === 'すべてOK' ? 'cell-ok' : ''}">${esc(elig.label) || '—'}</td>
        <td class="mono cell-right cell-muted">${cur.count || 0}件</td>
      </tr>`;
    })
    .join('');

  mainContent.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <button type="button" class="sub-tab ${ui.courseSource === 'prev' ? 'active' : ''}" id="btn-src-prev">先月実績（参照002）で判定</button>
        <button type="button" class="sub-tab ${ui.courseSource === 'current' ? 'active' : ''}" id="btn-src-cur">今月実績（${calc.month}月）で判定</button>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-primary btn-sm" id="btn-promote-avg">今月実績を「先月実績（参照002）」へ反映</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">コースごと実績平均・翌日対応可能コース</h2>
        <span class="hint">退社平均から「9時間後（翌日出社可能時刻）」を算出し、対応可能コースを自動判定します。</span>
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
    if (!confirm(`${calc.year}年${calc.month}月のコース別実績平均を「参照002（先月実績値）」へ上書き反映しますか？（実績件数が0のコースは既存値を維持します）`)) return;
    store.mutate((s) => {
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
    showToast('今月実績を参照002へ反映しました');
  };
}

// ============================================================
// 6. マスタ・設定（参照001 / 参照002 / スタッフ / バックアップ）
// ============================================================
function renderMastersTab() {
  const subTabs = `
    <div class="sub-tabs">
      <button type="button" class="sub-tab ${ui.masterSubTab === 'ref001' ? 'active' : ''}" data-msub="ref001">参照001（出社時刻）</button>
      <button type="button" class="sub-tab ${ui.masterSubTab === 'ref002' ? 'active' : ''}" data-msub="ref002">参照002（先月実績平均）</button>
      <button type="button" class="sub-tab ${ui.masterSubTab === 'staff' ? 'active' : ''}" data-msub="staff">スタッフ管理（${store.state.staff.length}名）</button>
      <button type="button" class="sub-tab ${ui.masterSubTab === 'backup' ? 'active' : ''}" data-msub="backup">バックアップ・初期化</button>
    </div>
  `;

  let bodyHtml = '';

  if (ui.masterSubTab === 'ref001') {
    const pat = ui.ref001Pattern;
    const patMap = store.state.startTimes[pat] || {};
    const rows = (store.state.courseOrder || [])
      .map((c) => {
        const item = patMap[c] || { start2: '', start3: '' };
        return `<tr>
          <td class="sticky-col cell-center">${esc(c)}</td>
          <td class="cell-center"><input type="text" class="time-input" data-ref1="${esc(c)}" data-f="start2" value="${esc(formatTimeForInput(item.start2))}" /></td>
          <td class="cell-center"><input type="text" class="time-input" data-ref1="${esc(c)}" data-f="start3" value="${esc(formatTimeForInput(item.start3))}" /></td>
        </tr>`;
      })
      .join('');

    bodyHtml = `
      <div class="toolbar">
        <div class="toolbar-group">
          <strong>参照番号パターン:</strong>
          ${['1', '2', '3', '4'].map((p) => `<button type="button" class="sub-tab ${pat === p ? 'active' : ''}" data-pat="${p}">パターン ${p}</button>`).join('')}
        </div>
        <div class="toolbar-group">
          <input type="text" id="new-course-name" placeholder="新規コース名" style="width:120px;" />
          <button type="button" class="btn btn-primary btn-sm" id="btn-add-course">＋ コース追加</button>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th class="sticky-col cell-center">コース</th><th class="cell-center">2便出社</th><th class="cell-center">3便出社</th></tr></thead>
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
      <div class="card">
        <div class="card-header"><h2 class="card-title">参照002：先月コース別実績平均（予測値の基準）</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th class="sticky-col cell-center">コース</th><th class="cell-center">2便3便Ave</th><th class="cell-center">拘束Ave</th><th class="cell-center">退社Ave</th></tr></thead>
            <tbody id="ref2-tbody">${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  } else if (ui.masterSubTab === 'staff') {
    const sorted = [...store.state.staff].sort((a, b) => (a.order || 0) - (b.order || 0));
    const rows = sorted
      .map((st) => `<tr>
        <td class="cell-center mono">${st.order}</td>
        <td><input type="text" data-st-name="${esc(st.id)}" value="${esc(st.name)}" style="width:180px;" /></td>
        <td class="cell-center">
          <label><input type="checkbox" data-st-active="${esc(st.id)}" ${st.active !== false ? 'checked' : ''} /> 有効</label>
        </td>
      </tr>`)
      .join('');

    bodyHtml = `
      <div class="toolbar">
        <div class="toolbar-group">
          <input type="text" id="new-staff-name" placeholder="新規スタッフ氏名" />
          <button type="button" class="btn btn-primary btn-sm" id="btn-add-staff">＋ スタッフ追加</button>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th class="cell-center">順番</th><th>氏名</th><th class="cell-center">表示状態</th></tr></thead>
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
        s.startTimes[ui.ref001Pattern][c] = s.startTimes[ui.ref001Pattern][c] || { start2: '', start3: '' };
        s.startTimes[ui.ref001Pattern][c][f] = norm;
      });
    });
    document.getElementById('btn-add-course').onclick = () => {
      const name = document.getElementById('new-course-name').value.trim();
      if (!name) return;
      store.mutate((s) => {
        if (!s.courseOrder.includes(name)) s.courseOrder.push(name);
        for (const p of ['1', '2', '3', '4']) {
          s.startTimes[p][name] = s.startTimes[p][name] || { start2: '', start3: '' };
        }
      });
      showToast(`コース「${name}」を追加しました`);
    };
  } else if (ui.masterSubTab === 'ref002') {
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
  } else if (ui.masterSubTab === 'staff') {
    document.getElementById('staff-tbody').addEventListener('change', (e) => {
      const sidName = e.target.dataset.stName;
      const sidAct = e.target.dataset.stActive;
      store.mutate((s) => {
        const target = s.staff.find((x) => x.id === (sidName || sidAct));
        if (!target) return;
        if (sidName) target.name = e.target.value.trim();
        if (sidAct) target.active = e.target.checked;
      });
    });
    document.getElementById('btn-add-staff').onclick = () => {
      const name = document.getElementById('new-staff-name').value.trim();
      if (!name) return;
      store.mutate((s) => {
        const nextNum = s.staff.length + 1;
        s.staff.push({ id: `staff_${String(nextNum).padStart(2, '0')}_${Date.now()}`, name, order: nextNum, active: true });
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

// ============================================================
// 共通イベント & 起動シーケンス
// ============================================================
document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.onclick = () => {
    ui.tab = btn.dataset.tab;
    render();
  };
});

selectMonth.onchange = async (e) => {
  ui.ym = e.target.value;
  ui.day = 1;
  ui.expandedStaffId = null;
  await store.ensureMonthLoaded(ui.ym);
  render();
};

btnAddMonth.onclick = () => {
  const [cy, cm] = ui.ym.split('-').map(Number);
  const nextY = cm === 12 ? cy + 1 : cy;
  const nextM = cm === 12 ? 1 : cm + 1;
  const defaultYm = `${nextY}-${String(nextM).padStart(2, '0')}`;

  dialogTitle.textContent = '新しい月を追加';
  dialogBody.innerHTML = `
    <label style="display:flex;flex-direction:column;gap:6px;">
      <span>追加する年月（YYYY-MM）</span>
      <input type="month" id="input-new-ym" value="${defaultYm}" />
    </label>
  `;
  dialogFooter.innerHTML = `
    <button class="btn" value="cancel">キャンセル</button>
    <button class="btn btn-primary" id="btn-confirm-add-month" type="button">追加する</button>
  `;
  appDialog.showModal();

  document.getElementById('btn-confirm-add-month').onclick = async () => {
    const val = document.getElementById('input-new-ym').value;
    if (!/^\d{4}-\d{2}$/.test(val)) return;
    ui.ym = val;
    ui.day = 1;
    await store.ensureMonthLoaded(val);
    appDialog.close();
    showToast(`${val} を追加しました`);
    render();
  };
};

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

store.subscribe(() => render());

async function boot() {
  if (!isFirebaseConfigured()) {
    authScreen.classList.add('hidden');
    appShell.classList.remove('hidden');
    await store.init('local');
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
    render();
  });
}

boot().catch((err) => {
  console.error(err);
  mainContent.innerHTML = `<div class="card"><div class="card-body">初期化エラー: ${esc(err.message)}</div></div>`;
  appShell.classList.remove('hidden');
});
