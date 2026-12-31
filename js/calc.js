/**
 * 労働時間・シフト実績 計算エンジン
 * スプレッドシート「シフト202612」の数式ロジックを純粋関数として完全再現
 * 内部単位はすべて「秒（整数）」または null で扱い、浮動小数点誤差を排除する。
 */

/**
 * 時刻・時間文字列 ("H:MM", "HH:MM:SS", "8:51" など) を秒（整数）に変換。
 * 空文字や不正値は null を返す。
 */
export function parseTimeToSec(str) {
  if (str === null || str === undefined) return null;
  const s = String(str).trim();
  if (!s) return null;
  const negative = s.startsWith('-');
  const clean = negative ? s.slice(1) : s;
  const parts = clean.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  const sec = parts.length === 3 ? Number(parts[2]) : 0;
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(sec)) return null;
  const total = Math.round(h * 3600 + m * 60 + sec);
  return negative ? -total : total;
}

/**
 * 秒（整数）を "H:MM" 形式にフォーマット（入力フォームや一覧表示用）
 */
export function formatSecHM(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '';
  const neg = sec < 0;
  const abs = Math.round(Math.abs(sec));
  const totalMin = Math.round(abs / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${neg ? '-' : ''}${h}:${String(m).padStart(2, '0')}`;
}

/**
 * 秒（整数）を "H:MM:SS" 形式にフォーマット（入力システムコピー・精確表示用）
 */
export function formatSecHMS(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '';
  const neg = sec < 0;
  const abs = Math.round(Math.abs(sec));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  return `${neg ? '-' : ''}${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * 時刻入力 ("8:51", "851", "08:51:00") を標準の "H:MM" に正規化
 */
export function normalizeTimeInput(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (!s) return '';
  // 数字3〜4桁のショートカット入力対応 (例: "851" -> "8:51", "1646" -> "16:46")
  if (/^\d{3,4}$/.test(s)) {
    const h = Number(s.slice(0, -2));
    const m = Number(s.slice(-2));
    if (m >= 0 && m < 60 && h >= 0 && h < 48) {
      return `${h}:${String(m).padStart(2, '0')}`;
    }
  }
  const sec = parseTimeToSec(s);
  if (sec === null) return s;
  return formatSecHM(sec);
}

/**
 * 指定年月の日数を返す
 */
export function getDaysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

/**
 * 曜日文字を返す（日, 月, 火, 水, 木, 金, 土）
 */
export function getWeekdayJa(year, month, day) {
  const names = ['日', '月', '火', '水', '木', '金', '土'];
  return names[new Date(year, month - 1, day).getDay()];
}

/**
 * コースの出社時刻から便区分を自動判定
 * @returns {'2+3便'|'2便のみ'|'3便のみ'|'未設定'}
 */
export function getCourseRouteType(start2, start3) {
  const s2 = typeof start2 === 'number' ? start2 : parseTimeToSec(start2);
  const s3 = typeof start3 === 'number' ? start3 : parseTimeToSec(start3);
  if (s2 !== null && s3 !== null) return '2+3便';
  if (s2 !== null) return '2便のみ';
  if (s3 !== null) return '3便のみ';
  return '未設定';
}

/**
 * 1人×1日分の詳細計算（スプレッドシート「実績入力」の1日ブロックに完全準拠）
 *
 * @param {object} params
 * @param {string} params.course コース記号
 * @param {string} params.pattern 参照番号 ("1"|"2"|"3"|"4")
 * @param {object} params.record 入力レコード（空オブジェクト可）
 * @param {object} params.startTimes 参照001マップ { "1": { "A": { start2, start3 } } }
 * @param {object} params.prevMonthAvg 参照002マップ { "A": { work23, bind, finish } }
 */
export function calcDayRow({ course, pattern, record = {}, startTimes = {}, prevMonthAvg = {} }) {
  const patMap = startTimes[String(pattern || '1')] || {};
  const trimmedCourse = (course || '').trim();
  const exactCourseStart = trimmedCourse ? patMap[trimmedCourse] || null : null;

  let start2 = exactCourseStart ? parseTimeToSec(exactCourseStart.start2) : null;
  let start3 = exactCourseStart ? parseTimeToSec(exactCourseStart.start3) : null;
  let courseKind = exactCourseStart ? 'registered' : 'none'; // registered | combo | custom | none
  let comboLeft = '';
  let comboRight = '';

  // 1) "/" 区切りの変則組み合わせ（例: A/E = Aの2便 + Eの3便、BH1/M = BH1の2便 + Mの3便）を自動解決
  if (!exactCourseStart && trimmedCourse.includes('/')) {
    const [c2, c3] = trimmedCourse.split('/').map((s) => s.trim());
    const s2 = c2 && patMap[c2] ? parseTimeToSec(patMap[c2].start2) : null;
    const s3 = c3 && patMap[c3] ? parseTimeToSec(patMap[c3].start3) : null;
    if (s2 !== null || s3 !== null) {
      start2 = s2;
      start3 = s3;
      courseKind = 'combo';
      comboLeft = c2;
      comboRight = c3;
    }
  }

  // 2) マスタ未登録の特殊コース（例: 臨時 等）
  if (trimmedCourse && courseKind === 'none') {
    courseKind = 'custom';
  }

  // 手入力の出社時刻（特殊コース用・または上書き）
  const customStart2 = parseTimeToSec(record.customStart2);
  const customStart3 = parseTimeToSec(record.customStart3);
  const hasCustomStart = customStart2 !== null || customStart3 !== null;
  if (customStart2 !== null) start2 = customStart2;
  if (customStart3 !== null) start3 = customStart3;

  // 未登録特殊コースで手入力出社を使う場合は +10分/+20分 の自動加算を行わない
  const skipAutoAdd = courseKind === 'custom' && hasCustomStart;

  const preStart = parseTimeToSec(record.preStart);
  const preEnd = parseTimeToSec(record.preEnd);
  const end2 = parseTimeToSec(record.end2);
  const end3 = parseTimeToSec(record.end3);
  const post3Start = parseTimeToSec(record.post3Start);
  const post3End = parseTimeToSec(record.post3End);
  const post2Start = parseTimeToSec(record.post2Start);
  const post2End = parseTimeToSec(record.post2End);
  const wash2 = parseTimeToSec(record.wash2);
  const wash3 = parseTimeToSec(record.wash3);
  const early2 = parseTimeToSec(record.early2) || 0;
  const early3 = parseTimeToSec(record.early3) || 0;

  // 2出社実際 / 3出社実際: =IF(I3="","",T3-Q3)
  const actualStart2 = end2 !== null && start2 !== null ? start2 - early2 : null;
  const actualStart3 = end3 !== null && start3 !== null ? start3 - early3 : null;

  // 2退社実際 / 3退社実際: 通常 +00:10 / +00:20（未登録特殊コースの手入力時は加算なし）
  const actualEnd2 = end2 !== null ? end2 + (skipAutoAdd ? 0 : 600) : null;
  const actualEnd3 = end3 !== null ? end3 + (skipAutoAdd ? 0 : 1200) : null;

  // 2便 / 3便 実働
  const dur2 = end2 !== null && actualStart2 !== null ? actualEnd2 - actualStart2 : null;
  const dur3 = end3 !== null && actualStart3 !== null ? actualEnd3 - actualStart3 : null;

  // 2便+3便
  let dur23 = null;
  if (dur2 !== null || dur3 !== null) {
    dur23 = (dur2 || 0) + (dur3 || 0);
  }

  // 2,3単純拘束
  let simpleBind = null;
  if (dur23 !== null) {
    if (dur2 === null && dur3 !== null) {
      simpleBind = actualEnd3 - actualStart3;
    } else if (dur2 !== null && actualEnd3 === null) {
      simpleBind = actualEnd2 - actualStart2;
    } else if (actualStart2 !== null && actualEnd3 !== null) {
      simpleBind = actualEnd3 - actualStart2;
    }
  }

  // 配送外（2便前, 2便後, 3便後）
  const preDur = preStart !== null && preEnd !== null ? preEnd - preStart : null;
  const post2Dur = post2Start !== null && post2End !== null ? post2End - post2Start : null;
  const post3Dur = post3Start !== null && post3End !== null ? post3End - post3Start : null;

  // 入力セル G:P に1つでも値があるか
  const hasAnyGP = [
    preStart, preEnd, end2, end3,
    post3Start, post3End, post2Start, post2End,
    wash2, wash3,
  ].some((v) => v !== null);

  // 配外洗車除
  const extraNoWash = hasAnyGP ? (preDur || 0) + (post2Dur || 0) + (post3Dur || 0) : null;

  // 洗車
  const washTotal = wash2 !== null || wash3 !== null ? (wash2 || 0) + (wash3 || 0) : null;

  // 配送外計
  const extraTotal = hasAnyGP ? (extraNoWash || 0) + (washTotal || 0) : null;

  // 実働時間
  const workTime = hasAnyGP ? (dur23 || 0) + (extraTotal || 0) : null;

  // Start: =IF(AND(T3="",U3="",AI3=""),"", MIN(G3, K3, M3, T3, U3, V3, W3))
  let startTime = null;
  if (start2 !== null || start3 !== null || extraTotal !== null) {
    const startCandidates = [
      preStart, post3Start, post2Start, start2, start3, actualStart2, actualStart3,
    ].filter((v) => v !== null);
    if (startCandidates.length > 0) {
      startTime = Math.min(...startCandidates);
    }
  }

  // 2後洗車込 / 3後洗車込
  const end2WithWash = wash2 !== null && actualEnd2 !== null ? actualEnd2 + wash2 : null;
  const end3WithWash = wash3 !== null && actualEnd3 !== null ? actualEnd3 + wash3 : null;

  // Finish: =IF(COUNT(H3,L3,N3,X3,Y3,AL3,AM3)=0, "", MAX(...))
  const finishCandidates = [
    preEnd, post3End, post2End, actualEnd2, actualEnd3, end2WithWash, end3WithWash,
  ].filter((v) => v !== null);
  const finishTime = finishCandidates.length > 0 ? Math.max(...finishCandidates) : null;

  // 実質拘束: =IF(AN3="","",AN3-AK3)
  const bindTime = finishTime !== null && startTime !== null ? finishTime - startTime : null;

  // 予測値（実働時間が空のとき、参照002 から取得）
  const refAvg = course && prevMonthAvg[course] ? prevMonthAvg[course] : null;
  const refWork23Sec = refAvg ? parseTimeToSec(refAvg.work23) : null;
  const refBindSec = refAvg ? parseTimeToSec(refAvg.bind) : null;
  const refFinishSec = refAvg ? parseTimeToSec(refAvg.finish) : null;

  let predWork = null;
  let predBind = null;
  let predFinish = null;
  if (workTime === null && refAvg) {
    predWork = refWork23Sec;
    predBind = refBindSec;
    predFinish = refFinishSec;
  }

  // 先月コース平均（参照002）との差異（マイナス＝早い、プラス＝遅い）
  const workDiff = dur23 !== null && refWork23Sec !== null ? dur23 - refWork23Sec : null;
  const finishDiff = actualEnd3 !== null && refFinishSec !== null ? actualEnd3 - refFinishSec : null;

  return {
    course: trimmedCourse,
    courseKind,
    comboLeft,
    comboRight,
    hasCustomStart,
    skipAutoAdd,
    routeType: getCourseRouteType(start2, start3),
    overtimeRule: (record.overtimeRule || '').trim(),
    start2,
    start3,
    actualStart2,
    actualStart3,
    actualEnd2,
    actualEnd3,
    dur2,
    dur3,
    dur23,
    simpleBind,
    preDur,
    post2Dur,
    post3Dur,
    extraNoWash,
    wash2,
    wash3,
    washTotal,
    extraTotal,
    workTime,
    startTime,
    end2WithWash,
    end3WithWash,
    finishTime,
    bindTime,
    predWork,
    predBind,
    predFinish,
    workDiff,
    finishDiff,
    exclude: Boolean(record.exclude),
  };
}

/**
 * 1ヶ月分（全スタッフ×全日）を計算し、日別詳細・前日からインターバル・スタッフ別集計・コース別集計を返す
 */
export function calcMonth({
  year,
  month,
  staffList,
  dayPatterns = {},
  prevMonthFinish = {},
  shifts = {},
  records = {},
  startTimes = {},
  prevMonthAvg = {},
  courseOrder = [],
}) {
  const daysInMonth = getDaysInMonth(year, month);
  const matrix = {}; // staffId -> { [day]: calcRow + intervalSec }
  const staffTotals = {}; // staffId -> { ... }
  const overtimeMap = new Map(); // label -> { label, count, totalSec, byStaff: { [staffId]: { count, totalSec } } }
  const washGrandTotal = { totalSec: 0, wash2Sec: 0, wash3Sec: 0, count: 0 };

  for (const st of staffList) {
    matrix[st.id] = {};
    const stShifts = shifts[st.id] || {};
    const stRecs = records[st.id] || {};

    let workSum = 0;
    let workCount = 0;
    let bindSum = 0;
    let bindCount = 0;
    let extraNoWashSum = 0;
    let washSum = 0;
    let wash2Sum = 0;
    let wash3Sum = 0;
    let washCount = 0;
    let under9Count = 0;
    let workDiffSum = 0;
    let workDiffCount = 0;
    let finishDiffSum = 0;
    let finishDiffCount = 0;

    for (let d = 1; d <= daysInMonth; d++) {
      const dKey = String(d);
      const course = stShifts[dKey] || '';
      const pat = dayPatterns[dKey] || '1';
      const rec = stRecs[dKey] || {};
      const row = calcDayRow({ course, pattern: pat, record: rec, startTimes, prevMonthAvg });

      // 前日から（勤務間インターバル）計算
      let intervalSec = null;
      if (d === 1) {
        const pmf = parseTimeToSec(prevMonthFinish[st.id]);
        if (pmf !== null && row.startTime !== null) {
          intervalSec = (86400 - pmf) + row.startTime;
        }
      } else {
        const prev = matrix[st.id][String(d - 1)];
        const prevHasStart = prev && (prev.start2 !== null || prev.start3 !== null);
        const curHasStart = row.start2 !== null || row.start3 !== null;
        if (prevHasStart && curHasStart && row.startTime !== null) {
          // スプレッドシート IFS:
          // 1) prev.predFinish != "" && row.predFinish != "" -> (24:00 - prev.predFinish) + row.startTime
          // 2) prev.workTime != "" && row.predFinish != "" -> (24:00 - prev.finishTime) + row.startTime
          // 3) prev.workTime != "" && row.workTime != "" -> (24:00 - prev.finishTime) + row.startTime
          if (prev.predFinish !== null && row.predFinish !== null) {
            intervalSec = (86400 - prev.predFinish) + row.startTime;
          } else if (prev.workTime !== null && prev.finishTime !== null && (row.predFinish !== null || row.workTime !== null)) {
            intervalSec = (86400 - prev.finishTime) + row.startTime;
          }
        }
      }

      row.intervalSec = intervalSec;
      row.isUnder9h = intervalSec !== null && intervalSec < 9 * 3600;
      if (row.isUnder9h) under9Count++;

      matrix[st.id][dKey] = row;

      // スタッフ月間集計（実績優先、なければ予測）
      const effWork = row.workTime !== null ? row.workTime : row.predWork;
      const effBind = row.bindTime !== null ? row.bindTime : row.predBind;
      if (effWork !== null) {
        workSum += effWork;
        workCount++;
      }
      if (effBind !== null) {
        bindSum += effBind;
        bindCount++;
      }
      if (row.extraNoWash !== null) extraNoWashSum += row.extraNoWash;
      if (row.washTotal !== null && row.washTotal > 0) {
        washSum += row.washTotal;
        washCount++;
        washGrandTotal.totalSec += row.washTotal;
        washGrandTotal.count++;
      }
      if (row.wash2 !== null && row.wash2 > 0) {
        wash2Sum += row.wash2;
        washGrandTotal.wash2Sec += row.wash2;
      }
      if (row.wash3 !== null && row.wash3 > 0) {
        wash3Sum += row.wash3;
        washGrandTotal.wash3Sec += row.wash3;
      }

      if (row.workDiff !== null) {
        workDiffSum += row.workDiff;
        workDiffCount++;
      }
      if (row.finishDiff !== null) {
        finishDiffSum += row.finishDiff;
        finishDiffCount++;
      }

      // 時間外摘要集計（通常は配外洗車除を対象。未登録特殊コースの手入力実績はコース名で配送時間も合算）
      const customCourseSec = row.skipAutoAdd && row.dur23 !== null ? row.dur23 : 0;
      const otSec = (row.extraNoWash !== null && row.extraNoWash > 0 ? row.extraNoWash : 0) + customCourseSec;
      const otLabel = row.overtimeRule || (row.skipAutoAdd && row.course ? row.course : '');
      if (otSec > 0 || otLabel) {
        const label = otLabel || '（摘要未入力）';
        let entry = overtimeMap.get(label);
        if (!entry) {
          entry = { label, count: 0, totalSec: 0, byStaff: {} };
          overtimeMap.set(label, entry);
        }
        entry.count++;
        entry.totalSec += otSec;
        if (!entry.byStaff[st.id]) entry.byStaff[st.id] = { count: 0, totalSec: 0 };
        entry.byStaff[st.id].count++;
        entry.byStaff[st.id].totalSec += otSec;
      }
    }

    staffTotals[st.id] = {
      workSum,
      bindSum,
      workAvg: workCount > 0 ? Math.round(workSum / workCount) : null,
      bindAvg: bindCount > 0 ? Math.round(bindSum / bindCount) : null,
      extraNoWashSum,
      washSum,
      wash2Sum,
      wash3Sum,
      washCount,
      under9Count,
      workCount,
      workDiffSum,
      workDiffCount,
      workDiffAvg: workDiffCount > 0 ? Math.round(workDiffSum / workDiffCount) : null,
      finishDiffSum,
      finishDiffCount,
      finishDiffAvg: finishDiffCount > 0 ? Math.round(finishDiffSum / finishDiffCount) : null,
    };
  }

  // コース別実績平均（今月の実績値：実績入力 71行目〜 相当、除外フラグを除外）
  // 単独コース（2便のみ / 3便のみ）が "/" 組み合わせ（例: BH1/M）で使われた場合も、
  // 当該便（2便のみは左側 dur2、3便のみは右側 dur3）として集計に含める。
  const courses = courseOrder.length > 0 ? courseOrder : Object.keys(prevMonthAvg);
  const getCourseTypeInMaster = (courseName) => {
    for (const p of ['1', '2', '3', '4']) {
      const def = startTimes?.[p]?.[courseName];
      if (def && (def.start2 || def.start3)) {
        return getCourseRouteType(def.start2, def.start3);
      }
    }
    return '未設定';
  };

  const courseStats = {};
  for (const c of courses) {
    const dur23List = [];
    const simpleBindList = [];
    const actualEnd3List = [];
    const cType = getCourseTypeInMaster(c);

    for (let d = 1; d <= daysInMonth; d++) {
      const dKey = String(d);
      for (const st of staffList) {
        const row = matrix[st.id][dKey];
        if (!row || row.exclude || row.skipAutoAdd) continue;

        if (row.course === c && row.dur23 !== null) {
          dur23List.push(row.dur23);
          if (row.simpleBind !== null) simpleBindList.push(row.simpleBind);
          const fin = row.actualEnd3 !== null ? row.actualEnd3 : row.actualEnd2;
          if (fin !== null) actualEnd3List.push(fin);
        } else if (cType === '2便のみ' && row.courseKind === 'combo' && row.comboLeft === c && row.dur2 !== null) {
          dur23List.push(row.dur2);
          simpleBindList.push(row.dur2);
          if (row.actualEnd2 !== null) actualEnd3List.push(row.actualEnd2);
        } else if (cType === '3便のみ' && row.courseKind === 'combo' && row.comboRight === c && row.dur3 !== null) {
          dur23List.push(row.dur3);
          simpleBindList.push(row.dur3);
          if (row.actualEnd3 !== null) actualEnd3List.push(row.actualEnd3);
        }
      }
    }

    const avg = (arr) => (arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null);
    courseStats[c] = {
      count: dur23List.length,
      work23Avg: avg(dur23List),
      bindAvg: avg(simpleBindList),
      finishAvg: avg(actualEnd3List),
    };
  }

  const overtimeSummary = Array.from(overtimeMap.values()).sort((a, b) => b.totalSec - a.totalSec || b.count - a.count);

  return {
    year,
    month,
    daysInMonth,
    matrix,
    staffTotals,
    courseStats,
    washGrandTotal,
    overtimeSummary,
  };
}

/**
 * 「コースごと」シートの9時間後＆対応可能コース判定
 * @param {number|null} finishAvgSec 退社平均（秒）
 * @param {Array<{course: string, startTime: string}>} eligibleCoursesRef 基準出社時間一覧（早い順）
 */
export function calcNextDayEligibility(finishAvgSec, eligibleCoursesRef) {
  if (finishAvgSec === null || finishAvgSec === undefined) {
    return { after9hSec: null, isSameDay: false, label: '' };
  }
  // 15:00より前に退社（例：2便のみコース）の場合は9時間後が当日のため翌日はすべてOK
  if (finishAvgSec < 15 * 3600) {
    return { after9hSec: finishAvgSec + 9 * 3600, isSameDay: true, label: 'すべてOK' };
  }
  // ="9:00:00"-("24:00:00"-E4) = E4 - 15:00:00
  const after9hSec = finishAvgSec - 15 * 3600;
  const parsed = eligibleCoursesRef
    .map((item) => ({ course: item.course, sec: parseTimeToSec(item.startTime) }))
    .filter((item) => item.sec !== null)
    .sort((a, b) => a.sec - b.sec);

  if (parsed.length === 0) return { after9hSec, isSameDay: false, label: '該当なし' };
  if (after9hSec <= parsed[0].sec) {
    return { after9hSec, isSameDay: false, label: 'すべてOK' };
  }
  const match = parsed.find((item) => item.sec >= after9hSec);
  if (match) {
    return { after9hSec, isSameDay: false, label: `${match.course}コース以降` };
  }
  return { after9hSec, isSameDay: false, label: '該当なし' };
}
