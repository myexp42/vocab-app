// 發音 adapter（CNT-001）：預設用 iPhone 內建語音（Web Speech API），離線可用。
// 找不到英文語音或播放失敗時拋 AUDIO_UNAVAILABLE，聽力題改為技術跳過（AC-004）。
// 之後若改用錄音檔或雲端語音，只要實作 TtsProvider 並呼叫 setTtsProvider()，畫面與判題不用改。
import { DomainError } from '../domain/enums';

export interface TtsProvider {
  readonly name: string;
  available(): Promise<boolean>;
  /** 念完 resolve；失敗時拋 DomainError('AUDIO_UNAVAILABLE') */
  speak(text: string, opts: { slow?: boolean }): Promise<void>;
  stop(): void;
}

export const SLOW_RATE = 0.6;
export const NORMAL_RATE = 0.9;

/** 取消前一段後，等多久再念下一段（iOS 需要一點間隔） */
export const CANCEL_GAP_MS = 80;

let cached: SpeechSynthesisVoice | null | undefined;
let current: SpeechSynthesisUtterance | null = null;

function pick(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  return (
    voices.find((v) => /^en-US/i.test(v.lang) && /Samantha|Natural|Google|Enhanced/i.test(v.name)) ??
    voices.find((v) => /^en-US/i.test(v.lang)) ??
    voices.find((v) => /^en/i.test(v.lang)) ??
    null
  );
}

/** 等候語音清單載入（iOS 首次可能是空陣列），最多 1.5 秒 */
async function englishVoice(): Promise<SpeechSynthesisVoice | null> {
  if (cached !== undefined) return cached;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return (cached = null);
  let v = pick(speechSynthesis.getVoices());
  if (!v) {
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 1500);
      speechSynthesis.addEventListener(
        'voiceschanged',
        () => {
          clearTimeout(t);
          resolve();
        },
        { once: true },
      );
    });
    v = pick(speechSynthesis.getVoices());
  }
  // 部分瀏覽器不提供清單但仍能以 lang 播放：清單為空時仍嘗試
  cached = v;
  return v;
}

async function webAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  const v = await englishVoice();
  return v !== null || speechSynthesis.getVoices().length === 0;
}

async function webSpeak(text: string, opts: { slow?: boolean } = {}): Promise<void> {
  if (!(await webAvailable())) throw new DomainError('AUDIO_UNAVAILABLE', '發音目前無法播放', 'audio');
  const voice = await englishVoice();
  // iOS Safari：cancel() 後立刻 speak() 常被吞掉或延遲，造成「點好幾次才念」。
  // 只在真的有東西在念時才 cancel，並稍等再念；沒在念就直接念。
  if (speechSynthesis.speaking || speechSynthesis.pending) {
    speechSynthesis.cancel();
    await new Promise((r) => setTimeout(r, CANCEL_GAP_MS));
  }
  if (speechSynthesis.paused) speechSynthesis.resume(); // iOS 偶爾卡在暫停狀態
  await new Promise<void>((resolve, reject) => {
    const u = new SpeechSynthesisUtterance(text.replace(/\//g, ' '));
    current = u; // 保留參照：WebKit 會回收沒被引用的 utterance，導致只念一半或不觸發 end
    u.lang = voice?.lang ?? 'en-US';
    if (voice) u.voice = voice;
    u.rate = opts.slow ? SLOW_RATE : NORMAL_RATE;
    const done = () => {
      clearTimeout(guard);
      if (current === u) current = null;
    };
    const guard = setTimeout(() => {
      done();
      resolve();
    }, 8000); // 部分瀏覽器不觸發 end 事件
    u.onend = () => {
      done();
      resolve();
    };
    u.onerror = (e) => {
      done();
      if (e.error === 'interrupted' || e.error === 'canceled') resolve();
      else reject(new DomainError('AUDIO_UNAVAILABLE', '發音目前無法播放', 'audio'));
    };
    speechSynthesis.speak(u);
  });
}

/**
 * App 啟動時呼叫：先載入語音清單，並在第一次點畫面時播一段無聲語音「解鎖」。
 * iOS 只允許在點擊當下開始念；第一次念若要等語音清單，會離開點擊當下而被擋掉。
 */
export function warmUpTts(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  void englishVoice();
  const unlock = () => {
    window.removeEventListener('touchend', unlock, true);
    window.removeEventListener('click', unlock, true);
    try {
      if (speechSynthesis.speaking || speechSynthesis.pending) return;
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      speechSynthesis.speak(u);
    } catch {
      /* 不支援時略過 */
    }
  };
  window.addEventListener('touchend', unlock, true);
  window.addEventListener('click', unlock, true);
}

function webStop(): void {
  try {
    speechSynthesis.cancel();
  } catch {
    /* 不支援時略過 */
  }
}

export const webSpeechProvider: TtsProvider = {
  name: 'web-speech',
  available: webAvailable,
  speak: webSpeak,
  stop: webStop,
};

let provider: TtsProvider = webSpeechProvider;

/** 換掉發音來源（測試或之後的錄音檔／雲端語音） */
export function setTtsProvider(p: TtsProvider): void {
  provider = p;
}

export function ttsAvailable(): Promise<boolean> {
  return provider.available();
}

/** 念出英文；完成時 resolve，失敗時拋 AUDIO_UNAVAILABLE */
export async function speak(text: string, opts: { slow?: boolean } = {}): Promise<void> {
  try {
    await provider.speak(text, opts);
  } catch (e) {
    if (e instanceof DomainError) throw e;
    throw new DomainError('AUDIO_UNAVAILABLE', '發音目前無法播放', 'audio');
  }
}

export function stopSpeaking(): void {
  provider.stop();
}
