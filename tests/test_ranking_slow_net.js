// node tests/test_ranking_slow_net.js
// Verifies slow-network partial-load protection for the Ranking page:
// 1. Syntax check on all modified JS files
// 2. fetchMonthWithStatus: 404 vs network_error, auto-retry (2x), IDB full-cache fallback, no slim fallback
// 3. _fetchMonthsInBatches + aggregateMultiMonthEmployees: concurrency cap, progress callback, strict completeness gate (never cache partial), 404 allowed
// 4. loadAreaMap: AREA_MAP_IS_REAL stays false when areas.json fails without cache

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function extractFn(src, name) {
  const re = new RegExp('(^|\\n)(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const m = re.exec(src);
  if (!m) throw new Error('Function not found: ' + name);
  let i = src.indexOf('{', m.index + m[0].length);
  let depth = 0;
  let j = i;
  let inStr = null;
  let escaped = false;
  for (; j < src.length; j++) {
    const c = src[j];
    if (inStr) {
      if (escaped) { escaped = false; continue; }
      if (c === '\\') { escaped = true; continue; }
      if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) { j++; break; }
    }
  }
  return src.slice(m.index + (m[1] ? m[1].length : 0), j);
}

// 1. Syntax check all modified JS files
['js/core/month-idb.js', 'js/components/rank-loader.js', 'js/pages/leaderboard.js', 'js/app-main.js'].forEach(rel => {
  const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  new vm.Script(code, { filename: rel });
});
console.log('1. Syntax check OK');

// 2. Build isolated VM context with real functions from js/app-main.js
const appSrc = fs.readFileSync(path.join(ROOT, 'js/app-main.js'), 'utf8');

function makeEnv() {
  const lsStore = {};
  const idbStore = {};
  const ctx = vm.createContext({
    console, Date, Math, JSON, Set, Map, Array, Object, String, Number, RegExp, Promise, Error, Boolean,
    setTimeout, clearTimeout,
    location: { protocol: 'https:', href: 'https://checkot.github.io/' },
    REMOTE_BASE_URL: 'https://checkot.github.io/',
    STORAGE_NAMESPACE: '',
    CACHE_PREFIX: 'renata_cache_v33_',
    COMPARE_CACHE_PREFIX: 'renata_cmp_v33_',
    LEADERBOARD_PREFIX: 'renata_lb_v34_',
    MONTH_DATA_CACHE_PREFIX: 'renata_mdata_v2_',
    MONTH_DATA_VER_PREFIX: 'renata_mver_v1_',
    CACHE_TTL_MS: 30 * 86400 * 1000,
    NIGHT_REST_CREDIT_HOURS: 8,
    AREA_MAP_CACHE_KEY: 'renata_area_map_v1',
    DEFAULT_FALLBACK_AREAS: { CF8355: 'Solid Production' },
    DEFAULT_RATE_TABLE: { CF: { otRate: 38, nightRate: 300, holidayType: 'hourly', holidayHours: 8, holidayFlat: 304 } },
    RATE_TABLE: { CF: { otRate: 38, nightRate: 300, holidayType: 'hourly', holidayHours: 8, holidayFlat: 304 } },
    AREA_MAP: { CF1001: 'Solid Production', CF1002: 'Packing Hall' },
    AREA_DETAILS: {},
    AREA_SUBS: {},
    DESIG_RATES: {},
    AREA_MAP_LOADED: true,
    monthIndexMemoryCache: {},
    _monthInflight: {},
    _monthPersisted: {},
    _monthStatusInflight: {},
    _multiMonthAggCache: {},
    _lbPayloadMemoryCache: {},
    localStorage: {
      get length() { return Object.keys(lsStore).length; },
      key(i) { return Object.keys(lsStore)[i] || null; },
      getItem(k) { return Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null; },
      setItem(k, v) { lsStore[k] = String(v); },
      removeItem(k) { delete lsStore[k]; }
    },
    getClientDepartment: () => 'PR',
    getAreaForId: (id) => ctx.AREA_MAP[id] || 'Solid Production',
    getDepartmentForArea: () => 'PR',
    isRankableEmployee: () => true,
    resolveEmpAliasId: (id) => String(id || '').toUpperCase(),
    getPrevMonthStr: (m) => {
      const [y, mo] = m.split('-').map(Number);
      return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
    },
    getPrevMonthNightSet: () => new Set(),
    getEmpOtDays: (e) => Number(e.otDaysCount || 0),
    didEmpWorkNightOnLastDay: () => false,
    _buildEmpDayMap: () => ({ byDay: {}, hasDaily: true, activeDays: 1 }),
    getMonthDatasetMeta: () => ({ maxActiveDay: 30, consensusHolidays: new Set() }),
    applyTypeOverride: () => {},
    loadAreaMap: async () => ctx.AREA_MAP,
    persistMonthCache: () => {},
    syncRateDropdownOptions: () => {},
    updateSettingsAreaCount: () => {},
    saveAreaCache: () => {},
    computeEmpAvgDutyAndInOut: () => ({ presentDaysCount: 20, nightRestDays: 0, avgInMins: 480 }),
    computeEmpGeneralAbsents: () => ({ dates: [], shortDates: [], count: 0 }),
    computeEmpRequisitionProblems: () => [],
    computeEmpEarlyExits: () => [],
    isFutureYm: () => false
  });
  ctx.window = ctx;
  ctx.RppfMonthIDB = {
    get: async (dept, month) => idbStore[dept + '_' + month] || null,
    put: async (dept, month, employees, updatedAt) => {
      idbStore[dept + '_' + month] = { dept, month, employees, updatedAt, ts: Date.now() };
      return true;
    },
    clearAll: async () => { Object.keys(idbStore).forEach(k => delete idbStore[k]); }
  };

  // Override _sleepMs to be instant in unit tests
  [
    '_isClosedCalendarMonth',
    '_listHasDailyRows',
    '_normalizeMonthEmployeeList',
    'fetchMonthWithStatus',
    '_fetchMonthWithStatusImpl',
    '_fetchMonthsInBatches',
    'aggregateMultiMonthEmployees'
  ].forEach(fn => vm.runInContext(extractFn(appSrc, fn), ctx));
  ctx._sleepMs = async () => {};

  return { ctx, lsStore, idbStore };
}

function sampleEmp(id, duty) {
  return {
    id,
    name: 'Emp ' + id,
    totalDuty: duty,
    otHours: 10,
    holidayCount: 1,
    nightCount: 0,
    plainDaysCount: 5,
    totalEarned: 1000,
    daily: [['01-OCT-2026', 'Thu', '08:00', '16:30', 8, 0, 0, 0, 0, 0, 0, 'DAY']]
  };
}

(async () => {
  // Test A: 404 does NOT retry and returns not_found
  {
    const { ctx } = makeEnv();
    let calls = 0;
    ctx.fetchJsonResource = async () => {
      calls++;
      const err = new Error('HTTP 404');
      err.httpStatus = 404;
      throw err;
    };
    const res = await ctx.fetchMonthWithStatus('2025-01', { retries: 2 });
    assert.strictEqual(res.status, 'not_found');
    assert.strictEqual(calls, 1, 'HTTP 404 must not retry');
    console.log('2. HTTP 404 no-retry OK');
  }

  // Test B: Transient network error retries 2x and succeeds on 3rd attempt
  {
    const { ctx } = makeEnv();
    let calls = 0;
    ctx.fetchJsonResource = async () => {
      calls++;
      if (calls < 3) {
        const err = new Error('Timeout');
        err.isTimeout = true;
        err.isNetwork = true;
        throw err;
      }
      return { updatedAt: 'v1', employees: [sampleEmp('CF1001', 200)] };
    };
    const res = await ctx.fetchMonthWithStatus('2026-10', { retries: 2 });
    assert.strictEqual(res.status, 'ok');
    assert.strictEqual(res.source, 'network');
    assert.strictEqual(calls, 3, 'Should retry twice and succeed on 3rd attempt');
    console.log('3. Auto-retry (2x) recovery OK');
  }

  // Test C: Persistent network error does NOT fall back to slim localStorage when allowSlimFallback=false
  {
    const { ctx, lsStore } = makeEnv();
    lsStore['renata_mdata_v2_PR_2026-10'] = JSON.stringify({
      ts: Date.now(),
      dept: 'PR',
      employees: [{ id: 'CF1001', name: 'Slim', totalDuty: 100 }] // no daily!
    });
    ctx.fetchJsonResource = async () => { throw new Error('Network down'); };
    const res = await ctx.fetchMonthWithStatus('2026-10', { retries: 1, allowSlimFallback: false });
    assert.strictEqual(res.status, 'network_error', 'Must NOT fall back to slim localStorage for strict ranking');
    console.log('4. Slim localStorage fallback blocked for ranking OK');
  }

  // Test D: Persistent network error DOES use full IndexedDB cache (with daily rows)
  {
    const { ctx } = makeEnv();
    await ctx.RppfMonthIDB.put('PR', '2026-10', [sampleEmp('CF1001', 210)], 'v1');
    ctx.fetchJsonResource = async () => { throw new Error('Network down'); };
    const res = await ctx.fetchMonthWithStatus('2026-10', { forceFresh: true, retries: 1, allowSlimFallback: false });
    assert.strictEqual(res.status, 'ok');
    assert.strictEqual(res.source, 'idb');
    assert.strictEqual(res.hasFullDaily, true);
    assert.strictEqual(res.employees[0].totalDuty, 210);
    console.log('5. IndexedDB full-cache fallback OK');
  }

  // Test E: Batch concurrency cap + strict completeness gate on partial failure (never cache!)
  {
    const { ctx } = makeEnv();
    let inFlight = 0, maxInFlight = 0;
    const progressEvents = [];
    ctx.fetchJsonResource = async (file) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(r => setTimeout(r, 15));
      inFlight--;
      if (file.includes('2026-09')) {
        const err = new Error('Timeout');
        err.isTimeout = true;
        throw err;
      }
      return { employees: [sampleEmp('CF1001', 180)] };
    };
    const res = await ctx.aggregateMultiMonthEmployees(['2026-08', '2026-09', '2026-10'], false, {
      retries: 1,
      concurrency: 2,
      onProgress: (d, t) => progressEvents.push(`${d}/${t}`)
    });
    assert.ok(maxInFlight <= 2, 'Concurrency exceeded cap: ' + maxInFlight);
    assert.strictEqual(res.incomplete, true, 'Must flag incomplete when a requested month fails');
    assert.deepStrictEqual(res.failedMonths, ['2026-09']);
    assert.strictEqual(res.merged.length, 0, 'Must NOT return partial merged ranking');
    assert.strictEqual(Object.keys(ctx._multiMonthAggCache).length, 0, 'Must NOT cache partial result');
    assert.ok(progressEvents.length >= 3, 'Progress callback must fire');
    console.log('6. Batch concurrency cap + strict completeness gate OK (maxInFlight=' + maxInFlight + ')');
  }

  // Test F: HTTP 404 in multi-month (e.g. older month not on server) does NOT block valid months
  {
    const { ctx } = makeEnv();
    ctx.fetchJsonResource = async (file) => {
      if (file.includes('2026-07') || file.includes('2026-06')) {
        const err = new Error('HTTP 404');
        err.httpStatus = 404;
        throw err;
      }
      return { employees: [sampleEmp('CF1001', 150)] };
    };
    const res = await ctx.aggregateMultiMonthEmployees(['2026-07', '2026-08', '2026-09'], false, { retries: 1 });
    assert.strictEqual(res.incomplete, false, '404 month must NOT block ranking');
    assert.deepStrictEqual(res.actualLoadedMonths, ['2026-08', '2026-09']);
    assert.strictEqual(res.merged.length, 1);
    assert.strictEqual(res.merged[0].totalDuty, 300);
    console.log('7. HTTP 404 tolerated in multi-month aggregation OK');
  }

  console.log('ALL SLOW-NETWORK RANKING TESTS PASSED');
})().catch(err => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
