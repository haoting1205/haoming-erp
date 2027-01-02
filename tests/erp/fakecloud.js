// 登入與備份測試共用：頁面裡的假 Firebase，帳號與資料全是虛構。
const { ready, fixture, ORIGIN } = require('./helpers');

// 在網頁載入前放進假的 Firebase，並記錄所有讀寫
async function fakeCloud(page, { data = fixture(), offline = false } = {}) {
  await page.addInitScript(({ data, offline }) => {
    const h = (p) => { let x = 0; for (const c of p) { x = ((x << 5) - x) + c.charCodeAt(0); x &= x; } return 'hm$' + Math.abs(x).toString(36) + '$' + p.length; };
    const docs = {
      'erp/state': { data: { ...data, ings: [...data.ings, { id: 'I900', name: '正式資料標記', unit: '公斤', price: 1, stock: 1 }] }, device: '測試電腦' },
      'prod_hrdata/accounts': { userAccounts: [
        { user: 'boss1', pass: h('Boss-pass-1'), role: '老闆', name: '測試老闆', empId: 'E1' },
        { user: 'staff1', pass: h('Staff-pass-1'), role: '員工', name: '測試員工', empId: 'E2' },
        { user: 'left1', pass: h('Left-pass-1'), role: '已停用', name: '離職員工', empId: 'E3' },
      ] },
    };
    const log = (window.__cloud = { reads: [], writes: [], docs });
    const snap = (k) => ({ exists: !!docs[k], data: () => docs[k] && JSON.parse(JSON.stringify(docs[k])), metadata: { fromCache: false, hasPendingWrites: false } });
    const ref = (k) => ({
      get: async () => { log.reads.push(k); if (offline) throw Object.assign(new Error('offline'), { code: 'unavailable' }); return snap(k); },
      set: async (v) => { log.writes.push(k); docs[k] = JSON.parse(JSON.stringify(v)); },
      onSnapshot: (cb) => { log.reads.push(k + '#listen'); if (!offline) setTimeout(() => cb(snap(k)), 50); return () => {}; },
      collection: (c) => ({ doc: (d) => ref(k + '/' + c + '/' + d) }),
    });
    const makeApp = (name) => ({
      name,
      auth: () => ({ currentUser: null, signInAnonymously: async () => { if (offline) throw Object.assign(new Error('offline'), { code: 'auth/network-request-failed' }); return {}; } }),
      firestore: () => ({ collection: (c) => ({ doc: (d) => ref(c + '/' + d), add: async () => {} }), settings() {}, enablePersistence: async () => {} }),
      delete: async () => { await null; fb.apps.splice(fb.apps.findIndex((a) => a.name === name), 1); },
    });
    const fb = { apps: [], initializeApp(cfg, name) { const a = makeApp(name || '[DEFAULT]'); fb.apps.push(a); return a; } };
    fb.auth = () => fb.apps.find((a) => a.name === '[DEFAULT]').auth();
    fb.firestore = () => fb.apps.find((a) => a.name === '[DEFAULT]').firestore();
    fb.firestore.FieldValue = { serverTimestamp: () => 0 };
    fb.firestore.CACHE_SIZE_UNLIMITED = -1;
    window.firebase = fb;
  }, { data, offline });
  page.dialogs = [];
  page.on('dialog', (d) => { page.dialogs.push(d.message()); d.accept(); });
}
const open = async (page) => { await page.goto(ORIGIN + '/'); await ready(page); };
const login = async (page, u, p) => {
  await page.waitForSelector('#login-user');
  await page.fill('#login-user', u);
  await page.fill('#login-pass', p);
  await page.click('button:has-text("登入系統")');
};

module.exports = { fakeCloud, open, login };
