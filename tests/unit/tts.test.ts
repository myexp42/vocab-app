import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 模擬 iPhone 的 speechSynthesis：記錄 cancel / speak 呼叫順序，speak 後立即觸發 end
class FakeUtterance {
  lang = '';
  rate = 1;
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(public text: string) {}
}

function setup(state: { speaking: boolean; pending?: boolean; paused?: boolean }) {
  const calls: string[] = [];
  const listeners = new Map<string, () => void>();
  const synth = {
    ...{ pending: false, paused: false },
    ...state,
    getVoices: () => [{ lang: 'en-US', name: 'Samantha' }],
    cancel: vi.fn(() => {
      calls.push('cancel');
      synth.speaking = false;
    }),
    resume: vi.fn(() => calls.push('resume')),
    speak: vi.fn((u: FakeUtterance & { volume?: number }) => {
      calls.push('speak:' + u.text + (u.volume === 0 ? '(muted)' : ''));
      queueMicrotask(() => u.onend?.());
    }),
    addEventListener: vi.fn(),
  };
  vi.stubGlobal('window', {
    speechSynthesis: synth,
    addEventListener: (t: string, f: () => void) => listeners.set(t, f),
    removeEventListener: (t: string) => listeners.delete(t),
  });
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  return { synth, calls, listeners };
}

describe('tts（iOS 發音延遲／漏念修正）', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it('沒有在念時不呼叫 cancel，直接念', async () => {
    const { calls } = setup({ speaking: false });
    const { speak } = await import('../../src/lib/tts');
    await speak('apple');
    expect(calls).toEqual(['speak:apple']);
  });

  it('正在念時先 cancel，間隔後才念下一個', async () => {
    const { calls } = setup({ speaking: true });
    const { speak, CANCEL_GAP_MS } = await import('../../src/lib/tts');
    const t0 = Date.now();
    await speak('banana');
    expect(calls).toEqual(['cancel', 'speak:banana']);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(CANCEL_GAP_MS - 5);
  });

  it('卡在暫停狀態時先 resume', async () => {
    const { calls } = setup({ speaking: false, paused: true });
    const { speak } = await import('../../src/lib/tts');
    await speak('cat');
    expect(calls).toEqual(['resume', 'speak:cat']);
  });

  it("按開始的當下先唸「Let's go!」（同步呼叫 speak），第一題等它念完再念、不會把它切掉", async () => {
    const { calls, synth } = setup({ speaking: false });
    // 讓「Let's go!」保持在念的狀態，直到手動結束
    let endPrime: (() => void) | null = null;
    synth.speak.mockImplementationOnce((u: FakeUtterance) => {
      calls.push('speak:' + u.text);
      synth.speaking = true;
      endPrime = () => {
        synth.speaking = false;
        u.onend?.();
      };
    });
    const { primeTts, speak } = await import('../../src/lib/tts');
    primeTts();
    expect(calls).toEqual(["speak:Let's go!"]); // 同步：還在點擊當下
    const p = speak('apple');
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual(["speak:Let's go!"]); // 第一題在等
    endPrime!();
    await p;
    expect(calls).toEqual(["speak:Let's go!", 'speak:apple']); // 沒有 cancel
  });

  it("正在念別的時候不再唸「Let's go!」", async () => {
    const { calls } = setup({ speaking: true });
    const { primeTts } = await import('../../src/lib/tts');
    primeTts();
    expect(calls).toEqual([]);
  });
});
