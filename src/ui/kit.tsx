import { useEffect, useRef, type ReactNode } from 'react';
import { DomainError } from '../domain/enums';

// 共用小元件：對話框、提示、表單列。

export function Dialog({
  title,
  children,
  onClose,
  actions,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  actions?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('h2')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title" ref={ref}>
        <h2 id="dlg-title" tabIndex={-1}>
          {title}
        </h2>
        <div className="dialog-body">{children}</div>
        {actions && <div className="row end">{actions}</div>}
      </div>
    </div>
  );
}

export function Notice({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'ok' | 'warn' | 'error';
  children: ReactNode;
}) {
  const icon = { info: 'ⓘ', ok: '✓', warn: '!', error: '✕' }[kind];
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span className="notice-icon" aria-hidden="true">
        {icon}
      </span>
      <div>{children}</div>
    </div>
  );
}

export function errorText(e: unknown): string {
  if (e instanceof DomainError) return e.message;
  if (e instanceof Error) return `發生錯誤：${e.message}`;
  return '發生未知錯誤';
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export const fmtDateTime = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('zh-TW', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
