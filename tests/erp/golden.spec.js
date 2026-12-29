// 黃金測試案例 G-01～G-16。
// 每個預期答案都是手算的，算式寫在旁邊。答案不對時先懷疑程式，不要改答案。
const { test, expect, openErp, fixture, stock, get, ready, ORIGIN } = require('./helpers');
const fs = require('fs');

test('G-01 成本換算：公克、台斤、整張配方', async ({ page }) => {
  await openErp(page);
  const r = await page.evaluate(() => {
    const meat = state.ings[0];
    const c = calcCost(state.recipes[0]);
    return { g: calcIngCost(meat, 500, 'g'), jin: calcIngCost(meat, 1, '台斤'), total: c.total, per: c.per };
  });
  expect(r.g).toBeCloseTo(50, 6); // 500g × 100元/公斤
  expect(r.jin).toBeCloseTo(60, 6); // 0.6公斤 × 100
  expect(r.total).toBeCloseTo(120, 6); // 肉50 + 粉100×0.5 + 袋10×2
  expect(r.per).toBeCloseTo(12, 6); // 120 ÷ 10包
});

test('G-02 生產扣料：做 2 倍，原料扣對、成品入庫', async ({ page }) => {
  await openErp(page);
  await page.evaluate(() => openProdModal());
  await page.fill('#pd-mult', '2');
  await page.getByRole('button', { name: '✔ 儲存' }).click();
  expect(await stock(page, '測試肉')).toBeCloseTo(9, 6); // 10 − 0.5×2
  expect(await stock(page, '測試粉')).toBeCloseTo(800, 6); // 1000 − 100×2
  expect(await stock(page, '測試袋')).toBeCloseTo(80, 6); // 100 − 10×2
  expect(await page.evaluate(() => getFinishedStock('R001', '中央廚房'))).toBe(20);
  expect(await get(page, 'prodLog')).toHaveLength(1);
});

test('G-03 進貨：以公克進貨，庫存與單價換成公斤', async ({ page }) => {
  await openErp(page);
  await page.evaluate(() => openBuyModal('S001'));
  await page.selectOption('#b-ing', '測試肉');
  await page.fill('#b-qty', '5000');
  await page.fill('#b-unit', 'g');
  await page.fill('#b-price', '0.12');
  await page.getByRole('button', { name: '✔ 儲存' }).click();
  expect(await stock(page, '測試肉')).toBeCloseTo(15, 6); // 10 + 5
  expect((await get(page, 'ings'))[0].price).toBeCloseTo(120, 6); // 0.12元/g = 120元/公斤
  expect(await get(page, 'buyLog')).toHaveLength(1);
});

test('G-04 採購驗收：入庫、進貨、應付各一筆，重按不會重複', async ({ page }) => {
  const data = fixture();
  data.poList = [{ id: 'PO001', supplier: '測試供應商', itemName: '測試肉', qty: 3, unit: '公斤', unitPrice: 100, totalAmt: 300, status: '已核准', returnQty: 0 }];
  await openErp(page, { data });
  await page.evaluate(() => { receivePO('PO001'); receivePO('PO001'); });
  expect(await stock(page, '測試肉')).toBeCloseTo(13, 6);
  expect(await get(page, 'buyLog')).toHaveLength(1);
  const ap = await get(page, 'apList');
  expect(ap).toHaveLength(1);
  expect(ap[0].amount).toBeCloseTo(300, 2); // 供應商報含稅價：3 × 100
  expect((await get(page, 'poList'))[0].status).toBe('已到貨');
});

test('G-05 門市調撥：一邊少一邊多，重複確認不會搬兩次', async ({ page }) => {
  const data = fixture();
  data.storeInv = [
    { id: 'A', store: '交大店', name: '測試肉', unit: '公斤', stock: 10, price: 100 },
    { id: 'B', store: '竹北店', name: '測試肉', unit: '公克', stock: 500, price: 0.1 },
  ];
  data.transfers = [{ id: 'TF001', fromStore: '交大店', toStore: '竹北店', itemName: '測試肉', qty: 3, unit: '公斤', status: '待確認' }];
  await openErp(page, { data });
  await page.evaluate(() => { confirmTransfer('TF001'); confirmTransfer('TF001'); });
  const inv = await get(page, 'storeInv');
  expect(inv[0].stock).toBeCloseTo(7, 6); // 10 − 3
  expect(inv[1].stock).toBeCloseTo(3500, 6); // 500 + 3公斤(3000公克)
});

test('G-06 防重複送出：儲存鈕連按三次只算一次', async ({ page }) => {
  await openErp(page);
  await page.evaluate(() => {
    openProdModal();
    const b = [...document.querySelectorAll('.save-btns button')].find((x) => x.textContent.includes('儲存'));
    b.click(); b.click(); b.click();
  });
  expect(await get(page, 'prodLog')).toHaveLength(1);
  expect(await stock(page, '測試肉')).toBeCloseTo(9.5, 6); // 只扣一次 0.5
});

test('G-07 備份還原：匯出後改壞，匯入能完全復原', async ({ page }) => {
  await openErp(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.exportBackup())]);
  const file = await dl.path();
  const before = await get(page, 'ings');
  await page.evaluate(() => { state.ings = [{ id: 'X', name: '壞資料', unit: '公斤', stock: 0 }]; state.recipes = []; });
  await page.evaluate((txt) => {
    const f = new File([txt], 'b.json', { type: 'application/json' });
    window.importBackup({ target: { files: [f], value: '' } });
  }, fs.readFileSync(file, 'utf8'));
  await page.waitForFunction(() => state.recipes.length === 1);
  expect(await get(page, 'ings')).toEqual(before);
});

test('G-08 Excel 往返：匯出再匯入，關鍵欄位不變', async ({ page }) => {
  const data = fixture();
  data.ings[0].yieldRate = 0.8;
  await openErp(page, { data });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => exportSingleExcel('ings'))]);
  const b64 = fs.readFileSync(await dl.path()).toString('base64');
  await page.evaluate((b) => {
    state.ings = [{ id: 'X', name: '壞資料', unit: '公斤', stock: 0 }];
    const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    importExcelFile({ files: [new File([bytes], 't.xlsx')], value: '' });
  }, b64);
  await page.waitForFunction(() => state.ings.length === 3);
  const pick = (a) => a.map((i) => [i.id, i.name, i.unit, +i.price, +i.stock, +i.yieldRate]);
  expect(pick(await get(page, 'ings'))).toEqual(pick(data.ings));
});

test('G-09 生產工單：領料與完成各只算一次', async ({ page }) => {
  const data = fixture();
  data.workOrders = [{ id: 'WO001', recipeId: 'R001', recipeName: '測試醬', multiplier: 2, output: 20, unit: '包', status: '待領料' }];
  await openErp(page, { data });
  await page.evaluate(() => {
    woPickMaterial('WO001'); woPickMaterial('WO001');
    woStartProd('WO001');
    woComplete('WO001'); woComplete('WO001');
  });
  expect(await stock(page, '測試肉')).toBeCloseTo(9, 6);
  expect(await get(page, 'prodLog')).toHaveLength(1);
  expect(await page.evaluate(() => getFinishedStock('R001', '中央廚房'))).toBe(20);
});

test('G-10 異常輸入：負數倍數被擋下，庫存不變', async ({ page }) => {
  await openErp(page);
  await page.evaluate(() => openProdModal());
  await page.evaluate(() => { document.getElementById('pd-mult').value = '-3'; saveProd(); });
  expect(page.dialogs.join()).toContain('生產倍數'); // 有明確告訴使用者哪裡填錯
  expect(await stock(page, '測試肉')).toBe(10);
  expect(await get(page, 'prodLog')).toHaveLength(0);
});

test('G-11 同時操作：另一分頁先存，後存的人會被提醒且不蓋掉', async ({ page, context }) => {
  await openErp(page);
  await page.evaluate(() => saveState());
  await page.waitForTimeout(600);
  const p2 = await context.newPage();
  await p2.goto(ORIGIN + '/');
  await ready(p2);
  await p2.evaluate(() => { state.ings.find((i) => i.name === '測試肉').stock = 77; saveState(); });
  await p2.waitForTimeout(600);
  page.answer = false; // 看到衝突提醒後按「取消」
  page.dialogs.length = 0;
  await page.evaluate(() => { state.ings.find((i) => i.name === '測試肉').stock = 1; saveState(); });
  await page.waitForTimeout(600);
  expect(page.dialogs.join()).toContain('在別的地方被改過');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hm_cost_v3')).ings.find((i) => i.name === '測試肉').stock);
  expect(saved).toBe(77);
});

for (const linked of [false, true]) {
  test(`G-12 轉售出貨：庫存連動${linked ? '開啟' : '關閉'}`, async ({ page }) => {
    const data = fixture();
    data.internalProducts = [{ id: 'IP1', name: '測試分裝肉', type: '分裝品', unit: '包', cost: 50, sellPrice: 80, srcType: 'ing', srcId: 'I001', srcRatio: 0.5 }];
    await openErp(page, { data });
    await page.evaluate((on) => {
      state.meta.resaleLinkStock = on;
      const box = document.createElement('div');
      box.innerHTML = '<input id="io-store" value="交大店"><input class="io-qty" data-idx="0" value="4">';
      document.body.appendChild(box);
      saveInternalOrder();
    }, linked);
    expect((await get(page, 'internalOrders'))[0].totalAmt).toBe(320); // 4 × 80
    expect(await stock(page, '測試肉')).toBeCloseTo(linked ? 8 : 10, 6); // 連動時扣 4 × 0.5
    const inv = await get(page, 'storeInv');
    expect(inv.length ? inv[0].stock : 0).toBe(linked ? 4 : 0);
  });
}

test('G-13 訂單狀態鎖：已結案、已取消的訂單改不動', async ({ page }) => {
  const data = fixture();
  data.custOrders = [
    { id: 'CO1', custName: '甲', total: 100, status: 'completed' },
    { id: 'CO2', custName: '乙', total: 100, status: 'cancelled' },
  ];
  await openErp(page, { data });
  await page.evaluate(() => { shipCustOrder('CO1'); markCustOrderPaid('CO2'); });
  expect((await get(page, 'custOrders')).map((o) => o.status)).toEqual(['completed', 'cancelled']);
});

test('G-14 可食率：80% 時成本是 1.25 倍，不是 125 倍', async ({ page }) => {
  await openErp(page);
  const cost = await page.evaluate(() => calcIngCost({ ...state.ings[0], yieldRate: 0.8 }, 1, '公斤'));
  expect(cost).toBeCloseTo(125, 6); // 100 ÷ 0.8
});

test('G-15 重量換容量：扣料與成本用同一套密度', async ({ page }) => {
  await openErp(page);
  const r = await page.evaluate(() => {
    const oil = { id: 'I9', name: '沙拉油', cat: '食用油', unit: '公升', price: 100, stock: 10, yieldRate: 1 };
    return { ok: qtyConvertible(oil, 'g'), used: recipeQtyToStockQty(oil, 920, 'g'), cost: calcIngCost(oil, 920, 'g'), d: getDensity('沙拉油') };
  });
  expect(r.ok).toBe(true);
  expect(r.d).toBeCloseTo(0.92, 2);
  expect(r.used).toBeCloseTo(0.92 / r.d, 6); // 920g ÷ 密度 → 公升
  expect(r.cost).toBeCloseTo(r.used * 100, 6);
});

test('G-16 權限：員工打不開帳號頁，也不能匯出整份資料', async ({ page }) => {
  await openErp(page, { role: '員工' });
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  await page.evaluate(() => { window.setPage('users'); window.exportBackup(); });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => state.page)).not.toBe('users');
  expect(page.dialogs.filter((m) => m.includes('權限不足'))).toHaveLength(2);
  expect(downloaded).toBe(false);
});
