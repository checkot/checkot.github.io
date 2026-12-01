/* ==========================================================================
   ADMIN-TIMELINE.JS — Admin Panel UI for Rate Schedule History & ID Transitions
   ========================================================================== */
(function (g) {
  'use strict';

  const esc = (s) => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function renderAdminRateHistoryList() {
    const box = document.getElementById('admRateHistoryList');
    if (!box) return;
    const hist = (g.RppfTimeline && g.RppfTimeline.getRateHistory()) || [];
    if (!hist.length) {
      box.innerHTML = '<div class="ax-muted" style="font-size:12.5px;padding:8px 0;">No dated rate schedules yet. Click "Snapshot current rates" below to lock 2026 baseline rates before adding 2027 rates.</div>';
      return;
    }
    box.innerHTML = hist.map((h, idx) => {
      const rt = h.rateTable || {};
      const summary = Object.keys(rt)
        .filter(k => rt[k] && !rt[k].noRate)
        .map(k => `${k}: ৳${rt[k].otRate}/h · N৳${rt[k].nightRate}`)
        .join(' &nbsp;|&nbsp; ');
      const delBtn = hist.length > 1
        ? `<button type="button" class="ax-btn ax-btn--ghost ax-btn--sm" style="color:var(--danger);" onclick="adminDeleteRateSchedule(${idx})">Delete</button>`
        : '<span style="font-size:11px;color:var(--muted);font-weight:700;">Baseline</span>';
      return `<div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px;background:var(--surface-2);margin-bottom:8px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div>
            <span style="display:inline-block;background:var(--brand-soft,#eff6ff);color:var(--brand-text,#1d4ed8);font-weight:800;font-size:11.5px;padding:2px 8px;border-radius:999px;margin-right:6px;">From ${esc(h.effectiveFrom)}</span>
            <strong style="font-size:13px;">${esc(h.label)}</strong>
          </div>
          ${delBtn}
        </div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:5px;">${summary || 'No active rates'}</div>
      </div>`;
    }).join('');
  }

  function adminAddRateScheduleSnapshot() {
    const ymInp = document.getElementById('admNewRateEffYm');
    const lblInp = document.getElementById('admNewRateLabel');
    const ym = String(ymInp ? ymInp.value : '').trim();
    if (!/^\d{4}-\d{2}$/.test(ym)) {
      if (typeof showToast === 'function') showToast('Enter effective month as YYYY-MM (e.g. 2027-01)', 'warn');
      ymInp?.focus();
      return;
    }
    const label = String(lblInp ? lblInp.value : '').trim() || ('Assessment Rates (' + ym + ')');
    const hist = Array.isArray(g.RATE_HISTORY) ? g.RATE_HISTORY.slice() : [];
    const liveRt = (typeof RATE_TABLE !== 'undefined' && RATE_TABLE && Object.keys(RATE_TABLE).length > 0) ? RATE_TABLE : (g.RATE_TABLE || {});
    const liveDr = (typeof DESIG_RATES !== 'undefined' && DESIG_RATES) ? DESIG_RATES : (g.DESIG_RATES || {});
    const snap = {
      effectiveFrom: ym,
      label: label,
      rateTable: JSON.parse(JSON.stringify(liveRt)),
      designationRates: JSON.parse(JSON.stringify(liveDr))
    };
    const existIdx = hist.findIndex(h => h.effectiveFrom === ym);
    if (existIdx >= 0) hist[existIdx] = snap;
    else hist.push(snap);
    g.RppfTimeline.setTimelineData(g.ID_TRANSITIONS, hist);
    if (typeof saveAreaCache === 'function') saveAreaCache();
    renderAdminRateHistoryList();
    if (lblInp) lblInp.value = '';
    if (typeof showToast === 'function') showToast(`Saved rate schedule for ${ym}. Click "Save to server" to publish.`, 'success');
  }

  function adminDeleteRateSchedule(idx) {
    const hist = Array.isArray(g.RATE_HISTORY) ? g.RATE_HISTORY.slice() : [];
    if (idx < 0 || idx >= hist.length || hist.length <= 1) return;
    const removed = hist.splice(idx, 1)[0];
    g.RppfTimeline.setTimelineData(g.ID_TRANSITIONS, hist);
    if (typeof saveAreaCache === 'function') saveAreaCache();
    renderAdminRateHistoryList();
    if (typeof showToast === 'function') showToast(`Removed schedule ${removed.effectiveFrom}. Click "Save to server" to publish.`, 'info');
  }

  function renderAdminTransitionsList() {
    const box = document.getElementById('admIdTransitionsList');
    if (!box) return;
    const list = (g.RppfTimeline && g.RppfTimeline.getTransitions()) || [];
    if (!list.length) {
      box.innerHTML = '<div class="ax-muted" style="font-size:12.5px;padding:8px 0;">No ID transitions recorded yet.</div>';
      return;
    }
    box.innerHTML = list.map((t, idx) => `
      <div style="border:1px solid var(--border);border-radius:10px;padding:9px 12px;background:var(--surface-2);margin-bottom:7px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <div style="font-size:12.5px;">
          <strong>${esc(t.oldId)}</strong> &rarr; <strong style="color:var(--brand-text,#1d4ed8);">${esc(t.newId)}</strong>
          ${t.name ? ` <span style="color:var(--muted);">(${esc(t.name)})</span>` : ''}
          <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">
            Effective: <strong>${esc(t.effectiveDate)}</strong>${t.newRate ? ' &middot; Rate: ' + esc(t.newRate) : ''}
          </div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <input type="date" value="${esc(t.effectiveDate)}" onchange="adminUpdateTransitionDate(${idx}, this.value)" style="height:30px;font-size:11.5px;padding:0 6px;border-radius:6px;border:1px solid var(--border-strong);background:var(--surface);color:var(--text);">
          <button type="button" class="ax-btn ax-btn--ghost ax-btn--sm" style="color:var(--danger);" onclick="adminDeleteIdTransition(${idx})">Remove</button>
        </div>
      </div>
    `).join('');
  }

  function adminAddIdTransition() {
    const oldEl = document.getElementById('admTransOldId');
    const newEl = document.getElementById('admTransNewId');
    const dateEl = document.getElementById('admTransEffDate');
    const nameEl = document.getElementById('admTransName');
    const rateEl = document.getElementById('admTransNewRate');

    const oldId = g.RppfTimeline.normId(oldEl ? oldEl.value : '');
    const newId = g.RppfTimeline.normId(newEl ? newEl.value : '');
    const effDate = g.RppfTimeline.normDate(dateEl ? dateEl.value : '') || '2026-12-01';
    const name = String(nameEl ? nameEl.value : '').trim();
    const newRate = String(rateEl ? rateEl.value : '').trim();

    if (!oldId || !newId || oldId === newId) {
      if (typeof showToast === 'function') showToast('Enter valid distinct Old ID and New ID', 'warn');
      return;
    }

    // Copy area & details from oldId to newId while keeping oldId intact for previous months
    if (g.AREA_MAP && g.AREA_MAP[oldId] && !g.AREA_MAP[newId]) {
      g.AREA_MAP[newId] = g.AREA_MAP[oldId];
    }
    if (g.AREA_DETAILS && g.AREA_DETAILS[oldId] && !g.AREA_DETAILS[newId]) {
      const cloned = JSON.parse(JSON.stringify(g.AREA_DETAILS[oldId]));
      if (newId.startsWith('CF')) cloned.t = 'CON';
      else if (newId.startsWith('RF')) cloned.t = 'JO';
      g.AREA_DETAILS[newId] = cloned;
    }

    const list = Array.isArray(g.ID_TRANSITIONS) ? g.ID_TRANSITIONS.slice() : [];
    const entry = { oldId, newId, effectiveDate: effDate, name, oldRate: '', newRate };
    const idx = list.findIndex(x => x.oldId === oldId && x.newId === newId);
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);

    g.RppfTimeline.setTimelineData(list, g.RATE_HISTORY);
    if (typeof saveAreaCache === 'function') saveAreaCache();
    renderAdminTransitionsList();
    if (oldEl) oldEl.value = '';
    if (newEl) newEl.value = '';
    if (nameEl) nameEl.value = '';
    if (typeof showToast === 'function') showToast(`Added ${oldId} → ${newId} (${effDate}) & copied area. Click "Save to server" to publish.`, 'success');
  }

  function adminUpdateTransitionDate(idx, val) {
    const list = Array.isArray(g.ID_TRANSITIONS) ? g.ID_TRANSITIONS.slice() : [];
    if (!list[idx]) return;
    const d = g.RppfTimeline.normDate(val);
    if (!d) return;
    list[idx].effectiveDate = d;
    g.RppfTimeline.setTimelineData(list, g.RATE_HISTORY);
    if (typeof saveAreaCache === 'function') saveAreaCache();
    renderAdminTransitionsList();
    if (typeof showToast === 'function') showToast(`Updated effective date to ${d}. Click "Save to server" to publish.`, 'info');
  }

  function adminDeleteIdTransition(idx) {
    const list = Array.isArray(g.ID_TRANSITIONS) ? g.ID_TRANSITIONS.slice() : [];
    if (idx < 0 || idx >= list.length) return;
    const rm = list.splice(idx, 1)[0];
    g.RppfTimeline.setTimelineData(list, g.RATE_HISTORY);
    if (typeof saveAreaCache === 'function') saveAreaCache();
    renderAdminTransitionsList();
    if (typeof showToast === 'function') showToast(`Removed ${rm.oldId} → ${rm.newId}.`, 'info');
  }

  g.renderAdminRateHistoryList = renderAdminRateHistoryList;
  g.adminAddRateScheduleSnapshot = adminAddRateScheduleSnapshot;
  g.adminDeleteRateSchedule = adminDeleteRateSchedule;
  g.renderAdminTransitionsList = renderAdminTransitionsList;
  g.adminAddIdTransition = adminAddIdTransition;
  g.adminUpdateTransitionDate = adminUpdateTransitionDate;
  g.adminDeleteIdTransition = adminDeleteIdTransition;

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
      setTimeout(() => { renderAdminRateHistoryList(); renderAdminTransitionsList(); }, 400);
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
