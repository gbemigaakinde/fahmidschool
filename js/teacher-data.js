/* Teacher portal: remembers what has already been downloaded.
   - Kept in memory only: a page refresh or logout empties it.
   - Any save made from this portal drops the saved copies of that collection at once.
   - Each copy also expires, so changes made elsewhere (by the admin) still arrive.
   - Save, submit and lock checks do not use it: they keep reading the database directly. */
(function () {
  'use strict';
  const MIN = 60 * 1000;
  const TTL = { status: MIN, list: 3 * MIN, entry: 10 * MIN, slow: 30 * MIN };
  const store = new Map();      // key -> { at, ttl, uses, promise }
  const version = new Map();    // collection -> number of writes seen

  const stamp = uses => uses.map(c => version.get(c) || 0).join('.');

  /* Returns the saved copy of `key`, or runs load(). `uses` lists the collections it came from. */
  function memo(uses, key, ttl, load) {
    const id = (window.auth?.currentUser?.uid || '') + '|' + key;
    const hit = store.get(id);
    if (hit && Date.now() - hit.at < hit.ttl && hit.stamp === stamp(uses)) return hit.promise;
    const entry = { at: Date.now(), ttl: ttl, stamp: stamp(uses), promise: null };
    entry.promise = Promise.resolve().then(load);
    entry.promise.catch(() => { if (store.get(id) === entry) store.delete(id); });   // never keep a failure
    store.set(id, entry);
    return entry.promise;
  }

  const doc = (col, docId, ttl) =>
    memo([col], col + '/' + docId, ttl, () => window.db.collection(col).doc(docId).get());

  function changed(col) { if (col) version.set(col, (version.get(col) || 0) + 1); }

  // Watch every write made from this page
  const proto = o => Object.getPrototypeOf(o);
  const ref = proto(window.db.collection('_').doc('_'));
  ['set', 'update', 'delete'].forEach(name => {
    const original = ref[name];
    ref[name] = function (...args) {
      const col = this.parent?.id;
      changed(col);
      return original.apply(this, args).finally(() => changed(col));
    };
  });
  const collection = proto(window.db.collection('_'));
  const add = collection.add;
  collection.add = function (...args) {
    const col = this.id;
    changed(col);
    return add.apply(this, args).finally(() => changed(col));
  };
  const batch = proto(window.db.batch());
  const touched = new WeakMap();
  ['set', 'update', 'delete'].forEach(name => {
    const original = batch[name];
    batch[name] = function (target, ...rest) {
      const col = target?.parent?.id;
      if (!touched.has(this)) touched.set(this, new Set());
      touched.get(this).add(col);
      changed(col);
      return original.call(this, target, ...rest);
    };
  });
  const commit = batch.commit;
  batch.commit = function (...args) {
    const cols = touched.get(this) || [];
    return commit.apply(this, args).finally(() => cols.forEach(changed));
  };

  // The term and session are asked for by almost every screen
  const settings = window.getCurrentSettings;
  window.getCurrentSettings = () => memo(['settings'], 'settings/current', 5 * MIN, settings);

  window.TeacherData = { memo, doc, changed, TTL };
})();
