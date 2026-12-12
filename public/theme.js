// Тема до загрузки React: без белой вспышки в тёмном Telegram. Отдельный файл, а не inline — так строже CSP (никаких inline-скриптов).
(function () {
  try {
    var saved = localStorage.getItem('dk-theme');
    var tg = /tgWebAppThemeParams=([^&]*)/.exec(location.hash);
    var dark = saved === 'dark' || (saved !== 'light' && (tg ? /bg_color%22%3A%22%23[0-3]/i.test(tg[1]) : matchMedia('(prefers-color-scheme: dark)').matches));
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  } catch (e) { document.documentElement.dataset.theme = 'light'; }
})();
