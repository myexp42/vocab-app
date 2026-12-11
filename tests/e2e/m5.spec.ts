import { expect, test, type Page } from '@playwright/test';

// M5：統計、首頁快速開始、鍵盤操作

const ZH: Record<string, string> = {
  apple: '蘋果',
  cat: '貓',
  dog: '狗',
  book: '書',
  happy: '快樂的',
  run: '跑',
  water: '水',
  red: '紅色的',
  school: '學校',
  friend: '朋友',
  big: '大的',
  eat: '吃',
};

async function onboard(page: Page, dailyNew: number) {
  await page.goto('/');
  await page.getByLabel(/國小（測試）/).check();
  await page.getByLabel('每天新單字').fill(String(dailyNew));
  await page.getByRole('button', { name: '完成設定' }).click();
}

/** 四選一英選中：答對或故意答錯 */
async function answerEnZh(page: Page, right: boolean) {
  const word = (await page.locator('.q-word').innerText()).trim();
  const zh = ZH[word]!;
  const group = page.getByRole('group', { name: '選項' });
  if (right) await group.getByRole('button', { name: new RegExp(zh) }).click();
  else await group.getByRole('button').filter({ hasNotText: zh }).first().click();
  return word;
}

async function finishRound(page: Page, firstWrong: boolean) {
  const missed = await answerEnZh(page, !firstWrong);
  const next = page.getByRole('button', { name: /下一題|看結果/ });
  for (;;) {
    await next.click();
    await expect(page.locator('.fb-title')).toBeHidden(); // 等下一題載入，避免讀到上一題的字
    const done = page.getByRole('heading', { name: '這一輪完成了' });
    await expect(done.or(page.locator('.q-word'))).toBeVisible();
    if (await done.isVisible()) break;
    await answerEnZh(page, true);
  }
  return missed;
}

test('統計：做完一輪後數字由實際資料算出；區間選擇會記住；樣本不足顯示資料不足', async ({ page }) => {
  await onboard(page, 3);
  await page
    .getByTestId('today')
    .getByRole('button', { name: /開始今日任務/ })
    .click();
  await finishRound(page, true);

  await page.getByRole('navigation', { name: '主選單' }).getByRole('link', { name: '統計' }).click();
  const ov = page.getByTestId('stats-overview');
  await expect(ov.getByTestId('stat-learned')).toHaveText('3');
  await expect(ov.getByTestId('stat-first-try')).toHaveText('67%');
  await expect(ov.getByTestId('stat-final')).toHaveText('100%');
  await expect(ov.getByTestId('stat-streak')).toHaveText('1');
  await expect(page.getByTestId('mode-mcq')).toContainText('資料不足・樣本 3 個字');
  await expect(page.getByTestId('mode-spelling')).toContainText('樣本 0 個字');
  await expect(page.getByText('已學 3 / 12・精熟 0・待複習 0')).toBeVisible();
  await expect(page.getByTestId('error-improve')).toContainText('進入錯題本 1 個字，已改善 0 個');
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(1);

  await page.getByRole('button', { name: '週', exact: true }).click();
  await page.getByLabel('顯示').selectOption('words');
  await page.reload();
  await expect(page.getByRole('button', { name: '週', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('顯示')).toHaveValue('words');
  await expect(page.getByTestId('trend').locator('li')).toHaveCount(8);
  await expect(page.getByTestId('trend').locator('li').last()).toContainText('3 單字數');
});

test('首頁快速開始：沿用上次學習頁的設定，也可以去改', async ({ page }) => {
  await onboard(page, 3);
  await expect(page.getByTestId('quick-start')).toHaveCount(0); // 還沒用學習頁練過
  await page.goto('/#learn');
  const form = page.locator('form', { has: page.getByRole('heading', { name: '開始練習' }) });
  // 等設定（引導時選的字庫）載入完再操作；並行跑測試時偶爾會在載入前就按「開始」
  await expect(form.getByRole('checkbox', { name: /^國小（測試）/ })).toBeChecked();
  await form.getByRole('checkbox', { name: /^四選一：中選英/ }).uncheck();
  await form.getByLabel('單字數').fill('2');
  await form.getByLabel('順序').selectOption('original');
  await form.getByRole('button', { name: '開始' }).click();
  await expect(page.getByText('1 / 2')).toBeVisible();

  await page.goto('/#home');
  const qs = page.getByTestId('quick-start');
  await expect(qs).toContainText('國小（測試）・四選一：英選中・2 個字・原始順序');
  await qs.getByRole('button', { name: '用上次設定開始' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('學習');
  await expect(page.getByText('1 / 2')).toBeVisible();
  await expect(page.locator('.q-word')).toHaveText('apple');
  await page.goto('/#home');
  await page.getByTestId('quick-start').getByRole('link', { name: '改設定' }).click();
  await expect(page.getByRole('heading', { name: '開始練習' })).toBeVisible();
});

test('可存取性：複習中心分頁可用方向鍵切換，按鈕都有名稱', async ({ page }) => {
  await onboard(page, 1);
  await page.goto('/#review');
  const errorsTab = page.getByRole('tab', { name: /錯題本/ });
  await errorsTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: /收藏/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: /收藏/ })).toBeFocused();
  await expect(page.getByRole('tabpanel')).toBeVisible();
  for (const hash of ['#home', '#learn', '#books', '#review', '#stats', '#prefs']) {
    await page.goto(`/${hash}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const unnamed = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button, a[href], input, select'))
        .filter((el) => {
          const e = el as HTMLElement;
          const label =
            e.getAttribute('aria-label') ||
            e.textContent?.trim() ||
            (e.id && document.querySelector(`label[for="${e.id}"]`)?.textContent) ||
            e.closest('label')?.textContent?.trim() ||
            e.getAttribute('title');
          return !label && (e as HTMLInputElement).type !== 'hidden';
        })
        .map((e) => e.outerHTML.slice(0, 80)),
    );
    expect(unnamed, hash).toEqual([]);
  }
});
