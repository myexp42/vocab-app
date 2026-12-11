import { expect, test } from '@playwright/test';

test('E2E-SHELL-01 六個入口可切換、無 JS 錯誤', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('首頁');
  for (const label of ['學習', '字庫', '複習', '統計', '設定', '首頁']) {
    await page.getByRole('navigation', { name: '主選單' }).getByRole('link', { name: label }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(label);
  }
  for (const label of ['統計']) {
    await page.getByRole('navigation', { name: '主選單' }).getByRole('link', { name: label }).click();
    await expect(page.getByTestId('empty-state')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('E2E-PWA-01 有 manifest，service worker 會註冊', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  const active = await page.evaluate(async () => !!(await navigator.serviceWorker.ready).active);
  expect(active).toBe(true);
});

test('E2E-PWA-02 離線重新整理仍可開啟，資料仍在', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.goto('/#books');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('字庫');
  await expect(page.getByRole('button', { name: /國小（測試）/ })).toBeVisible();
  await context.setOffline(false);
});

test('設定頁資料狀態：顯示內建字庫與版本', async ({ page }) => {
  await page.goto('/#prefs');
  await page.getByText('資料狀態（排查問題用）').click();
  const diag = page.locator('details.diag');
  await expect(diag).toContainText('國小（測試）');
  await expect(diag).toContainText('有，12 字');
  await expect(diag).toContainText('0.6.0-m6');
});
