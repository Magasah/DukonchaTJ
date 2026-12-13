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
  addToHomeScreen?(): void; checkHomeScreenStatus?(cb: (status: HomeStatus) => void): void;
};
export type HomeStatus = 'unsupported' | 'unknown' | 'added' | 'missed';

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

/**
 * Адрес при запуске → внутренний маршрут, и чистка адресной строки.
 * 1) Кнопки бота открывают Mini App по пути (/order/5, /wallet, /admin/chat/3) — переводим в маршрут #/order/5.
 *    Пускаем только известные маршруты: всё остальное — главная. Права всё равно проверяет сервер.
 * 2) Telegram кладёт подписанные данные входа (tgWebAppData) прямо в адрес. Убираем их из адреса сразу после загрузки:
 *    скопированная или пересланная ссылка не должна давать вход под вашим аккаунтом. Скрипт Telegram уже сохранил их у себя.
 */
const allowedRoute = /^(|orders|order\/\d{1,10}|wallet|wallet\/topup|support|profile|reviews|catalog|stars|premium|steam|coins|leaders|giveaways|giveaway\/\d{1,10}|legal\/[a-z]{2,16}|c\/[a-z0-9-]{1,40}|p\/\d{1,10}|admin(\/[a-z]{2,16}(\/[\w-]{1,40})?)?)$/;
export function normalizeLaunchUrl() {
  const fromPath = decodeURIComponent(location.pathname).replace(/^\/+|\/+$/g, '');
  const hash = location.hash.replace(/^#\/?/, '');
  const fromHash = /^tgWebApp/.test(hash) ? '' : hash.split(/[?&]tgWebApp/)[0];
  const route = fromPath && fromPath !== 'index.html' ? fromPath : fromHash;
  const [path, query] = route.split('?');
  const target = allowedRoute.test(path) ? route : '';
  if (location.pathname !== '/' || location.hash !== '#/' + target || /tgWebApp/.test(location.href)) {
    history.replaceState(null, '', '/#/' + (allowedRoute.test(path) ? path + (query && !/tgWebApp/.test(query) ? '?' + query : '') : ''));
  }
}

export function initTelegram() {
  if (!tg) return;
  tg.ready();
  tg.expand();
  if (at('7.7')) tg.disableVerticalSwipes?.();   // свайп вниз не закрывает приложение во время ввода
  // Случайно нажали «Закрыть» или смахнули — Telegram спросит «Закрыть приложение?». Ничего не потеряется и так (черновики на сервере), но и не вылетим.
  if (at('6.2')) tg.enableClosingConfirmation?.();
}

/**
 * Значок на главном экране телефона (Telegram 8.0+, Android и iOS). Telegram сам создаёт ярлык с названием и иконкой
 * Mini App из @BotFather — по нажатию открывается сразу Дӯконча внутри Telegram, с входом. На компьютере — «unsupported».
 */
export const homeScreen = {
  /** Есть ли ярлык. Некоторые телефоны не отвечают вовсе — через 1,5 с считаем «неизвестно» (добавить всё равно можно). */
  check(cb: (s: HomeStatus) => void) {
    if (!at('8.0') || !tg!.addToHomeScreen) return cb('unsupported');
    let answered = false;
    const reply = (s: HomeStatus) => { if (!answered) { answered = true; cb(s); } };
    setTimeout(() => reply('unknown'), 1500);
    try { tg!.checkHomeScreenStatus?.(reply); } catch { reply('unknown'); }
  },
  add(onAdded: () => void) {
    if (!at('8.0') || !tg!.addToHomeScreen) return;
    const done = () => { tg!.offEvent('homeScreenAdded', done); onAdded(); };
    tg!.onEvent('homeScreenAdded', done);
    tg!.addToHomeScreen();
  },
};
