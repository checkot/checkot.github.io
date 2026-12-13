/* ==========================================================================
   ATTENDANCE-CHECKER.JS — Daily Section & Executive Attendance Checker
   Accurate 4-state daily reflection:
     Present | Night Rest | Leave / Holiday / Day Off | True Absent
   Merges monthly punch data + previous-day night rest (incl. month boundary)
   + areas.json full headcount & holidays + absent.json leaves/reasons.
   Includes WhatsApp Copy, Excel (.csv) Export, and Print Sheet.
   ========================================================================== */
(function () {
  'use strict';

  const MON_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MON_UPPER = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  let _attDateIso = '';
  let _attArea = 'all';
  let _attStatusFilter = 'all'; // 'all' | 'present' | 'rest' | 'off' | 'absent' | 'night'
  let _attSub = 'all';
  let _attQuery = '';
  let _attMonthCache = Object.create(null);
  let _attAbsentCache = null;
  let _attCurrentRows = [];
  let _attDayContext = { isWeekend: false, isHoliday: false, holidayLabel: '' };
  let _attLastLoadedKey = '';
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

  function shortTime(t) {
    return String(t || '').replace(/^(\d{2}:\d{2}):\d{2}$/, '$1');
  }

  function timeToMins(t) {
    const m = String(t || '').match(/^(\d{1,2}):(\d{2})/);
    return m ? (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) : 9999;
  }

  function isOvernightPunch(inT, outT) {
    const im = timeToMins(inT);
    const om = timeToMins(outT);
    if (im >= 9999 || om >= 9999) return false;
    return om < im && om <= 9 * 60 + 30 && im >= 6 * 60;
  }

  function parseDailyRow(row) {
    if (!row) return null;
    if (Array.isArray(row)) {
      const regDuty = Number(row[4]) || 0;
      const doDuty = Number(row[6]) || 0;
      const holDuty = Number(row[8]) || 0;
      const inTime = String(row[2] || '').trim();
      const outTime = String(row[3] || '').trim();
      const shift = String(row[11] || '').trim().toUpperCase();
      const night = Number(row[10]) === 1 || shift === 'DN' || shift === 'N' || shift.includes('NIGHT') || isOvernightPunch(inTime, outTime);
      return {
        date: String(row[0] || '').toUpperCase().trim(),
        day: String(row[1] || '').trim(),
        inTime,
        outTime,
        duty: Number((regDuty + doDuty + holDuty).toFixed(2)),
        ot: Number(((Number(row[5]) || 0) + (Number(row[7]) || 0) + (Number(row[9]) || 0)).toFixed(2)),
        night,
        shift,
        isHolidayDuty: holDuty > 0,
        isDoDuty: doDuty > 0
      };
    }
    const regDuty = Number(row.regDuty ?? row.duty ?? 0) || 0;
    const doDuty = Number(row.doDuty ?? 0) || 0;
    const holDuty = Number(row.holDuty ?? 0) || 0;
    const inTime = String(row.in ?? row.inTime ?? '').trim();
    const outTime = String(row.out ?? row.outTime ?? '').trim();
    const shift = String(row.shift || '').trim().toUpperCase();
    const night = Boolean(row.night) || shift === 'DN' || shift === 'N' || shift.includes('NIGHT') || isOvernightPunch(inTime, outTime);
    return {
      date: String(row.date || '').toUpperCase().trim(),
      day: String(row.day || '').trim(),
      inTime,
      outTime,
      duty: Number((regDuty + doDuty + holDuty).toFixed(2)),
      ot: Number(row.ot ?? 0) || 0,
      night,
      shift,
      isHolidayDuty: holDuty > 0,
      isDoDuty: doDuty > 0
    };
  }

  function getDept() {
    try { return (typeof getClientDepartment === 'function' && getClientDepartment()) || 'PR'; } catch (e) { return 'PR'; }
  }

  async function loadMonthEmployees(ym) {
    if (!ym) return [];
    const dept = getDept();
    const key = `${dept}_${ym}`;
    if (_attMonthCache[key]) return _attMonthCache[key];

    if (typeof fetchMonthWithStatus === 'function') {
      try {
        const res = await fetchMonthWithStatus(ym, { forceFresh: false, persist: true, retries: 1, allowSlimFallback: false });
        const payload = res && res.data ? res.data : res;
        const list = Array.isArray(payload) ? payload : (Array.isArray(payload && payload.employees) ? payload.employees : []);
        if (list.length) {
          _attMonthCache[key] = list;
          return list;
        }
      } catch (e) {}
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

  async function loadAbsentData() {
    if (typeof ABSENT_STORE !== 'undefined' && ABSENT_STORE && (Array.isArray(ABSENT_STORE.longTermLeaves) || ABSENT_STORE.byDate)) {
      if ((ABSENT_STORE.longTermLeaves && ABSENT_STORE.longTermLeaves.length) || (ABSENT_STORE.byDate && Object.keys(ABSENT_STORE.byDate).length)) {
        _attAbsentCache = ABSENT_STORE;
        return _attAbsentCache;
      }
    }
    if (_attAbsentCache) return _attAbsentCache;
    if (typeof loadAbsentStore === 'function') {
      try {
        await loadAbsentStore();
        if (typeof ABSENT_STORE !== 'undefined' && ABSENT_STORE) {
          _attAbsentCache = ABSENT_STORE;
          return _attAbsentCache;
        }
      } catch (e) {}
    }
    const base = (typeof REMOTE_BASE_URL !== 'undefined' && REMOTE_BASE_URL) ? REMOTE_BASE_URL : './';
    const urls = ['absent.json', base.replace(/\/?$/, '/') + 'absent.json'];
    for (let i = 0; i < urls.length; i++) {
      try {
        const res = await fetch(urls[i], { cache: 'no-cache' });
        if (res && res.ok) {
          _attAbsentCache = await res.json();
          return _attAbsentCache;
        }
      } catch (e) {}
    }
    _attAbsentCache = { byDate: {}, longTermLeaves: [] };
    return _attAbsentCache;
  }

  function findLatestDateInList(emps, ym) {
    let best = '';
    const monMap = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
    (emps || []).forEach((e) => {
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

  function getRealAreasList() {
    const dept = getDept();
    try {
      if (typeof getRealAreasForDept === 'function') {
        const real = getRealAreasForDept(dept);
        if (Array.isArray(real) && real.length) return real;
      }
    } catch (err) {}
    return dept === 'QA'
      ? ['IPQC PR', 'IPQC Pack', 'Documentation', 'Executives']
      : ['Solid Production', 'Softgel Production', 'Packing Hall', 'Overall'];
  }

  function resolveAreaForId(id, fallbackArea) {
    try {
      if (typeof getAreaForId === 'function') {
        const a = getAreaForId(id, true);
        if (a) return a;
      }
    } catch (err) {}
    if (typeof AREA_MAP !== 'undefined' && AREA_MAP) {
      const u = String(id || '').toUpperCase().trim();
      if (AREA_MAP[u]) return AREA_MAP[u];
    }
    return fallbackArea || 'Not on the list';
  }

  function isExecId(id, area) {
    const execArea = getExecAreaKey();
    if (area === execArea || area === 'Overall' || area === 'Executives') return true;
    try {
      const uid = String(id || '').toUpperCase().trim();
      const d = (typeof AREA_DETAILS !== 'undefined' && AREA_DETAILS && AREA_DETAILS[uid]) || null;
      if (d && d.t === 'EXEC') return true;
    } catch (err) {}
    return false;
  }

  function isHolidayIso(iso, emps) {
    const targetKey = isoToDailyKey(iso);
    const ym = iso.slice(0, 7);
    try {
      const hol = (typeof window !== 'undefined' && window.PLANT_HOLIDAYS) || (typeof AREA_DATA !== 'undefined' && AREA_DATA && AREA_DATA.holidays) || null;
      if (hol) {
        const cancelled = Array.isArray(hol.cancelled) ? hol.cancelled.map(x => String(x).toUpperCase().trim()) : [];
        if (cancelled.includes(targetKey) || cancelled.includes(iso)) return false;
        const custom = Array.isArray(hol.custom) ? hol.custom.map(x => String(x).toUpperCase().trim()) : [];
        if (custom.includes(targetKey) || custom.includes(iso)) return true;
        const byM = hol.byMonth && Array.isArray(hol.byMonth[ym]) ? hol.byMonth[ym].map(x => String(x).toUpperCase().trim()) : [];
        if (byM.includes(targetKey) || byM.includes(iso)) return true;
      }
      // Shared BASE_GOVT_HOLS with Work Log (js/calculations/attendance.js) so both screens stay 100% aligned
      const baseGovt = (typeof window !== 'undefined' && window.BASE_GOVT_HOLS) || null;
      if (baseGovt) {
        const shortKey = targetKey.slice(0, 6); // DD-MON
        if (baseGovt[targetKey] || baseGovt[shortKey]) return true;
      }
    } catch (e) {}

    // Fallback: if >= 40% of present employees on this date have holDuty > 0, treat date as Public Holiday
    let pres = 0, holCnt = 0;
    (emps || []).forEach((e) => {
      const daily = Array.isArray(e && e.daily) ? e.daily : [];
      for (let i = 0; i < daily.length; i++) {
        const p = parseDailyRow(daily[i]);
        if (p && p.date === targetKey && (p.inTime || p.outTime || p.duty > 0)) {
          pres++;
          if (p.isHolidayDuty) holCnt++;
          break;
        }
      }
    });
    return pres >= 3 && (holCnt / pres) >= 0.4;
  }

  function buildLeaveMaps(absentStore, iso) {
    const longLeaveById = Object.create(null);
    const dailyNoteById = Object.create(null);
    if (!absentStore) return { longLeaveById, dailyNoteById };

    (Array.isArray(absentStore.longTermLeaves) ? absentStore.longTermLeaves : []).forEach((lv) => {
      if (!lv || !lv.id) return;
      if (String(lv.status || 'Active').toLowerCase() === 'ended') return;
      const start = String(lv.startDate || '').slice(0, 10);
      const end = String(lv.endDate || '').slice(0, 10);
      if (start && iso < start) return;
      if (end && iso > end) return;
      const uid = String(lv.id).toUpperCase().trim();
      longLeaveById[uid] = lv;
    });

    const dayList = (absentStore.byDate && Array.isArray(absentStore.byDate[iso])) ? absentStore.byDate[iso] : [];
    dayList.forEach((item) => {
      if (!item) return;
      const uid = String(typeof item === 'string' ? item : (item.id || '')).toUpperCase().trim();
      if (!uid) return;
      const reason = typeof item === 'object' ? (item.reason || item.type || item.note || '') : '';
      dailyNoteById[uid] = reason || 'Logged Absent';
    });

    return { longLeaveById, dailyNoteById };
  }

  function buildPrevNightSet(emps, prevEmps, prevIso) {
    const prevKey = isoToDailyKey(prevIso);
    const set = new Set();
    const scan = (list) => {
      (list || []).forEach((e) => {
        if (!e || !e.id) return;
        const uid = String(e.id).toUpperCase().trim();
        let found = false;
        const daily = Array.isArray(e.daily) ? e.daily : [];
        for (let i = 0; i < daily.length; i++) {
          const p = parseDailyRow(daily[i]);
          if (p && p.date === prevKey) {
            if (p.night) { set.add(uid); found = true; }
            break;
          }
        }
        if (!found && Array.isArray(e.nightDays)) {
          if (e.nightDays.some(d => String(d || '').toUpperCase().trim() === prevKey)) {
            set.add(uid);
          }
        }
      });
    };
    scan(emps);
    if (prevEmps && prevEmps !== emps) scan(prevEmps);
    return set;
  }

  function computeAttendanceForDate(emps, iso, opts) {
    opts = opts || {};
    const targetKey = isoToDailyKey(iso);
    const prevIso = shiftIsoDays(iso, -1);
    const weekend = isWeekendIso(iso);
    const holiday = isHolidayIso(iso, emps);
    const execAreaKey = getExecAreaKey();
    const realAreas = getRealAreasList();
    const prevNightSet = buildPrevNightSet(emps, opts.prevEmps || null, prevIso);
    const { longLeaveById, dailyNoteById } = buildLeaveMaps(opts.absentStore || _attAbsentCache, iso);

    _attDayContext = {
      isWeekend: weekend,
      isHoliday: holiday,
      holidayLabel: holiday ? 'Public Holiday' : (weekend ? 'Weekly Off' : '')
    };

    // Index previous month employee names for fallback when a listed employee has no punch in current month
    const nameFallback = Object.create(null);
    const gradeFallback = Object.create(null);
    (opts.prevEmps || []).forEach((e) => {
      if (!e || !e.id) return;
      const u = String(e.id).toUpperCase().trim();
      if (e.name) nameFallback[u] = e.name;
      if (e.grade) gradeFallback[u] = e.grade;
    });
    Object.keys(longLeaveById).forEach((u) => {
      const lv = longLeaveById[u];
      if (lv.name && !nameFallback[u]) nameFallback[u] = lv.name;
      if (lv.designation && !gradeFallback[u]) gradeFallback[u] = lv.designation;
    });

    const empById = Object.create(null);
    const rows = [];

    function isEligibleArea(area) {
      if (!area || area === 'Not on the list' || area === 'Other facility' || area === 'Unassigned') return false;
      try { if (typeof isPoolArea === 'function' && isPoolArea(area)) return false; } catch (e) {}
      return realAreas.indexOf(area) >= 0;
    }

    function addEmployeeRow(id, rawEmp, area) {
      const uid = String(id || '').toUpperCase().trim();
      if (!uid || empById[uid]) return;
      if (rawEmp && rawEmp.isRppf === false) return;
      if (!isEligibleArea(area)) return;
      empById[uid] = true;

      const exec = isExecId(uid, area);
      let sub = (rawEmp && rawEmp.sub) || (longLeaveById[uid] && longLeaveById[uid].sub) || '';
      try {
        const m = typeof getEmpMeta === 'function' ? getEmpMeta(uid) : null;
        if (m && m.sub) sub = m.sub;
        else if (!sub && typeof AREA_DETAILS !== 'undefined' && AREA_DETAILS && AREA_DETAILS[uid] && AREA_DETAILS[uid].s) {
          sub = AREA_DETAILS[uid].s;
        }
      } catch (err) {}

      let matched = null;
      const daily = (rawEmp && Array.isArray(rawEmp.daily)) ? rawEmp.daily : [];
      for (let i = 0; i < daily.length; i++) {
        const p = parseDailyRow(daily[i]);
        if (p && p.date === targetKey) { matched = p; break; }
      }

      const hasPunch = Boolean(matched && (matched.inTime || matched.outTime || matched.duty > 0));
      const isNight = Boolean(hasPunch && matched.night);
      const isMissingOut = Boolean(hasPunch && matched.inTime && !matched.outTime);
      const isLate = Boolean(hasPunch && !isNight && matched.inTime && timeToMins(matched.inTime) > (8 * 60 + 5));
      const hadPrevNight = prevNightSet.has(uid);
      const longLv = longLeaveById[uid] || null;
      const dailyNote = dailyNoteById[uid] || '';

      let status = 'absent'; // 'present' | 'rest' | 'off' | 'absent'
      let badgeText = 'Absent';
      let badgeCls = 'absent';
      let noteText = '';

      if (hasPunch) {
        status = 'present';
        if (isNight) {
          badgeText = matched.shift === 'DN' ? 'DN' : 'Night';
          badgeCls = 'night';
        } else if (matched.isHolidayDuty || holiday) {
          badgeText = 'Hol';
          badgeCls = 'hol';
        } else if (matched.isDoDuty || weekend) {
          badgeText = 'DO';
          badgeCls = 'do';
        } else {
          badgeText = matched.shift || 'G';
          badgeCls = 'present';
        }
        if (isMissingOut) noteText = 'No Out';
        else if (isLate) noteText = 'Late';
      } else if (longLv) {
        status = 'off';
        const lvType = String(longLv.type || longLv.category || 'Leave');
        badgeText = lvType.toLowerCase().includes('maternity') ? 'ML' : 'Leave';
        badgeCls = 'leave';
        noteText = lvType;
      } else if (hadPrevNight) {
        status = 'rest';
        badgeText = 'Night Rest';
        badgeCls = 'rest';
        noteText = 'After night shift';
      } else if (holiday) {
        status = 'off';
        badgeText = 'Holiday';
        badgeCls = 'hol';
      } else if (weekend) {
        status = 'off';
        badgeText = 'Day Off';
        badgeCls = 'off';
      } else if (dailyNote && /leave|sick|casual|annual|medical|train/i.test(dailyNote)) {
        status = 'off';
        badgeText = 'Leave';
        badgeCls = 'leave';
        noteText = dailyNote;
      } else {
        status = 'absent';
        badgeText = 'Absent';
        badgeCls = 'absent';
        if (dailyNote) noteText = dailyNote;
      }

      const empName = (rawEmp && rawEmp.name) || nameFallback[uid] || uid;
      const empGrade = (rawEmp && rawEmp.grade) || gradeFallback[uid] || '';

      rows.push({
        id: uid,
        name: empName,
        grade: empGrade,
        area: exec ? execAreaKey : area,
        rawArea: area,
        sub,
        isExec: exec,
        status,
        isNight,
        isLate,
        isMissingOut,
        inTime: matched ? shortTime(matched.inTime) : '',
        outTime: matched ? shortTime(matched.outTime) : '',
        duty: matched ? matched.duty : 0,
        ot: matched ? matched.ot : 0,
        badgeText,
        badgeCls,
        noteText,
        inMins: matched ? timeToMins(matched.inTime) : 9999
      });
    }

    // 1. Add all employees present in the month's JSON file
    (emps || []).forEach((e) => {
      if (!e || !e.id) return;
      const area = resolveAreaForId(e.id, e.area);
      addEmployeeRow(e.id, e, area);
    });

    // 2. Merge listed employees from AREA_MAP who had 0 punches in this month (e.g. long leave / continuous absent)
    if (typeof AREA_MAP !== 'undefined' && AREA_MAP) {
      Object.keys(AREA_MAP).forEach((uid) => {
        const area = AREA_MAP[uid];
        if (typeof area === 'string' && isEligibleArea(area)) {
          addEmployeeRow(uid, null, area);
        }
      });
    }

    // Tiered sort:
    //   0: Present — Night / DN (longest stay)
    //   1: Present — Overtime (OT > 0)
    //   2: Present — General shift (no OT)
    //   3: Night Rest
    //   4: Leave / Holiday / Day Off
    //   5: True Absent
    // Within each tier: Employee ID serial ascending (RF -> CF -> numeric/other, natural numeric order)
    function parseIdParts(id) {
      const s = String(id || '').toUpperCase().trim();
      const m = s.match(/^([A-Z]+)(\d+)(.*)$/);
      if (m) {
        const pref = m[1];
        const pRank = pref === 'RF' ? 0 : (pref === 'CF' ? 1 : 2);
        return { pRank, pref, num: parseInt(m[2], 10), rest: m[3] || '', raw: s };
      }
      if (/^\d+$/.test(s)) {
        return { pRank: 3, pref: '', num: parseInt(s, 10), rest: '', raw: s };
      }
      return { pRank: 4, pref: s, num: 0, rest: '', raw: s };
    }

    function compareIdSerial(aId, bId) {
      const pa = parseIdParts(aId);
      const pb = parseIdParts(bId);
      if (pa.pRank !== pb.pRank) return pa.pRank - pb.pRank;
      if (pa.pref !== pb.pref) return pa.pref.localeCompare(pb.pref);
      if (pa.num !== pb.num) return pa.num - pb.num;
      if (pa.rest !== pb.rest) return pa.rest.localeCompare(pb.rest);
      return pa.raw.localeCompare(pb.raw, undefined, { numeric: true, sensitivity: 'base' });
    }

    function getSortTier(r) {
      if (r.status === 'present') {
        if (r.isNight) return 0;
        if (r.ot > 0) return 1;
        return 2;
      }
      if (r.status === 'rest') return 3;
      if (r.status === 'off') return 4;
      return 5;
    }

    rows.sort((a, b) => {
      const ta = getSortTier(a);
      const tb = getSortTier(b);
      if (ta !== tb) return ta - tb;
      if (ta === 0 || ta === 1) {
        const otDiff = (b.ot || 0) - (a.ot || 0);
        if (Math.abs(otDiff) > 0.001) return otDiff;
      }
      return compareIdSerial(a.id, b.id);
    });

    return rows;
  }

  function areaShortName(a) {
    if (a === 'Packing Hall') return 'Packing';
    if (a === 'Solid Production') return 'Solid';
    if (a === 'Softgel Production') return 'SG';
    if (a === 'Overall' || a === 'Executives') return 'Exec';
    return a;
  }

  function renderSectionBar() {
    const bar = $('attAreaSegBar');
    if (!bar) return;
    const dept = getDept();
    const btns = [{ key: 'all', label: 'All' }];
    if (dept === 'QA') {
      const qaAreas = getRealAreasList().filter(a => a !== getExecAreaKey());
      qaAreas.forEach(a => btns.push({ key: a, label: a.length > 10 ? a.split(' ')[0] : a }));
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

  function renderStrengthStrip() {
    const strip = $('attStrengthBar');
    if (!strip) return;
    const real = getRealAreasList();
    const pills = real.map((area) => {
      const allIn = _attCurrentRows.filter(r => r.area === area);
      if (!allIn.length) return '';
      const pres = allIn.filter(r => r.status === 'present').length;
      const act = _attArea === area ? ' active' : '';
      return `<button type="button" class="att-str-pill${act}" onclick="setAttArea('${esc(area)}')">${esc(areaShortName(area))} <b>${pres}/${allIn.length}</b></button>`;
    }).filter(Boolean);
    strip.innerHTML = pills.join('');
    strip.style.display = pills.length ? '' : 'none';
  }

  function getScopedRows() {
    const q = _attQuery.trim().toUpperCase();
    return _attCurrentRows.filter(r =>
      (_attArea === 'all' || r.area === _attArea) &&
      (_attSub === 'all' || r.sub === _attSub) &&
      (!q || r.id.toUpperCase().includes(q) || r.name.toUpperCase().includes(q) || r.grade.toUpperCase().includes(q) || r.sub.toUpperCase().includes(q))
    );
  }

  function getVisibleRows(baseScoped) {
    return baseScoped.filter(r => {
      if (_attStatusFilter === 'present') return r.status === 'present';
      if (_attStatusFilter === 'rest') return r.status === 'rest';
      if (_attStatusFilter === 'off') return r.status === 'off';
      if (_attStatusFilter === 'absent') return r.status === 'absent';
      if (_attStatusFilter === 'night') return r.isNight;
      return true;
    });
  }

  function renderAttendanceList() {
    const listEl = $('attListBody');
    const lblEl = $('attDateLabel');
    const inpEl = $('attDateInput');
    if (lblEl) {
      lblEl.textContent = isoToDisplay(_attDateIso) + (_attDayContext.isHoliday ? ' (Holiday)' : '');
    }
    if (inpEl && inpEl.value !== _attDateIso) inpEl.value = _attDateIso;

    renderSectionBar();
    renderSubFilter();
    renderStrengthStrip();

    const baseScoped = getScopedRows();
    const totalCnt = baseScoped.length;
    const presentCnt = baseScoped.filter(r => r.status === 'present').length;
    const restCnt = baseScoped.filter(r => r.status === 'rest').length;
    const offCnt = baseScoped.filter(r => r.status === 'off').length;
    const absentCnt = baseScoped.filter(r => r.status === 'absent').length;
    const nightCnt = baseScoped.filter(r => r.isNight).length;
    const pct = totalCnt > 0 ? Math.round((presentCnt / totalCnt) * 100) : 0;

    const pEl = $('attKpiPresentCnt'); if (pEl) pEl.textContent = `${presentCnt}`;
    const pSub = $('attKpiPresentPct'); if (pSub) pSub.textContent = `${pct}%`;
    const rEl = $('attKpiRestCnt'); if (rEl) rEl.textContent = String(restCnt);
    const oEl = $('attKpiOffCnt'); if (oEl) oEl.textContent = String(offCnt);
    const oLbl = $('attKpiOffLbl'); if (oLbl) oLbl.textContent = _attDayContext.isHoliday ? 'Holiday' : (_attDayContext.isWeekend ? 'Day Off' : 'Leave');
    const aEl = $('attKpiAbsentCnt'); if (aEl) aEl.textContent = String(absentCnt);
    const nEl = $('attKpiNightCnt'); if (nEl) nEl.textContent = String(nightCnt);
    const totEl = $('attTotalHeadcount'); if (totEl) totEl.textContent = `Total: ${totalCnt}`;

    ['present', 'rest', 'off', 'absent', 'night'].forEach(k => {
      const card = $('attKpi_' + k);
      if (card) card.classList.toggle('active', _attStatusFilter === k);
    });

    const visible = getVisibleRows(baseScoped);
    if (!listEl) return;
    if (!visible.length) {
      listEl.innerHTML = `<div class="empty-msg" style="padding:20px;text-align:center;color:var(--muted);">No attendance records found for ${esc(isoToDisplay(_attDateIso))}.</div>`;
      return;
    }

    const ym = _attDateIso.slice(0, 7);
    listEl.innerHTML = visible.map((r) => {
      const subBits = [r.id, r.sub || areaShortName(r.area), r.grade].filter(Boolean).join(' · ');
      const warnTag = r.noteText && r.status === 'present'
        ? `<span class="att-warn-tag">${esc(r.noteText)}</span>`
        : '';
      const noteLine = r.noteText && r.status !== 'present'
        ? `<div class="att-note-line">${esc(r.noteText)}</div>`
        : '';
      const otTag = r.status === 'present' && r.ot > 0
        ? `<span class="att-ot-tag">+${Number.isInteger(r.ot) ? r.ot : r.ot.toFixed(1)}h OT</span>`
        : '';
      const rightHtml = r.status === 'present'
        ? `<div class="att-time-line">${esc(r.inTime || '—')} – ${esc(r.outTime || '—')}</div>
           <div class="att-meta-right">${warnTag}${otTag}<span class="att-hrs">${r.duty ? r.duty.toFixed(1) + 'h' : '—'}</span><span class="att-badge ${r.badgeCls}">${esc(r.badgeText)}</span></div>`
        : `<div class="att-meta-right"><span class="att-badge ${r.badgeCls}">${esc(r.badgeText)}</span></div>${noteLine}`;
      return `<div class="att-row ${r.status !== 'present' ? 'is-off' : ''} st-${r.status}" onclick="openFullEmployeeReport('${esc(r.id)}', '${esc(ym)}')">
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
    const dept = getDept();
    const ym = iso.slice(0, 7);
    const prevIso = shiftIsoDays(iso, -1);
    const prevYm = prevIso.slice(0, 7);
    const loadKey = `${dept}_${ym}`;

    const listEl = $('attListBody');
    if (listEl && _attLastLoadedKey !== loadKey) {
      listEl.innerHTML = '<div class="empty-msg" style="padding:20px;text-align:center;color:var(--muted);">Loading attendance…</div>';
    }

    const [emps, prevEmps, absentStore] = await Promise.all([
      loadMonthEmployees(ym),
      prevYm !== ym ? loadMonthEmployees(prevYm) : Promise.resolve(null),
      loadAbsentData()
    ]);

    if (seq !== _attLoadSeq) return;
    _attLastLoadedKey = loadKey;
    _attCurrentRows = computeAttendanceForDate(emps, iso, { prevEmps, absentStore });
    renderAttendanceList();
  }

  async function initAttendanceCheckerPage() {
    if (typeof loadAreaMap === 'function') {
      try { await loadAreaMap(); } catch (e) {}
    }
    const dept = getDept();
    if (!_attDateIso || (_attLastLoadedKey && !_attLastLoadedKey.startsWith(dept + '_'))) {
      const today = dhakaTodayIso();
      const curYm = (typeof getCurrentMonth === 'function' && getCurrentMonth()) || today.slice(0, 7);
      const emps = await loadMonthEmployees(curYm);
      const latest = findLatestDateInList(emps, curYm);
      _attDateIso = (today.slice(0, 7) === curYm && latest >= today) ? today : latest;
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

  function copyTextFallback(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }

  function copyAttSummary() {
    const scoped = getVisibleRows(getScopedRows());
    const pres = scoped.filter(r => r.status === 'present');
    const rest = scoped.filter(r => r.status === 'rest');
    const off = scoped.filter(r => r.status === 'off');
    const abs = scoped.filter(r => r.status === 'absent');
    const secName = _attArea === 'all' ? 'All Sections' : areaShortName(_attArea);
    const pct = scoped.length ? Math.round((pres.length / scoped.length) * 100) : 0;

    const lines = [
      `Attendance — ${isoToDisplay(_attDateIso)} (${secName})`,
      `Total: ${scoped.length} | Present: ${pres.length} (${pct}%) | Night Rest: ${rest.length} | Leave/Off: ${off.length} | Absent: ${abs.length}`,
      ''
    ];
    if (pres.length) {
      lines.push(`Present (${pres.length}):`);
      pres.forEach((r, i) => lines.push(`${i + 1}. ${r.name} (${r.id}) — ${r.inTime || '—'}–${r.outTime || '—'} [${r.badgeText}]`));
    }
    if (rest.length) {
      lines.push('', `Night Rest (${rest.length}):`);
      rest.forEach((r, i) => lines.push(`${i + 1}. ${r.name} (${r.id})`));
    }
    if (off.length) {
      lines.push('', `Leave / Off (${off.length}):`);
      off.forEach((r, i) => lines.push(`${i + 1}. ${r.name} (${r.id})${r.noteText ? ' — ' + r.noteText : ''}`));
    }
    if (abs.length) {
      lines.push('', `Absent (${abs.length}):`);
      abs.forEach((r, i) => lines.push(`${i + 1}. ${r.name} (${r.id})`));
    }
    const text = lines.join('\n');
    const done = () => { if (typeof showToast === 'function') showToast('Attendance summary copied!', 'ok'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => { copyTextFallback(text); done(); });
    } else {
      copyTextFallback(text);
      done();
    }
  }

  function exportAttExcel() {
    const rows = getVisibleRows(getScopedRows());
    if (!rows.length) {
      if (typeof showToast === 'function') showToast('No rows to export', 'warn');
      return;
    }
    const csvCell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const statusLabel = { present: 'Present', rest: 'Night Rest', off: _attDayContext.isHoliday ? 'Holiday' : (_attDayContext.isWeekend ? 'Day Off' : 'Leave'), absent: 'Absent' };
    const header = ['SL', 'Date', 'ID', 'Name', 'Section', 'Sub-section', 'Designation', 'Status', 'Shift/Badge', 'In Time', 'Out Time', 'Duty Hrs', 'OT Hrs', 'Note'];
    const lines = [header.map(csvCell).join(',')];
    rows.forEach((r, idx) => {
      lines.push([
        idx + 1,
        _attDateIso,
        r.id,
        r.name,
        r.area,
        r.sub || '',
        r.grade || '',
        statusLabel[r.status] || r.status,
        r.badgeText,
        r.inTime || '',
        r.outTime || '',
        r.duty ? r.duty.toFixed(2) : '0',
        r.ot ? r.ot.toFixed(2) : '0',
        r.noteText || ''
      ].map(csvCell).join(','));
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const secSlug = (_attArea === 'all' ? 'All' : areaShortName(_attArea)).replace(/[^A-Za-z0-9_-]/g, '');
    const fname = `Attendance_${_attDateIso}_${secSlug}.csv`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    if (typeof showToast === 'function') showToast(`Exported ${fname}`, 'ok');
  }

  function printAttSheet() {
    const rows = getVisibleRows(getScopedRows());
    if (!rows.length) {
      if (typeof showToast === 'function') showToast('No rows to print', 'warn');
      return;
    }
    const pres = rows.filter(r => r.status === 'present').length;
    const rest = rows.filter(r => r.status === 'rest').length;
    const off = rows.filter(r => r.status === 'off').length;
    const abs = rows.filter(r => r.status === 'absent').length;
    const secName = _attArea === 'all' ? 'All Sections' : areaShortName(_attArea);
    const statusLabel = { present: 'Present', rest: 'Night Rest', off: 'Leave/Off', absent: 'Absent' };

    let printHost = $('attPrintSheet');
    if (!printHost) {
      printHost = document.createElement('div');
      printHost.id = 'attPrintSheet';
      printHost.className = 'att-print-sheet';
      document.body.appendChild(printHost);
    }
    const bodyRows = rows.map((r, i) => `<tr>
      <td>${i + 1}</td>
      <td>${esc(r.id)}</td>
      <td>${esc(r.name)}</td>
      <td>${esc(areaShortName(r.area))}${r.sub ? ' · ' + esc(r.sub) : ''}</td>
      <td>${esc(statusLabel[r.status] || r.status)}</td>
      <td>${esc(r.badgeText)}</td>
      <td>${esc(r.inTime || '—')}</td>
      <td>${esc(r.outTime || '—')}</td>
      <td>${r.duty ? r.duty.toFixed(1) + 'h' : '—'}</td>
      <td>${esc(r.noteText || '')}</td>
    </tr>`).join('');

    printHost.innerHTML = `
      <div class="att-print-head">
        <h2>RENATA PLC — Daily Attendance Sheet</h2>
        <p>${esc(isoToDisplay(_attDateIso))} | Section: ${esc(secName)} | Total: ${rows.length} | Present: ${pres} | Night Rest: ${rest} | Leave/Off: ${off} | Absent: ${abs}</p>
      </div>
      <table class="att-print-tbl">
        <thead><tr><th>#</th><th>ID</th><th>Name</th><th>Section</th><th>Status</th><th>Shift</th><th>In</th><th>Out</th><th>Duty</th><th>Note</th></tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
    `;
    document.body.classList.add('att-printing');
    setTimeout(() => {
      try { window.print(); } catch (e) {}
      setTimeout(() => document.body.classList.remove('att-printing'), 400);
    }, 60);
  }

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

  window.initAttendanceCheckerPage = initAttendanceCheckerPage;
  window.shiftAttDate = shiftAttDate;
  window.openAttDatePicker = openAttDatePicker;
  window.onAttDatePicked = onAttDatePicked;
  window.setAttArea = setAttArea;
  window.toggleAttStatusFilter = toggleAttStatusFilter;
  window.onAttSubChange = onAttSubChange;
  window.onAttSearchInput = onAttSearchInput;
  window.copyAttSummary = copyAttSummary;
  window.exportAttExcel = exportAttExcel;
  window.printAttSheet = printAttSheet;
  window._computeAttendanceForDate = computeAttendanceForDate;
})();
