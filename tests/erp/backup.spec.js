// OneDrive 資料夾備份（B-01～B-06）。資料夾以記憶體中的假資料夾代替，不寫入真實硬碟。
const { test, expect, openErp, get } = require('./helpers');

async function folder(page, { picked = true } = {}) {
  await page.evaluate((picked) => {
    window.__perm = 'granted'; window.__asked = 0; window.__files = {}; window.__broken = '';
    const dir = {
      name: '系統備份',
      queryPermission: async () => window.__perm,
      requestPermission: async () => { window.__asked++; return (window.__perm = 'granted'); },
      getFileHandle: async (n) => ({
        createWritable: async () => {
          if (window.__broken === 'full') throw new Error('磁碟已滿');
          let buf = '';
          return { write: async (t) => { buf = t; }, close: async () => { if (window.__broken !== 'lost') window.__files[n] = buf; } };
        },
        getFile: async () => ({ text: async () => window.__files[n] || '' }),
      }),
    };
    window.__dir = picked ? dir : null;
    window._obGet = async () => window.__dir;
    window._obPut = async (d) => { window.__dir = d; };
    window.obSupported = () => true;
    window.showDirectoryPicker = async () => dir;
    window._cloudLoadOk = true;
    localStorage.removeItem('hm_ob_last');
    window.__warn = () => { const d = document.getElementById('ob-warn'); return d.style.display === 'none' ? '' : d.textContent; };
  }, picked);
}
const auto = (page) => page.evaluate(() => window.obAuto());
const warn = (page) => page.evaluate(() => window.__warn());
const files = (page) => page.evaluate(() => window.__files);
const ago = (page, h) => page.evaluate((h) => localStorage.setItem('hm_ob_last', new Date(Date.now() - h * 3600000).toISOString()), h);

test('B-01 不再使用 Google Drive', async ({ page }) => {
  await openErp(page);
  expect(await page.locator('script[src*="accounts.google"]').count()).toBe(0);
  await page.evaluate(() => goPage('ref'));
  expect(await page.locator('#cost-content').innerText()).not.toContain('Google Drive');
  await expect(page.locator('#cost-content')).toContainText('OneDrive 資料夾備份');
});

test('B-02 未設定時提醒，設定後立刻寫入，且能還原', async ({ page }) => {
  await openErp(page);
  await folder(page, { picked: false });
  await auto(page);
  expect(await warn(page)).toContain('尚未設定');
  if (process.env.SHOT) { await page.setViewportSize({ width: 1366, height: 768 }); await page.screenshot({ path: process.env.SHOT }); }
  await page.locator('#ob-warn button', { hasText: '設定資料夾' }).click();
  await page.waitForFunction(() => Object.keys(window.__files).length === 1);
  await expect.poll(() => warn(page)).toBe('');
  const [name, text] = Object.entries(await files(page))[0];
  expect(name).toMatch(/^生管ERP_備份_\d{8}\.json$/);
  const before = await get(page, 'ings');
  await page.evaluate(() => { state.ings = [{ id: 'X', name: '壞資料', unit: '公斤', stock: 0 }]; state.recipes = []; });
  const restore = (txt) => page.evaluate((txt) => window.importBackup({ target: { files: [new File([txt], 'b.json')], value: '' } }), txt);
  await restore(text);
  await page.waitForFunction(() => state.recipes.length === 1);
  expect(await get(page, 'ings')).toEqual(before);
  // 舊版資料夾備份（內容包在 data 裡）也要能還原
  await page.evaluate(() => { state.recipes = []; });
  await restore(JSON.stringify({ ts: 'x', sys: '生管ERP', data: JSON.parse(text) }));
  await page.waitForFunction(() => state.recipes.length === 1);
});

test('B-03 自動寫入：30 分鐘內不重複，逾時更新當天檔案', async ({ page }) => {
  await openErp(page); await folder(page);
  await auto(page);
  const t1 = Object.values(await files(page))[0];
  await auto(page);
  expect(Object.values(await files(page))[0]).toBe(t1);
  await ago(page, 0.6); await auto(page);
  expect(Object.values(await files(page))[0]).not.toBe(t1);
});

test('B-04 需要同意時只提醒，按一下即完成', async ({ page }) => {
  await openErp(page); await folder(page);
  await ago(page, 30); await page.evaluate(() => { window.__perm = 'prompt'; });
  await auto(page);
  expect(await warn(page)).toContain('需要您同意');
  expect(await page.evaluate(() => window.__asked)).toBe(0);
  await page.locator('#ob-warn button', { hasText: '立即備份' }).click();
  await page.waitForFunction(() => Object.keys(window.__files).length === 1);
  await expect.poll(() => warn(page)).toBe('');
});

test('B-05 資料未載入、示範模式、雲端未連上都不寫入；寫入失敗會說明', async ({ page }) => {
  await openErp(page); await folder(page);
  await page.evaluate(() => { window._cloudLoadOk = false; }); await auto(page);
  await page.evaluate(() => { window._cloudLoadOk = true; window._isDemoMode = true; }); await auto(page);
  await page.evaluate(() => { window._isDemoMode = false; window.__i = state.ings; window.__r = state.recipes; state.ings = []; state.recipes = []; }); await auto(page);
  expect(await files(page)).toEqual({});
  expect(await warn(page)).toContain('尚未載入');
  for (const [k, m] of [['full', '磁碟已滿'], ['lost', '不一致']]) {
    await page.evaluate((k) => { state.ings = window.__i; state.recipes = window.__r; _obNext = 0; window.__broken = k; }, k);
    await auto(page);
    expect(await warn(page)).toContain(m);
    expect(await page.evaluate(() => localStorage.getItem('hm_ob_last'))).toBeNull();
  }
  await page.evaluate(() => { _obNext = 0; window.__broken = ''; }); await auto(page);
  expect(await warn(page)).toBe('');
  expect(Object.keys(await files(page))).toHaveLength(1);
});

test('B-06 員工不能設定資料夾，也不會看到提醒', async ({ page }) => {
  await openErp(page, { role: '員工' });
  await folder(page, { picked: false });
  await auto(page);
  expect(await warn(page)).toBe('');
  await page.evaluate(() => window.obPickDir());
  expect(page.dialogs.join()).toContain('權限不足');
  expect(await page.evaluate(() => window.__dir)).toBeNull();
});
