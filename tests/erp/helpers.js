// 測試共用工具。
// 安全設計：網頁由本機檔案直接提供，除了兩個 Excel 函式庫（改用本機安裝的同版本）
// 以外，所有對外連線一律擋下 —— 測試不可能讀寫到正式的雲端資料庫。
const base = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ORIGIN = 'http://erp.test';
const INDEX = process.env.ERP_HTML || path.join(__dirname, '..', '..', 'index.html');
const LOCAL_LIBS = [
  [/\/xlsx@[\d.]+\/dist\/xlsx\.full\.min\.js$/, 'xlsx/dist/xlsx.full.min.js'],
  [/\/exceljs\/[\d.]+\/exceljs\.min\.js$/, 'exceljs/dist/exceljs.min.js'],
];

const test = base.test.extend({
  // 每個測試一個全新的瀏覽器環境
  context: async ({ context }, use) => {
    const reached = [];
    await context.route('**/*', async (route) => {
      const url = route.request().url();
      if (url === ORIGIN + '/') {
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fs.readFileSync(INDEX) });
      }
      const lib = LOCAL_LIBS.find(([re]) => re.test(url));
      if (lib) {
        return route.fulfill({
          contentType: 'application/javascript',
          body: fs.readFileSync(path.join(__dirname, '..', 'node_modules', lib[1])),
        });
      }
      return route.abort('blockedbyclient');
    });
    context.on('response', (r) => {
      const u = r.url();
      if (/^https?:/.test(u) && u !== ORIGIN + '/' && !LOCAL_LIBS.some(([re]) => re.test(u))) reached.push(u);
    });
    await use(context);
    base.expect(reached, '測試不應連到任何外部網站').toEqual([]);
  },
});

// 全部是虛構資料，數字刻意取整數，方便用手算核對。
function fixture() {
  return {
    sups: [{ id: 'S001', name: '測試供應商', priceIncludesTax: true, days: 3 }],
    ings: [
      { id: 'I001', name: '測試肉', cat: '肉類', unit: '公斤', price: 100, stock: 10, safety: 1, sup: 'S001', yieldRate: 1 },
      { id: 'I002', name: '測試粉', cat: '調味料', unit: 'g', price: 0.5, stock: 1000, safety: 1, sup: 'S001', yieldRate: 1 },
      { id: 'I003', name: '測試袋', cat: '包材', unit: '張', price: 2, stock: 100, safety: 1, sup: 'S001', yieldRate: 1 },
    ],
    recipes: [
      {
        id: 'R001', code: 'T001', name: '測試醬', multiplier: 1, perBatch: 10, unit: '包', cat: '醬料',
        ings: [
          { name: '測試肉', qty: 500, unit: 'g' },
          { name: '測試粉', qty: 100, unit: 'g' },
          { name: '測試袋', qty: 10, unit: '張' },
        ],
      },
    ],
    storeInv: [], transfers: [], poList: [], apList: [], buyLog: [], prodLog: [], workOrders: [],
    internalProducts: [], internalOrders: [], arList: [], custOrders: [], finishedStock: {},
  };
}

// 系統啟動後還會陸續套上稅務、防重複、權限等修補層，全部就緒才開始測。
async function ready(page) {
  await page.waitForFunction(() => window.HaomingTax && window.__HM_PATCH_INFO && window.__HM_PATCH_2404, null, { timeout: 30_000 });
  await page.waitForTimeout(300);
}

// 開啟系統、載入虛構資料。role 決定用什麼身分操作。
async function openErp(page, { role = '老闆', data = fixture(), answer = true } = {}) {
  page.dialogs = [];
  page.answer = answer; // confirm 視窗要按「確定」還是「取消」
  page.on('dialog', async (d) => {
    page.dialogs.push(d.message());
    if (d.type() === 'beforeunload') return d.accept();
    return page.answer ? d.accept(d.defaultValue() || undefined) : d.dismiss();
  });
  await page.goto(ORIGIN + '/');
  await ready(page);
  await page.evaluate(({ role, data }) => {
    Object.assign(state, data);
    state.currentUser = { id: 'UTEST', username: 'test', name: '測試員', role };
    state.meta.resaleLinkStock = false;
    const login = document.getElementById('login-overlay');
    if (login) login.remove();
    renderPage();
  }, { role, data });
  page.dialogs.length = 0;
}

const stock = (page, name) =>
  page.evaluate((n) => state.ings.find((i) => i.name === n).stock, name);
const get = (page, key) => page.evaluate((k) => JSON.parse(JSON.stringify(state[k])), key);

module.exports = { ready, test, expect: base.expect, openErp, fixture, stock, get, ORIGIN };
