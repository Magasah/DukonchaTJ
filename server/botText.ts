/** Тексты бота для покупателей: таджикский, русский, английский. Админские сообщения остаются на русском. */
export type BotLang = 'tj' | 'ru' | 'en';
export const botLangs: BotLang[] = ['tj', 'ru', 'en'];
export const asLang = (v: unknown): BotLang => (v === 'tj' || v === 'en' ? v : 'ru');
/** language_code из Telegram → наш язык (для первой подсказки). */
export const fromTelegram = (code = ''): BotLang => (code.startsWith('tg') ? 'tj' : code.startsWith('ru') || code.startsWith('uk') || code.startsWith('be') || code.startsWith('kk') || code.startsWith('uz') ? 'ru' : code ? 'en' : 'ru');

type Params = Record<string, string | number>;
const fill = (s: string, p: Params = {}) => s.replace(/\{(\w+)\}/g, (_, k) => String(p[k] ?? ''));

const ru = {
  chooseLang: '🌐 <b>Выберите язык</b>\nИнтихоби забон · Choose language',
  langSaved: '✅ Язык: Русский',
  subscribeTitle: '📢 <b>Подпишитесь на наш канал</b>',
  subscribeText: 'Чтобы пользоваться магазином, подпишитесь на канал {channel} — там акции, промокоды и новости.\n\nПодписались? Нажмите «Проверить».',
  subscribeBtn: '📢 Подписаться',
  checkBtn: '✅ Проверить подписку',
  notSubscribed: 'Подписка не найдена. Подпишитесь на канал и нажмите ещё раз.',
  subscribedOk: 'Спасибо за подписку! 🎉',
  welcome: '<b>Добро пожаловать в Дӯконча!</b> 👋\n\nTelegram Stars и Premium, пополнение Steam, голда, Robux, UC, NFT-подарки и Dushanbe Drift — в одном месте.\n\n💳 Оплата Alif и DC City · ✅ каждый чек проверяет человек · ↩️ не выполнили — вернём на баланс.',
  openShop: '🛍 Открыть магазин',
  settings: '⚙️ Настройки',
  support: '💬 Поддержка',
  channel: '📢 Наш канал',
  back: '« Назад',
  settingsTitle: '⚙️ <b>Настройки</b>\n\nЯзык: <b>{lang}</b>',
  changeLang: '🌐 Сменить язык',
  supportTitle: '💬 <b>Поддержка</b>\n\nНапишите вопрос прямо в этот чат — оператор ответит здесь же, обычно за 5–15 минут. Можно прислать скриншот.\n\nЧастые вопросы и чат — в приложении.',
  openSupport: '💬 Открыть чат в приложении',
  menuHint: 'Главное меню',
  // уведомления
  openApp: '🛍 Открыть Дӯконча',
  topupReceived: '🧾 Чек на <b>{amount}</b> получен. Проверяем — обычно 5–15 минут. Пришлём сообщение, как только зачислим.',
  topupApproved: '✅ Баланс пополнен на <b>{amount}</b>\nТеперь на балансе: <b>{balance}</b>',
  topupRejected: '❌ Пополнение на {amount} не подтверждено.\nПричина: {reason}\n\nЕсли это ошибка — напишите в поддержку.',
  orderCreated: '🛍 Заказ №{id} оплачен: {title}\nВыполним в ближайшее время — пришлём сообщение.',
  orderProcessing: '🔵 Заказ №{id} взят в работу\n{title}',
  orderDone: '✅ Заказ №{id} выполнен!\n{title}',
  orderCode: '\n\nВаш код / данные:\n<code>{code}</code>',
  orderThanks: '\n\nСпасибо за покупку 🙌 Оцените нас — это 10 секунд ⭐️',
  orderCancelled: '❌ Заказ №{id} отменён: {reason}\n{amount} вернулись на баланс.',
  supportReply: '💬 <b>Ответ поддержки</b>\n\n{text}',
  credited: '🎁 Начислено <b>{amount}</b>\n{note}\nБаланс: <b>{balance}</b>',
  debited: '➖ Списано <b>{amount}</b>\n{note}\nБаланс: <b>{balance}</b>',
  supportReceived: '✅ Сообщение получено — оператор ответит в этом чате.',
  blocked: '⛔️ Доступ к магазину ограничен. Напишите в поддержку, если это ошибка.',
  codeRequestTg: '🔑 <b>Нужен код входа · заказ №{id}</b>\n{title}\n\nTelegram прислал вам код (в чат «Telegram» или по SMS). Откройте заказ и введите его — у вас есть несколько минут.\n\n⚠️ Код вводите <b>только в приложении</b>, никому не пересылайте.',
  codeRequestTiktok: '🔑 <b>Нужен код входа · заказ №{id}</b>\n{title}\n\nTikTok прислал вам код подтверждения (SMS или почта). Откройте заказ и введите его.\n\n⚠️ Код вводите <b>только в приложении</b>, никому не пересылайте.',
};
type Dict = typeof ru;

const tj: Dict = {
  chooseLang: '🌐 <b>Забонро интихоб кунед</b>\nВыберите язык · Choose language',
  langSaved: '✅ Забон: Тоҷикӣ',
  subscribeTitle: '📢 <b>Ба канали мо обуна шавед</b>',
  subscribeText: 'Барои истифодаи мағоза ба канали {channel} обуна шавед — дар он ҷо аксияҳо, промокодҳо ва хабарҳо.\n\nОбуна шудед? «Санҷиш»-ро пахш кунед.',
  subscribeBtn: '📢 Обуна шудан',
  checkBtn: '✅ Санҷиши обуна',
  notSubscribed: 'Обуна ёфт нашуд. Ба канал обуна шавед ва боз пахш кунед.',
  subscribedOk: 'Ташаккур барои обуна! 🎉',
  welcome: '<b>Ба Дӯконча хуш омадед!</b> 👋\n\nTelegram Stars ва Premium, пур кардани Steam, тилло, Robux, UC, тӯҳфаҳои NFT ва Dushanbe Drift — дар як ҷо.\n\n💳 Пардохт бо Alif ва DC City · ✅ ҳар расидро одам месанҷад · ↩️ иҷро нашуд — пул ба бақия бармегардад.',
  openShop: '🛍 Кушодани мағоза',
  settings: '⚙️ Танзимот',
  support: '💬 Дастгирӣ',
  channel: '📢 Канали мо',
  back: '« Бозгашт',
  settingsTitle: '⚙️ <b>Танзимот</b>\n\nЗабон: <b>{lang}</b>',
  changeLang: '🌐 Иваз кардани забон',
  supportTitle: '💬 <b>Дастгирӣ</b>\n\nСаволро бевосита ба ҳамин чат нависед — оператор дар ҳамин ҷо ҷавоб медиҳад, одатан дар 5–15 дақиқа. Скриншот фиристодан мумкин.\n\nСаволҳои маъмул ва чат — дар барнома.',
  openSupport: '💬 Кушодани чат дар барнома',
  menuHint: 'Менюи асосӣ',
  openApp: '🛍 Кушодани Дӯконча',
  topupReceived: '🧾 Расид ба маблағи <b>{amount}</b> гирифта шуд. Месанҷем — одатан 5–15 дақиқа. Баъди ворид кардан хабар медиҳем.',
  topupApproved: '✅ Бақия ба <b>{amount}</b> пур шуд\nАкнун дар бақия: <b>{balance}</b>',
  topupRejected: '❌ Пур кардан ба маблағи {amount} тасдиқ нашуд.\nСабаб: {reason}\n\nАгар хато бошад — ба дастгирӣ нависед.',
  orderCreated: '🛍 Фармоиши №{id} пардохт шуд: {title}\nДар вақти наздик иҷро мекунем — хабар медиҳем.',
  orderProcessing: '🔵 Фармоиши №{id} ба кор гирифта шуд\n{title}',
  orderDone: '✅ Фармоиши №{id} иҷро шуд!\n{title}',
  orderCode: '\n\nРамз / маълумоти шумо:\n<code>{code}</code>',
  orderThanks: '\n\nТашаккур барои харид 🙌 Моро баҳо диҳед — 10 сония ⭐️',
  orderCancelled: '❌ Фармоиши №{id} бекор шуд: {reason}\n{amount} ба бақия баргашт.',
  supportReply: '💬 <b>Ҷавоби дастгирӣ</b>\n\n{text}',
  credited: '🎁 Ворид шуд <b>{amount}</b>\n{note}\nБақия: <b>{balance}</b>',
  debited: '➖ Гирифта шуд <b>{amount}</b>\n{note}\nБақия: <b>{balance}</b>',
  supportReceived: '✅ Паём гирифта шуд — оператор дар ҳамин чат ҷавоб медиҳад.',
  blocked: '⛔️ Дастрасӣ ба мағоза маҳдуд аст. Агар хато бошад, ба дастгирӣ нависед.',
  codeRequestTg: '🔑 <b>Рамзи вуруд лозим · фармоиши №{id}</b>\n{title}\n\nTelegram ба шумо рамз фиристод (дар чати «Telegram» ё SMS). Фармоишро кушоед ва онро ворид кунед — чанд дақиқа вақт доред.\n\n⚠️ Рамзро <b>танҳо дар барнома</b> ворид кунед, ба касе нафиристед.',
  codeRequestTiktok: '🔑 <b>Рамзи вуруд лозим · фармоиши №{id}</b>\n{title}\n\nTikTok ба шумо рамзи тасдиқ фиристод (SMS ё почта). Фармоишро кушоед ва онро ворид кунед.\n\n⚠️ Рамзро <b>танҳо дар барнома</b> ворид кунед, ба касе нафиристед.',
};

const en: Dict = {
  chooseLang: '🌐 <b>Choose your language</b>\nИнтихоби забон · Выберите язык',
  langSaved: '✅ Language: English',
  subscribeTitle: '📢 <b>Subscribe to our channel</b>',
  subscribeText: 'To use the shop, subscribe to {channel} — deals, promo codes and news are posted there.\n\nSubscribed? Tap “Check”.',
  subscribeBtn: '📢 Subscribe',
  checkBtn: '✅ Check subscription',
  notSubscribed: 'Subscription not found. Subscribe to the channel and tap again.',
  subscribedOk: 'Thanks for subscribing! 🎉',
  welcome: '<b>Welcome to Dukoncha!</b> 👋\n\nTelegram Stars and Premium, Steam top-ups, gold, Robux, UC, NFT gifts and Dushanbe Drift — all in one place.\n\n💳 Pay with Alif and DC City · ✅ every receipt is checked by a person · ↩️ not delivered — refunded to your balance.',
  openShop: '🛍 Open the shop',
  settings: '⚙️ Settings',
  support: '💬 Support',
  channel: '📢 Our channel',
  back: '« Back',
  settingsTitle: '⚙️ <b>Settings</b>\n\nLanguage: <b>{lang}</b>',
  changeLang: '🌐 Change language',
  supportTitle: '💬 <b>Support</b>\n\nWrite your question right in this chat — an operator replies here, usually within 5–15 minutes. You can send a screenshot.\n\nFAQ and chat are in the app.',
  openSupport: '💬 Open chat in the app',
  menuHint: 'Main menu',
  openApp: '🛍 Open Dukoncha',
  topupReceived: '🧾 Receipt for <b>{amount}</b> received. We are checking it — usually 5–15 minutes. We will message you once it is credited.',
  topupApproved: '✅ Balance topped up by <b>{amount}</b>\nYour balance: <b>{balance}</b>',
  topupRejected: '❌ Top-up of {amount} was not confirmed.\nReason: {reason}\n\nIf this is a mistake, contact support.',
  orderCreated: '🛍 Order #{id} paid: {title}\nWe will deliver it shortly and message you.',
  orderProcessing: '🔵 Order #{id} is in progress\n{title}',
  orderDone: '✅ Order #{id} delivered!\n{title}',
  orderCode: '\n\nYour code / details:\n<code>{code}</code>',
  orderThanks: '\n\nThank you for your purchase 🙌 Rate us — it takes 10 seconds ⭐️',
  orderCancelled: '❌ Order #{id} cancelled: {reason}\n{amount} returned to your balance.',
  supportReply: '💬 <b>Support reply</b>\n\n{text}',
  credited: '🎁 Credited <b>{amount}</b>\n{note}\nBalance: <b>{balance}</b>',
  debited: '➖ Debited <b>{amount}</b>\n{note}\nBalance: <b>{balance}</b>',
  supportReceived: '✅ Message received — an operator will reply in this chat.',
  blocked: '⛔️ Access to the shop is restricted. Contact support if this is a mistake.',
  codeRequestTg: '🔑 <b>Login code needed · order #{id}</b>\n{title}\n\nTelegram sent you a code (in the “Telegram” chat or by SMS). Open the order and enter it — you have a few minutes.\n\n⚠️ Enter the code <b>only in the app</b>, never forward it.',
  codeRequestTiktok: '🔑 <b>Login code needed · order #{id}</b>\n{title}\n\nTikTok sent you a verification code (SMS or email). Open the order and enter it.\n\n⚠️ Enter the code <b>only in the app</b>, never forward it.',
};

const dicts: Record<BotLang, Dict> = { ru, tj, en };
export const langName: Record<BotLang, string> = { tj: '🇹🇯 Тоҷикӣ', ru: '🇷🇺 Русский', en: '🇬🇧 English' };
export function bt(lang: BotLang, key: keyof Dict, params?: Params) { return fill(dicts[lang][key], params); }

/** Причины, которые админ выбирает кнопкой (хранятся по-русски) — на язык покупателя. */
const reasons: Record<string, Record<BotLang, string>> = {
  'Деньги не поступили': { ru: 'Деньги не поступили', tj: 'Пул ворид нашуд', en: 'Payment not received' },
  'Сумма не совпадает с заявкой': { ru: 'Сумма не совпадает с заявкой', tj: 'Маблағ ба дархост мувофиқ нест', en: 'Amount does not match the request' },
  'Чек недействителен': { ru: 'Чек недействителен', tj: 'Расид беэътибор аст', en: 'Receipt is not valid' },
  'Этот чек уже использован': { ru: 'Этот чек уже использован', tj: 'Ин расид аллакай истифода шудааст', en: 'This receipt has already been used' },
  'Временно нет в наличии': { ru: 'Временно нет в наличии', tj: 'Муваққатан мавҷуд нест', en: 'Temporarily out of stock' },
  'Неверный получатель': { ru: 'Неверный получатель', tj: 'Гиранда нодуруст', en: 'Wrong recipient' },
  'Отменено продавцом': { ru: 'Отменено продавцом', tj: 'Аз ҷониби фурӯшанда бекор шуд', en: 'Cancelled by the seller' },
};
export const reasonText = (lang: BotLang, reason: string) => reasons[reason]?.[lang] ?? reason;
