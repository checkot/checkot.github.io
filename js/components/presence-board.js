/* ==========================================================================
   PRESENCE-BOARD.JS — Role-Scoped Live Presence & Monthly History Tracker
   - Developer / System Admin (RF20850, password-verified): All (PR + QA) default,
     All / PR / QA chips with live counts, cross-dept names & sections, dept badges
   - PR Admin: Strictly locked to PR
   - QA Admin: Strictly locked to QA
   - Tab 1: Online now (telemetry/presence_ids, live)
   - Tab 2: Checked in today (telemetry/checkins/<Dhaka date>)
   - Tab 3: Monthly History (telemetry/monthly_users/<YYYY-MM>)
   ========================================================================== */
(function () {
  'use strict';
  const STALE_MS = 3 * 60 * 1000;
  const DEV_PRESENCE_ID = 'RF20850';
  let tab = 'online', deptFilter = 'all', q = '', histMonth = '', histOtOnly = false;
  let online = {}, checkins = {}, monthlyUsers = {}, offset = 0, refs = [], timer = null, status = '', monthlyErr = '';
  const crossNames = {};
  let crossLoaded = false;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dhakaDay = () => new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
  const dhakaMonth = () => new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 7);
  const hhmm = (ms) => ms ? new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Dhaka' }) : '—';
  const ddmm = (ms) => ms ? new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'Asia/Dhaka' }) : '—';

  function myDept() {
    try { return String((typeof getClientDepartment === 'function' && getClientDepartment()) || 'PR').toUpperCase(); } catch (e) { return 'PR'; }
  }
  function getAuthSession() {
    try {
      if (window.RppfAccess && typeof window.RppfAccess.getSession === 'function') {
        return window.RppfAccess.getSession() || null;
      }
    } catch (e) {}
    return null;
  }

  // Strictly require password-authenticated Developer/Admin session.
  // Never allow plain Normal Employee mode even when RF20850 is saved in localStorage!
  function isDeveloperPresenceAllowed() {
    try {
      const isAdm = (typeof window.isAdminLoggedIn === 'function' && window.isAdminLoggedIn());
      if (isAdm) return true;
      const mode = (typeof window.getAppMode === 'function') ? window.getAppMode() : 'employee';
      if (mode !== 'incharge') return false;
      const s = getAuthSession();
      if (s && String(s.id || '').trim().toUpperCase() === DEV_PRESENCE_ID) return true;
    } catch (e) {}
    return false;
  }

  // True ONLY for password-authenticated System Admin / Developer (RF20850)
  function isSuperDevSession() {
    if (!isDeveloperPresenceAllowed()) return false;
    try {
      const s = getAuthSession();
      if (s && String(s.id || '').trim().toUpperCase() === DEV_PRESENCE_ID) return true;
      if (s && (String(s.role || '').toLowerCase() === 'super_admin' || String(s.dept || '').toUpperCase() === 'ALL')) return true;
      const isAdm = (typeof window.isAdminLoggedIn === 'function' && window.isAdminLoggedIn());
      const pref = (typeof window.getPreferredId === 'function') ? String(window.getPreferredId() || '').trim().toUpperCase() : '';
      if (isAdm && pref === DEV_PRESENCE_ID && (!s || !s.dept || String(s.dept).toUpperCase() === 'ALL')) return true;
    } catch (e) {}
    return false;
  }

  // Returns 'ALL' for RF20850 Developer, or locked 'PR' / 'QA' for department admins
  function getAllowedDeptScope() {
    if (isSuperDevSession()) return 'ALL';
    const s = getAuthSession();
    if (s && s.dept) {
      const sd = String(s.dept).toUpperCase();
      if (sd === 'PR' || sd === 'QA') return sd;
    }
    return myDept();
  }

  function areaFor(id) {
    try { return (typeof AREA_MAP !== 'undefined' && AREA_MAP && AREA_MAP[id]) || ''; } catch (e) { return ''; }
  }
  function nameFor(id) {
    try {
      const c = window.allEmpsDirectoryCache;
      const e = c && (c[id] || (Array.isArray(c) ? c.find((x) => x && x.id === id) : null));
      if (e && e.name) return e.name;
    } catch (e) {}
    if (crossNames[id]) return crossNames[id];
    try {
      if (typeof AREA_DETAILS !== 'undefined' && AREA_DETAILS && AREA_DETAILS[id] && AREA_DETAILS[id].name) {
        return AREA_DETAILS[id].name;
      }
    } catch (e) {}
    return '';
  }

  // Load other department's latest employee names for Developer ALL view
  async function loadCrossDeptNames() {
    if (crossLoaded || !isSuperDevSession()) return;
    crossLoaded = true;
    const urls = ['./data/qa/latest.json', './data/latest.json'];
    for (const u of urls) {
      try {
        const res = await fetch(u, { cache: 'default' });
        if (!res.ok) continue;
        const data = await res.json();
        const emps = data && (data.employees || data.emps || data.records || data.data);
        if (emps && typeof emps === 'object') {
          if (Array.isArray(emps)) {
            emps.forEach((x) => { if (x && x.id && x.name) crossNames[String(x.id).toUpperCase()] = x.name; });
          } else {
            Object.keys(emps).forEach((k) => {
              const x = emps[k];
              if (x && x.name) crossNames[String(x.id || k).toUpperCase()] = x.name;
            });
          }
        }
      } catch (e) {}
    }
    render();
  }

  function agoTxt(ms) { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's ago' : Math.round(s / 60) + 'm ago'; }
  function fmtMonthLabel(ym) {
    if (ym === 'ALL') return 'All-Time (Unique)';
    const parts = String(ym || '').split('-');
    const mons = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    if (parts.length === 2) return (mons[(parseInt(parts[1], 10) || 1) - 1] || parts[1]) + ' ' + parts[0];
    return ym || '—';
  }

  function ensureModal() {
    if ($('presenceBoardModal')) return;
    const m = document.createElement('div');
    m.id = 'presenceBoardModal'; m.className = 'lb-modal';
    m.setAttribute('onclick', 'closePresenceBoard()');
    m.innerHTML =
      '<div class="lb-modal-content pb-content" onclick="event.stopPropagation()" role="dialog" aria-modal="true" aria-labelledby="pbTitle">' +
      '<div class="lb-modal-header"><div class="lb-modal-title-wrap"><div class="lb-modal-title" id="pbTitle">Developer Activity <small>/ অ্যাক্টিভ ও হিস্টোরি</small></div>' +
      '<div class="lb-modal-subtitle" id="pbSub">Live status</div></div>' +
      '<button type="button" class="lb-modal-close" onclick="closePresenceBoard()" aria-label="Close">\u2715</button></div>' +
      '<div class="pb-tabs">' +
      '<button type="button" class="pb-tab active" data-pbtab="online">Online <span id="pbCntOnline">0</span></button>' +
      '<button type="button" class="pb-tab" data-pbtab="today">Today <span id="pbCntToday">0</span></button>' +
      '<button type="button" class="pb-tab" data-pbtab="history">Monthly <span id="pbCntHistory">0</span></button>' +
      '</div>' +
      '<div class="pb-tools"><div class="pb-chips" id="pbDeptChips">' +
      '<button type="button" class="pb-chip active" data-pbdept="all">All <span id="pbChipAllCnt"></span></button>' +
      '<button type="button" class="pb-chip" data-pbdept="PR">PR <span id="pbChipPrCnt"></span></button>' +
      '<button type="button" class="pb-chip" data-pbdept="QA">QA <span id="pbChipQaCnt"></span></button>' +
      '</div>' +
      '<input type="search" id="pbSearch" placeholder="Search ID or name" autocomplete="off" autocapitalize="characters"></div>' +
      '<div id="pbHistBar" style="display:none;padding:6px 12px;border-bottom:1px solid var(--border);background:var(--surface-2);gap:6px;align-items:center;flex-wrap:wrap;">' +
      '<select id="pbHistMonthSel" style="height:28px;min-height:28px;font-size:12px;padding:0 22px 0 8px;border-radius:4px;flex:1 1 120px;margin:0;"></select>' +
      '<button type="button" id="pbHistOtFilterBtn" class="pb-chip" style="height:28px;padding:0 10px;font-size:11.5px;">OT Checked Only</button>' +
      '<div id="pbHistSummary" style="width:100%;display:flex;gap:8px;flex-wrap:wrap;font-size:11.5px;font-weight:700;margin-top:2px;"></div>' +
      '</div>' +
      '<div id="pbList" class="pb-list"></div></div>';
    document.body.appendChild(m);
    m.querySelectorAll('.pb-tab').forEach((b) => b.addEventListener('click', () => {
      if (!isDeveloperPresenceAllowed()) return;
      tab = b.dataset.pbtab; sync(); render();
    }));
    m.querySelectorAll('.pb-chip[data-pbdept]').forEach((b) => b.addEventListener('click', () => {
      if (getAllowedDeptScope() !== 'ALL') return;
      deptFilter = b.dataset.pbdept; sync(); render();
    }));
    $('pbSearch').addEventListener('input', (e) => { q = e.target.value.trim().toUpperCase(); render(); });
    $('pbHistMonthSel').addEventListener('change', (e) => { histMonth = e.target.value; render(); });
    $('pbHistOtFilterBtn').addEventListener('click', () => { histOtOnly = !histOtOnly; sync(); render(); });
  }

  function sync() {
    const scope = getAllowedDeptScope();
    if (scope !== 'ALL') deptFilter = scope;
    document.querySelectorAll('#presenceBoardModal .pb-tab').forEach((b) => b.classList.toggle('active', b.dataset.pbtab === tab));
    const chipsWrap = $('pbDeptChips');
    if (chipsWrap) {
      chipsWrap.style.display = (scope === 'ALL') ? 'flex' : 'none';
    }
    document.querySelectorAll('#presenceBoardModal .pb-chip[data-pbdept]').forEach((b) => {
      b.classList.toggle('active', b.dataset.pbdept === deptFilter);
    });
    const titleEl = $('pbTitle');
    if (titleEl) {
      titleEl.innerHTML = scope === 'ALL'
        ? 'Developer Activity <small>/ PR + QA</small>'
        : (scope + ' Admin Activity <small>/ ' + scope + ' Only</small>');
    }
    const hb = $('pbHistBar');
    if (hb) hb.style.display = (tab === 'history') ? 'flex' : 'none';
    const otBtn = $('pbHistOtFilterBtn');
    if (otBtn) otBtn.classList.toggle('active', histOtOnly);
  }

  function normDept(d) {
    const u = String(d || 'PR').toUpperCase();
    return u === 'QA' ? 'QA' : 'PR';
  }
  function passDept(d) {
    const scope = getAllowedDeptScope();
    const nd = normDept(d);
    if (scope !== 'ALL') return nd === scope;
    return deptFilter === 'all' || nd === deptFilter;
  }

  function buildHistoryRows(selectedMonth, applyFilter) {
    const months = Object.keys(monthlyUsers || {}).filter((k) => /^\d{4}-\d{2}$/.test(k)).sort().reverse();
    const curM = dhakaMonth();
    if (!months.includes(curM)) months.unshift(curM);
    if (applyFilter) {
      const sel = $('pbHistMonthSel');
      if (sel) {
        const opts = months.map((m) => '<option value="' + esc(m) + '">' + esc(fmtMonthLabel(m)) + '</option>')
          .concat(['<option value="ALL">All-Time (Unique)</option>']).join('');
        if (sel.innerHTML !== opts) sel.innerHTML = opts;
        if (!histMonth || (histMonth !== 'ALL' && !months.includes(histMonth))) histMonth = curM;
        sel.value = histMonth;
      }
    }
    const useMonths = (selectedMonth === 'ALL') ? months : [selectedMonth || curM];
    const map = {};
    useMonths.forEach((m) => {
      const bucket = monthlyUsers[m] || {};
      Object.keys(bucket).forEach((id) => {
        const rec = bucket[id];
        if (!rec) return;
        if (applyFilter && !passDept(rec.dept)) return;
        const checks = Number(rec.otChecks || (rec.checkedOt ? 1 : 0)) || 0;
        if (!map[id]) {
          map[id] = {
            id: id,
            dept: normDept(rec.dept),
            first: rec.first || rec.last || 0,
            last: rec.last || 0,
            otChecks: checks,
            checkedOt: !!(rec.checkedOt || checks > 0)
          };
        } else {
          map[id].first = Math.min(map[id].first || Infinity, rec.first || rec.last || Infinity);
          map[id].last = Math.max(map[id].last || 0, rec.last || 0);
          map[id].otChecks += checks;
          if (rec.checkedOt || checks > 0) map[id].checkedOt = true;
        }
      });
    });
    const allRows = Object.keys(map).map((k) => map[k]).sort((a, b) => (b.otChecks - a.otChecks) || ((b.last || 0) - (a.last || 0)));
    const otCheckedCount = allRows.filter((r) => r.checkedOt).length;
    return { allRows: allRows, otCheckedCount: otCheckedCount };
  }

  function render() {
    const list = $('pbList'); if (!list) return;
    if (!isDeveloperPresenceAllowed()) { window.closePresenceBoard(); return; }
    const now = Date.now() + offset;

    const allOnRaw = Object.keys(online).map((k) => online[k]).filter((r) => r && r.id && (now - (r.t || 0)) < STALE_MS);
    const byIdAll = {};
    allOnRaw.forEach((r) => {
      const nd = normDept(r.dept);
      const item = Object.assign({}, r, { dept: nd });
      if (!byIdAll[item.id] || (item.t || 0) > (byIdAll[item.id].t || 0)) byIdAll[item.id] = item;
    });
    const onAllRows = Object.keys(byIdAll).map((k) => byIdAll[k]).sort((a, b) => (b.t || 0) - (a.t || 0));
    const onRows = onAllRows.filter((r) => passDept(r.dept));

    const toAllRows = Object.keys(checkins).map((id) => Object.assign({ id: id }, checkins[id], { dept: normDept(checkins[id] && checkins[id].dept) })).sort((a, b) => (a.first || 0) - (b.first || 0));
    const toRows = toAllRows.filter((r) => passDept(r.dept));

    const hist = buildHistoryRows(histMonth, true);
    const histAll = buildHistoryRows(histMonth, false);

    // Update dept chip live counts for active tab (Developer ALL view)
    if (getAllowedDeptScope() === 'ALL') {
      const basePool = tab === 'online' ? onAllRows : (tab === 'today' ? toAllRows : histAll.allRows);
      const prN = basePool.filter((r) => normDept(r.dept) === 'PR').length;
      const qaN = basePool.filter((r) => normDept(r.dept) === 'QA').length;
      const sChip = (id, n) => { const el = $(id); if (el) el.textContent = '(' + n + ')'; };
      sChip('pbChipAllCnt', basePool.length);
      sChip('pbChipPrCnt', prN);
      sChip('pbChipQaCnt', qaN);
    }

    const sCnt = (id, n) => { const el = $(id); if (el) el.textContent = n; };
    sCnt('pbCntOnline', onRows.length);
    sCnt('pbCntToday', toRows.length);
    sCnt('pbCntHistory', hist.allRows.length);

    const sumEl = $('pbHistSummary');
    if (sumEl) {
      sumEl.innerHTML =
        '<span style="color:var(--text);background:var(--surface);border:1px solid var(--border);padding:2px 8px;border-radius:4px;">Total Unique: ' + hist.allRows.length + '</span>' +
        '<span style="color:#0f766e;background:#ccfbf1;padding:2px 8px;border-radius:4px;">OT Checked (\u22651\u00d7): ' + hist.otCheckedCount + '</span>';
    }

    const f = (rows) => q ? rows.filter((r) => r.id.indexOf(q) !== -1 || nameFor(r.id).toUpperCase().indexOf(q) !== -1 || areaFor(r.id).toUpperCase().indexOf(q) !== -1) : rows;
    const sub = $('pbSub'); if (sub) sub.textContent = status || ('Live \u2022 ' + dhakaDay());

    let activeRows = onRows;
    if (tab === 'today') activeRows = toRows;
    else if (tab === 'history') activeRows = histOtOnly ? hist.allRows.filter((r) => r.checkedOt) : hist.allRows;

    const rows = f(activeRows);
    if (!rows.length) {
      if (tab === 'history' && monthlyErr) {
        list.innerHTML = '<div class="empty-msg" style="padding:16px;text-align:center;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;margin:10px;font-size:12.5px;">' +
          '<strong>Firebase Rule Missing:</strong> ' + esc(monthlyErr) + '<br><small style="color:#7f1d1d;">Add <code>"monthly_users": {".read": true, ".write": true}</code> under <code>telemetry</code> in Firebase Realtime Database Rules.</small></div>';
        return;
      }
      list.innerHTML = '<div class="empty-msg" style="padding:18px;text-align:center;color:var(--muted);">' +
        (status && status.indexOf('Not') === 0 ? esc(status) : 'No records to show yet.') + '</div>';
      return;
    }
    list.innerHTML = rows.map((r) => {
      const nm = nameFor(r.id), ar = areaFor(r.id);
      const dCode = normDept(r.dept);
      const deptPill = dCode === 'QA'
        ? '<span style="background:#ccfbf1;color:#0f766e;font-weight:800;font-size:10.5px;padding:1px 5px;border-radius:4px;margin-right:4px;">QA</span>'
        : '<span style="background:#dbeafe;color:#1d4ed8;font-weight:800;font-size:10.5px;padding:1px 5px;border-radius:4px;margin-right:4px;">PR</span>';
      let meta = '';
      if (tab === 'online') {
        meta = esc(r.page || '') + ' \u2022 ' + agoTxt(now - (r.t || 0));
      } else if (tab === 'today') {
        meta = 'First ' + hhmm(r.first) + ' \u2022 Last ' + hhmm(r.last);
      } else {
        const badge = r.checkedOt
          ? '<span style="background:#dcfce7;color:#15803d;font-weight:800;padding:1px 6px;border-radius:4px;margin-left:4px;">OT \u00d7' + r.otChecks + '</span>'
          : '<span style="background:#f1f5f9;color:#64748b;font-weight:700;padding:1px 6px;border-radius:4px;margin-left:4px;">Visited</span>';
        meta = 'First ' + ddmm(r.first) + ' \u2022 Last ' + ddmm(r.last) + badge;
      }
      return '<div class="pb-row"><div class="pb-id">' + esc(r.id) + '</div><div class="pb-main"><div class="pb-name">' + esc(nm || ar || '\u2014') +
        '</div><div class="pb-meta">' + deptPill + (nm && ar ? esc(ar) + ' \u2022 ' : '') + meta + '</div></div></div>';
    }).join('');
  }

  function stopListening() {
    refs.forEach((r) => { try { r.off(); } catch (e) {} }); refs = [];
    if (timer) { clearInterval(timer); timer = null; }
  }
  function startListening() {
    stopListening();
    if (!isDeveloperPresenceAllowed()) return;
    checkins = {}; monthlyUsers = {}; monthlyErr = '';
    try {
      if (typeof firebase === 'undefined' || !firebase.database) { status = 'Not connected (Firebase unavailable)'; render(); return; }
      if (!firebase.apps.length) {
        const c = window.FIREBASE_TELEMETRY_CONFIG; if (!c) { status = 'Not connected'; render(); return; }
        firebase.initializeApp(c);
      }
      const db = firebase.database();
      const off = db.ref('.info/serverTimeOffset'); off.on('value', (s) => { offset = s.val() || 0; }); refs.push(off);
      const a = db.ref('telemetry/presence_ids');
      a.on('value', (s) => { online = s.val() || {}; status = 'Live \u2022 ' + new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka' }); render(); },
        () => { online = {}; status = 'Not authorised (check Firebase rules)'; render(); });
      refs.push(a);
      const c2 = db.ref('telemetry/checkins/' + dhakaDay());
      c2.on('value', (s) => { checkins = s.val() || {}; render(); }, () => { checkins = {}; });
      refs.push(c2);
      const mRef = db.ref('telemetry/monthly_users');
      mRef.on('value', (s) => { monthlyErr = ''; monthlyUsers = s.val() || {}; render(); }, (err) => {
        monthlyUsers = {};
        monthlyErr = (err && err.code) ? err.code : 'PERMISSION_DENIED on telemetry/monthly_users';
        render();
      });
      refs.push(mRef);
      timer = setInterval(render, 15000);
    } catch (e) { status = 'Not connected'; render(); }
  }

  window.isDeveloperPresenceAllowed = isDeveloperPresenceAllowed;
  window.isSuperDevSession = isSuperDevSession;
  window.getAllowedPresenceDeptScope = getAllowedDeptScope;

  window.syncPresenceBoardVisibility = function () {
    const dev = isDeveloperPresenceAllowed();
    const card = $('settingsTelemetryCard');
    if (card) card.style.display = dev ? '' : 'none';
    const btn = $('settingsPresenceBoardBtn');
    if (btn) {
      btn.style.display = dev ? '' : 'none';
      btn.textContent = isSuperDevSession() ? 'Developer activity (PR + QA)' : 'Department activity & history';
    }
    const pill = $('headerLiveActivePill');
    if (pill) {
      pill.style.cursor = dev ? 'pointer' : 'default';
      pill.setAttribute('aria-disabled', dev ? 'false' : 'true');
    }
    if (!dev && $('presenceBoardModal') && $('presenceBoardModal').classList.contains('open')) {
      window.closePresenceBoard();
    }
    if ($('presenceBoardModal')) sync();
    if (typeof window.telemetryRefreshCounts === 'function') window.telemetryRefreshCounts();
  };

  window.openPresenceBoard = function () {
    if (!isDeveloperPresenceAllowed()) return;
    ensureModal();
    const scope = getAllowedDeptScope();
    tab = 'online';
    deptFilter = (scope === 'ALL') ? 'all' : scope;
    q = '';
    histMonth = dhakaMonth();
    histOtOnly = false;
    status = 'Connecting\u2026';
    const s = $('pbSearch'); if (s) s.value = '';
    sync(); render();
    $('presenceBoardModal').classList.add('open');
    startListening();
    if (scope === 'ALL') loadCrossDeptNames();
  };
  window.closePresenceBoard = function () {
    const m = $('presenceBoardModal'); if (m) m.classList.remove('open');
    stopListening();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', window.syncPresenceBoardVisibility);
  } else {
    setTimeout(window.syncPresenceBoardVisibility, 0);
  }
})();
