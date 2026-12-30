// 登入安全測試（L-01～L-08）。雲端是頁面裡的假 Firebase，帳號與資料全是虛構。
const { test, expect, ready, fixture, ORIGIN } = require('./helpers');

const RETIRED = ['admin', '123'].join(''); // 已停用的出廠密碼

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
const who = (page) => page.evaluate(() => state.currentUser && state.currentUser.role);
const err = (page) => page.locator('#login-err');
const hasReal = (page) => page.evaluate(() => state.ings.some((i) => i.name === '正式資料標記'));
const cloudIngs = (page) => page.evaluate(() => __cloud.docs['erp/state'].data.ings.length);

test('L-01 全新瀏覽器：出廠預設密碼不能登入', async ({ page }) => {
  await fakeCloud(page); await open(page);
  await login(page, 'admin', RETIRED);
  await expect(err(page)).toContainText('帳號或密碼錯誤');
  expect(await who(page)).toBeFalsy();
  expect(await page.evaluate(() => __cloud.reads.filter((k) => k.startsWith('erp/')))).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('hm_hr_accounts_cache'))).toBeNull();
});

test('L-02 全新瀏覽器：人資老闆帳號能登入，載入正式資料且不蓋掉雲端', async ({ page }) => {
  await fakeCloud(page); await open(page);
  await login(page, 'boss1', 'Boss-pass-1');
  await expect.poll(() => who(page)).toBe('老闆');
  await expect.poll(() => hasReal(page)).toBe(true);
  await page.waitForTimeout(3500); // 等自動存檔推送
  expect(await cloudIngs(page)).toBe(4);
  expect(page.dialogs.filter((m) => m.includes('臨時密碼'))).toEqual([]);
});

test('L-03 沒有生管權限的員工、已停用帳號都被擋下', async ({ page }) => {
  await fakeCloud(page); await open(page);
  await login(page, 'staff1', 'Staff-pass-1');
  await expect(err(page)).toContainText('無生管系統權限');
  await login(page, 'left1', 'Left-pass-1');
  await expect(err(page)).toContainText('已停用');
  expect(await who(page)).toBeFalsy();
});

test('L-04 密碼錯誤被拒，也不把帳號清單留在瀏覽器', async ({ page }) => {
  await fakeCloud(page); await open(page);
  await login(page, 'boss1', 'wrong');
  await expect(err(page)).toContainText('帳號或密碼錯誤');
  expect(await who(page)).toBeFalsy();
  expect(await page.evaluate(() => localStorage.getItem('hm_hr_accounts_cache'))).toBeNull();
});

test('L-05 連不到雲端：說明原因，不會卡住', async ({ page }) => {
  await fakeCloud(page, { offline: true }); await open(page);
  await login(page, 'boss1', 'Boss-pass-1');
  await expect(err(page)).toContainText('連不到人資系統');
  expect(await who(page)).toBeFalsy();
  expect(await page.evaluate(() => window._loginChecking)).toBe(false);
});

test('L-06 示範帳號：登入後與重新整理後都讀不到正式資料', async ({ page }) => {
  await fakeCloud(page); await open(page);
  await login(page, 'demo', 'demo1234');
  await expect.poll(() => who(page)).toBe('示範訪客');
  await page.waitForTimeout(2500);
  expect(await hasReal(page)).toBe(false);
  await open(page);
  await page.waitForTimeout(2500);
  expect(await who(page)).toBe('示範訪客');
  expect(await hasReal(page)).toBe(false);
  expect(await page.evaluate(() => [__cloud.reads, __cloud.writes])).toEqual([[], []]);
});

test('L-07 舊電腦還留著出廠密碼：登不進去；已登入的老闆不受影響', async ({ page }) => {
  await fakeCloud(page); await open(page);
  const seed = (cur) => page.evaluate(([cur, pw]) => {
    const s = JSON.parse(JSON.stringify(state));
    s.users = [{ id: 'U001', username: 'admin', password: _erpHash(pw), role: '老闆', name: '管理員', active: true }];
    s.currentUser = cur ? { id: 'U001', username: 'admin', role: '老闆', name: '管理員' } : null;
    // 離開頁面時系統會自動存檔，所以排在它之後才寫入舊資料
    window.addEventListener('pagehide', () => localStorage.setItem('hm_cost_v3', JSON.stringify(s)));
  }, [cur, RETIRED]);
  await seed(false); await open(page);
  expect(await page.evaluate(() => state.users[0].password)).not.toBe(''); // 確認真的載入了舊資料
  await login(page, 'admin', RETIRED);
  await expect(err(page)).toContainText('帳號或密碼錯誤');
  await seed(true); await open(page);
  expect(await who(page)).toBe('老闆');
  await expect.poll(() => hasReal(page)).toBe(true);
});

test('L-08 未登入時，忘記密碼的三種重設都不能換掉管理員密碼', async ({ page }) => {
  await fakeCloud(page); await open(page);
  await page.waitForSelector('#login-user');
  const before = await page.evaluate(() => JSON.stringify(state.users));
  await page.evaluate(() => {
    showEmergencyReset(); document.getElementById('em-confirm').value = '確認重設'; doEmergencyReset();
    showSecurityReset(); document.getElementById('sv-taxid').value = '12345678';
    document.getElementById('sv-name').value = state.meta.company; doSecurityReset();
    showRecoveryCode(); document.getElementById('rc-code').value = 'x'; document.getElementById('rc-newpw').value = 'y'; doRecoveryReset();
  });
  expect(await page.evaluate(() => JSON.stringify(state.users))).toBe(before);
});
