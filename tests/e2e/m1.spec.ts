import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const nav = (page: Page, label: string) =>
  page.getByRole('navigation', { name: '主選單' }).getByRole('link', { name: label }).click();

test('E2E-FLOW-01 首次使用：選字庫與每日份量', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '開始之前' })).toBeVisible();
  await page.getByLabel(/國小（測試）/).check();
  await page.getByLabel('每天新單字').fill('10');
  await page.getByRole('button', { name: '完成設定' }).click();
  await expect(page.getByRole('heading', { name: '正在學的字庫' })).toBeVisible();
  await expect(page.getByText(/國小（測試）/)).toBeVisible();
  await expect(page.getByText(/每天新單字 10 個/)).toBeVisible();
  await expect(page.getByTestId('today-new')).toHaveText('10');
});

test('字庫：內建唯讀、搜尋、多義詞、自訂字庫新增與重複處理（AC-001 介面）', async ({ page }) => {
  await page.goto('/#books');
  await page.getByRole('button', { name: /國中（測試）/ }).click();
  await expect(page.getByText('共 10 個單字')).toBeVisible();
  await expect(page.getByRole('button', { name: '新增單字' })).toHaveCount(0);
  await page.getByLabel('搜尋英文或中文').fill('河岸');
  await page.getByRole('button', { name: /bank/ }).click();
  await expect(page.getByRole('dialog', { name: 'bank' })).toContainText('銀行');
  await expect(page.getByRole('dialog', { name: 'bank' })).toContainText('河岸');
  await page.getByRole('button', { name: '關閉' }).click();
  await page.getByRole('button', { name: '← 字庫列表' }).click();

  await page.getByLabel('字庫名稱').fill('我的單字');
  await page.getByRole('button', { name: '建立' }).click();
  await page.getByRole('button', { name: '新增單字' }).click();
  const dlg = page.getByRole('dialog', { name: '新增單字' });
  await dlg.getByLabel('英文單字 *').fill('zebra');
  await dlg.getByLabel('中文解釋 *').fill('斑馬');
  await dlg.getByLabel('詞性 *').selectOption('noun');
  await dlg.getByRole('button', { name: '加入' }).click();
  await expect(dlg.getByText('已加入「zebra」')).toBeVisible();

  await dlg.getByLabel('英文單字 *').fill('Apple');
  await dlg.getByLabel('中文解釋 *').fill('蘋果');
  await dlg.getByRole('button', { name: '加入' }).click();
  const dup = page.getByRole('dialog', { name: '「apple」已經存在' });
  await expect(dup).toContainText('名詞 蘋果');
  await dup.getByRole('button', { name: '只加入這個字庫' }).click();
  await page.getByRole('button', { name: '完成' }).click();
  await expect(page.getByText('共 2 個單字')).toBeVisible();
});

test('AC-007 Excel 匯入：預覽錯誤、只匯入有效列、結果報告', async ({ page }) => {
  await page.goto('/#books');
  await page.getByRole('button', { name: '匯入 Excel' }).click();
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/sample.xlsx');
  await expect(page.getByLabel('英文單字對應欄位')).toHaveValue('0');
  await page.getByRole('button', { name: '下一步：檢查資料' }).click();
  await expect(page.getByText('共 9 列：可匯入 3、注意 3、錯誤 3')).toBeVisible();
  await page.getByRole('button', { name: '只看錯誤' }).click();
  await expect(page.getByText('英文單字是空的')).toBeVisible();
  await expect(page.getByText('無法辨識詞性「xyz」')).toBeVisible();
  await page.getByLabel(/只匯入有效列/).uncheck();
  await expect(page.getByRole('button', { name: '確認匯入' })).toBeDisabled();
  await page.getByLabel(/只匯入有效列/).check();
  await page.getByRole('button', { name: '確認匯入' }).click();
  await expect(page.getByText('匯入完成：sample.xlsx')).toBeVisible();
  await page.getByRole('button', { name: '查看字庫' }).click();
  await expect(page.getByRole('heading', { name: 'sample' })).toBeVisible();
  await expect(page.getByRole('button', { name: /banana/ })).toBeVisible();
});

test('換手機備份：提醒 → 備份檔 → 清除 → 從檔案還原 → 復原', async ({ page }) => {
  // 建立一筆自訂資料
  await page.goto('/#books');
  await page.getByLabel('字庫名稱').fill('備份測試');
  await page.getByRole('button', { name: '建立' }).click();
  await page.getByRole('button', { name: '新增單字' }).click();
  const dlg = page.getByRole('dialog', { name: '新增單字' });
  await dlg.getByLabel('英文單字 *').fill('owl');
  await dlg.getByLabel('中文解釋 *').fill('貓頭鷹');
  await dlg.getByLabel('詞性 *').selectOption('noun');
  await dlg.getByRole('button', { name: '加入' }).click();
  await dlg.getByRole('button', { name: '完成' }).click();

  // 首頁先完成首次設定；剛開始使用不跳備份提醒（滿 30 天或 500 題才提醒）
  await nav(page, '首頁');
  await page.getByRole('button', { name: '完成設定' }).click();
  await expect(page.getByTestId('today')).toBeVisible();
  await expect(page.getByText('該備份了')).toHaveCount(0);

  // 備份（桌面 Chromium 沒有分享選單 → 走下載）
  await nav(page, '設定');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: '備份', exact: true }).click();
  const download = await dl;
  expect(download.suggestedFilename()).toMatch(/^vocab-backup-\d{8}-\d{4}\.json$/);
  const path = test.info().outputPath('backup.json');
  await download.saveAs(path);
  await page.getByRole('button', { name: '有，已存好' }).click();
  await expect(page.getByText('已記錄為備份完成。')).toBeVisible();
  await nav(page, '首頁');
  await expect(page.getByText('該備份了')).toHaveCount(0);

  // 清除全部資料
  await nav(page, '設定');
  await page.getByRole('button', { name: '清除本機所有資料' }).click();
  await page.getByRole('button', { name: '清除（無法復原）' }).click();
  await expect(page.getByText('已清除，內建字庫已重新建立。')).toBeVisible();
  await nav(page, '字庫');
  await expect(page.getByRole('button', { name: /備份測試/ })).toHaveCount(0);

  // 從檔案還原
  await nav(page, '設定');
  await page
    .getByLabel('從備份檔還原')
    .setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: await readFile(path) });
  const confirm = page.getByRole('dialog', { name: '確認還原' });
  await expect(confirm).toContainText('自訂／匯入詞條：1 個');
  await confirm.getByRole('button', { name: '取代目前資料並還原' }).click();
  await expect(page.getByText('還原完成')).toBeVisible();
  await nav(page, '字庫');
  await expect(page.getByRole('button', { name: /備份測試/ })).toBeVisible();

  // 復原到還原前（回到清除後的狀態）
  await nav(page, '設定');
  await page.getByRole('button', { name: /復原到還原前/ }).click();
  await page.getByRole('dialog', { name: '復原到還原前？' }).getByRole('button', { name: '復原' }).click();
  await nav(page, '字庫');
  await expect(page.getByRole('button', { name: /備份測試/ })).toHaveCount(0);
});

test('備份檔被修改 → 拒絕還原', async ({ page }) => {
  await page.goto('/#prefs');
  await page.getByLabel('從備份檔還原').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({ format: 'vocab-memory-backup', schema_version: 1, tables: {}, checksum: 'x' }),
    ),
  });
  await expect(page.getByRole('alert')).toContainText('備份檔缺少資料表');
});

test('從自訂字庫內直接匯入 Excel，預設匯入到該字庫', async ({ page }) => {
  await page.goto('/#books');
  await page.getByLabel('字庫名稱').fill('第三課');
  await page.getByRole('button', { name: '建立' }).click();
  await page.getByRole('button', { name: '匯入 Excel 到這個字庫' }).click();
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/sample.xlsx');
  await page.getByRole('button', { name: '下一步：檢查資料' }).click();
  await expect(page.getByLabel('匯入到哪個字庫')).toHaveValue(/.+/);
  await expect(page.getByLabel('匯入到哪個字庫').locator('option:checked')).toHaveText('第三課');
  await page.getByRole('button', { name: '確認匯入' }).click();
  await page.getByRole('button', { name: '查看字庫' }).click();
  await expect(page.getByRole('heading', { name: '第三課' })).toBeVisible();
  await expect(page.getByRole('button', { name: /banana/ })).toBeVisible();
});
