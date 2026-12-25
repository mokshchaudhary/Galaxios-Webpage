// Keeps the history on this device, in the browser's own database. Nothing leaves it.
(function (root) {
  'use strict';

  const done = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const finished = transaction => new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });

  class Store {
    static async open(name) {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('records', { keyPath: ['type', 'start', 'end'] });
        request.result.createObjectStore('facts');
      };
      const store = new Store();
      store.db = await done(request);
      return store;
    }

    async load() {
      const transaction = this.db.transaction(['records', 'facts']);
      const facts = transaction.objectStore('facts');
      const [records, keys, values] = await Promise.all([
        done(transaction.objectStore('records').getAll()), done(facts.getAllKeys()), done(facts.getAll())]);
      return { records, facts: Object.fromEntries(keys.map((key, i) => [key, values[i]])) };
    }

    /** Records and facts together or not at all, so the position never runs ahead of the data. */
    async save(records, facts = {}) {
      const transaction = this.db.transaction(['records', 'facts'], 'readwrite');
      const table = transaction.objectStore('records');
      for (const { type, start, end, value } of records) table.put({ type, start, end, value });
      for (const [key, value] of Object.entries(facts)) transaction.objectStore('facts').put(value, key);
      await finished(transaction);
    }
  }

  root.Store = Store;
})(self);
