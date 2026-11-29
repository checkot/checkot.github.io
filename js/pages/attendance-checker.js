/* ==========================================================================
   ATTENDANCE-CHECKER.JS — Daily Section & Executive Attendance Checker
   Option A: Clinical Teal Compact Dashboard (Visible to ALL users incl. Exec)
   Sorting: Present employees at top, Day Off / Absent employees at bottom.
   ========================================================================== */
(function () {
  'use strict';

  const MON_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MON_UPPER = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  let _attDateIso = '';
  let _attArea = 'all';
  let _attStatusFilter = 'all'; // 'all' | 'present' | 'absent' | 'night'
  let _attSub = 'all';
  let _attQuery = '';
  let _attMonthCache = Object.create(null);
  let _attCurrentRows = [];
  let _attLastLoadedYm = '';
  let _attLoadSeq = 0;

  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function dhakaTodayIso() {
    return new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function isoToDisplay(iso) {
    const p = String(iso || '').split('-');
    if (p.length !== 3) return iso || '—';
    const y = parseInt(p[0], 10), m = parseInt(p[1], 10) - 1, d = parseInt(p[2], 10);
    const dt = new Date(Date.UTC(y, m, d));
    const dow = DAY_NAMES[dt.getUTCDay()] || '';
    return `${dow}, ${String(d).padStart(2, '0')} ${MON_NAMES[m] || p[1]} ${y}`;
  }

  function isoToDailyKey(iso) {
    const p = String(iso || '').split('-');
    if (p.length !== 3) return '';
    const mIdx = (parseInt(p[1], 10) || 1) - 1;
    return `${p[2]}-${MON_UPPER[mIdx] || p[1]}-${p[0]}`;
  }

  function shiftIsoDays(iso, delta) {
    const p = String(iso || dhakaTodayIso()).split('-');
    const dt = new Date(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10) + delta));
    return dt.toISOString().slice(0, 10);
  }

  function isWeekendIso(iso) {
    const p = String(iso || '').split('-');
    if (p.length !== 3) return false;
    const dow = new Date(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10))).getUTCDay();
    return dow === 4 || dow === 5; // Thu / Fri weekly off at RPPF
  }

  function parseDailyRow(row) {
    if (!row) return null;
    if (Array.isArray(row)) {
      const regDuty = Number(row[4]) || 0;
      const doDuty = Number(row[6]) || 0;
      const holDuty = Number(row[8]) || 0;
      return {
        date: String(row[0] || '').toUpperCase().trim(),
        day: String(row[1] || '').trim(),
        inTime: String(row[2] || '').trim(),
        outTime: String(row[3] || '').trim(),
        duty: Number((regDuty + doDuty + holDuty).toFixed(2)),
        ot: Number(((Number(row[5]) || 0) + (Number(row[7]) || 0) + (Number(row[9]) || 0)).toFixed(2)),
        night: Number(row[10]) === 1,
        shift: String(row[11] || '').trim().toUpperCase(),
        isHolidayDuty: holDuty > 0,
        isDoDuty: doDuty > 0
      };
    }
    const regDuty = Number(row.regDuty ?? row.duty ?? 0) || 0;
    const doDuty = Number(row.doDuty ?? 0) || 0;
    const holDuty = Number(row.holDuty ?? 0) || 0;
    return {
      date: String(row.date || '').toUpperCase().trim(),
      day: String(row.day || '').trim(),
      inTime: String(row.in ?? row.inTime ?? '').trim(),
      outTime: String(row.out ?? row.outTime ?? '').trim(),
      duty: Number((regDuty + doDuty + holDuty).toFixed(2)),
      ot: Number(row.ot ?? 0) || 0,
      night: Boolean(row.night),
      shift: String(row.shift || '').trim().toUpperCase(),
      isHolidayDuty: holDuty > 0,
      isDoDuty: doDuty > 0
    };
  }

  function shortTime(t) {
    return String(t || '').replace(/^(\d{2}:\d{2}):\d{2}$/, '$1');
  }

  function timeToMins(t) {
    const m = String(t || '').match(/^(\d{1,2}):(\d{2})/);
    return m ? (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) : 9999;
  }

  function getDept() {
    try { return (typeof getClientDepartment === 'function' && getClientDepartment()) || 'PR'; } catch (e) { return 'PR'; }
  }

  async function loadMonthEmployees(ym) {
    const dept = getDept();
    const key = `${dept}_${ym}`;
    if (_attMonthCache[key]) return _attMonthCache[key];

    // Reuse main app memory cache if already loaded for current dept
    if (typeof monthIndexMemoryCache !== 'undefined' && monthIndexMemoryCache && Array.isArray(monthIndexMemoryCache[ym]) && monthIndexMemoryCache[ym].length) {
      _attMonthCache[key] = monthIndexMemoryCache[ym];
      return _attMonthCache[key];
    }

    const base = (typeof REMOTE_BASE_URL !== 'undefined' && REMOTE_BASE_URL) ? REMOTE_BASE_URL : './';
    const relPath = dept === 'QA' ? `data/qa/${ym}.json` : `data/${ym}.json`;
    const urls = [relPath, base.replace(/\/?$/, '/') + relPath];
    for (let i = 0; i < urls.length; i++) {
      try {
        const res = await fetch(urls[i], { cache: 'no-cache' });
        if (res && res.ok) {
          const json = await res.json();
          const list = Array.isArray(json) ? json : (Array.isArray(json && json.employees) ? json.employees : []);
          _attMonthCache[key] = list;
          return list;
        }
      } catch (e) {}
    }
    return [];
  }

  function findLatestDateInList(emps, ym) {
    let best = '';
    const monMap = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
    (emps || []).slice(0, 40).forEach((e) => {
      (e && Array.isArray(e.daily) ? e.daily : []).forEach((r) => {
        const pr = parseDailyRow(r);
        if (!pr || (!pr.inTime && !pr.outTime && pr.duty <= 0)) return;
        const m = pr.date.match(/^(\d{2})-([A-Z]{3})-(\d{4})$/);
        if (!m || !monMap[m[2]]) return;
        const iso = `${m[3]}-${monMap[m[2]]}-${m[1]}`;
        if (iso > best) best = iso;
      });
    });
    return best || `${ym}-01`;
  }

  function getExecAreaKey() {
    const dept = getDept();
    try {
      if (typeof getExecAreaForDept === 'function') {
        const ea = getExecAreaForDept(dept);
        if (ea) return ea;
      }
    } catch (err) {}
    return dept === 'QA' ? 'Executives' : 'Overall';
  }

  function resolveAreaForEmp(e) {
    try {
      if (typeof getAreaForId === 'function') {
        const a = getAreaForId(e.id, true);
        if (a) return a;
      }
    } catch (err) {}
    if (e && e.area) return e.area;
    return 'Not on the list';
  }

  function isExecEmp(e, area) {
    const execArea = getExecAreaKey();
    if (area === execArea || area === 'Overall' || area === 'Executives') return true;
    try {
      const uid = String(e && e.id || '').toUpperCase().trim();
      const d = (typeof AREA_DETAILS !== 'undefined' && AREA_DETAILS && AREA_DETAILS[uid]) || null;
      if (d && d.t === 'EXEC') return true;
    } catch (err) {}
    return false;
  }

  function computeAttendanceForDate(emps, iso) {
    const targetKey = isoToDailyKey(iso);
    const weekend = isWeekendIso(iso);
    const execAreaKey = getExecAreaKey();
    const rows = [];

    function isAttendanceEligible(e, area, exec) {
      if (!e || !e.id) return false;
      if (e.isRppf === false) return false;
      if (!area || area === 'Not on the list' || area === 'Other facility' || area === 'Unassigned') return false;
      try {
        if (typeof isPoolArea === 'function' && isPoolArea(area)) return false;
        if (typeof getRealAreasForDept === 'function') {
          const real = getRealAreasForDept(getDept());
          if (Array.isArray(real) && real.length && real.indexOf(area) < 0) return false;
        }
      } catch (err) {}
      // Listed members in a real department section (including Executives in Overall/Executives
      // and Officer A/B in Packing Hall even on older months where valid:false was stored) are eligible.
      return true;
    }

    (emps || []).forEach((e) => {
      if (!e || !e.id) return;
      const area = resolveAreaForEmp(e);
      const exec = isExecEmp(e, area);
      if (!isAttendanceEligible(e, area, exec)) return;
      let sub = e.sub || '';
      try {
        const m = typeof getEmpMeta === 'function' ? getEmpMeta(e.id) : null;
        if (m && m.sub) sub = m.sub;
      } catch (err) {}

      let matched = null;
      const daily = Array.isArray(e.daily) ? e.daily : [];
      for (let i = 0; i < daily.length; i++) {
        const p = parseDailyRow(daily[i]);
        if (p && p.date === targetKey) { matched = p; break; }
      }

      const hasPunch = Boolean(matched && (matched.inTime || matched.outTime || matched.duty > 0));
      const isNight = Boolean(hasPunch && (matched.night || matched.shift === 'DN' || matched.shift === 'N'));
      let status = 'absent';
      let badgeText = weekend ? 'Day Off' : 'Absent';
      let badgeCls = weekend ? 'off' : 'absent';

      if (hasPunch) {
        status = 'present';
        if (isNight) {
          badgeText = matched.shift === 'DN' ? 'DN' : 'Night';
          badgeCls = 'night';
        } else if (matched.isHolidayDuty) {
          badgeText = 'Hol';
          badgeCls = 'hol';
        } else if (matched.isDoDuty) {
          badgeText = 'DO';
          badgeCls = 'do';
        } else {
          badgeText = matched.shift || 'G';
          badgeCls = 'present';
        }
      } else if (weekend) {
        status = 'off';
      }

      rows.push({
        id: e.id,
        name: e.name || e.id,
        grade: e.grade || '',
        area: exec ? execAreaKey : area,
        rawArea: area,
        sub: sub,
        isExec: exec,
        status: status, // 'present' | 'off' | 'absent'
        isNight: isNight,
        inTime: matched ? shortTime(matched.inTime) : '',
        outTime: matched ? shortTime(matched.outTime) : '',
        duty: matched ? matched.duty : 0,
        ot: matched ? matched.ot : 0,
        badgeText: badgeText,
        badgeCls: badgeCls,
        inMins: matched ? timeToMins(matched.inTime) : 9999
      });
    });

    // User's exact sort rule: Present FIRST (sorted by punch-in time / name), Day Off / Absent AT THE BOTTOM
    rows.sort((a, b) => {
      const rankA = a.status === 'present' ? 0 : (a.status === 'off' ? 1 : 2);
      const rankB = b.status === 'present' ? 0 : (b.status === 'off' ? 1 : 2);
      if (rankA !== rankB) return rankA - rankB;
      if (rankA === 0 && a.inMins !== b.inMins) return a.inMins - b.inMins;
      return String(a.name).localeCompare(String(b.name));
    });

    return rows;
  }

  function renderSectionBar() {
    const bar = $('attAreaSegBar');
    if (!bar) return;
    const dept = getDept();
    const btns = [{ key: 'all', label: 'All' }];
    if (dept === 'QA') {
      const qaAreas = [...new Set(_attCurrentRows.filter(r => !r.isExec && r.area && r.area !== 'Unassigned').map(r => r.area))].sort();
      qaAreas.slice(0, 3).forEach(a => btns.push({ key: a, label: a.split(' ')[0] }));
      btns.push({ key: getExecAreaKey(), label: 'Exec' });
    } else {
      btns.push({ key: 'Solid Production', label: 'Solid' });
      btns.push({ key: 'Softgel Production', label: 'SG' });
      btns.push({ key: 'Packing Hall', label: 'Packing' });
      btns.push({ key: getExecAreaKey(), label: 'Exec' });
    }
    if (!btns.some(b => b.key === _attArea)) _attArea = 'all';
    bar.innerHTML = btns.map(b =>
      `<button type="button" class="att-seg-btn${_attArea === b.key ? ' active' : ''}" onclick="setAttArea('${esc(b.key)}')">${esc(b.label)}</button>`
    ).join('');
  }

  function renderSubFilter() {
    const sel = $('attSubFilter');
    if (!sel) return;
    const scoped = _attCurrentRows.filter(r => _attArea === 'all' || r.area === _attArea);
    const subs = [...new Set(scoped.map(r => r.sub).filter(Boolean))].sort();
    if (!subs.length) {
      sel.style.display = 'none';
      _attSub = 'all';
      return;
    }
    sel.style.display = '';
    if (_attSub !== 'all' && !subs.includes(_attSub)) _attSub = 'all';
    sel.innerHTML = '<option value="all">Sub-section</option>' + subs.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
    sel.value = _attSub;
  }

  function renderAttendanceList() {
    const listEl = $('attListBody');
    const lblEl = $('attDateLabel');
    const inpEl = $('attDateInput');
    if (lblEl) lblEl.textContent = isoToDisplay(_attDateIso);
    if (inpEl && inpEl.value !== _attDateIso) inpEl.value = _attDateIso;

    renderSectionBar();
    renderSubFilter();

    const q = _attQuery.trim().toUpperCase();
    const baseScoped = _attCurrentRows.filter(r =>
      (_attArea === 'all' || r.area === _attArea) &&
      (_attSub === 'all' || r.sub === _attSub) &&
      (!q || r.id.toUpperCase().includes(q) || r.name.toUpperCase().includes(q) || r.grade.toUpperCase().includes(q))
    );

    const presentCnt = baseScoped.filter(r => r.status === 'present').length;
    const absentCnt = baseScoped.filter(r => r.status !== 'present').length;
    const nightCnt = baseScoped.filter(r => r.isNight).length;

    const pEl = $('attKpiPresentCnt'); if (pEl) pEl.textContent = String(presentCnt);
    const aEl = $('attKpiAbsentCnt'); if (aEl) aEl.textContent = String(absentCnt);
    const nEl = $('attKpiNightCnt'); if (nEl) nEl.textContent = String(nightCnt);
    const aLbl = $('attKpiAbsentLbl'); if (aLbl) aLbl.textContent = isWeekendIso(_attDateIso) ? 'Day Off' : 'Absent';

    ['present', 'absent', 'night'].forEach(k => {
      const card = $('attKpi_' + k);
      if (card) card.classList.toggle('active', _attStatusFilter === k);
    });

    const visible = baseScoped.filter(r => {
      if (_attStatusFilter === 'present') return r.status === 'present';
      if (_attStatusFilter === 'absent') return r.status !== 'present';
      if (_attStatusFilter === 'night') return r.isNight;
      return true;
    });

    if (!listEl) return;
    if (!visible.length) {
      listEl.innerHTML = `<div class="empty-msg" style="padding:20px;text-align:center;color:var(--muted);">No attendance records found for ${esc(isoToDisplay(_attDateIso))}.</div>`;
      return;
    }

    const ym = _attDateIso.slice(0, 7);
    const areaShort = (a) => a === 'Packing Hall' ? 'Packing' : a === 'Solid Production' ? 'Solid' : a === 'Softgel Production' ? 'SG' : (a === 'Overall' || a === 'Executives') ? 'Exec' : a;

    listEl.innerHTML = visible.map((r) => {
      const subBits = [r.id, r.sub || areaShort(r.area), r.grade].filter(Boolean).join(' · ');
      const rightHtml = r.status === 'present'
        ? `<div class="att-time-line">${esc(r.inTime || '—')} – ${esc(r.outTime || '—')}</div>
           <div class="att-meta-right"><span class="att-hrs">${r.duty ? r.duty.toFixed(1) + 'h' : '—'}</span><span class="att-badge ${r.badgeCls}">${esc(r.badgeText)}</span></div>`
        : `<span class="att-badge ${r.badgeCls}">${esc(r.badgeText)}</span>`;
      return `<div class="att-row ${r.status !== 'present' ? 'is-off' : ''}" onclick="openFullEmployeeReport('${esc(r.id)}', '${esc(ym)}')">
        <div class="att-row-left">
          <div class="att-emp-name">${esc(r.name)}</div>
          <div class="att-emp-sub">${esc(subBits)}</div>
        </div>
        <div class="att-row-right">${rightHtml}</div>
      </div>`;
    }).join('');
  }

  async function loadAndRenderForDate(iso) {
    const seq = ++_attLoadSeq;
    _attDateIso = iso;
    const ym = iso.slice(0, 7);
    const listEl = $('attListBody');
    if (listEl && _attLastLoadedYm !== ym) {
      listEl.innerHTML = '<div class="empty-msg" style="padding:20px;text-align:center;color:var(--muted);">Loading attendance…</div>';
    }
    const emps = await loadMonthEmployees(ym);
    if (seq !== _attLoadSeq) return;
    _attLastLoadedYm = ym;
    _attCurrentRows = computeAttendanceForDate(emps, iso);
    renderAttendanceList();
  }

  async function initAttendanceCheckerPage() {
    if (typeof loadAreaMap === 'function') {
      try { await loadAreaMap(); } catch (e) {}
    }
    if (!_attDateIso) {
      const today = dhakaTodayIso();
      const curYm = (typeof getCurrentMonth === 'function' && getCurrentMonth()) || today.slice(0, 7);
      const emps = await loadMonthEmployees(curYm);
      _attLastLoadedYm = curYm;
      const latest = findLatestDateInList(emps, curYm);
      _attDateIso = (today.slice(0, 7) === curYm && latest >= today) ? today : latest;
      _attCurrentRows = computeAttendanceForDate(emps, _attDateIso);
      renderAttendanceList();
      return;
    }
    await loadAndRenderForDate(_attDateIso);
  }

  function shiftAttDate(delta) {
    loadAndRenderForDate(shiftIsoDays(_attDateIso || dhakaTodayIso(), delta));
  }

  function onAttDatePicked(val) {
    if (!val || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return;
    loadAndRenderForDate(val);
  }

  function setAttArea(area) {
    _attArea = area || 'all';
    _attSub = 'all';
    renderAttendanceList();
  }

  function toggleAttStatusFilter(st) {
    _attStatusFilter = (_attStatusFilter === st) ? 'all' : st;
    renderAttendanceList();
  }

  function onAttSubChange(val) {
    _attSub = val || 'all';
    renderAttendanceList();
  }

  function onAttSearchInput(val) {
    _attQuery = String(val || '');
    renderAttendanceList();
  }

  function copyAttSummary() {
    const scoped = _attCurrentRows.filter(r => (_attArea === 'all' || r.area === _attArea) && (_attSub === 'all' || r.sub === _attSub));
    const pres = scoped.filter(r => r.status === 'present');
    const abs = scoped.filter(r => r.status !== 'present');
    const secName = _attArea === 'all' ? 'All Sections' : ((_attArea === 'Overall' || _attArea === 'Executives') ? 'Executives' : _attArea);
    const lines = [
      `Attendance — ${isoToDisplay(_attDateIso)} (${secName})`,
      `Present: ${pres.length} | ${isWeekendIso(_attDateIso) ? 'Day Off' : 'Absent'}: ${abs.length}`,
      ''
    ];
    if (pres.length) {
      lines.push('Present:');
      pres.forEach((r, i) => lines.push(`${i + 1}. ${r.name} (${r.id}) — ${r.inTime || '—'}–${r.outTime || '—'} [${r.badgeText}]`));
    }
    if (abs.length) {
      lines.push('', isWeekendIso(_attDateIso) ? 'Day Off:' : 'Absent:');
      abs.forEach((r, i) => lines.push(`${i + 1}. ${r.name} (${r.id})`));
    }
    const text = lines.join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        if (typeof showToast === 'function') showToast('Attendance summary copied!', 'ok');
      }).catch(() => {});
    }
  }

  window.initAttendanceCheckerPage = initAttendanceCheckerPage;
  window.shiftAttDate = shiftAttDate;
  function openAttDatePicker() {
    const inp = $('attDateInput');
    if (!inp) return;
    try {
      if (typeof inp.showPicker === 'function') {
        inp.showPicker();
        return;
      }
    } catch (e) {}
    try { inp.focus(); inp.click(); } catch (e) {}
  }

  window.openAttDatePicker = openAttDatePicker;
  window.onAttDatePicked = onAttDatePicked;
  window.setAttArea = setAttArea;
  window.toggleAttStatusFilter = toggleAttStatusFilter;
  window.onAttSubChange = onAttSubChange;
  window.onAttSearchInput = onAttSearchInput;
  window.copyAttSummary = copyAttSummary;
  window._computeAttendanceForDate = computeAttendanceForDate;
})();
