type Insets = { top: number; right: number; bottom: number; left: number };
type Haptic = { impactOccurred(s: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void; notificationOccurred(t: 'success' | 'error' | 'warning'): void; selectionChanged(): void };
export type WebApp = {
  initData: string;
  initDataUnsafe?: { user?: { id: number; username?: string; first_name?: string; photo_url?: string } };
  colorScheme: 'light' | 'dark';
  version: string;
  platform: string;
  safeAreaInset?: Insets; contentSafeAreaInset?: Insets;
  ready(): void; expand(): void;
  isVersionAtLeast(v: string): boolean;
  openLink(url: string, options?: { try_instant_view?: boolean }): void;
  openTelegramLink(url: string): void;
  setHeaderColor(color: string): void; setBackgroundColor(color: string): void; setBottomBarColor?(color: string): void;
  disableVerticalSwipes?(): void;
  enableClosingConfirmation?(): void; disableClosingConfirmation?(): void;
  BackButton: { show(): void; hide(): void; onClick(fn: () => void): void; offClick(fn: () => void): void };
  HapticFeedback?: Haptic;
  onEvent(name: string, fn: () => void): void; offEvent(name: string, fn: () => void): void;
};

export const tg: WebApp | undefined = (() => {
  const app = (window as unknown as { Telegram?: { WebApp?: WebApp } }).Telegram?.WebApp;
  return app && app.initData ? app : undefined;   // вне Telegram скрипт есть, но initData пустой
})();

const at = (v: string) => !!tg && tg.isVersionAtLeast(v);

export const haptic = {
  ok: () => at('6.1') && tg!.HapticFeedback?.notificationOccurred('success'),
  error: () => at('6.1') && tg!.HapticFeedback?.notificationOccurred('error'),
  tap: () => at('6.1') && tg!.HapticFeedback?.selectionChanged(),
};

/** Открыть ссылку (банк, поддержка). Mini App остаётся открытым в фоне. */
export function openLink(url: string) {
  if (tg && /^https:\/\/t\.me\//.test(url)) return tg.openTelegramLink(url);
  if (tg) return tg.openLink(url);
  window.open(url, '_blank', 'noopener');
}

export function paintChrome(theme: 'light' | 'dark') {
  const color = theme === 'dark' ? '#000000' : '#F2F2F7';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  if (at('6.1')) { tg!.setHeaderColor(color); tg!.setBackgroundColor(color); }
  if (at('7.10')) tg!.setBottomBarColor?.(color);
}

export function initTelegram() {
  if (!tg) return;
  tg.ready();
  tg.expand();
  if (at('7.7')) tg.disableVerticalSwipes?.();   // свайп вниз не закрывает приложение во время ввода
}
