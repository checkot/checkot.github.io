/* ==========================================================================
   Wednesday Night Tracker (বুধবারের নাইট ট্র্যাকার)
   Public tool on the More page — tracks who completed the most Wednesday
   night shifts across selectable periods & areas, with tap-to-expand dates.
   ========================================================================== */
(function (g) {
  'use strict';

  var MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  var state = {
    period: '3m',
    area: 'all',
    search: '',
    expandedId: '',
    loading: false,
    cacheKey: '',
    rows: [],
    monthsLoaded: [],
    loadSeq: 0
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseDateInfo(str) {
    if (!str) return null;
    var s = String(str).trim().toUpperCase();
    // Format 1: DD-MMM-YYYY (e.g. 14-OCT-2026)
    var m1 = s.match(/^(\d{1,2})-([A-Z]{3})-(\d{4})$/);
    if (m1) {
      var d = parseInt(m1[1], 10);
      var mo = MONTHS_SHORT.indexOf(m1[2]);
      var y = parseInt(m1[3], 10);
      if (mo >= 0) {
        var dt = new Date(Date.UTC(y, mo, d));
        return { key: y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0'), label: String(d).padStart(2, '0') + ' ' + m1[2], dow: dt.getUTCDay() };
      }
    }
    // Format 2: YYYY-MM-DD
    var m2 = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m2) {
      var y2 = parseInt(m2[1], 10);
      var mo2 = parseInt(m2[2], 10) - 1;
      var d2 = parseInt(m2[3], 10);
      var dt2 = new Date(Date.UTC(y2, mo2, d2));
      return { key: y2 + '-' + String(mo2 + 1).padStart(2, '0') + '-' + String(d2).padStart(2, '0'), label: String(d2).padStart(2, '0') + ' ' + MONTHS_SHORT[mo2], dow: dt2.getUTCDay() };
    }
    return null;
  }

  function getAnchorYM() {
    var yEl = document.getElementById('yearSelect');
    var mEl = document.getElementById('monthSelect');
    var now = new Date();
    var y = yEl && yEl.value ? parseInt(yEl.value, 10) : now.getFullYear();
    var m = mEl && mEl.value ? parseInt(mEl.value, 10) : (now.getMonth() + 1);
    if (!y || isNaN(y)) y = now.getFullYear();
    if (!m || isNaN(m)) m = now.getMonth() + 1;
    return { y: y, m: m };
  }

  function shiftYM(y, m, delta) {
    var total = (y * 12 + (m - 1)) + delta;
    var ny = Math.floor(total / 12);
    var nm = (total % 12) + 1;
    return ny + '-' + String(nm).padStart(2, '0');
  }

  function getMonthsForPeriod(period) {
    var a = getAnchorYM();
    var list = [];
    if (period === '1m') {
      list.push(shiftYM(a.y, a.m, 0));
    } else if (period === 'prev1m') {
      list.push(shiftYM(a.y, a.m, -1));
    } else if (period === '3m') {
      for (var i = 0; i < 3; i++) list.push(shiftYM(a.y, a.m, -i));
    } else if (period === '6m') {
      for (var j = 0; j < 6; j++) list.push(shiftYM(a.y, a.m, -j));
    } else if (period === 'ytd') {
      for (var k = a.m; k >= 1; k--) list.push(a.y + '-' + String(k).padStart(2, '0'));
    }
    return list;
  }

  function periodLabel(period) {
    if (period === '1m') return 'This Month';
    if (period === 'prev1m') return 'Last Month';
    if (period === '3m') return 'Last 3M';
    if (period === '6m') return 'Last 6M';
    if (period === 'ytd') return 'This Year';
    return period;
  }

  function getCurDept() {
    try { return typeof getClientDepartment === 'function' ? getClientDepartment() : 'PR'; } catch (e) { return 'PR'; }
  }

  function renderAreaTabs() {
    var bar = document.getElementById('wnAreaBar');
    if (!bar) return;
    var dept = getCurDept();
    var secs = (typeof getSectionsForDept === 'function')
      ? getSectionsForDept(dept).filter(function (s) {
          return typeof isAreaVisibleToViewer !== 'function' || isAreaVisibleToViewer(s.area, dept);
        })
      : [];
    var html = '<button type="button" class="wn-seg-btn' + (state.area === 'all' ? ' active' : '') + '" data-wn-area="all">All</button>';
    secs.forEach(function (s) {
      var act = state.area === s.area ? ' active' : '';
      html += '<button type="button" class="wn-seg-btn' + act + '" data-wn-area="' + esc(s.area) + '">' + esc(s.short) + '</button>';
    });
    bar.innerHTML = html;
    bar.querySelectorAll('.wn-seg-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.area = btn.getAttribute('data-wn-area') || 'all';
        renderAreaTabs();
        renderList();
      });
    });
  }

  function renderPeriodPills() {
    var wrap = document.getElementById('wnPeriodBar');
    if (!wrap) return;
    wrap.querySelectorAll('.wn-period-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-wn-period') === state.period);
    });
    var sub = document.getElementById('wnPeriodBadge');
    if (sub) {
      var mCount = state.monthsLoaded.length;
      sub.textContent = periodLabel(state.period);
    }
  }

  function getFilteredRows() {
    var q = state.search.trim().toLowerCase();
    return state.rows.filter(function (r) {
      if (r.wedCount <= 0) return false;
      if (state.area !== 'all' && r.area !== state.area) return false;
      if (q) {
        var hay = (r.name + ' ' + r.id + ' ' + r.area + ' ' + r.sub).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function renderList() {
    var listEl = document.getElementById('wnListBody');
    var kpiWed = document.getElementById('wnKpiTotalWed');
    var kpiTop = document.getElementById('wnKpiTopWed');
    var kpiStaff = document.getElementById('wnKpiStaff');
    if (!listEl) return;

    if (state.loading) {
      listEl.innerHTML = '<div class="wn-empty">Loading Wednesday night records...</div>';
      return;
    }

    var filtered = getFilteredRows();
    var totalWed = 0;
    filtered.forEach(function (r) { totalWed += r.wedCount; });
    var topCount = filtered.length ? filtered[0].wedCount : 0;

    if (kpiWed) kpiWed.textContent = String(totalWed);
    if (kpiTop) kpiTop.textContent = topCount ? (topCount + ' Wed') : '0';
    if (kpiStaff) kpiStaff.textContent = String(filtered.length);

    if (!filtered.length) {
      listEl.innerHTML = '<div class="wn-empty">No Wednesday night shifts found for this filter.</div>';
      return;
    }

    var html = '';
    for (var i = 0; i < filtered.length; i++) {
      var r = filtered[i];
      var rank = i + 1;
      var medalCls = rank === 1 ? ' wn-rank-1' : (rank === 2 ? ' wn-rank-2' : (rank === 3 ? ' wn-rank-3' : ''));
      var pct = r.totalNights > 0 ? Math.round((r.wedCount / r.totalNights) * 100) : 0;
      var isExp = state.expandedId === r.id;
      var areaShortTxt = (typeof areaShort === 'function') ? areaShort(r.area) : r.area;
      var metaParts = [r.id];
      if (areaShortTxt) metaParts.push(areaShortTxt);
      if (r.sub) metaParts.push(r.sub);

      html += '<div class="wn-card' + (isExp ? ' expanded' : '') + '" data-wn-id="' + esc(r.id) + '">';
      html += '  <button type="button" class="wn-row">';
      html += '    <span class="wn-rank' + medalCls + '">' + rank + '</span>';
      html += '    <div class="wn-info">';
      html += '      <div class="wn-name">' + esc(r.name) + '</div>';
      html += '      <div class="wn-meta">' + esc(metaParts.join(' • ')) + '</div>';
      html += '    </div>';
      html += '    <div class="wn-score">';
      html += '      <span class="wn-wed-pill">' + r.wedCount + ' Wed</span>';
      html += '      <span class="wn-night-sub">' + r.totalNights + ' nights (' + pct + '%)</span>';
      html += '    </div>';
      html += '  </button>';
      if (isExp) {
        html += '  <div class="wn-dates-drawer">';
        html += '    <div class="wn-dates-lbl">Wednesday Night Dates (' + r.wedDates.length + '):</div>';
        html += '    <div class="wn-dates-chips">';
        for (var d = 0; d < r.wedDates.length; d++) {
          html += '<span class="wn-date-chip">' + esc(r.wedDates[d].label) + '</span>';
        }
        html += '    </div>';
        html += '  </div>';
      }
      html += '</div>';
    }
    listEl.innerHTML = html;

    listEl.querySelectorAll('.wn-card').forEach(function (card) {
      var btn = card.querySelector('.wn-row');
      if (!btn) return;
      btn.addEventListener('click', function () {
        var cid = card.getAttribute('data-wn-id') || '';
        state.expandedId = (state.expandedId === cid) ? '' : cid;
        renderList();
      });
    });
  }

  async function loadData(force) {
    var dept = getCurDept();
    var months = getMonthsForPeriod(state.period);
    var key = dept + '|' + state.period + '|' + months.join(',');
    if (!force && state.cacheKey === key && state.rows.length) {
      renderPeriodPills();
      renderAreaTabs();
      renderList();
      return;
    }

    var seq = ++state.loadSeq;
    state.loading = true;
    state.expandedId = '';
    renderPeriodPills();
    renderAreaTabs();
    renderList();

    var results = await Promise.all(months.map(function (m) {
      if (typeof fetchMonthWithStatus !== 'function') return Promise.resolve(null);
      return fetchMonthWithStatus(m, { forceFresh: false, persist: true, retries: 1, allowSlimFallback: false })
        .catch(function () { return null; });
    }));

    if (seq !== state.loadSeq) return;

    var empMap = {};
    var loadedMonths = [];

    for (var i = 0; i < results.length; i++) {
      var res = results[i];
      var payload = res && res.data ? res.data : res;
      if (!payload || !Array.isArray(payload.employees)) continue;
      loadedMonths.push(months[i]);

      for (var j = 0; j < payload.employees.length; j++) {
        var e = payload.employees[j];
        if (!e || !e.id) continue;
        if (typeof isRankableEmployee === 'function' && !isRankableEmployee(e, dept)) continue;
        var area = (typeof getAreaForId === 'function' ? getAreaForId(e.id, true) : '') || e.area || '';
        if (typeof isAreaVisibleToViewer === 'function' && !isAreaVisibleToViewer(area, dept)) continue;

        var uid = String(e.id).toUpperCase().trim();
        var rec = empMap[uid];
        if (!rec) {
          rec = {
            id: uid,
            name: e.name || uid,
            area: area,
            sub: e.sub || '',
            totalDuty: 0,
            nightSet: {},
            wedMap: {}
          };
          empMap[uid] = rec;
        }
        if (e.name && (!rec.name || rec.name === uid)) rec.name = e.name;
        if (area) rec.area = area;
        if (e.sub) rec.sub = e.sub;
        rec.totalDuty += Number(e.totalDuty || 0);

        var foundDailyNight = false;
        if (Array.isArray(e.daily) && e.daily.length) {
          for (var k = 0; k < e.daily.length; k++) {
            var r = e.daily[k];
            if (!Array.isArray(r) || !r[0]) continue;
            var isNight = Number(r[10]) === 1 || String(r[11] || '').toUpperCase().indexOf('NIGHT') >= 0 || String(r[11] || '').toUpperCase() === 'DN';
            if (!isNight) continue;
            foundDailyNight = true;
            var info = parseDateInfo(r[0]);
            var dKey = info ? info.key : String(r[0]);
            var dLabel = info ? info.label : String(r[0]);
            rec.nightSet[dKey] = true;
            var isWed = String(r[1] || '').trim().toLowerCase().indexOf('wed') === 0 || (info && info.dow === 3);
            if (isWed) {
              rec.wedMap[dKey] = { key: dKey, label: dLabel };
            }
          }
        }
        if (!foundDailyNight && Array.isArray(e.nightDays) && e.nightDays.length) {
          for (var n = 0; n < e.nightDays.length; n++) {
            var ni = parseDateInfo(e.nightDays[n]);
            if (!ni) continue;
            rec.nightSet[ni.key] = true;
            if (ni.dow === 3) {
              rec.wedMap[ni.key] = { key: ni.key, label: ni.label };
            }
          }
        }
      }
    }

    var rows = Object.keys(empMap).map(function (uid) {
      var rec = empMap[uid];
      var wedDates = Object.keys(rec.wedMap).sort().reverse().map(function (k) { return rec.wedMap[k]; });
      var totalNights = Object.keys(rec.nightSet).length;
      return {
        id: rec.id,
        name: rec.name,
        area: rec.area,
        sub: rec.sub,
        totalDuty: rec.totalDuty,
        totalNights: totalNights,
        wedCount: wedDates.length,
        wedDates: wedDates
      };
    });

    rows.sort(function (a, b) {
      return (b.wedCount - a.wedCount) || (b.totalNights - a.totalNights) || (b.totalDuty - a.totalDuty) || a.name.localeCompare(b.name);
    });

    state.rows = rows;
    state.monthsLoaded = loadedMonths;
    state.cacheKey = key;
    state.loading = false;
    renderPeriodPills();
    renderAreaTabs();
    renderList();
  }

  var wired = false;
  function wireEvents() {
    if (wired) return;
    wired = true;
    var pBar = document.getElementById('wnPeriodBar');
    if (pBar) {
      pBar.querySelectorAll('.wn-period-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var p = btn.getAttribute('data-wn-period') || '3m';
          if (state.period === p) return;
          state.period = p;
          loadData(false);
        });
      });
    }
    var inp = document.getElementById('wnSearchInput');
    if (inp) {
      inp.addEventListener('input', function () {
        state.search = inp.value || '';
        renderList();
      });
    }
  }

  function initWedNightPage() {
    wireEvents();
    var inp = document.getElementById('wnSearchInput');
    if (inp && inp.value !== state.search) inp.value = state.search;
    loadData(false);
  }

  g.initWedNightPage = initWedNightPage;
})(window);
