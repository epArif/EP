const CACHE_NAME = 'ep-v12';
const EXTRA_URLS = [
  'https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&family=Inter:wght@400;500;600;700&display=swap',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
];
const SHELL = ['./','./index.html','./ExamPortal.html','./ev.html','./ejob.html','./mm.html','./cashbook.html','./cb.html','./manifest.json'];
const SYNC_TAG   = 'ep-result-sync';
const SYNC_DB    = 'ep_sw_sync';
const SYNC_STORE = 'queue';
const LOGO_URL   = 'https://i.ibb.co/n81vvsrN/IMG-4725.jpg';
const NET_TIMEOUT = 4000;                         // slow net hole cache theke dekhabe, background e update cholbe
const CB_RE = /\/(cb|cashbook)(\.html)?([?#]|$)/i; // Cash Book pages: tader data kokhono queue/store hobe na

function _idb() {
  return new Promise(function(res, rej) {
    var r = indexedDB.open(SYNC_DB, 1);
    r.onupgradeneeded = function(e) {
      var db = e.target.result;
      if (!db.objectStoreNames.contains(SYNC_STORE))
        db.createObjectStore(SYNC_STORE, { autoIncrement: true, keyPath: '_id' });
    };
    r.onsuccess = function(e) { res(e.target.result); };
    r.onerror   = function()  { rej(); };
  });
}
function _qAdd(payload) {
  return _idb().then(function(db) {
    return new Promise(function(res, rej) {
      var tx = db.transaction(SYNC_STORE, 'readwrite');
      tx.objectStore(SYNC_STORE).add(payload);
      tx.oncomplete = res; tx.onerror = rej;
    });
  });
}
function _qAll() {
  return _idb().then(function(db) {
    return new Promise(function(res, rej) {
      var tx  = db.transaction(SYNC_STORE, 'readonly');
      var req = tx.objectStore(SYNC_STORE).getAll();
      req.onsuccess = function() { res(req.result || []); };
      req.onerror   = rej;
    });
  });
}
function _qDel(key) {
  return _idb().then(function(db) {
    return new Promise(function(res, rej) {
      var tx = db.transaction(SYNC_STORE, 'readwrite');
      tx.objectStore(SYNC_STORE).delete(key);
      tx.oncomplete = res; tx.onerror = rej;
    });
  });
}
function _flush() {
  return _qAll().then(function(items) {
    if (!items.length) return;
    var chain = Promise.resolve();
    items.forEach(function(item) {
      chain = chain.then(function() {
        // shudhu Google Apps Script e jabe, onno kothao na
        if (String(item.url).indexOf('https://script.google.com/') !== 0) return _qDel(item._id);
        return fetch(item.url, {
          method: 'POST', mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain' },
          body: item.body
        }).then(function() { return _qDel(item._id); });
      });
    });
    return chain.then(function() {
      return self.clients.matchAll({ type: 'window' }).then(function(cs) {
        cs.forEach(function(c) { c.postMessage({ type: 'SYNC_DONE', sent: items.length }); });
      });
    });
  }).catch(function(){});
}

// Purono SW version e Cash Book er je sync/backup payload (token + hisab) queue te joma hoye thakte pare, seta muche dey
function _purgeCashBookQueue() {
  return _qAll().then(function(items) {
    return Promise.all(items.filter(function(it) {
      try {
        var b = JSON.parse(it.body);
        return !!(b && b.token && (b.plan || b.action === 'backup' || b.action === 'restore'));
      } catch (x) { return false; }
    }).map(function(it) { return _qDel(it._id); }));
  }).catch(function(){});
}

function _isCashBookReq(e) {
  if (CB_RE.test(e.request.referrer || '')) return Promise.resolve(true);
  if (!e.clientId) return Promise.resolve(false);
  return self.clients.get(e.clientId).then(function(c) { return !!(c && CB_RE.test(c.url)); }).catch(function() { return false; });
}

// HTTP cache bypass kore server er shobcheye notun file ane
function _fresh(req) {
  return fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
}
function _fromCache(req) {
  return caches.match(req.url, { ignoreSearch: true }).then(function(r) {
    if (r || req.mode !== 'navigate') return r;
    return caches.match('./').then(function(h) { return h || caches.match('./index.html'); });
  });
}
function _keep(e, p) { try { e.waitUntil(p); } catch (x) {} }

// Network-first: online hole notun version dekhay + cache update kore; offline/slow hole last-saved (latest) version
function _netFirst(e, req) {
  var network = _fresh(req);
  return new Promise(function(resolve) {
    var done = false;
    var t = setTimeout(function() {
      _fromCache(req).then(function(r) { if (!done && r) { done = true; resolve(r); } });
    }, NET_TIMEOUT);
    network.then(function(res) {
      if (res && res.ok && res.type === 'basic') {
        var copy = res.clone();
        _keep(e, caches.open(CACHE_NAME).then(function(c) { return c.put(req.url, copy); }));
        clearTimeout(t);
        if (!done) { done = true; resolve(res); }
        return;
      }
      clearTimeout(t);
      if (done) return;
      _fromCache(req).then(function(r) { done = true; resolve(r || res); });
    }).catch(function() {
      clearTimeout(t);
      if (done) return;
      _fromCache(req).then(function(r) { done = true; resolve(r || Response.error()); });
    });
  });
}

self.addEventListener('install', function(e) {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      // App shell: HTTP cache bypass kore shobcheye notun copy rakhe
      var shellCache = Promise.all(SHELL.map(function(u) {
        return fetch(u, { cache: 'reload' }).then(function(res) {
          if (res && res.ok && res.type === 'basic') return cache.put(u, res);
        }).catch(function(){});
      }));
      var logoCache = fetch(new Request(LOGO_URL, { mode: 'no-cors' }))
        .then(function(res) { if (res) return cache.put(LOGO_URL, res); })
        .catch(function(){});
      var extraCache = Promise.all(EXTRA_URLS.map(function(u) {
        return fetch(new Request(u, { mode: 'no-cors' })).then(function(res) { return cache.put(u, res); }).catch(function(){});
      }));
      return Promise.all([shellCache, logoCache, extraCache]);
    })
  );
});

self.addEventListener('activate', function(e) {
  e.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(
        keys.filter(function(k){ return k !== CACHE_NAME; })
            .map(function(k){ return caches.delete(k); })
      );
    }).then(_purgeCashBookQueue).then(function() { return clients.claim(); })
  );
});

self.addEventListener('fetch', function(e) {
  var req = e.request;
  var url = req.url;

  // ── POST to Google Apps Script ──
  if (req.method === 'POST' && url.indexOf('script.google.com') !== -1) {
    e.respondWith(
      _isCashBookReq(e).then(function(isCb) {
        // Cash Book: kono copy queue/store hobe na. Offline hole fetch fail korbe, app nijei online hole fresh data pathabe.
        if (isCb) return fetch(req);
        // Onnanno page (ExamPortal etc.): ager moto offline queue
        return req.clone().text().then(function(body) {
          return fetch(req.clone()).catch(function() {
            return _qAdd({ url: url, body: body, ts: Date.now() }).then(function() {
              try { self.registration.sync.register(SYNC_TAG).catch(function(){}); } catch(x){}
              return new Response(JSON.stringify({ queued: true }), {
                status: 202, headers: { 'Content-Type': 'application/json' }
              });
            });
          });
        });
      })
    );
    return;
  }

  if (req.method !== 'GET') return;

  var isFont       = url.indexOf('fonts.googleapis.com') !== -1 || url.indexOf('fonts.gstatic.com') !== -1;
  var isLogo       = url === LOGO_URL || url.indexOf('i.ibb.co') !== -1;
  var isSameOrigin = url.indexOf(self.location.origin) === 0;
  var isCdn        = url.indexOf('cdnjs.cloudflare.com') !== -1;

  // ── Logo: cache-first, background refresh ──
  if (isLogo) {
    e.respondWith(
      caches.open(CACHE_NAME).then(function(cache) {
        return cache.match(req).then(function(cached) {
          var fresh = fetch(new Request(url, { mode: 'no-cors' }))
            .then(function(res) {
              if (res) cache.put(url, res.clone());
              return res;
            }).catch(function() { return cached; });
          return cached || fresh;
        });
      })
    );
    return;
  }

  if (!isSameOrigin && !isFont && !isCdn) return;

  // ── App files (html/js/json/css, same origin): network-first, offline e last-saved latest ──
  if (isSameOrigin) {
    e.respondWith(_netFirst(e, req));
    return;
  }

  // ── Fonts + CDN libs (versioned, rarely change): cache-first, background refresh ──
  e.respondWith(
    caches.open(CACHE_NAME).then(function(cache) {
      return cache.match(req).then(function(cached) {
        var fresh = fetch(req).then(function(res) {
          if (res && (res.status === 200 || res.type === 'opaque')) cache.put(req, res.clone());
          return res;
        }).catch(function() { return cached || new Response('', { status: 408 }); });
        return cached || fresh;
      });
    })
  );
});

self.addEventListener('sync', function(e) {
  if (e.tag === SYNC_TAG) e.waitUntil(_flush());
});

self.addEventListener('message', function(e) {
  if (e.data === 'SYNC_NOW')     { _flush(); return; }
  if (e.data === 'SKIP_WAITING') { self.skipWaiting(); return; }
  if (e.data === 'QUEUE_STATUS') {
    _qAll().then(function(items) {
      if (e.source) e.source.postMessage({ type: 'QUEUE_STATUS', count: items.length });
    }).catch(function(){});
  }
});
