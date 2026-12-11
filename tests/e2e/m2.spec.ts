import { expect, test, type Page } from '@playwright/test';

async function setup(page: Page, opts: { modes: string[]; count: number; plan?: 'mixed' | 'all' }) {
  await page.goto('/#learn');
  const form = page
    .getByRole('form', { name: '開始練習' })
    .or(page.locator('form', { has: page.getByRole('heading', { name: '開始練習' }) }));
  await form.getByLabel(/國小（測試）/).check();
  // 「四選一」= 英選中＋中選英兩個方向
  for (const label of ['四選一：英選中', '四選一：中選英', '拼字', '聽力', '字母排列']) {
    const box = form.getByRole('checkbox', { name: new RegExp(`^${label}`) });
    const want = opts.modes.includes(label) || (opts.modes.includes('四選一') && label.startsWith('四選一'));
    if (want) await box.check();
    else await box.uncheck();
  }
  if (opts.plan === 'all') await form.getByLabel(/同一個字練所有選的模式/).check();
  await form.getByLabel('單字數').fill(String(opts.count));
  await form.getByLabel('順序').selectOption('original');
  await form.getByRole('button', { name: '開始' }).click();
}

const ANSWERS: Record<string, string> = { apple: '蘋果', cat: '貓', dog: '狗', book: '書', happy: '快樂的' };

async function answerMcqCorrectly(page: Page) {
  const word = (await page.locator('.q-word').innerText()).trim();
  const zh = Object.entries(ANSWERS).find(([en]) => en === word)?.[1];
  if (zh)
    await page
      .getByRole('group', { name: '選項' })
      .getByRole('button', { name: new RegExp(zh) })
      .click();
  else {
    const en = Object.entries(ANSWERS).find(([, z]) => word.includes(z))![0];
    await page
      .getByRole('group', { name: '選項' })
      .getByRole('button', { name: new RegExp(`\\b${en}$`) })
      .click();
  }
}

test('四選一：答對、看結果摘要', async ({ page }) => {
  await setup(page, { modes: ['四選一'], count: 3 });
  for (let i = 0; i < 3; i++) {
    await expect(page.getByText(`${i + 1} / 3`)).toBeVisible();
    await answerMcqCorrectly(page);
    await expect(page.getByRole('heading', { name: '✓ 答對了' })).toBeVisible();
    await expect(page.getByText(/四選一熟悉度：0 → 30/)).toBeVisible();
    await page.getByRole('button', { name: i === 2 ? '看結果' : '下一題' }).click();
  }
  await expect(page.getByRole('heading', { name: '這一輪完成了' })).toBeVisible();
  await expect(page.getByText('3 / 3（100%）').first()).toBeVisible();
  await expect(page.getByText('四選一：0 → 30（3 個字）')).toBeVisible();
});

test('AC-003／AC-010 拼字：答錯顯示差異 → 用提示重試答對', async ({ page }) => {
  await setup(page, { modes: ['拼字'], count: 1 });
  await expect(page.locator('.q-word')).toContainText('蘋果');
  await page.getByLabel('輸入英文').fill(' aPle ');
  await page.getByRole('button', { name: '送出' }).click();
  await expect(page.getByRole('heading', { name: '✕ 答錯了' })).toBeVisible();
  await expect(page.getByText('（少了 1 個字母）')).toBeVisible();
  await page.getByRole('button', { name: '再試一次' }).click();
  await expect(page.getByText('使用提示仍可繼續作答，但本題熟悉度增幅會較低。')).toBeVisible(); // 直接寫在提示按鈕旁
  await page.getByRole('button', { name: '提示：第一個字母' }).click(); // 按一次就生效，不用再確認
  await expect(page.getByText('第一個字母是「a」')).toBeVisible();
  await page.getByLabel('輸入英文').fill('apple');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '✓ 這次答對了' })).toBeVisible();
  // M3：第一次答錯的字在輪末再複習一次（7.8）
  await page.getByRole('button', { name: '下一題' }).click();
  await expect(page.getByText('輪末複習')).toBeVisible();
  await expect(page.getByText('2 / 2')).toBeVisible();
  await page.getByLabel('輸入英文').fill('apple');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '看結果' }).click();
  await expect(page.getByText('0 / 1（0%）')).toBeVisible(); // 第一次就答對：0
  await expect(page.getByText('1 / 1（100%）')).toBeVisible(); // 最後完成
  await expect(page.getByText('用了提示')).toBeVisible();
  await expect(page.getByText('1 題（不影響第一次答對的比例）')).toBeVisible();
});

test('拼字提示：聽發音、顯示部分字母（各記一次提示）', async ({ page }) => {
  await setup(page, { modes: ['拼字'], count: 1 });
  await expect(page.locator('.q-word')).toContainText('蘋果');
  await page.getByRole('button', { name: '提示：聽發音' }).click();
  await expect(page.getByRole('button', { name: '提示：聽發音' })).toContainText(/再聽一次|播放中/);
  await page.getByRole('button', { name: '提示：顯示部分字母' }).click();
  await expect(page.getByText('a_p_e')).toBeVisible();
  await expect(page.getByRole('button', { name: '提示：顯示部分字母' })).toHaveCount(0);
  await page.getByLabel('輸入英文').fill('apple');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /答對/ })).toBeVisible();
});

test('字母排列：排錯可重試；用首字母提示鎖住第一格，排滿自動判對（ADR-009）', async ({ page }) => {
  await setup(page, { modes: ['字母排列'], count: 1 });
  await expect(page.getByText('把字母排成這個字')).toBeVisible();
  await expect(page.locator('.q-word')).toContainText('蘋果');
  // 故意排錯：e l p p a
  for (const ch of 'elppa') await page.locator(`.tile:not(.used)[aria-label="字母 ${ch}"]`).first().click();
  await expect(page.getByRole('heading', { name: '✕ 答錯了' })).toBeVisible();
  await expect(page.getByLabel('排列結果')).toContainText('elppa');
  await page.getByRole('button', { name: '再試一次' }).click();
  // 首字母提示：第一格固定為 a，只要再排 pple
  await page.getByRole('button', { name: '提示：第一個字母' }).click();
  await expect(page.getByRole('button', { name: '第 1 格：a' })).toBeVisible();
  await expect(page.getByRole('button', { name: '提示：字數' })).toHaveCount(0);
  for (const ch of 'pple') await page.locator(`.tile:not(.used)[aria-label="字母 ${ch}"]`).first().click();
  await expect(page.getByRole('heading', { name: '✓ 這次答對了' })).toBeVisible();
});

test('字母排列：設定改成按「送出」＋多 2 個干擾字母', async ({ page }) => {
  await page.goto('/#prefs');
  await page.getByLabel('字母排列：干擾字母').selectOption('2');
  await page.getByLabel('字母排列：判對錯').selectOption('submit');
  await expect(page.getByText('已自動儲存。')).toBeVisible();
  await expect(page.getByLabel('字母排列：判對錯')).toHaveValue('submit');
  await setup(page, { modes: ['字母排列'], count: 1 });
  await expect(page.locator('.tile')).toHaveCount(7); // apple 5 個 + 干擾 2 個
  const send = page.getByRole('button', { name: '送出' });
  await expect(send).toBeDisabled();
  for (const ch of 'apple') await page.locator(`.tile:not(.used)[aria-label="字母 ${ch}"]`).first().click();
  await expect(page.getByRole('heading', { name: /答對|答錯/ })).toHaveCount(0); // 不會自動判
  await send.click();
  await expect(page.getByRole('heading', { name: '✓ 答對了' })).toBeVisible();
});

test('按「跳過」不會再唸一次；答錯才唸正確發音', async ({ page }) => {
  // 換成假的語音引擎，只記錄念了什麼：CI 的 WebKit 沒有可用的語音，不能靠真的 speechSynthesis
  await page.addInitScript(() => {
    const said: string[] = [];
    (window as unknown as { __said: string[] }).__said = said;
    const synth = {
      speaking: false,
      pending: false,
      paused: false,
      getVoices: () => [{ lang: 'en-US', name: 'Fake', default: true, localService: true, voiceURI: 'fake' }],
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      cancel: () => undefined,
      resume: () => undefined,
      speak: (u: { text: string; onend?: () => void }) => {
        if (u.text.trim()) said.push(u.text);
        setTimeout(() => u.onend?.(), 10);
      },
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        lang = '';
        rate = 1;
        volume = 1;
        voice: unknown = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public text: string) {}
      },
      configurable: true,
    });
  });
  await page.goto('/#prefs');
  await page.getByLabel('自動播放發音').uncheck(); // 只看作答後的發音
  await setup(page, { modes: ['拼字'], count: 2 });
  await expect(page.locator('.q-word')).toContainText('蘋果');
  await page.getByRole('button', { name: '跳過' }).click();
  await expect(page.getByRole('heading', { name: '已跳過' })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => (window as unknown as { __said: string[] }).__said)).toEqual([]);
  await page.getByRole('button', { name: '下一題' }).click();
  await page.getByLabel('輸入英文').fill('zzz');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '✕ 答錯了' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __said: string[] }).__said.length))
    .toBe(1);
});

test('聽力：可播放就作答；無法播放時可技術跳過且不計分（AC-004）', async ({ page }) => {
  await setup(page, { modes: ['聽力'], count: 1 });
  const skip = page.getByRole('button', { name: '跳過本題（不計分）' });
  const choices = page.getByRole('group', { name: '選項' });
  await expect(skip.or(choices)).toBeVisible({ timeout: 8000 });
  if (await skip.isVisible()) {
    await skip.click();
    await expect(page.getByRole('heading', { name: '已跳過（不計分）' })).toBeVisible();
    await page.getByRole('button', { name: '看結果' }).click();
    await expect(page.getByText('1 題（不計分）')).toBeVisible();
  } else {
    await page
      .getByRole('group', { name: '選項' })
      .getByRole('button', { name: /apple$/ })
      .click();
    await expect(page.getByRole('heading', { name: '✓ 答對了' })).toBeVisible();
  }
});

test('AC-006 暫停後重新整理，從上次的題目繼續', async ({ page }) => {
  await setup(page, { modes: ['四選一'], count: 3 });
  await answerMcqCorrectly(page);
  await page.getByRole('button', { name: '下一題' }).click();
  await expect(page.getByText('2 / 3')).toBeVisible();
  const second = await page.locator('.q-word').innerText();
  await page.getByRole('button', { name: '暫停' }).click();
  await expect(page.getByText(/已完成 1 \/ 3 題（已暫停）/)).toBeVisible(); // 等暫停寫入完成再重新整理
  await page.reload();
  await expect(page.getByText(/已完成 1 \/ 3 題（已暫停）/)).toBeVisible();
  await page.getByRole('button', { name: '繼續' }).click();
  await expect(page.getByText('2 / 3')).toBeVisible();
  await expect(page.locator('.q-word')).toHaveText(second);
});

test('剛開始作答不跳備份提醒；設定頁顯示從未備份', async ({ page }) => {
  await setup(page, { modes: ['四選一'], count: 1 });
  await answerMcqCorrectly(page);
  await page.getByRole('button', { name: '看結果' }).click();
  await page.goto('/#prefs');
  await expect(page.getByText('上次備份：從未備份')).toBeVisible();
  await page.getByRole('navigation', { name: '主選單' }).getByRole('link', { name: '首頁' }).click();
  await page.getByRole('button', { name: '完成設定' }).click();
  await expect(page.getByTestId('today')).toBeVisible();
  await expect(page.getByText('該備份了')).toHaveCount(0);
});

test('順序預設隨機；開始後會記住這次的設定，重新整理後沿用', async ({ page }) => {
  await page.goto('/#learn');
  const form = page.locator('form', { has: page.getByRole('heading', { name: '開始練習' }) });
  await expect(form.getByLabel('順序')).toHaveValue('random');
  await form.getByLabel(/國中（測試）/).check();
  await form.getByRole('checkbox', { name: /^拼字/ }).check();
  await form.getByRole('checkbox', { name: /^四選一：英選中/ }).uncheck();
  await form.getByRole('checkbox', { name: /^四選一：中選英/ }).uncheck();
  await form.getByLabel('單字數').fill('4');
  await form.getByLabel('順序').selectOption('easy_first');
  await form.getByRole('button', { name: '開始' }).click();
  await expect(page.getByText('1 / 4')).toBeVisible();
  await page.getByRole('button', { name: '暫停' }).click();
  await page.reload();
  const again = page.locator('form', { has: page.getByRole('heading', { name: '開始練習' }) });
  await expect(again.getByLabel('順序')).toHaveValue('easy_first');
  await expect(again.getByLabel('單字數')).toHaveValue('4');
  await expect(again.getByLabel(/國中（測試）/)).toBeChecked();
  await expect(again.getByRole('checkbox', { name: /^拼字/ })).toBeChecked();
  await expect(again.getByRole('checkbox', { name: /^四選一：英選中/ })).not.toBeChecked();
  await expect(again.getByRole('checkbox', { name: /^四選一：中選英/ })).not.toBeChecked();
});

test('其他可修改的選項：改了就記住，重新整理後沿用', async ({ page }) => {
  // 設定頁：自動儲存
  await page.goto('/#prefs');
  await page.getByLabel('每日安排').selectOption('mixed');
  await expect(page.getByText('已自動儲存。')).toBeVisible();
  await page.getByLabel('每天新單字').fill('7');
  await page.getByLabel('每天新單字').blur();
  await page.getByLabel('自動播放發音').uncheck();
  // 字庫列表：顯示已封存
  await page.goto('/#books');
  await page.getByLabel('顯示已封存的字庫').check();
  // 匯入：重複處理方式與只匯入有效列
  await page.getByRole('button', { name: '匯入 Excel' }).click();
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/sample.xlsx');
  await page.getByRole('button', { name: '下一步：檢查資料' }).click();
  await page.getByLabel('中文不同就新增為另一個字義').check();
  await page.getByLabel(/只匯入有效列/).uncheck();
  await page.waitForTimeout(300); // 等設定寫入 IndexedDB

  await page.reload();
  await page.goto('/#prefs');
  await expect(page.getByLabel('每日安排')).toHaveValue('mixed');
  await expect(page.getByLabel('每天新單字')).toHaveValue('7');
  await expect(page.getByLabel('自動播放發音')).not.toBeChecked();
  await page.goto('/#books');
  await expect(page.getByLabel('顯示已封存的字庫')).toBeChecked();
  await page.getByRole('button', { name: '匯入 Excel' }).click();
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/sample.xlsx');
  await page.getByRole('button', { name: '下一步：檢查資料' }).click();
  await expect(page.getByLabel('中文不同就新增為另一個字義')).toBeChecked();
  await expect(page.getByLabel(/只匯入有效列/)).not.toBeChecked();
});

test('學習模式：四選一（英選中、中選英）、拼字、聽力、字母排列；可只練中選英', async ({ page }) => {
  await page.goto('/#learn');
  const form = page.locator('form', { has: page.getByRole('heading', { name: '開始練習' }) });
  await expect(form.getByRole('checkbox')).toHaveCount(3 + 5); // 3 個字庫 + 5 種題型（ADR-009 加字母排列）
  for (const gone of ['英翻中', '中翻英', '單字卡'])
    await expect(form.getByText(gone, { exact: true })).toHaveCount(0);
  await setup(page, { modes: ['四選一：中選英'], count: 2 });
  await expect(page.getByText('四選一：中選英', { exact: true })).toBeVisible();
  await expect(page.locator('.q-word')).toContainText('蘋果');
  await page
    .getByRole('group', { name: '選項' })
    .getByRole('button', { name: /apple$/ })
    .click();
  await expect(page.getByRole('heading', { name: '✓ 答對了' })).toBeVisible();
});

test('學習頁選項不用按開始，改了就記住', async ({ page }) => {
  await page.goto('/#learn');
  const form = page.locator('form', { has: page.getByRole('heading', { name: '開始練習' }) });
  await form.getByLabel(/高中（測試）/).check();
  await form.getByRole('checkbox', { name: /^聽力/ }).check();
  await form.getByRole('checkbox', { name: /^四選一：英選中/ }).uncheck();
  await form.getByLabel(/同一個字練所有選的模式/).check();
  await form.getByLabel('單字數').fill('6');
  await form.getByLabel('順序').selectOption('original');
  await page.waitForTimeout(300); // 等寫入 IndexedDB
  await page.reload();
  const f2 = page.locator('form', { has: page.getByRole('heading', { name: '開始練習' }) });
  await expect(f2.getByLabel(/高中（測試）/)).toBeChecked();
  await expect(f2.getByRole('checkbox', { name: /^聽力/ })).toBeChecked();
  await expect(f2.getByRole('checkbox', { name: /^四選一：英選中/ })).not.toBeChecked();
  await expect(f2.getByRole('checkbox', { name: /^四選一：中選英/ })).toBeChecked();
  await expect(f2.getByLabel(/同一個字練所有選的模式/)).toBeChecked();
  await expect(f2.getByLabel('單字數')).toHaveValue('6');
  await expect(f2.getByLabel('順序')).toHaveValue('original');
});
