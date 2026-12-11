import { expect, test, type Page } from '@playwright/test';

// M4：複習中心（錯題本、收藏與分類）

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

test('錯題本：答錯的字出現、篩選會記住、可一鍵只練錯題', async ({ page }) => {
  await onboard(page, 3);
  await page
    .getByTestId('today')
    .getByRole('button', { name: /開始今日任務/ })
    .click();
  const missed = await finishRound(page, true);

  await page.getByRole('navigation', { name: '主選單' }).getByRole('link', { name: '複習' }).click();
  await expect(page.getByRole('tab', { name: '錯題本（1）' })).toHaveAttribute('aria-selected', 'true');
  const book = page.getByTestId('error-book');
  await expect(book.getByRole('button', { name: new RegExp(`^${missed}\\b`) })).toBeVisible();
  await expect(book.getByText(/答錯 1 次・四選一/)).toBeVisible();

  await book.getByLabel('題型').selectOption('spelling');
  await expect(book.getByText('沒有符合條件的字')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('error-book').getByLabel('題型')).toHaveValue('spelling');
  await page.getByTestId('error-book').getByLabel('題型').selectOption('all');

  await page.getByRole('button', { name: '練習這些字（1 個）' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('學習');
  await expect(page.getByText('1 / 1')).toBeVisible();
  await expect(page.locator('.q-word')).toHaveText(missed);
  await answerEnZh(page, true);
  await page.getByRole('button', { name: '看結果' }).click();
  await page.getByRole('link', { name: '回複習中心' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('複習');
});

test('收藏與分類：作答後收藏、加入分類、刪除分類不取消收藏（AC-014）', async ({ page }) => {
  await onboard(page, 1);
  await page
    .getByTestId('today')
    .getByRole('button', { name: /開始今日任務/ })
    .click();
  const word = await answerEnZh(page, true);
  await page.getByRole('button', { name: `收藏 ${word}` }).click();
  await expect(page.getByRole('button', { name: `取消收藏 ${word}` })).toHaveText('★ 已收藏');
  await page.getByRole('button', { name: '看結果' }).click();

  await page.goto('/#review');
  await page.getByRole('tab', { name: '收藏（1）' }).click();
  const favs = page.getByTestId('favorites');
  await favs.getByRole('button', { name: '管理分類' }).click();
  const dlg = page.getByRole('dialog', { name: '管理收藏分類' });
  await dlg.getByLabel('分類名稱').fill('動物');
  await dlg.getByRole('button', { name: '新增' }).click();
  await expect(dlg.getByText('動物（0）')).toBeVisible();
  await dlg.getByRole('button', { name: '完成' }).click();

  await favs.getByRole('button', { name: new RegExp(`^${word}\\b`) }).click();
  const detail = page.getByRole('dialog', { name: word });
  await detail.getByLabel('動物').check();
  await detail.getByRole('button', { name: '關閉' }).click();
  await favs.getByRole('button', { name: '動物（1）' }).click();
  await expect(favs.getByRole('button', { name: new RegExp(`^${word}\\b`) })).toBeVisible();

  await favs.getByRole('button', { name: '管理分類' }).click();
  await page
    .getByRole('dialog', { name: '管理收藏分類' })
    .getByRole('button', { name: '刪除', exact: true })
    .click();
  const confirm = page.getByRole('dialog', { name: '刪除分類「動物」？' });
  await expect(confirm.getByText('仍然是收藏')).toBeVisible();
  await confirm.getByRole('button', { name: '刪除分類' }).click();
  await page.getByRole('dialog', { name: '管理收藏分類' }).getByRole('button', { name: '完成' }).click();
  await expect(favs.getByRole('button', { name: '全部收藏' })).toHaveAttribute('aria-pressed', 'true');
  await expect(favs.getByRole('button', { name: new RegExp(`^${word}\\b`) })).toBeVisible();
  await expect(page.getByRole('tab', { name: '收藏（1）' })).toBeVisible();
});
