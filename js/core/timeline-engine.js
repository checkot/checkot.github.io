/* ==========================================================================
   TIMELINE-ENGINE.JS — Effective-Date Rate History & Employee ID Transitions
   - Preserves historical months (2025/2026) untouched when rates/grades change
   - Links transitioned IDs (CL -> CF, CF -> RF) across Profile/Search
   - Archives old IDs on/after effectiveDate so Attendance/Rank have 0 duplicates
   ========================================================================== */
(function (g) {
  'use strict';

  function normId(id) {
    return String(id || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function normYm(ym) {
    const s = String(ym || '').trim();
    const m = s.match(/^(\d{4}-\d{2})/);
    return m ? m[1] : '';
  }

  function normDate(d) {
    const s = String(d || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const m = s.match(/^(\d{4}-\d{2})$/);
    if (m) return m[1] + '-01';
    return '';
  }

  function getTransitions() {
    return Array.isArray(g.ID_TRANSITIONS) ? g.ID_TRANSITIONS : [];
  }

  function getRateHistory() {
    return Array.isArray(g.RATE_HISTORY) ? g.RATE_HISTORY : [];
  }

  function setTimelineData(idTransitions, rateHistory) {
    if (Array.isArray(idTransitions)) {
      g.ID_TRANSITIONS = idTransitions
        .filter(t => t && t.oldId && t.newId)
        .map(t => ({
          oldId: normId(t.oldId),
          newId: normId(t.newId),
          effectiveDate: normDate(t.effectiveDate) || '2026-12-01',
          name: String(t.name || '').trim(),
          oldRate: String(t.oldRate || '').trim(),
          newRate: String(t.newRate || '').trim()
        }));
    } else if (!Array.isArray(g.ID_TRANSITIONS)) {
      g.ID_TRANSITIONS = [];
    }

    if (Array.isArray(rateHistory)) {
      g.RATE_HISTORY = rateHistory
        .filter(h => h && h.effectiveFrom && h.rateTable && typeof h.rateTable === 'object')
        .map(h => ({
          effectiveFrom: normYm(h.effectiveFrom) || '2020-01',
          label: String(h.label || ('Effective ' + (normYm(h.effectiveFrom) || '2020-01'))).trim(),
          rateTable: h.rateTable,
          designationRates: (h.designationRates && typeof h.designationRates === 'object') ? h.designationRates : {}
        }))
        .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    } else if (!Array.isArray(g.RATE_HISTORY)) {
      g.RATE_HISTORY = [];
    }
  }

  function resolveLiveRateTable() {
    try {
      if (typeof RATE_TABLE !== 'undefined' && RATE_TABLE && typeof RATE_TABLE === 'object' && Object.keys(RATE_TABLE).length > 0) {
        return RATE_TABLE;
      }
    } catch (e) {}
    if (g.RATE_TABLE && typeof g.RATE_TABLE === 'object' && Object.keys(g.RATE_TABLE).length > 0) {
      return g.RATE_TABLE;
    }
    try {
      if (typeof DEFAULT_RATE_TABLE !== 'undefined' && DEFAULT_RATE_TABLE && typeof DEFAULT_RATE_TABLE === 'object') {
        return DEFAULT_RATE_TABLE;
      }
    } catch (e) {}
    if (g.DEFAULT_RATE_TABLE && typeof g.DEFAULT_RATE_TABLE === 'object') {
      return g.DEFAULT_RATE_TABLE;
    }
    return {};
  }

  function resolveLiveDesigRates() {
    try {
      if (typeof DESIG_RATES !== 'undefined' && DESIG_RATES && typeof DESIG_RATES === 'object') {
        return DESIG_RATES;
      }
    } catch (e) {}
    if (g.DESIG_RATES && typeof g.DESIG_RATES === 'object') {
      return g.DESIG_RATES;
    }
    return {};
  }

  // Returns { rateTable, designationRates, effectiveFrom, label } for a given YYYY-MM
  function getRateContextForMonth(ym) {
    const fallbackRt = resolveLiveRateTable();
    const fallbackDr = resolveLiveDesigRates();
    const targetYm = normYm(ym);
    const hist = getRateHistory();
    if (!hist.length || !targetYm) {
      return { rateTable: fallbackRt, designationRates: fallbackDr, effectiveFrom: '', label: 'Current' };
    }
    let chosen = null;
    for (let i = 0; i < hist.length; i++) {
      if (hist[i].effectiveFrom <= targetYm) chosen = hist[i];
    }
    if (!chosen) chosen = hist[0];
    return {
      rateTable: Object.assign({}, fallbackRt, chosen.rateTable || {}),
      designationRates: (chosen.designationRates && Object.keys(chosen.designationRates).length > 0) ? chosen.designationRates : fallbackDr,
      effectiveFrom: chosen.effectiveFrom,
      label: chosen.label || chosen.effectiveFrom
    };
  }

  function getTransitionByOldId(id) {
    const u = normId(id);
    if (!u) return null;
    return getTransitions().find(t => t.oldId === u) || null;
  }

  function getTransitionByNewId(id) {
    const u = normId(id);
    if (!u) return null;
    return getTransitions().find(t => t.newId === u) || null;
  }

  // Follow chain of old <-> new IDs (supports CL -> CF -> RF)
  function getLinkedIds(id) {
    const u = normId(id);
    if (!u) return [];
    const seen = new Set([u]);
    const queue = [u];
    const list = getTransitions();
    while (queue.length) {
      const cur = queue.shift();
      list.forEach(t => {
        if (t.oldId === cur && !seen.has(t.newId)) { seen.add(t.newId); queue.push(t.newId); }
        if (t.newId === cur && !seen.has(t.oldId)) { seen.add(t.oldId); queue.push(t.oldId); }
      });
    }
    return Array.from(seen);
  }

  // True if oldId was replaced on or before ymd (YYYY-MM-DD)
  function isIdArchivedForDate(id, ymd) {
    const t = getTransitionByOldId(id);
    if (!t) return false;
    const d = normDate(ymd);
    if (!d) return false;
    return d >= t.effectiveDate;
  }

  // True if oldId was replaced on or before the 1st of month ym (YYYY-MM)
  function isIdArchivedForMonth(id, ym) {
    const t = getTransitionByOldId(id);
    if (!t) return false;
    const m = normYm(ym);
    if (!m) return false;
    return (m + '-01') >= t.effectiveDate;
  }

  // Resolve the ID likely holding records for a given month (YYYY-MM)
  function resolveIdForMonth(id, ym) {
    let cur = normId(id);
    const m = normYm(ym);
    if (!cur || !m) return cur;
    const monthStart = m + '-01';
    const monthEnd = m + '-31';
    for (let guard = 0; guard < 5; guard++) {
      const asNew = getTransitionByNewId(cur);
      if (asNew && monthEnd < asNew.effectiveDate) {
        cur = asNew.oldId;
        continue;
      }
      const asOld = getTransitionByOldId(cur);
      if (asOld && monthStart >= asOld.effectiveDate) {
        cur = asOld.newId;
        continue;
      }
      break;
    }
    return cur;
  }

  g.ID_TRANSITIONS = g.ID_TRANSITIONS || [];
  g.RATE_HISTORY = g.RATE_HISTORY || [];
  g.RppfTimeline = {
    normId,
    normYm,
    normDate,
    setTimelineData,
    getTransitions,
    getRateHistory,
    getRateContextForMonth,
    getTransitionByOldId,
    getTransitionByNewId,
    getLinkedIds,
    isIdArchivedForDate,
    isIdArchivedForMonth,
    resolveIdForMonth
  };
})(typeof window !== 'undefined' ? window : globalThis);
