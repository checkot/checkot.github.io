/* ==========================================================================
   MONTH-IDB.JS - Full Month Dataset IndexedDB Cache (Preserves `daily` rows)
   Provides accurate offline / slow-network fallback without localStorage 5MB quota
   limits or stripped `daily` arrays that corrupt derived rankings.
   ========================================================================== */
(function () {
  'use strict';

  var DB_NAME = ((typeof STORAGE_NAMESPACE !== 'undefined' && STORAGE_NAMESPACE) ? STORAGE_NAMESPACE : '') + 'rppf_month_idb_v1';
  var STORE_NAME = 'months';
  var DB_VERSION = 1;
  var _dbPromise = null;

  function isSupported() {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  }

  function openDb() {
    if (!isSupported()) return Promise.resolve(null);
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise(function (resolve) {
      try {
        var req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { _dbPromise = null; resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (e) {
        _dbPromise = null;
        resolve(null);
      }
    });
    return _dbPromise;
  }

  function makeKey(dept, month) {
    return String(dept || 'PR') + '_' + String(month || '');
  }

  function get(dept, month) {
    return openDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readonly');
          var req = tx.objectStore(STORE_NAME).get(makeKey(dept, month));
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { resolve(null); };
        } catch (e) {
          resolve(null);
        }
      });
    });
  }

  function put(dept, month, employees, updatedAt) {
    if (!Array.isArray(employees) || !employees.length) return Promise.resolve(false);
    return openDb().then(function (db) {
      if (!db) return false;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put({
            key: makeKey(dept, month),
            dept: String(dept || 'PR'),
            month: String(month || ''),
            updatedAt: String(updatedAt || ''),
            ts: Date.now(),
            employees: employees
          });
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  function del(dept, month) {
    return openDb().then(function (db) {
      if (!db) return false;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(makeKey(dept, month));
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  function clearDept(dept) {
    var prefix = String(dept || 'PR') + '_';
    return openDb().then(function (db) {
      if (!db) return false;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          var store = tx.objectStore(STORE_NAME);
          var req = store.openCursor();
          req.onsuccess = function (ev) {
            var cursor = ev.target.result;
            if (cursor) {
              if (!dept || String(cursor.key).indexOf(prefix) === 0) {
                cursor.delete();
              }
              cursor.continue();
            }
          };
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  function clearAll() {
    return clearDept('');
  }

  if (typeof window !== 'undefined') {
    window.RppfMonthIDB = {
      isSupported: isSupported,
      get: get,
      put: put,
      delete: del,
      clearDept: clearDept,
      clearAll: clearAll
    };
  }
})();
