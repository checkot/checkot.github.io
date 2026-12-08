/* ==========================================================================
   LEADERBOARD.JS - Ranking Engine, Hub View & Section Filters Controller
   ========================================================================== */

function initLbTabs() {
const tabs = document.querySelectorAll('.lb-tab');
if (!tabs.length) return;
tabs.forEach(tab => {
tab.addEventListener('click', () => {
const target = tab.getAttribute('data-lb-tab');
if (!target) return;
activateLbCriteriaTab(target);
});
});
}

function syncLbMonthSelectors() {
const ySel = document.getElementById('yearSelect');
const mSel = document.getElementById('monthSelect');
const lbYSel = document.getElementById('lbYearSelect');
const lbMSel = document.getElementById('lbMonthSelect');
if (ySel && lbYSel) { if (lbYSel.options.length !== ySel.options.length) lbYSel.innerHTML = ySel.innerHTML; lbYSel.value = ySel.value; }
if (mSel && lbMSel) lbMSel.value = mSel.value;
clampLbMonthToCalendar();
}

function onLbMonthYearChange() {
const lbYSel = document.getElementById('lbYearSelect');
const lbMSel = document.getElementById('lbMonthSelect');
const ySel = document.getElementById('yearSelect');
const mSel = document.getElementById('monthSelect');
if (lbYSel && ySel) ySel.value = lbYSel.value;
if (lbMSel && mSel) mSel.value = lbMSel.value;
clampLbMonthToCalendar();
initLeaderboardPage();
}

function searchEmployeeFromLbBar() {
const inp = document.getElementById('lbQuickSearchInput');
const raw = (inp ? inp.value : '').trim().toUpperCase().replace(/\s+/g, '');
if (!raw) { showToast('Enter employee ID number (e.g. CF8355)', 'warn'); if (inp) inp.focus(); return; }
viewEmployeeFromLeaderboard(raw);
}

function computeEmpAvgDutyAndInOut(e) {
const daily = Array.isArray(e.daily) ? e.daily : [];
let inMinsSum = 0, inCnt = 0, outMinsSum = 0, outCnt = 0, activeDays = 0;
let nightOutSum = 0, nightOutCnt = 0, dayOutSum = 0, dayOutCnt = 0;
daily.forEach(r => {
if (!r) return;
const dHrs = (Number(r[4])||0) + (Number(r[5])||0) + (Number(r[6])||0) + (Number(r[7])||0) + (Number(r[8])||0) + (Number(r[9])||0);
const inStr = String(r[2] || '').trim();
const outStr = String(r[3] || '').trim();
if (dHrs > 0 || inStr || outStr) activeDays++;
const mIn = inStr.match(/^(\d{1,2}):(\d{2})/);
if (mIn) { inMinsSum += (+mIn[1]) * 60 + (+mIn[2]); inCnt++; }
const mOut = outStr.match(/^(\d{1,2}):(\d{2})/);
if (mOut) {
  // Shift-aware Out: a night shift (or an Out earlier than In in the morning) ends on the NEXT calendar day,
  // so it is placed on a continuous timeline (+24h). 05:00 after a night = 29:00, i.e. later than 19:00.
  const inM = mIn ? (+mIn[1]) * 60 + (+mIn[2]) : null;
  let om = (+mOut[1]) * 60 + (+mOut[2]);
  const isNightRow = !!r[10] || (inM != null && om <= inM && om < 720);
  if (isNightRow && inM != null && om <= inM) om += 1440;
  else if (isNightRow && inM == null) om += 1440;
  if (inM != null && om <= inM) return; // bad punch (Out before In, not a night) - skip from average
  outMinsSum += om; outCnt++;
  if (isNightRow) { nightOutSum += om; nightOutCnt++; } else { dayOutSum += om; dayOutCnt++; }
}
});
const presentDaysCount = (daily.length > 0 && activeDays > 0)
  ? activeDays
  : Math.max(1, Number(e.regularDaysCount || 0) + Number(e.holidayCount || 0), Math.round((Number(e.totalDuty || 0)) / 12));
const totalDutyNum = Number(e.totalDuty || 0);
const avgDutyPerDay = Number((totalDutyNum / presentDaysCount).toFixed(2));
const nightRestDays = getNightRestDays(e);
const nightRestCredit = Number((nightRestDays * NIGHT_REST_CREDIT_HOURS).toFixed(2));
const adjustedDuty = Number((totalDutyNum + nightRestCredit).toFixed(2));
const adjustedAvgDuty = Number((adjustedDuty / Math.max(1, presentDaysCount + nightRestDays)).toFixed(2));
const fmtM = (mins) => {
if (mins == null) return '—';
const norm = ((Math.round(mins) % 1440) + 1440) % 1440;
const hh = String(Math.floor(norm / 60)).padStart(2, '0');
const mm = String(norm % 60).padStart(2, '0');
return `${hh}:${mm}`;
};
const avgInMins = inCnt > 0 ? (inMinsSum / inCnt) : 480; // default 08:00 when daily log not embedded
const avgOutMins = outCnt > 0 ? (outMinsSum / outCnt) : Math.min(1380, Math.round(480 + avgDutyPerDay * 60));
const fmtOut = (mins) => (mins == null) ? '—' : (fmtM(mins) + (mins >= 1440 ? ' (+1)' : ''));
const avgDayOutMins = dayOutCnt ? dayOutSum / dayOutCnt : null;
const avgNightOutMins = nightOutCnt ? nightOutSum / nightOutCnt : null;
// Ranking score: average presence span (Out - In) on a continuous timeline. Night shifts are not penalised.
const avgSpanMins = Math.max(0, avgOutMins - avgInMins);
return {
presentDaysCount,
avgDutyPerDay,
nightRestDays,
nightRestCredit,
adjustedDuty,
adjustedAvgDuty,
avgInMins,
avgOutMins,
avgSpanMins,
avgDayOutMins,
avgNightOutMins,
nightOutCount: nightOutCnt,
dayOutCount: dayOutCnt,
avgInTimeStr: fmtM(avgInMins),
avgOutTimeStr: fmtOut(avgOutMins),
avgOutDetailStr: (nightOutCnt && dayOutCnt)
  ? `Day ${fmtM(avgDayOutMins)} ×${dayOutCnt} · Night ${fmtM(avgNightOutMins)} (+1) ×${nightOutCnt}`
  : (nightOutCnt ? `Night ${fmtM(avgNightOutMins)} (+1) ×${nightOutCnt}` : '')
};
}

let _lbScanSeq = 0;
let _lbLastError = null;
const _lbPayloadMemoryCache = {};
if (typeof window !== 'undefined') {
  window._lbPayloadMemoryCache = _lbPayloadMemoryCache;
  window._lbLastError = _lbLastError;
}

let _iccCustomDateRange = { start: '', end: '' };
if (typeof window !== 'undefined') window._iccCustomDateRange = _iccCustomDateRange;

function _getTodayIsoLocal() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

function _ensureIccCustomDateBar() {
  let bar = document.getElementById('iccCustomDateBar');
  if (bar) return bar;
  const strip = document.getElementById('iccPeriodStrip');
  if (!strip || !strip.parentNode) return null;
  bar = document.createElement('div');
  bar.id = 'iccCustomDateBar';
  bar.className = 'icc-custom-date-bar';
  bar.style.display = 'none';
  const todayIso = _getTodayIsoLocal();
  const defStart = `${todayIso.slice(0, 7)}-01`;
  bar.innerHTML = `
    <label class="icc-date-field"><span>From</span><input type="date" id="iccDateFrom" value="${_iccCustomDateRange.start || defStart}" max="${todayIso}"></label>
    <label class="icc-date-field"><span>To</span><input type="date" id="iccDateTo" value="${_iccCustomDateRange.end || todayIso}" max="${todayIso}"></label>
    <button type="button" class="icc-date-apply-btn" onclick="applyIccCustomDateRange()">Apply</button>
    <button type="button" class="icc-date-close-btn" onclick="closeIccCustomDateBar()" aria-label="Close">✕</button>
  `;
  strip.parentNode.insertBefore(bar, strip.nextSibling);
  return bar;
}

function toggleIccCustomDateBar() {
  const bar = _ensureIccCustomDateBar();
  if (!bar) return;
  const opening = bar.style.display === 'none';
  bar.style.display = opening ? 'flex' : 'none';
  if (opening) {
    const todayIso = _getTodayIsoLocal();
    const fInp = document.getElementById('iccDateFrom');
    const tInp = document.getElementById('iccDateTo');
    if (fInp) { fInp.max = todayIso; if (!fInp.value) fInp.value = _iccCustomDateRange.start || `${todayIso.slice(0, 7)}-01`; }
    if (tInp) { tInp.max = todayIso; if (!tInp.value) tInp.value = _iccCustomDateRange.end || todayIso; }
  }
}

function closeIccCustomDateBar() {
  const bar = document.getElementById('iccCustomDateBar');
  if (bar) bar.style.display = 'none';
}

async function applyIccCustomDateRange() {
  const fInp = document.getElementById('iccDateFrom');
  const tInp = document.getElementById('iccDateTo');
  const startIso = (fInp?.value || '').trim();
  const endIso = (tInp?.value || '').trim();
  const todayIso = _getTodayIsoLocal();
  if (!startIso || !endIso) {
    if (typeof showToast === 'function') showToast('Please select both From and To dates', 'warn');
    return;
  }
  if (startIso > endIso) {
    if (typeof showToast === 'function') showToast('From date cannot be after To date', 'warn');
    return;
  }
  if (endIso > todayIso) {
    if (typeof showToast === 'function') showToast('Cannot select a future date', 'warn');
    return;
  }
  _iccCustomDateRange = { start: startIso, end: endIso };
  if (typeof window !== 'undefined') window._iccCustomDateRange = _iccCustomDateRange;
  currentLbTimeMode = 'custom';
  closeIccCustomDateBar();
  renderIccPeriodStrip();
  await startLeaderboardScan(false, `${startIso}..${endIso}`, 'custom');
}

if (typeof window !== 'undefined') {
  window.toggleIccCustomDateBar = toggleIccCustomDateBar;
  window.closeIccCustomDateBar = closeIccCustomDateBar;
  window.applyIccCustomDateRange = applyIccCustomDateRange;
}

function _getLbEffectiveMonth(mode, rawMonth) {
if (mode === 'custom') {
  if (rawMonth && String(rawMonth).includes('..')) return rawMonth;
  if (_iccCustomDateRange.start && _iccCustomDateRange.end) return `${_iccCustomDateRange.start}..${_iccCustomDateRange.end}`;
}
const m = rawMonth || getCurrentMonth();
if (mode && mode !== 'monthly' && mode !== 'custom' && typeof getLatestAnchorMonthForYear === 'function') {
  return getLatestAnchorMonthForYear(m);
}
return m;
}

async function initLeaderboardPage() {
if (currentLbTimeMode === '1y' || currentLbTimeMode === 'alltime') currentLbTimeMode = 'monthly';
syncLbMonthSelectors(); updateModeUI();
const dept = (typeof getClientDepartment === 'function') ? getClientDepartment() : 'PR';
const effMonth = _getLbEffectiveMonth(currentLbTimeMode, getCurrentMonth());
const subLbl = document.getElementById('lbSubtitle');
if (subLbl) {
subLbl.innerText = currentLbTimeMode === 'monthly' ? effMonth
: currentLbTimeMode === '3m' ? `Last 3 Months (upto ${effMonth})`
: currentLbTimeMode === '6m' ? `Last 6 Months (upto ${effMonth})`
: currentLbTimeMode === 'ytd' ? `This Year So Far (Jan – ${(typeof getYearToDateMonths === 'function' ? getYearToDateMonths(effMonth).slice(-1)[0] : effMonth)})`
: effMonth;
}
if (currentLeaderboardResult && (currentLeaderboardResult.dept || 'PR') === dept && currentLeaderboardResult.month === effMonth && (currentLeaderboardResult.timeMode || 'monthly') === currentLbTimeMode) {
if (iccDrillOpen) {
  renderIccDrillList();
} else {
  updateRankHubCards(currentLeaderboardResult.filtered ? (currentLeaderboardResult.filtered._rawFiltered || currentLeaderboardResult.filtered.sortedByDuty) : currentLeaderboardResult.allEmployees);
}
return;
}
await startLeaderboardScan(false);
}

async function startLeaderboardScan(forceRescan = false, targetMonthOverride = null, targetModeOverride = null) {
const mySeq = ++_lbScanSeq;
const targetMode = targetModeOverride || currentLbTimeMode || 'monthly';
const targetMonth = _getLbEffectiveMonth(targetMode, targetMonthOverride || getCurrentMonth());
const dept = (typeof getClientDepartment === 'function') ? getClientDepartment() : 'PR';
const memKey = `${dept}|${targetMode}|${targetMonth}`;

// Fast path: instant hit from in-memory payload cache (no loader flash, <10ms)
if (!forceRescan && _lbPayloadMemoryCache[memKey]) {
  isScanning = false;
  const cachedPayload = _lbPayloadMemoryCache[memKey];
  currentLeaderboardResult = cachedPayload;
  renderLeaderboardResult(cachedPayload);
  return;
}

const _rl = window.RankLoader;
if (_rl) _rl.show({ label: (document.getElementById('lbSubtitle') || {}).textContent });
try {
await _startLeaderboardScanCore(forceRescan, targetMonth, targetMode, mySeq, memKey);
} finally {
if (mySeq === _lbScanSeq) {
  isScanning = false;
  if (_rl) _rl.hide();
}
}
}

async function _startLeaderboardScanCore(forceRescan = false, targetMonth, targetMode, mySeq, memKey) {
const month = targetMonth || _getLbEffectiveMonth(targetMode || currentLbTimeMode, getCurrentMonth());
const timeMode = targetMode || currentLbTimeMode || 'monthly';
isScanning = true;
_lbLastError = null;
if (typeof window !== 'undefined') window._lbLastError = null;
document.getElementById('lbInitialCard').style.display = "none";
document.getElementById('lbScanCard').style.display = (typeof iccDrillOpen !== 'undefined' && iccDrillOpen) ? "none" : "block";
const counter = document.getElementById('lbScanCounter');
const fill = document.getElementById('lbScanFill');
const hint = document.getElementById('lbScanHint');
const _setProgress = (pct, text) => {
  if (mySeq !== _lbScanSeq) return;
  if (fill && pct != null) fill.style.width = `${Math.max(5, Math.min(100, pct))}%`;
  if (counter && text) counter.innerText = text;
  if (hint && text) hint.innerText = text;
  if (window.RankLoader && typeof window.RankLoader.setProgress === 'function' && text) {
    window.RankLoader.setProgress(text);
  }
};
_setProgress(15, "Verifying directory & data...");
try {
await loadAreaMap();
if (mySeq !== _lbScanSeq) return;
const hasRealAreaMap = (typeof AREA_MAP_IS_REAL !== 'undefined' ? AREA_MAP_IS_REAL : (typeof AREA_MAP !== 'undefined' && Object.keys(AREA_MAP).length > 1));
if (!hasRealAreaMap) {
  const err = new Error('Slow or unstable network: could not load employee directory (areas.json). Please retry.');
  err.lbErrorType = 'network';
  throw err;
}
const subLbl = document.getElementById('lbSubtitle');
if (subLbl) {
subLbl.innerText = timeMode === 'monthly' ? month
: timeMode === '3m' ? `Last 3 Months (upto ${month})`
: timeMode === '6m' ? `Last 6 Months (upto ${month})`
: timeMode === 'ytd' ? `This Year So Far (Jan – ${(typeof getYearToDateMonths === 'function' ? getYearToDateMonths(month).slice(-1)[0] : month)})`
: month;
}
const onBatchProgress = (done, total) => {
  const pct = total > 0 ? Math.round(20 + (done / total) * 75) : 50;
  _setProgress(pct, `Loading months (${done}/${total})...`);
};
if (timeMode === 'custom') {
const parts = String(month || '').split('..');
const startIso = parts[0] || _iccCustomDateRange.start;
const endIso = parts[1] || _iccCustomDateRange.end;
if (startIso && endIso && typeof aggregateCustomDateRangeEmployees === 'function') {
  if (subLbl && typeof formatShortDateRangeLabel === 'function') {
    subLbl.innerText = `Custom: ${formatShortDateRangeLabel(startIso, endIso)}`;
  }
  const aggRes = await aggregateCustomDateRangeEmployees(startIso, endIso, forceRescan, { retries: 2, concurrency: 2, onProgress: onBatchProgress });
  if (mySeq !== _lbScanSeq) return;
  if (aggRes && aggRes.incomplete && Array.isArray(aggRes.failedMonths) && aggRes.failedMonths.length > 0) {
    const err = new Error(`Slow or unstable network: failed to load ${aggRes.failedMonths.length} month(s) (${aggRes.failedMonths.join(', ')}) after retries. Partial ranking hidden for accuracy.`);
    err.lbErrorType = 'network';
    err.failedMonths = aggRes.failedMonths;
    throw err;
  }
  if (aggRes && aggRes.merged && aggRes.merged.length > 0) {
    const lbPayload = buildLeaderboardPayloadFromList(month, aggRes.merged);
    lbPayload.timeMode = 'custom';
    lbPayload.customRange = { start: startIso, end: endIso };
    lbPayload.loadedMonths = aggRes.actualLoadedMonths || aggRes.months || [];
    if (memKey) _lbPayloadMemoryCache[memKey] = lbPayload;
    currentLeaderboardResult = lbPayload;
    _setProgress(100, "Ranking ready");
    renderLeaderboardResult(lbPayload);
    document.getElementById('lbScanCard').style.display = "none";
    return;
  }
  const err = new Error('No data found for the selected date range.');
  err.lbErrorType = 'not_found';
  throw err;
}
}
if (timeMode !== 'monthly') {
const monthsToLoad = timeMode === '3m' ? getPreviousMonthStrings(month, 3)
: timeMode === '6m' ? getPreviousMonthStrings(month, 6)
: getYearToDateMonths(month);
const aggRes = await aggregateMultiMonthEmployees(monthsToLoad, forceRescan, { retries: 2, concurrency: 2, onProgress: onBatchProgress });
if (mySeq !== _lbScanSeq) return;
if (aggRes && aggRes.incomplete && Array.isArray(aggRes.failedMonths) && aggRes.failedMonths.length > 0) {
  const err = new Error(`Slow or unstable network: failed to load ${aggRes.failedMonths.length} of ${monthsToLoad.length} months (${aggRes.failedMonths.join(', ')}) after retries. Partial ranking hidden for accuracy.`);
  err.lbErrorType = 'network';
  err.failedMonths = aggRes.failedMonths;
  throw err;
}
if (aggRes && aggRes.merged && aggRes.merged.length > 0) {
const lbPayload = buildLeaderboardPayloadFromList(month, aggRes.merged);
lbPayload.timeMode = timeMode;
lbPayload.loadedMonths = (aggRes.actualLoadedMonths && aggRes.actualLoadedMonths.length) ? aggRes.actualLoadedMonths : monthsToLoad;
if (memKey) _lbPayloadMemoryCache[memKey] = lbPayload;
currentLeaderboardResult = lbPayload;
_setProgress(100, "Ranking ready");
renderLeaderboardResult(lbPayload);
document.getElementById('lbScanCard').style.display = "none";
return;
}
const err = new Error('No ranking data found for this period.');
err.lbErrorType = 'not_found';
throw err;
}
// Monthly mode: fetch primary month FIRST so prevM never competes for slow-network bandwidth
_setProgress(35, `Loading ${month}...`);
const mainRes = (typeof fetchMonthWithStatus === 'function')
  ? await fetchMonthWithStatus(month, { forceFresh: forceRescan, persist: true, retries: 2, allowSlimFallback: false })
  : { status: 'ok', employees: await fetchMonthPreIndexedData(month, forceRescan) };
if (mySeq !== _lbScanSeq) return;
if (mainRes && mainRes.status === 'network_error') {
  const err = new Error(`Slow or unstable network: could not load ${month} data after retries. Please check your connection and retry.`);
  err.lbErrorType = 'network';
  err.failedMonths = [month];
  throw err;
}
const fastList = mainRes && mainRes.employees;
if (fastList && fastList.length > 0) {
const prevM = getPrevMonthStr(month);
if (prevM) {
  _setProgress(75, `Checking previous month night shifts...`);
  if (typeof fetchMonthWithStatus === 'function') {
    await fetchMonthWithStatus(prevM, { forceFresh: false, persist: false, retries: 0, timeoutMs: 8000, allowSlimFallback: false }).catch(() => null);
  } else {
    await fetchMonthPreIndexedData(prevM, false, false).catch(() => null);
  }
  if (mySeq !== _lbScanSeq) return;
}
const lbPayload = buildLeaderboardPayloadFromList(month, fastList);
lbPayload.timeMode = 'monthly';
lbPayload.dataSource = mainRes.source || 'network';
if (memKey) _lbPayloadMemoryCache[memKey] = lbPayload;
setLeaderboardCache(month, lbPayload);
currentLeaderboardResult = lbPayload;
_setProgress(100, "Ranking ready");
renderLeaderboardResult(lbPayload);
document.getElementById('lbScanCard').style.display = "none";
return;
}
const notFoundErr = new Error(`${month} data was not found on the server.`);
notFoundErr.lbErrorType = 'not_found';
throw notFoundErr;
} catch (e) {
console.warn(e);
const errType = (e && e.lbErrorType) || 'not_found';
const errMsg = (e && e.message) ? e.message : 'Failed to load ranking data.';
_lbLastError = { type: errType, message: errMsg, failedMonths: (e && e.failedMonths) || [] };
if (typeof window !== 'undefined') window._lbLastError = _lbLastError;
if (hint) hint.innerText = errMsg;
['hubValPunch', 'hubValReq', 'hubValNightIssue', 'hubValHolidayReq'].forEach(id => {
  const el = document.getElementById(id);
  if (el) el.textContent = '—';
});
// Drop the previous month's result right away. Otherwise the caller's renderIccDrillList() (which runs
// as soon as this function returns) paints the OLD month's data under the newly selected month's label.
currentLeaderboardResult = null;
isScanning = false;
setTimeout(() => {
if (mySeq !== _lbScanSeq) return;
document.getElementById('lbScanCard').style.display = "none";
if (!iccDrillOpen) {
  const initCard = document.getElementById('lbInitialCard');
  if (initCard) {
    const emptyEl = initCard.querySelector('.empty-msg');
    const btnEl = initCard.querySelector('button');
    const hintEl = initCard.querySelector('.scan-hint');
    if (errType === 'network') {
      if (emptyEl) emptyEl.textContent = errMsg;
      if (btnEl) btnEl.textContent = '↻ Retry Loading Ranking';
      if (hintEl) hintEl.textContent = 'Partial data is hidden to prevent inaccurate rankings.';
    } else {
      if (emptyEl) emptyEl.textContent = errMsg;
      if (btnEl) btnEl.textContent = '↻ Try Again';
      if (hintEl) hintEl.textContent = 'Select another month above or tap Try Again.';
    }
    initCard.style.display = "block";
  }
} else { currentLeaderboardResult = null; renderIccDrillList(); }
}, 300);
}
}

function buildRankItemHTML(e, index, type, isMine, maxVal) {
let valueStr = "", metaStr = "", rawMetric = 0;
const pCount = getPunchProblemCount(e);
const punchTag = pCount > 0 ? ` • Punch: ${bn(pCount)}` : '';
const isMulti = currentLbTimeMode !== 'monthly' && (e.monthsCount || 1) >= 1 && e.avgOt !== undefined;
const commonMeta = isMulti
? `Duty ${e.totalDuty}h • OT ${e.otHours}h • Avg OT ${e.avgOt}h/m`
: `Duty: ${e.totalDuty}h | OT: ${e.otHours}h | Hol: ${e.holidayCount} | Night: ${e.nightCount}${punchTag}`;
const nRest = Number(e.nightRestDays || 0);
const nCred = Number(e.nightRestCredit != null ? e.nightRestCredit : nRest * NIGHT_REST_CREDIT_HOURS);
let creditLineHtml = '';
if (type === 'duty') {
valueStr = `${e.totalDuty} hrs`; metaStr = commonMeta; rawMetric = Number(e.adjustedDuty ?? e.totalDuty) || 0;
if (nRest > 0) creditLineHtml = `<div class="rank-meta" style="font-size:10px;opacity:0.85;">+${nCred}h night-rest credit (${nRest}d)</div>`;
}
else if (type === 'ot') { valueStr = `${e.otHours} hrs`; metaStr = commonMeta; rawMetric = Number(e.otHours) || 0; }
else if (type === 'earned') { valueStr = `৳ ${Number(e.totalEarned || 0).toFixed(0)}`; metaStr = commonMeta; rawMetric = Number(e.totalEarned) || 0; }
else if (type === 'punch') { valueStr = `${bn(pCount)} days missing`; metaStr = `Duty: ${e.totalDuty}h | OT: ${e.otHours}h` + (isNoRateCat(e.category) ? '' : ` | ৳${Math.round(e.totalEarned || 0)}`); rawMetric = pCount; }
const desig = getDesignation(e);
const desigClass = desig === 'Contractual' ? 'rank-desig cf' : 'rank-desig';
const areaBadge = e.area ? `<span class="rank-area">${esc(e.area)}</span>` : '';
const displayRank = e._rank != null ? e._rank : (index + 1);
const rowClass = type === 'punch' ? 'punch-issue-row' : (displayRank <= 3 ? 'rank-' + displayRank : '');
const pct = (maxVal && maxVal > 0 && type !== 'punch') ? Math.max(10, Math.min(100, Math.round((rawMetric / maxVal) * 100))) : 0;
const progHtml = pct > 0 ? `<div class="rank-progress-wrap"><div class="rank-progress-bar" style="width:${pct}%"></div></div>` : '';
return `<div class="rank-item ${rowClass} ${isMine ? 'mine' : ''}" onclick="viewEmployeeFromLeaderboard('${esc(e.id)}')">
<div class="rank-number">${bn(displayRank)}</div>
<div class="rank-info">
<div class="rank-name">${esc(e.name || '—')}${isMine ? ' (you)' : ''}</div>
<div class="rank-id-line"><span class="rank-id">${esc(e.id)}</span>${desig ? `<span class="${desigClass}">${desig}</span>` : ''}${areaBadge}</div>
${progHtml}
</div>
<div><div class="rank-value">${valueStr}</div>${creditLineHtml}<div class="rank-meta">${metaStr}</div></div>
</div>`;
}

function renderLeaderboardResult(result) {
try {
currentLeaderboardResult = result;
const allEmpsGlobal = (result.allEmployees || []).filter(e => isRankableEmployee(e));
result.allEmployees = allEmpsGlobal;
if (typeof attachLazyCriterionGetters === 'function' && !result._lazySortCache) {
  attachLazyCriterionGetters(result, () => result.allEmployees || [], result.month, { filterNoRateEarned: false });
}
const areaFilter = document.getElementById('areaFilter');
if (areaFilter) {
  const currentArea = areaFilter.value;
  const preferredArea = getAppMode() === 'incharge' ? getInchargeDefaultArea() : (getMyId() ? getAreaForId(getMyId(), true) : 'all');
  populateAreaDropdown();
  const hasCurrentArea = currentArea && currentArea !== '' && [...areaFilter.options].some(o => o.value === currentArea);
  const hasPrefArea = [...areaFilter.options].some(o => o.value === preferredArea);
  areaFilter.value = hasCurrentArea ? currentArea : (hasPrefArea ? preferredArea : 'all');
  document.querySelectorAll('.icc-area-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-icc-area') === areaFilter.value);
  });
}
if (!result._enriched) {
  enrichLbEmployees(allEmpsGlobal);
  result._enriched = true;
}
const hasGenderData = allEmpsGlobal.some(e => e.gender);
if (typeof refreshTypeFilterOptions === 'function') refreshTypeFilterOptions(allEmpsGlobal);
['genderFilter', 'typeFilter', 'customCatFilter'].forEach(id => {
  const el = document.getElementById(id);
  if (el && ![...el.options].some(o => o.value === el.value)) el.value = 'all';
});
if (typeof syncIccGenderBtn === 'function') syncIccGenderBtn(hasGenderData);
refreshSubFilter();
applyAreaFilter();
updateModeUI();
} catch (e) { console.error("renderLeaderboardResult error:", e); }
}

function updateRankHubCards(filteredList) {
const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
const inc = getAppMode() === 'incharge' || isAdminLoggedIn();
['inchargeHubUpcomingDivider', 'hubBtnAvgDuty', 'hubBtnAvgInOut', 'iccCritTabAvgDuty', 'iccCritTabAvgInOut'].forEach(id => {
const el = document.getElementById(id);
if (el) el.style.display = inc ? '' : 'none';
});
if (iccDrillOpen) { renderIccDrillList(); return; }
// Keep Rank Hub cards clean by default (do not display #1 employee name on the hub)
setTxt('hubSubDuty', 'Highest Duty Hours');
setTxt('hubSubOt', 'Highest Overtime Hours');
setTxt('hubSubEarned', 'Highest OT Allowance');
setTxt('hubSubPlain', 'Most 4:30 pm Regular Days');
setTxt('hubSubLessDuty', 'Lowest Total Duty Hours');
setTxt('hubSubLessOt', 'Lowest Overtime Hours');
setTxt('hubSubPunch', 'Missing In/Out');
const pCount = (filteredList || []).filter(e => (typeof getPunchProblemCount === 'function' ? getPunchProblemCount(e) : 0) > 0).length;
setTxt('hubValPunch', pCount > 0 ? `${pCount} pers` : 'None');
const rCount = (filteredList || []).filter(e => (typeof getOtRequisitionCount === 'function' ? getOtRequisitionCount(e) : 0) > 0).length;
setTxt('hubValReq', rCount > 0 ? `${rCount} pers` : 'None');
setTxt('hubSubReq', rCount > 0 ? 'Worked, 0 OT' : 'All OK');
const nCount = (filteredList || []).filter(e => (typeof getNightIssueCount === 'function' ? getNightIssueCount(e) : 0) > 0).length;
setTxt('hubValNightIssue', nCount > 0 ? `${nCount} pers` : 'None');
setTxt('hubSubNightIssue', nCount > 0 ? 'DN / night punch, Night not YES' : 'All OK');
const hCount = (filteredList || []).filter(e => (typeof getHolidayReqCount === 'function' ? getHolidayReqCount(e) : 0) > 0).length;
setTxt('hubValHolidayReq', hCount > 0 ? `${hCount} pers` : 'None');
setTxt('hubSubHolidayReq', hCount > 0 ? 'Worked on holiday / off day, not booked' : 'All OK');
const absCount = (filteredList || []).filter(e => (typeof getGeneralAbsentCount === 'function' ? getGeneralAbsentCount(e) : 0) > 0).length;
setTxt('hubValAbsent', absCount > 0 ? `${absCount} pers` : 'None');
setTxt('hubSubAbsent', absCount > 0 ? '≥1 absent day' : 'No absents');
setTxt('hubSubAvgDuty', 'Daily Average Duty Hours');
setTxt('hubSubAvgInOut', 'Average In-Time (Punch In)');
const eeCount = (filteredList || []).filter(e => (typeof getEarlyExitCount === 'function' ? getEarlyExitCount(e) : 0) > 0).length;
setTxt('hubValEarlyExit', eeCount > 0 ? `${eeCount} pers` : 'None');
setTxt('hubSubEarlyExit', eeCount > 0 ? 'Left before shift end' : 'No early exits');
}

function getLbFilterState() {
return {
area: document.getElementById('areaFilter')?.value || 'all',
sub: document.getElementById('subFilter')?.value || 'all',
gender: document.getElementById('genderFilter')?.value || 'all',
type: document.getElementById('typeFilter')?.value || 'all',
customCat: document.getElementById('customCatFilter')?.value || 'all'
};
}

function enrichLbEmployees(list) {
(list || []).forEach(e => {
if (!e) return;
const m = getEmpMeta(e.id);
e.gender = m.gender; e.empType = m.type; e.sub = m.sub; e.customCats = m.cats || [];
e.area = getAreaForId(e.id, true);
});
refreshCustomCatFilterOptions();
return list;
}

function renderIccAreaSegBar(activeAreaOverride) {
const segBar = document.getElementById('iccAreaSegBar');
if (!segBar || typeof getSectionsForDept !== 'function') return;
const dept = (typeof getClientDepartment === 'function') ? getClientDepartment() : 'PR';
const curArea = activeAreaOverride != null ? activeAreaOverride : (document.getElementById('areaFilter')?.value || 'all');
const have = {};
if (typeof AREA_MAP !== 'undefined' && AREA_MAP) {
  Object.keys(AREA_MAP).forEach(id => { const a = AREA_MAP[id]; if (a) have[a] = (have[a] || 0) + 1; });
}
const mapReady = Object.keys(have).length > 1;
const secs = getSectionsForDept(dept).filter(sec => (typeof isAreaVisibleToViewer !== 'function' || isAreaVisibleToViewer(sec.area, dept)) && (!mapReady || have[sec.area]));
const shortMap = {
  'Packing Hall': 'Packing',
  'Solid Production': 'Solid',
  'Softgel Production': 'SG',
  'Overall': 'Exec',
  'Documentation': 'Doc',
  'Executives': 'Exec'
};
const btns = [{ area: 'all', label: 'All', idAttr: '' }];
secs.forEach(sec => {
  const lbl = shortMap[sec.area] || sec.short || sec.label || sec.area;
  btns.push({ area: sec.area, label: lbl, idAttr: sec.exec ? ' id="iccAreaExecBtn"' : '' });
});
const sig = dept + '|' + btns.map(b => b.area + ':' + b.label).join(',');
if (segBar.dataset.renderedSig === sig && segBar.children.length === btns.length) {
  segBar.querySelectorAll('.icc-area-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-icc-area') === curArea);
  });
  return;
}
segBar.dataset.renderedSig = sig;
segBar.innerHTML = btns.map(b =>
  `<button type="button" class="icc-area-btn${b.area === curArea ? ' active' : ''}"${b.idAttr} data-icc-area="${esc(b.area)}" onclick="selectIccArea('${String(b.area).replace(/'/g, "\\'")}')">${esc(b.label)}</button>`
).join('');
segBar.style.gridTemplateColumns = `repeat(${btns.length}, minmax(0, 1fr))`;
segBar.classList.toggle('has-exec', btns.length >= 5);
}
if (typeof window !== 'undefined') window.renderIccAreaSegBar = renderIccAreaSegBar;

const _ICC_GENDER_SVGS = {
  all: '<svg viewBox="0 0 28 20" width="22" height="16" fill="currentColor" aria-hidden="true"><circle cx="8" cy="4.2" r="2.3"/><path d="M5 7.4h6c.8 0 1.4.6 1.4 1.4v4.1c0 .5-.4.9-.9.9h-.5v4.3c0 .5-.4.9-.9.9h-4.2c-.5 0-.9-.4-.9-.9v-4.3h-.5c-.5 0-.9-.4-.9-.9V8.8c0-.8.6-1.4 1.4-1.4z"/><circle cx="20" cy="4.2" r="2.3"/><path d="M17.3 7.4h5.4c.7 0 1.3.5 1.5 1.1l1.2 4.3c.2.6-.3 1.2-.9 1.2h-1.4v4.1c0 .5-.4.9-.9.9h-4.4c-.5 0-.9-.4-.9-.9V14h-1.4c-.6 0-1.1-.6-.9-1.2l1.2-4.3c.2-.6.8-1.1 1.5-1.1z"/></svg>',
  M: '<svg viewBox="0 0 18 20" width="15" height="16" fill="currentColor" aria-hidden="true"><circle cx="9" cy="4.2" r="2.5"/><path d="M5.6 7.5h6.8c.9 0 1.6.7 1.6 1.6v4.1c0 .6-.4 1-1 1h-.6v4c0 .5-.4.9-.9.9h-5c-.5 0-.9-.4-.9-.9v-4H5c-.6 0-1-.4-1-1V9.1c0-.9.7-1.6 1.6-1.6z"/></svg>',
  F: '<svg viewBox="0 0 18 20" width="15" height="16" fill="currentColor" aria-hidden="true"><circle cx="9" cy="4.2" r="2.5"/><path d="M6.2 7.5h5.6c.7 0 1.4.5 1.6 1.2l1.3 4.4c.2.6-.3 1.3-1 1.3h-1.5v3.8c0 .5-.4.9-.9.9H6.7c-.5 0-.9-.4-.9-.9v-3.8H4.3c-.7 0-1.2-.7-1-1.3l1.3-4.4c.2-.7.9-1.2 1.6-1.2z"/></svg>'
};

function syncIccGenderBtn(hasGenderData) {
  const btn = document.getElementById('genderCycleBtn');
  const gSel = document.getElementById('genderFilter');
  if (!btn) return;
  if (typeof hasGenderData === 'boolean') {
    btn.style.display = hasGenderData ? '' : 'none';
  }
  const val = (gSel && gSel.value) ? gSel.value : 'all';
  const norm = (val === 'M' || val === 'F') ? val : 'all';
  btn.setAttribute('data-gender', norm);
  btn.innerHTML = _ICC_GENDER_SVGS[norm] || _ICC_GENDER_SVGS.all;
  const labelMap = { all: 'Gender: Male & Female (tap for Male)', M: 'Gender: Male only (tap for Female)', F: 'Gender: Female only (tap for All)' };
  btn.setAttribute('aria-label', labelMap[norm]);
  btn.title = labelMap[norm];
}

function cycleIccGenderFilter() {
  const gSel = document.getElementById('genderFilter');
  if (!gSel) return;
  const order = ['all', 'M', 'F'];
  const cur = order.includes(gSel.value) ? gSel.value : 'all';
  const next = order[(order.indexOf(cur) + 1) % order.length];
  gSel.value = next;
  syncIccGenderBtn();
  applyAreaFilter();
}

if (typeof window !== 'undefined') {
  window.syncIccGenderBtn = syncIccGenderBtn;
  window.cycleIccGenderFilter = cycleIccGenderFilter;
}


function applyAreaFilter() {
if (!currentLeaderboardResult) return;
const st = getLbFilterState();
const area = st.area;
if (getAppMode() === 'incharge') { try { localStorage.setItem(INCHARGE_AREA_KEY, area); } catch (e) {} }
if (!currentLeaderboardResult._enriched) {
  enrichLbEmployees(currentLeaderboardResult.allEmployees || []);
  currentLeaderboardResult._enriched = true;
}
const allEmps = (currentLeaderboardResult.allEmployees || []).filter(e => isRankableEmployee(e) && isAreaVisibleToViewer(e.area || getAreaForId(e.id, true)));
const filtered = allEmps.filter(e =>
!isExecHiddenFor(e) &&
(area === 'all' || e.area === area) &&
(st.sub === 'all' || e.sub === st.sub) &&
(st.gender === 'all' || e.gender === st.gender) &&
(st.type === 'all' || e.empType === st.type || (st.type === 'JO' && (/^(JUNIOR\s+OFFICER|OFFICER\s+[AB]\b)/i.test(String(e.grade || '').trim())))) &&
(!st.customCat || st.customCat === 'all' || (Array.isArray(e.customCats) && e.customCats.includes(st.customCat))));
const curMonth = (currentLeaderboardResult && currentLeaderboardResult.month) || (typeof getCurrentMonth === 'function' ? getCurrentMonth() : '');
const filteredObj = { _rawFiltered: filtered, area };
if (typeof attachLazyCriterionGetters === 'function') {
  attachLazyCriterionGetters(filteredObj, () => filtered, curMonth, { filterNoRateEarned: true });
} else {
  ensureEmpAvgStats(filtered, curMonth);
  filteredObj.sortedByDuty = [...filtered].sort((a,b) => ((b.adjustedDuty ?? b.totalDuty) - (a.adjustedDuty ?? a.totalDuty)) || (b.totalDuty - a.totalDuty));
}
currentLeaderboardResult.filtered = filteredObj;
if (iccDrillOpen) {
  renderIccDrillList();
} else {
  updateRankHubCards(filtered);
}
updateAreaFilterCount(); updateAreaHint();
}

function openLbFullList(type) {
const modal = document.getElementById('lbFullListModal');
const titleEl = document.getElementById('lbFullListTitle');
const subEl = document.getElementById('lbFullListSubtitle');
const body = document.getElementById('lbFullListBody');
const searchInp = document.getElementById('lbModalSearchInput');
if (searchInp) searchInp.value = '';
currentLbListType = type || 'duty';
updateLbModalNavUI(currentLbListType);
if (!currentLeaderboardResult) {
body.innerHTML = '<div class="lb-modal-empty">No data available for this month. Use Prev/Next Month above to switch months.</div>';
titleEl.textContent = 'Full list'; subEl.textContent = '—';
modal.classList.add('open');
document.body.style.overflow = 'hidden'; document.body.style.position = 'fixed'; document.body.style.width = '100%';
return;
}
const useFiltered = Boolean(currentLeaderboardResult.filtered);
let sorted;
if (useFiltered) {
sorted = type === 'duty' ? currentLeaderboardResult.filtered.sortedByDuty
: type === 'ot' ? currentLeaderboardResult.filtered.sortedByOT
: type === 'punch' ? currentLeaderboardResult.filtered.sortedByPunch
: currentLeaderboardResult.filtered.sortedByEarned;
} else {
sorted = type === 'duty' ? currentLeaderboardResult.sortedByDuty
: type === 'ot' ? currentLeaderboardResult.sortedByOT
: type === 'punch' ? (currentLeaderboardResult.sortedByPunch || (currentLeaderboardResult.allEmployees || []).filter(e => getPunchProblemCount(e) > 0))
: currentLeaderboardResult.sortedByEarned;
}
const typeLabels = {
duty: { title: 'Duty Hours — Full Ranking', sub: 'Highest Duty Hours' },
ot: { title: 'OT Hours — Full Ranking', sub: 'Highest OT Hours' },
earned: { title: 'Total Earning — Full Ranking', sub: 'Highest Earnings' },
punch: { title: 'Punch Problems — Full List', sub: 'Missing In/Out Punches' }
};
const meta = typeLabels[type] || { title: 'Full list', sub: '—' };
titleEl.textContent = meta.title;
const areaLabel = describeLbFilter();
subEl.textContent = `${meta.sub} • ${areaLabel} • Total ${(sorted || []).length} employees`;
currentLbModalList = (sorted || []).map((e, i) => ({ ...e, _rank: i + 1 }));
renderLbModalItems(currentLbModalList);
modal.classList.add('open');
document.body.style.overflow = 'hidden'; document.body.style.position = 'fixed'; document.body.style.width = '100%';
setTimeout(() => { const myRow = body.querySelector('.rank-item.mine'); if (myRow) myRow.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 300);
}

function closeLbFullList() {
const modal = document.getElementById('lbFullListModal');
modal.classList.remove('open');
document.body.style.overflow = ''; document.body.style.position = ''; document.body.style.width = '';
currentLbListType = null;
}

/* Context-aware Ranking Details Modal is owned by js/components/rank-details.js */
function openEmployeeProfileFromLeaderboard(empId) {
  const cleanId = String(empId || '').trim().toUpperCase();
  if (!cleanId) return;
  if (typeof closeIccContextModal === 'function') closeIccContextModal();
  if (document.getElementById('lbFullListModal')?.classList.contains('open') && typeof closeLbFullList === 'function') closeLbFullList();
  window._profileRouteParams = { id: cleanId };
  if (typeof switchPage === 'function') {
    switchPage('profile');
  } else if (typeof viewAnotherEmployeeProfile === 'function') {
    viewAnotherEmployeeProfile(cleanId);
  }
}
if (typeof window !== 'undefined') window.openEmployeeProfileFromLeaderboard = openEmployeeProfileFromLeaderboard;

async function viewEmployeeFromLeaderboard(empId, forceReport = false) {
  if (forceReport) {
    return openFullEmployeeReport(empId);
  }
  return openIccContextModal(empId);
}

async function navigateLbModalMonth(delta) {
const lbYSel = document.getElementById('lbYearSelect');
const lbMSel = document.getElementById('lbMonthSelect');
const ySel = document.getElementById('yearSelect');
const mSel = document.getElementById('monthSelect');
if (!ySel || !mSel) return;
let y = parseInt((lbYSel && lbYSel.value) || ySel.value, 10) || new Date().getFullYear();
let m = parseInt((lbMSel && lbMSel.value) || mSel.value, 10) || 1;
m += delta;
if (m < 1) { m = 12; y -= 1; }
if (m > 12) { m = 1; y += 1; }
const yStr = String(y);
const mStr = String(m).padStart(2, '0');
[ySel, lbYSel].forEach(sel => {
if (!sel) return;
if (![...sel.options].some(o => o.value === yStr)) {
const opt = document.createElement('option');
opt.value = yStr;
opt.textContent = bn(yStr);
sel.appendChild(opt);
}
sel.value = yStr;
});
if (mSel) mSel.value = mStr;
if (lbMSel) lbMSel.value = mStr;
const body = document.getElementById('lbFullListBody');
const lbl = document.getElementById('lbModalMonthLabel');
if (lbl) lbl.textContent = `Loading ${BN_MONTHS[m - 1]} ${yStr}...`;
if (body) body.innerHTML = '<div class="lb-modal-empty">Loading month ranking...</div>';
const savedType = currentLbListType || 'duty';
await startLeaderboardScan(false);
openLbFullList(savedType);
}

function lbModalBackdropClick(e) { if (e.target.id === 'lbFullListModal') closeLbFullList(); }

// Last month that has started in a given year: past year = 12, running year = this month, future year = 0.
function getMaxMonthForYear(year) {
const now = new Date();
const y = parseInt(year, 10);
if (!y || y < now.getFullYear()) return 12;
return y === now.getFullYear() ? now.getMonth() + 1 : 0;
}

// Keep the selected month inside what has actually started; disable not-yet-started months in the hub dropdown.
function clampLbMonthToCalendar() {
const ySel = document.getElementById('yearSelect');
const mSel = document.getElementById('monthSelect');
const lbYSel = document.getElementById('lbYearSelect');
const lbMSel = document.getElementById('lbMonthSelect');
const nowY = new Date().getFullYear();
let y = parseInt((lbYSel && lbYSel.value) || (ySel && ySel.value), 10) || nowY;
if (y > nowY) {
y = nowY;
[ySel, lbYSel].forEach(sel => { if (sel && [...sel.options].some(o => o.value === String(y))) sel.value = String(y); });
}
const max = getMaxMonthForYear(y);
if (lbMSel) [...lbMSel.options].forEach(o => { o.disabled = parseInt(o.value, 10) > max; });
const cur = parseInt((mSel && mSel.value) || (lbMSel && lbMSel.value), 10) || 1;
if (cur > max) {
const v = String(max).padStart(2, '0');
if (mSel) mSel.value = v;
if (lbMSel) lbMSel.value = v;
}
}

function isFutureYm(ym) {
const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
if (!m) return false;
const now = new Date();
return (+m[1] > now.getFullYear()) || (+m[1] === now.getFullYear() && +m[2] > now.getMonth() + 1);
}

function getIccPeriodOptions() {
const shortMonths = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const curYear = document.getElementById('yearSelect')?.value || '2026';
const opts = [];
const maxM = getMaxMonthForYear(curYear);   // running year: only months that have started
for (let m = 1; m <= maxM; m++) {
const mStr = String(m).padStart(2, '0');
opts.push({ key: `month:${curYear}-${mStr}`, label: shortMonths[m - 1], mode: 'monthly', month: mStr, year: curYear, ym: `${curYear}-${mStr}` });
}
opts.push({ key: 'mode:3m', label: 'Last 3M', mode: '3m' });
opts.push({ key: 'mode:6m', label: 'Last 6M', mode: '6m' });
opts.push({ key: 'mode:ytd', label: 'This Year So Far', mode: 'ytd' });
const _customLbl = (_iccCustomDateRange.start && _iccCustomDateRange.end && typeof formatShortDateRangeLabel === 'function')
  ? `📅 ${formatShortDateRangeLabel(_iccCustomDateRange.start, _iccCustomDateRange.end)}`
  : '📅 Select Date';
opts.push({ key: 'mode:custom', label: _customLbl, mode: 'custom' });
return opts;
}

function onIccYearChange(newYear) {
const ySel = document.getElementById('yearSelect');
const lbYSel = document.getElementById('lbYearSelect');
[ySel, lbYSel].forEach(sel => {
if (!sel) return;
if (![...sel.options].some(o => o.value === String(newYear))) {
const opt = document.createElement('option');
opt.value = String(newYear); opt.textContent = bn(newYear);
sel.appendChild(opt);
}
sel.value = String(newYear);
});
currentLbTimeMode = 'monthly';
clampLbMonthToCalendar();   // e.g. Dec 2025 -> 2026 lands on the latest started month, not a future December
renderIccPeriodStrip();
startLeaderboardScan(false);
}

function renderIccPeriodStrip() {
const strip = document.getElementById('iccPeriodStrip');
if (!strip) return;
const curMonth = document.getElementById('monthSelect')?.value || '10';
const curYear = document.getElementById('yearSelect')?.value || '2026';
const opts = getIccPeriodOptions();
let yearOptsHtml = '';
for (let y = 2020; y <= new Date().getFullYear(); y++) {
yearOptsHtml += `<option value="${y}" ${String(y) === String(curYear) ? 'selected' : ''}>${y}</option>`;
}
const yearSelHtml = `<select id="iccYearSelect" class="icc-year-select" aria-label="Ranking Year" onchange="onIccYearChange(this.value)">${yearOptsHtml}</select>`;
strip.innerHTML = yearSelHtml + opts.map((o, idx) => {
const isActive = (currentLbTimeMode === 'monthly' && o.mode === 'monthly' && o.month === curMonth && o.year === curYear) || (currentLbTimeMode !== 'monthly' && o.mode === currentLbTimeMode);
return `<button type="button" class="icc-period-pill ${isActive ? 'active' : ''}${(o.mode === 'monthly' && isFutureYm(o.ym)) ? ' icc-pill-future' : ''}" data-pidx="${idx}" onclick="selectIccPeriodByIndex(${idx})">${esc(o.label)}</button>`;
}).join('');
setTimeout(() => {
const activePill = strip.querySelector('.icc-period-pill.active');
if (activePill && typeof activePill.scrollIntoView === 'function') {
try { activePill.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) {}
}
}, 30);
}

function openRankDrillDown(criterion) {
if (criterion === 'earlyExit' && !(typeof isEarlyExitAllowedView === 'function' && isEarlyExitAllowedView())) {
  criterion = 'duty';
}
if (getAppMode() === 'incharge' && criterion === 'earned') {
  criterion = 'duty';
}
if (!iccDrillOpen && currentSideDrawerPage !== 'leaderboard') {
  window._drillDirectFromPermPage = (typeof currentPermanentPage !== 'undefined' && currentPermanentPage) ? currentPermanentPage : 'search';
} else if (!iccDrillOpen && currentSideDrawerPage === 'leaderboard') {
  window._drillDirectFromPermPage = null;
}
window._lastDrillOpenTs = Date.now();
const wasAlreadyOpen = iccDrillOpen;
activeIccCriterion = criterion || 'duty';
iccDrillOpen = true;
if (currentSideDrawerPage !== 'leaderboard') {
initSideDrawerClasses();
currentSideDrawerPage = 'leaderboard';
}
document.body.classList.remove('nav-scroll-hidden', 'drawer-open-right');
document.body.classList.add('drawer-open-left', 'drawer-fullscreen-active');
const lbPage = document.getElementById('page-leaderboard');
if (lbPage) {
lbPage.classList.add('drawer-active', 'active', 'full-screen-drawer');
if (!wasAlreadyOpen) lbPage.scrollTop = 0;
}
syncIccAdminToggleBtn();
probeAvailableMonths();
activateLbCriteriaTab(activeIccCriterion);
const view = document.getElementById('iccRankDrillView');
const hub = document.getElementById('lbHubMenuWrap');
const quickCard = document.getElementById('inchargeQuickCard');
const appHdr = document.getElementById('lbMainAppHeader');
const initCard = document.getElementById('lbInitialCard');
const scanCard = document.getElementById('lbScanCard');
if (view) {
view.classList.add('active');
view.classList.remove('filters-scroll-hidden');
}
if (hub) hub.style.display = 'none';
if (quickCard) quickCard.style.display = 'none';
if (appHdr) appHdr.style.display = 'none';
if (initCard) initCard.style.display = 'none';
if (scanCard) scanCard.style.display = 'none';
if (window.RankLoader) window.RankLoader.relocate();
if (typeof renderIccAreaSegBar === 'function') renderIccAreaSegBar();
const titles = {
duty: 'Best Duty',
ot: 'Best OT',
earned: 'Best Earning',
plain: 'Top 4:30pm',
lessDuty: 'Less Duty',
lessOt: 'Less OT',
otDays: 'OT Days',
holiday: 'Holiday Duty',
night: 'Night Duty',
avgDuty: 'Avg Duty Hr',
avgInOut: 'Avg In Time',
punch: 'Punch Problem',
requisition: 'OT Requisition',
nightIssue: 'Night Requisition',
holidayReq: 'Holiday Requisition',
earlyExit: 'Early Exit',
absent: 'Highest Absent'
};
const colHeaders = {
duty: 'Duty Hrs',
ot: 'OT Hrs',
earned: 'Earning',
plain: '4:30pm Days',
lessDuty: 'Duty Hrs',
lessOt: 'OT Hrs',
otDays: 'OT Days',
holiday: 'Holiday Days',
night: 'Night Shifts',
avgDuty: 'Avg Duty/Day',
avgInOut: 'Avg In',
punch: 'Missing',
requisition: 'OT Missing',
nightIssue: 'Night Issues',
holidayReq: 'Holiday Issues',
earlyExit: 'Early Exits',
absent: 'Absent Days'
};
const titleEl = document.getElementById('iccDrillTitle');
if (titleEl) titleEl.textContent = titles[activeIccCriterion] || 'Best Duty';
if (typeof closeIccCritPicker === 'function') closeIccCritPicker();
const colEl = document.getElementById('iccMetricColHeader');
if (colEl) colEl.textContent = colHeaders[activeIccCriterion] || 'Duty Hrs';
document.querySelectorAll('.icc-crit-tab').forEach(btn => {
const isAct = btn.getAttribute('data-icc-crit') === activeIccCriterion;
btn.classList.toggle('active', isAct);
if (isAct && typeof btn.scrollIntoView === 'function') {
try { btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) {}
}
});
const waBtn = document.getElementById('iccPunchWaBtn');
const absBtn = document.getElementById('iccAbsentErpBtn');
const reqBtn = document.getElementById('iccReqErpBtn');
const sRow = document.getElementById('iccSearchRowWrap');
if (waBtn) waBtn.style.display = activeIccCriterion === 'punch' ? 'inline-flex' : 'none';
if (absBtn) absBtn.style.display = activeIccCriterion === 'absent' ? 'inline-flex' : 'none';
if (reqBtn) {
  reqBtn.style.display = (activeIccCriterion === 'requisition' || activeIccCriterion === 'nightIssue' || activeIccCriterion === 'holidayReq') ? 'inline-flex' : 'none';
  reqBtn.textContent = activeIccCriterion === 'nightIssue' ? 'Forward Night Requisitions to ERP' : (activeIccCriterion === 'holidayReq' ? 'Forward Holiday Requisitions to ERP' : 'Forward OT Requisitions to ERP');
  reqBtn.style.background = reqBtn.style.borderColor = activeIccCriterion === 'nightIssue' ? '#4f46e5' : (activeIccCriterion === 'holidayReq' ? '#0f766e' : '#d97706');
}
if (sRow && (activeIccCriterion === 'punch' || activeIccCriterion === 'absent' || activeIccCriterion === 'requisition' || activeIccCriterion === 'nightIssue' || activeIccCriterion === 'holidayReq' || activeIccCriterion === 'earlyExit')) sRow.style.display = 'flex';
const curArea = document.getElementById('areaFilter')?.value || 'all';
document.querySelectorAll('.icc-area-btn').forEach(btn => {
btn.classList.toggle('active', btn.getAttribute('data-icc-area') === curArea);
});
if (!wasAlreadyOpen || !document.getElementById('iccYearSelect')) renderIccPeriodStrip();
renderIccDrillList();
if (typeof updateNavHighlights === 'function') updateNavHighlights();
const _curDept = (typeof getClientDepartment === 'function') ? getClientDepartment() : 'PR';
const _needsInitialLoad = !currentLeaderboardResult
  || (currentLeaderboardResult.dept || 'PR') !== _curDept
  || (currentLbTimeMode === 'monthly' && currentLeaderboardResult.month !== (typeof getCurrentMonth === 'function' ? getCurrentMonth() : ''));
if (typeof initTroubleshootPage === 'function' && _needsInitialLoad) {
  initTroubleshootPage(false);
}
}

function closeRankDrillDown() {
if (typeof closeIccCritPicker === 'function') closeIccCritPicker();
iccDrillOpen = false;
document.body.classList.remove('nav-scroll-hidden', 'drawer-fullscreen-active');
const lbPage = document.getElementById('page-leaderboard');
if (lbPage) lbPage.classList.remove('full-screen-drawer');
const view = document.getElementById('iccRankDrillView');
const hub = document.getElementById('lbHubMenuWrap');
const quickCard = document.getElementById('inchargeQuickCard');
const appHdr = document.getElementById('lbMainAppHeader');
if (view) {
view.classList.remove('active', 'filters-scroll-hidden');
}
if (hub) hub.style.display = 'flex';
if (quickCard) quickCard.style.display = 'block';
if (appHdr) appHdr.style.display = 'flex';
if (currentLeaderboardResult) {
  updateRankHubCards(currentLeaderboardResult.filtered ? currentLeaderboardResult.filtered._rawFiltered : currentLeaderboardResult.allEmployees);
}
const originPage = window._drillDirectFromPermPage;
window._drillDirectFromPermPage = null;
if (originPage && typeof closeSideDrawer === 'function') {
  closeSideDrawer();
}
}

function renderIccDrillList() {
const body = document.getElementById('iccDrillListBody');
const myBanner = document.getElementById('iccMyPosBanner');
if (!body) return;
if (!currentLeaderboardResult) {
if (myBanner) myBanner.style.display = 'none';
if (typeof isScanning !== 'undefined' && isScanning) return;   // loader is showing
if (_lbLastError && _lbLastError.type === 'network') {
  body.innerHTML = `<div class="empty-msg" style="padding:20px 16px;text-align:center;">
    <div style="font-weight:800;color:#dc2626;margin-bottom:6px;">Network Error — Incomplete Data</div>
    <div style="font-size:12.5px;color:var(--muted);margin-bottom:14px;line-height:1.45;">${esc(_lbLastError.message)}</div>
    <button type="button" class="btn-primary" style="width:auto;min-height:38px;padding:0 18px;font-size:13px;" onclick="startLeaderboardScan(true)">↻ Retry Now</button>
  </div>`;
  return;
}
const _ym = getCurrentMonth();
const _MN = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const _pm = /^(\d{4})-(\d{2})$/.exec(_ym);
const _nm = _pm ? (_MN[+_pm[2] - 1] + ' ' + _pm[1]) : _ym;
const _msg = (currentLbTimeMode === 'monthly' && isFutureYm(_ym))
? `${_nm} hasn't started yet, so there is no data. Tap an earlier month above.`
: (currentLbTimeMode === 'monthly' ? `No data found for ${_nm}. Tap another month above.` : 'No data found for this period. Tap another month above.');
body.innerHTML = '<div class="empty-msg" style="padding:16px;text-align:center;">' + _msg + '</div>';
return;
}
const f = currentLeaderboardResult.filtered || currentLeaderboardResult;
const list = getCriterionListFromSource(f, activeIccCriterion);
const myId = getMyId();
if (myBanner) {
if (myId && activeIccCriterion !== 'punch' && getAppMode() !== 'incharge') {
const myIdx = list.findIndex(e => e.id === myId);
if (myIdx !== -1) {
const me = list[myIdx];
const myVal = formatIccMainMetric(me, activeIccCriterion);
myBanner.style.display = 'flex';
myBanner.innerHTML = `<span>Your Position (${esc(myId)})</span><span>Rank #${myIdx + 1} • ${myVal}</span>`;
} else {
myBanner.style.display = 'none';
}
} else {
myBanner.style.display = 'none';
}
}
const q = (document.getElementById('iccSearchInput')?.value || '').trim().toUpperCase();
const indexed = list.map((e, idx) => ({ ...e, _iccRank: idx + 1 }));
const filtered = q ? indexed.filter(e => String(e.id || '').toUpperCase().includes(q) || String(e.name || '').toUpperCase().includes(q)) : indexed;
if (!filtered.length) {
_iccCurrentFilteredList = [];
_iccRenderedCount = 0;
const _okCrit = activeIccCriterion === 'requisition' || activeIccCriterion === 'nightIssue' || activeIccCriterion === 'holidayReq';
const emptyTxt = activeIccCriterion === 'punch' ? 'No missing In/Out punches in this selection.' : (activeIccCriterion === 'requisition' ? '✓ আলহামদুলিল্লাহ, এই সেকশনে কারো ওটি রিকুইজিশন পেন্ডিং নেই (All OT Requisitions OK).' : (activeIccCriterion === 'nightIssue' ? '✓ আলহামদুলিল্লাহ, এই সেকশনে কারো নাইট রিকুইজিশন সমস্যা নেই (All Night Requisitions OK).' : (activeIccCriterion === 'holidayReq' ? '✓ আলহামদুলিল্লাহ, এই সেকশনে কারো হলিডে রিকুইজিশন সমস্যা নেই (All Holiday Requisitions OK).' : 'No matching employees found.')));
body.innerHTML = `<div class="empty-msg" style="padding:16px;text-align:center;font-weight:700;color:${_okCrit ? '#059669' : '#64748b'};">${emptyTxt}</div>`;
return;
}
const adminActive = isIccAdminCatModeActive();
syncIccAdminToggleBtn();
_iccCurrentFilteredList = filtered;
const firstBatch = filtered.slice(0, ICC_RENDER_BATCH_SIZE);
_iccRenderedCount = firstBatch.length;
const remaining = filtered.length - _iccRenderedCount;
const moreHtml = remaining > 0
? `<div id="iccLoadMoreBtnWrap" style="padding:10px;text-align:center;"><button type="button" class="btn-secondary" style="min-height:34px;font-size:12px;" onclick="loadMoreIccRows()">Show more (${remaining} remaining)</button></div>`
: '';
body.innerHTML = firstBatch.map(e => buildIccRowHtml(e, myId, adminActive)).join('') + moreHtml;
}

function openRankDrillFromAnywhere(criterion) {
  openRankDrillDown(criterion);
  if (typeof syncRouteHash === 'function') {
    try { syncRouteHash('leaderboard'); } catch (_e) {}
  }
}
if (typeof window !== 'undefined') window.openRankDrillFromAnywhere = openRankDrillFromAnywhere;
if (typeof closeSideDrawer === 'function' && !closeSideDrawer.__drillGuarded) {
  const _origCloseSideDrawer = closeSideDrawer;
  closeSideDrawer = function() {
    if (typeof iccDrillOpen !== 'undefined' && iccDrillOpen && window._lastDrillOpenTs && (Date.now() - window._lastDrillOpenTs < 250)) {
      return;
    }
    return _origCloseSideDrawer.apply(this, arguments);
  };
  closeSideDrawer.__drillGuarded = true;
}
/* ===== Troubleshoot Page (#page-troubleshoot / #lbIssuesCard) Loader ===== */
let _lbIssuesLazyDone = false;
let _lbIssuesLazyInFlight = false;
let _lbIssuesLazyMonth = '';

async function initTroubleshootPage(forceRefresh = false) {
  if (_lbIssuesLazyInFlight) return;
  if (typeof window !== 'undefined' && window._autoLoadPromise) {
    try { await window._autoLoadPromise; } catch (_e) {}
  }
  if (_lbIssuesLazyInFlight || (typeof isScanning !== 'undefined' && isScanning)) return;
  const curM = typeof getCurrentMonth === 'function' ? getCurrentMonth() : '';
  if (!forceRefresh && _lbIssuesLazyDone && _lbIssuesLazyMonth === curM && currentLeaderboardResult && currentLeaderboardResult.month === curM) {
    updateRankHubCards(currentLeaderboardResult.filtered ? currentLeaderboardResult.filtered.sortedByDuty : currentLeaderboardResult.allEmployees);
    return;
  }
  if (forceRefresh || !currentLeaderboardResult || currentLeaderboardResult.month !== curM) {
    ['hubValPunch', 'hubValReq', 'hubValNightIssue', 'hubValHolidayReq'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = '—';
    });
  }
  _lbIssuesLazyDone = true;
  _lbIssuesLazyInFlight = true;
  _lbIssuesLazyMonth = curM;
  try {
    if (typeof syncLbMonthSelectors === 'function') syncLbMonthSelectors();
    if (!forceRefresh && currentLeaderboardResult && currentLeaderboardResult.month === curM && (currentLeaderboardResult.timeMode || 'monthly') === currentLbTimeMode) {
      updateRankHubCards(currentLeaderboardResult.filtered ? currentLeaderboardResult.filtered.sortedByDuty : currentLeaderboardResult.allEmployees);
      if (typeof iccDrillOpen !== 'undefined' && iccDrillOpen) renderIccDrillList();
      return;
    }
    await startLeaderboardScan(Boolean(forceRefresh));
    if (typeof iccDrillOpen !== 'undefined' && iccDrillOpen) renderIccDrillList();
  } catch (_err) {
    ['hubValPunch', 'hubValReq', 'hubValNightIssue', 'hubValHolidayReq'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = '—';
    });
  } finally {
    _lbIssuesLazyInFlight = false;
  }
}

function refreshTroubleshootPage() {
  return initTroubleshootPage(true);
}
window.initTroubleshootPage = initTroubleshootPage;
window.refreshTroubleshootPage = refreshTroubleshootPage;
window.triggerTroubleshootLazyScan = initTroubleshootPage;

/* ===== Design 1: Single-Row Pill Stepper & Quick Criterion Picker ===== */
const ICC_CRITERIA_LIST = [
  { key: 'duty', label: 'Best Duty', group: 'Top Rankings' },
  { key: 'ot', label: 'Best OT', group: 'Top Rankings' },
  { key: 'earned', label: 'Best Earning', group: 'Top Rankings', hideInIncharge: true },
  { key: 'plain', label: 'Top 4:30pm', group: 'Days & Shifts' },
  { key: 'otDays', label: 'OT Days', group: 'Days & Shifts' },
  { key: 'holiday', label: 'Holiday Duty', group: 'Days & Shifts' },
  { key: 'night', label: 'Night Duty', group: 'Days & Shifts' },
  { key: 'lessDuty', label: 'Less Duty', group: 'Low Performers' },
  { key: 'lessOt', label: 'Less OT', group: 'Low Performers' },
  { key: 'avgDuty', label: 'Avg Duty Hr', group: 'In-Charge Analytics', inchargeOnly: true },
  { key: 'avgInOut', label: 'Avg In Time', group: 'In-Charge Analytics', inchargeOnly: true },
  { key: 'absent', label: 'Highest Absent', group: 'Issues & Checks' },
  { key: 'earlyExit', label: 'Early Exit', group: 'Issues & Checks', earlyExitOnly: true },
  { key: 'punch', label: 'Punch Problem', group: 'Issues & Checks' },
  { key: 'requisition', label: 'OT Requisition', group: 'Issues & Checks' },
  { key: 'nightIssue', label: 'Night Requisition', group: 'Issues & Checks' },
  { key: 'holidayReq', label: 'Holiday Requisition', group: 'Issues & Checks' }
];

function getVisibleIccCriteria() {
  const isIncMode = typeof getAppMode === 'function' && getAppMode() === 'incharge';
  const isIncOrAdmin = isIncMode || (typeof isAdminLoggedIn === 'function' && isAdminLoggedIn());
  const allowEarly = typeof isEarlyExitAllowedView === 'function' ? isEarlyExitAllowedView() : isIncOrAdmin;
  return ICC_CRITERIA_LIST.filter(c => {
    if (c.hideInIncharge && isIncMode) return false;
    if (c.inchargeOnly && !isIncOrAdmin) return false;
    if (c.earlyExitOnly && !allowEarly) return false;
    return true;
  });
}

function stepIccCriterion(delta) {
  const list = getVisibleIccCriteria();
  if (!list.length) return;
  const curKey = (typeof activeIccCriterion !== 'undefined' && activeIccCriterion) ? activeIccCriterion : 'duty';
  let idx = list.findIndex(c => c.key === curKey);
  if (idx < 0) idx = 0;
  const next = list[(idx + (delta >= 0 ? 1 : -1) + list.length) % list.length];
  if (next) openRankDrillDown(next.key);
}

function renderIccCritPickerMenu() {
  const menu = document.getElementById('iccCritPickerMenu');
  if (!menu) return;
  const list = getVisibleIccCriteria();
  const curKey = (typeof activeIccCriterion !== 'undefined' && activeIccCriterion) ? activeIccCriterion : 'duty';
  const groups = [];
  const byGroup = {};
  list.forEach(c => {
    if (!byGroup[c.group]) { byGroup[c.group] = []; groups.push(c.group); }
    byGroup[c.group].push(c);
  });
  menu.innerHTML = groups.map(g => {
    const items = byGroup[g].map(c =>
      `<button type="button" role="option" aria-selected="${c.key === curKey ? 'true' : 'false'}" class="icc-crit-picker-item${c.key === curKey ? ' active' : ''}" onclick="selectIccCriterionFromPicker('${c.key}')">${esc(c.label)}</button>`
    ).join('');
    return `<div class="icc-crit-picker-group">${esc(g)}</div><div class="icc-crit-picker-grid">${items}</div>`;
  }).join('');
}

function selectIccCriterionFromPicker(key) {
  closeIccCritPicker();
  openRankDrillDown(key);
}

function toggleIccCritPicker() {
  const menu = document.getElementById('iccCritPickerMenu');
  const btn = document.getElementById('iccCritPickerBtn');
  if (!menu) return;
  const opening = menu.style.display === 'none' || !menu.style.display;
  if (opening) {
    renderIccCritPickerMenu();
    menu.style.display = 'block';
    if (btn) btn.setAttribute('aria-expanded', 'true');
  } else {
    closeIccCritPicker();
  }
}

function closeIccCritPicker() {
  const menu = document.getElementById('iccCritPickerMenu');
  const btn = document.getElementById('iccCritPickerBtn');
  if (menu) menu.style.display = 'none';
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

if (typeof document !== 'undefined' && !window.__iccCritPickerDocBound) {
  window.__iccCritPickerDocBound = true;
  document.addEventListener('click', (ev) => {
    const menu = document.getElementById('iccCritPickerMenu');
    if (!menu || menu.style.display === 'none') return;
    if (ev.target.closest('#iccCritPickerMenu') || ev.target.closest('#iccCritPickerBtn')) return;
    closeIccCritPicker();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') closeIccCritPicker();
  });
}

if (typeof window !== 'undefined') {
  window.getVisibleIccCriteria = getVisibleIccCriteria;
  window.stepIccCriterion = stepIccCriterion;
  window.toggleIccCritPicker = toggleIccCritPicker;
  window.closeIccCritPicker = closeIccCritPicker;
  window.selectIccCriterionFromPicker = selectIccCriterionFromPicker;
}
