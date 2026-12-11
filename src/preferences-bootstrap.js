(function () {
  let mode;
  let language;
  let animation;
  let currency;
  try {
    currency = localStorage.getItem('dukoncha-currency');
    animation = localStorage.getItem('dukoncha-launch-animation');
    mode = localStorage.getItem('dukoncha-theme');
    language = localStorage.getItem('dukoncha-lang');
  } catch {}
  document.documentElement.dataset.launchAnimation = animation === 'off' ? 'off' : 'on';
  document.documentElement.dataset.currency = currency==='USD'||currency==='RUB'?currency:'TJS';
  const telegram = window.Telegram?.WebApp;
  const automatic = telegram?.colorScheme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const theme = mode === 'light' || mode === 'dark' ? mode : automatic;
  document.documentElement.dataset.theme = theme;
  document.documentElement.lang = language === 'tj' ? 'tg' : 'ru';
  document.documentElement.style.backgroundColor = theme === 'dark' ? '#101923' : '#F6F3ED';
})();
