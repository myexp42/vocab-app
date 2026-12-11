import { expect, test, type Page } from '@playwright/test';

// M3：今日任務、智慧混合、錯題重現、學習進度與手動階段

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

test('今日任務：首頁計數 → 一鍵開始（新字 = 四選一英選中）→ 錯題輪末複習 → 完成率與連續天數', async ({
  page,
}) => {
  await onboard(page, 3);
  const today = page.getByTestId('today');
  await expect(today.getByTestId('today-new')).toHaveText('3');
  await expect(today.getByTestId('today-review')).toHaveText('0');
  await expect(today.getByTestId('today-rate')).toHaveText('0%');
  await expect(today.getByTestId('today-streak')).toHaveText('0');
  await today.getByRole('button', { name: '開始今日任務（3 個字）' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('學習');
  await expect(page.getByText('1 / 3')).toBeVisible();
  await expect(page.locator('.player-head .tag').first()).toHaveText('四選一：英選中');
  const missed = await answerEnZh(page, false);
  await expect(page.getByRole('heading', { name: '✕ 答錯了' })).toBeVisible();
  await page.getByRole('button', { name: '下一題' }).click();
  for (let i = 0; i < 2; i++) {
    await expect(page.getByText(`${i + 2} / 3`)).toBeVisible();
    await answerEnZh(page, true);
    await page.getByRole('button', { name: '下一題' }).click(); // 還有輪末錯題，所以不是「看結果」
  }
  // 輪末錯題：第一題答錯的字再出一次
  await expect(page.getByText('輪末複習')).toBeVisible();
  await expect(page.getByText('4 / 4')).toBeVisible();
  await expect(page.locator('.q-word')).toHaveText(missed);
  await answerEnZh(page, true);
  await page.getByRole('button', { name: '看結果' }).click();
  await expect(page.getByRole('heading', { name: '這一輪完成了' })).toBeVisible();
  await expect(page.getByText('2 / 3（67%）')).toBeVisible(); // 第一次就答對
  await expect(page.getByText('3 / 3（100%）')).toBeVisible(); // 最後完成

  await page.getByRole('link', { name: '回首頁看今日任務' }).click();
  await expect(today.getByTestId('today-done')).toHaveText('3');
  await expect(today.getByTestId('today-rate')).toHaveText('100%');
  await expect(today.getByTestId('today-streak')).toHaveText('1');
  await expect(today.getByText('今天的任務完成了')).toBeVisible();
  await expect(today.getByText(/今天的 3 個新字已經學過了/)).toBeVisible();
});

test('今日任務做到一半離開：首頁改成「繼續今日任務」', async ({ page }) => {
  await onboard(page, 3);
  await page
    .getByTestId('today')
    .getByRole('button', { name: /開始今日任務/ })
    .click();
  await answerEnZh(page, true);
  await page.getByRole('button', { name: '下一題' }).click();
  await expect(page.getByText('2 / 3')).toBeVisible();
  await page.getByRole('navigation', { name: '主選單' }).getByRole('link', { name: '首頁' }).click();
  const again = page.getByTestId('today').getByRole('button', { name: '繼續今日任務（1 / 3 題）' });
  await expect(again).toBeVisible();
  await again.click();
  await expect(page.getByText('2 / 3')).toBeVisible();
});

test('沒有選字庫：今日任務說明原因', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '完成設定' }).click();
  const today = page.getByTestId('today');
  await expect(today.getByText('今天沒有要做的任務')).toBeVisible();
  await expect(today.getByText(/還沒選要學的字庫/)).toBeVisible();
  await expect(today.getByTestId('today-rate')).toHaveText('—');
  await expect(today.getByText('尚未設定')).toBeVisible();
});

test('AC-009 單字的學習進度與手動階段（原因必填，系統判定照算並提示差異）', async ({ page }) => {
  await onboard(page, 1);
  await page
    .getByTestId('today')
    .getByRole('button', { name: /開始今日任務/ })
    .click();
  const word = await answerEnZh(page, true);
  await page.getByRole('button', { name: '看結果' }).click();

  await page.goto('/#books');
  await page.getByRole('button', { name: /國小（測試）/ }).click();
  await page
    .getByRole('button', { name: new RegExp(`^${word}\\b`) })
    .first()
    .click();
  const panel = page.getByTestId('word-progress');
  await expect(panel.getByTestId('stage')).toHaveText('初學');
  await expect(panel.getByText(/四選一/)).toBeVisible();
  await panel.getByRole('button', { name: '手動調整階段' }).click();
  await panel.getByLabel('階段').selectOption('MASTERED');
  await panel.getByRole('button', { name: '儲存' }).click();
  await expect(panel.getByText('請寫下切換的原因')).toBeVisible();
  await panel.getByLabel('原因（必填）').fill('已經很熟了');
  await panel.getByRole('button', { name: '儲存' }).click();
  await expect(panel.getByTestId('stage')).toContainText('精熟');
  await expect(panel.getByText('初學（與手動設定不同）')).toBeVisible();
  await expect(panel.getByText('已經很熟了')).toBeVisible();
  await panel.getByRole('button', { name: '改回自動判定' }).click();
  await expect(panel.getByTestId('stage')).toHaveText('初學');
});
