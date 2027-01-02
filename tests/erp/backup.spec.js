// OneDrive 資料夾備份測試（B-01～B-08）。資料夾是頁面裡的假資料夾，不會寫到真的磁碟。
const { test, expect } = require('./helpers');
const { fakeCloud, open, login } = require('./fakecloud');

// 放進假資料夾；perm：granted / prompt；corrupt：寫進去的內容會少一截
async function folder(page, { perm = 'granted', corrupt = false, picked = true } = {}) {
  await page.evaluate(({ perm, corrupt, picked }) => {
    const files = (window.__files = {});
    const dir = {
      name: '測試備份', perm,
      queryPermission: async () => dir.perm,
      requestPermission: async () => (dir.perm = 'granted'),
      getFileHandle: async (n) => ({
        createWritable: async () => { let b = ''; return { write: async (t) => { b += t; }, close: async () => { files[n] = corrupt ? b.slice(0, -10) : b; } }; },
        getFile: async () => ({ text: async () => files[n] }),
      }),
    };
    window.__dir = dir;
    let saved = picked ? dir : null;
    window._obGet = async () => saved;
    window._obPut = async (d) => { saved = d; };
    window.showDirectoryPicker = async () => dir;
    if (picked) localStorage.setItem('hm_ob_name', dir.name);
  }, { perm, corrupt, picked });
}
const boss = async (page) => {
  await login(page, 'boss1', 'Boss-pass-1');
  await expect.poll(() => page.evaluate(() => state.ings.some((i) => i.name === '正式資料標記'))).toBe(true);
};
const files = (page) => page.evaluate(() => window.__files);
const bar = (page) => page.locator('#ob-bar');
const importFile = (page, txt) => page.evaluate((t) => window.importBackup({ target: { files: [new File([t], 'b.json')], value: '' } }), txt);

test('B-01 OneDrive 備份檔能匯回系統，內容相同，登入身分不變', async ({ page }) => {
  await fakeCloud(page); await open(page); await boss(page); await folder(page);
  await page.evaluate(() => obTopBackup());
  const [name] = Object.keys(await files(page));
  expect(name).toMatch(/^生管ERP_備份_\d{8}_\d{4}\.json$/);
  const txt = (await files(page))[name];
  const pick = () => page.evaluate(() => JSON.stringify([state.ings, state.recipes, state.sups]));
  const before = await pick();
  const j = JSON.parse(txt);
  expect([j.sys, j.fmt, j.counts.ings, j.counts.recipes]).toEqual(['生管ERP', 2, 4, 1]);
  await page.evaluate(() => { state.ings = [{ id: 'X', name: '壞資料' }]; state.recipes = []; state.users = [{ id: 'U001', username: 'admin', password: '本機密碼', role: '老闆', active: true }]; });
  await importFile(page, txt);
  await page.waitForFunction(() => state.recipes.length === 1);
  expect(await pick()).toBe(before);
  expect(await page.evaluate(() => state.currentUser.username)).toBe('boss1');
  expect(page.dialogs.some((m) => m.includes('食材 4 筆'))).toBe(true);
  // 別套系統的備份檔不能匯入
  await importFile(page, JSON.stringify({ sys: '人資', data: { ings: [{ id: 'Z' }] } }));
  await expect.poll(() => page.dialogs.at(-1)).toContain('無效的備份檔案');
  expect(await pick()).toBe(before);
});

test('B-02 備份檔不含密碼與救援碼；匯入後保留這台現有的', async ({ page }) => {
  await fakeCloud(page); await open(page); await boss(page); await folder(page);
  await page.evaluate(() => { state.recoveryCode = '救援碼測試值'; state.users = [{ id: 'U9', username: 'local', password: '密碼測試值', role: '店長', active: true }]; });
  await page.evaluate(() => obTopBackup());
  const txt = Object.values(await files(page))[0];
  expect(txt).not.toContain('救援碼測試值');
  expect(txt).not.toContain('密碼測試值');
  await importFile(page, txt);
  await expect.poll(() => page.evaluate(() => [state.recoveryCode, state.users.find((u) => u.username === 'local').password])).toEqual(['救援碼測試值', '密碼測試值']);
});

test('B-03 食材 0 筆時中止，不蓋掉舊備份', async ({ page }) => {
  await fakeCloud(page); await open(page); await boss(page); await folder(page);
  await page.evaluate(() => obAuto());
  const before = await files(page);
  await page.evaluate(async () => { state.ings = []; await obRun(obAutoName(new Date()), true); await obTopBackup(); });
  expect(await files(page)).toEqual(before);
  await expect(bar(page)).toContainText('0 筆');
});

test('B-04 寫入後讀回不一致：算失敗，不顯示已備份', async ({ page }) => {
  await fakeCloud(page); await open(page); await boss(page); await folder(page, { corrupt: true });
  await page.evaluate(() => obTopBackup());
  expect(page.dialogs.at(-1)).toContain('備份失敗');
  expect(await page.evaluate(() => localStorage.getItem('hm_ob_last'))).toBeNull();
  await expect(bar(page)).toContainText('不一致');
  await expect(page.locator('#cloud-backup-btn')).toContainText('未備份');
});

test('B-05 未登入與示範模式都不會備份', async ({ page }) => {
  await fakeCloud(page); await open(page); await folder(page);
  await page.evaluate(() => obTick());
  expect(await page.evaluate(() => obRun('x.json', true))).toMatchObject({ ok: false });
  await login(page, 'demo', 'demo1234');
  await page.evaluate(async () => { window._cloudLoadOk = true; await obTick(); await obRun('x.json', false); });
  expect(await files(page)).toEqual({});
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator('#cloud-backup-btn')).toBeHidden();
});

test('B-06 沒設定、需重新同意、超過 24 小時都會警示，備份成功後消失', async ({ page }) => {
  await fakeCloud(page); await open(page); await boss(page); await folder(page, { picked: false, perm: 'prompt' });
  await page.evaluate(() => obTick());
  await expect(bar(page)).toContainText('尚未設定');
  await page.evaluate(() => { localStorage.setItem('hm_ob_name', 'x'); return window._obPut(window.__dir); });
  await page.evaluate(() => { window._obTryAt = 0; return obTick(); });
  await expect(bar(page)).toContainText('重新同意');
  await bar(page).getByText('立即備份', { exact: true }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator('#cloud-backup-btn')).toContainText('已備份');
  await page.evaluate(() => { localStorage.setItem('hm_ob_last', new Date(Date.now() - 25 * 3600000).toISOString()); obUpdateBtn(); });
  await expect(bar(page)).toContainText('超過 24 小時');
});

test('B-07 每天第一次開系統自動備份一份，同一天不重複', async ({ page }) => {
  await fakeCloud(page); await open(page); await boss(page); await folder(page);
  await page.evaluate(() => { window._obTryAt = 0; return obTick(); });
  const f = await files(page);
  expect(Object.keys(f)).toHaveLength(1);
  expect(Object.keys(f)[0]).toMatch(/^生管ERP_備份_\d{8}\.json$/);
  await page.evaluate(() => { state.ings[0].stock = 77; window._obTryAt = 0; return obTick(); });
  expect(await files(page)).toEqual(f);
});

test('B-08 店長與員工看不到備份按鈕，也不能備份整份資料', async ({ page }) => {
  await fakeCloud(page); await open(page); await boss(page); await folder(page);
  await page.evaluate(async () => { state.currentUser = { id: 'E9', username: 'm', name: '店長', role: '店長' }; await obTopBackup(); await obBackupNow(); await obTick(); });
  expect(page.dialogs.at(-1)).toContain('權限不足');
  expect(await files(page)).toEqual({});
  await expect(page.locator('#cloud-backup-btn')).toBeHidden();
  await expect(bar(page)).toHaveCount(0);
});
