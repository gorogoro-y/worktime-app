/**
 * アプリ状態管理ストア
 * - Firebase 設定済み＆ログイン時: Firestore に自動保存（デバウンス）
 * - 未設定時: localStorage に自動保存（ローカル試用モード）
 * - 初回起動時は data/seed-2026-12.json を初期データとして読み込む
 */
import { isFirebaseConfigured, loadCloudDocument, saveCloudDocument } from './firebase.js';

const LOCAL_KEY = 'worktime_app_state_v1';

export class AppStore {
  constructor() {
    this.state = null;
    this.mode = isFirebaseConfigured() ? 'firebase' : 'local';
    this.listeners = new Set();
    this.saveTimer = null;
    this.saveStatus = 'idle'; // idle | saving | saved | error
    this.lastError = null;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(reason = 'data') {
    for (const fn of this.listeners) fn(this, reason);
  }

  createEmptyState() {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const dayPatterns = {};
    for (let d = 1; d <= 31; d++) dayPatterns[String(d)] = '1';
    return {
      version: 1,
      staff: [],
      courseOrder: [],
      courseSettings: {},
      startTimes: { '1': {}, '2': {}, '3': {}, '4': {} },
      prevMonthAvg: {},
      ref002Label: '',
      eligibleCoursesRef: [],
      intervalHistory: {},
      monthList: [ym],
      months: {
        [ym]: {
          year: now.getFullYear(),
          month: now.getMonth() + 1,
          dayPatterns,
          prevMonthFinish: {},
          shifts: {},
          records: {},
        },
      },
    };
  }

  async loadSeedData() {
    try {
      const res = await fetch('./data/seed-2026-12.json');
      if (!res.ok) return this.createEmptyState();
      return await res.json();
    } catch {
      return this.createEmptyState();
    }
  }

  async init(mode) {
    this.mode = mode;
    if (mode === 'firebase') {
      const [masters, reports, month12] = await Promise.all([
        loadCloudDocument('app', 'masters'),
        loadCloudDocument('app', 'reports'),
        loadCloudDocument('months', '2026-12'),
      ]);
      if (masters) {
        this.state = {
          version: 1,
          staff: masters.staff || [],
          courseOrder: masters.courseOrder || [],
          courseSettings: masters.courseSettings || {},
          startTimes: masters.startTimes || { '1': {}, '2': {}, '3': {}, '4': {} },
          prevMonthAvg: masters.prevMonthAvg || {},
          ref002Label: masters.ref002Label || '',
          eligibleCoursesRef: masters.eligibleCoursesRef || [],
          intervalHistory: reports?.intervalHistory || {},
          months: month12 ? { '2026-12': month12 } : {},
          monthList: masters.monthList || ['2026-12'],
        };
      } else {
        // 初回クラウド起動時はシードデータを投入
        const seed = await this.loadSeedData();
        seed.monthList = Object.keys(seed.months);
        this.state = seed;
        await this.flushSave(Object.keys(seed.months));
      }
    } else {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (raw) {
        this.state = JSON.parse(raw);
      } else {
        const seed = await this.loadSeedData();
        seed.monthList = Object.keys(seed.months);
        this.state = seed;
        localStorage.setItem(LOCAL_KEY, JSON.stringify(this.state));
      }
    }
    this.saveStatus = 'saved';
    this.emit();
  }

  async ensureMonthLoaded(ym) {
    if (!this.state.months[ym]) {
      if (this.mode === 'firebase') {
        const cloudMonth = await loadCloudDocument('months', ym);
        if (cloudMonth) {
          this.state.months[ym] = cloudMonth;
          this.emit();
          return;
        }
      }
      const [y, m] = ym.split('-').map(Number);
      const dayPatterns = {};
      for (let d = 1; d <= 31; d++) dayPatterns[String(d)] = '1';
      this.state.months[ym] = {
        year: y,
        month: m,
        dayPatterns,
        prevMonthFinish: {},
        shifts: {},
        records: {},
      };
    }
  }

  mutate(updater, changedMonthKey = null) {
    updater(this.state);
    if (changedMonthKey) {
      if (!this.state.monthList) this.state.monthList = [];
      if (!this.state.monthList.includes(changedMonthKey)) {
        this.state.monthList.push(changedMonthKey);
        this.state.monthList.sort();
      }
    }
    this.saveStatus = 'saving';
    this.emit();
    this.scheduleSave(changedMonthKey);
  }

  scheduleSave(changedMonthKey) {
    if (!this._pendingMonths) this._pendingMonths = new Set();
    if (changedMonthKey) this._pendingMonths.add(changedMonthKey);

    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(async () => {
      const monthsToSave = Array.from(this._pendingMonths);
      this._pendingMonths.clear();
      await this.flushSave(monthsToSave);
    }, 450);
  }

  async flushSave(monthKeys = []) {
    try {
      if (this.mode === 'firebase') {
        const tasks = [
          saveCloudDocument('app', 'masters', {
            staff: this.state.staff,
            courseOrder: this.state.courseOrder,
            courseSettings: this.state.courseSettings || {},
            startTimes: this.state.startTimes,
            prevMonthAvg: this.state.prevMonthAvg,
            ref002Label: this.state.ref002Label || '',
            eligibleCoursesRef: this.state.eligibleCoursesRef,
            monthList: this.state.monthList || Object.keys(this.state.months),
          }),
          saveCloudDocument('app', 'reports', {
            intervalHistory: this.state.intervalHistory || {},
          }),
        ];
        const targets = monthKeys.length > 0 ? monthKeys : Object.keys(this.state.months);
        for (const ym of targets) {
          if (this.state.months[ym]) {
            tasks.push(saveCloudDocument('months', ym, this.state.months[ym]));
          }
        }
        await Promise.all(tasks);
      } else {
        localStorage.setItem(LOCAL_KEY, JSON.stringify(this.state));
      }
      this.saveStatus = 'saved';
      this.lastError = null;
    } catch (err) {
      console.error('Save failed:', err);
      this.saveStatus = 'error';
      this.lastError = err.message || '保存エラー';
    }
    this.emit('status');
  }

  async resetToSeed() {
    const seed = await this.loadSeedData();
    seed.monthList = Object.keys(seed.months);
    this.state = seed;
    await this.flushSave(Object.keys(seed.months));
    this.emit();
  }

  exportBackupJson() {
    return JSON.stringify(this.state, null, 2);
  }

  async importBackupJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    if (!parsed.staff || !parsed.months) {
      throw new Error('バックアップJSONの形式が正しくありません');
    }
    this.state = parsed;
    if (!this.state.monthList) this.state.monthList = Object.keys(this.state.months);
    await this.flushSave(Object.keys(this.state.months));
    this.emit();
  }
}
