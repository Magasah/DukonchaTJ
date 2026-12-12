/**
 * Офлайн-помощник поддержки: без внешнего ИИ, мгновенно, бесплатно.
 * Понимает вопрос по ключевым словам (русский, таджикский, английский, транслит) и отвечает на языке интерфейса,
 * подставляя живые данные: баланс, статус чека, банки, комиссии.
 * Если не понял — предлагает позвать оператора.
 */
import type { Lang } from '../i18n';
import { tjs } from './format';

export type AssistantContext = {
  lang: Lang;
  balance: number;
  openTopup: { status: 'draft' | 'pending'; amount: number } | null;
  methods?: { name: string; status: string; fee_bps: number; min_amount: number }[];
};
export type Reply = { text: string; links?: { label: string; href: string }[]; unknown?: boolean };
type Intent = { id: string; words: string[]; answer(c: AssistantContext): Reply };

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[ӣ]/g, 'и').replace(/[ӯ]/g, 'у').replace(/[ҳ]/g, 'х').replace(/[қ]/g, 'к').replace(/[ғ]/g, 'г').replace(/[ҷ]/g, 'ч');
const L = (c: AssistantContext, ru: string, tj: string, en: string) => c.lang === 'tj' ? tj : c.lang === 'en' ? en : ru;

const intents: Intent[] = [
  {
    id: 'balance', words: ['баланс', 'бакия', 'сколько денег', 'чанд пул', 'balance', 'money', 'baqiya', 'mablag'],
    answer: (c) => ({ text: L(c, `На вашем балансе ${tjs(c.balance)}.`, `Дар бақияи шумо ${tjs(c.balance)} аст.`, `Your balance is ${tjs(c.balance)}.`),
      links: [{ label: L(c, 'Кошелёк', 'Ҳамён', 'Wallet'), href: '#/wallet' }] }),
  },
  {
    id: 'pending', words: ['провер', 'жду', 'ждать', 'долго', 'не зачисл', 'не пришл', 'когда зачисл', 'сколько ждать', 'интизор', 'санчиш', 'ворид нашуд', 'дер', 'review', 'wait', 'pending', 'how long'],
    answer: (c) => c.openTopup?.status === 'pending'
      ? { text: L(c, `Ваш чек на ${tjs(c.openTopup.amount)} уже у продавца. Обычно проверка занимает 5–15 минут, ночью может быть дольше. Как только деньги зачислятся — придёт сообщение в боте.`,
          `Расиди шумо ба маблағи ${tjs(c.openTopup.amount)} назди фурӯшанда аст. Одатан санҷиш 5–15 дақиқа давом мекунад, шабона метавонад дертар бошад. Вақте пул ворид шавад — дар бот хабар меояд.`,
          `Your receipt for ${tjs(c.openTopup.amount)} is with the seller. Checking usually takes 5–15 minutes, longer at night. You will get a message in the bot once the money is credited.`) }
      : c.openTopup?.status === 'draft'
        ? { text: L(c, `У вас есть заявка на ${tjs(c.openTopup.amount)}, но чек ещё не загружен. Откройте пополнение и отправьте скриншот перевода.`,
            `Шумо дархост ба маблағи ${tjs(c.openTopup.amount)} доред, вале расид бор нашудааст. Пур карданро кушоед ва скриншотро фиристед.`,
            `You have a request for ${tjs(c.openTopup.amount)}, but the receipt is not uploaded yet. Open the top-up and send a screenshot of the transfer.`), links: [{ label: L(c, 'Загрузить чек', 'Бор кардани расид', 'Upload receipt'), href: '#/wallet/topup' }] }
        : { text: L(c, 'Сейчас чеков на проверке нет. Если вы перевели деньги, но не отправили чек — начните пополнение и загрузите скриншот.',
            'Ҳоло расид дар санҷиш нест. Агар пул фиристода, расидро нафиристода бошед — пур карданро оғоз кунед ва скриншотро бор кунед.',
            'No receipts are under review right now. If you transferred money but did not send the receipt, start a top-up and upload the screenshot.'), links: [{ label: L(c, 'Пополнить', 'Пур кардан', 'Top up'), href: '#/wallet/topup' }] },
  },
  {
    id: 'topup', words: ['пополн', 'закинуть', 'перевест', 'перевод', 'оплат', 'реквизит', 'пур кард', 'пуркун', 'интикол', 'пардохт', 'карта', 'alif', 'алиф', 'dc', 'дс', 'дк', 'top up', 'topup', 'deposit', 'pay'],
    answer: (c) => {
      const active = (c.methods ?? []).filter((m) => m.status === 'active').map((m) => m.name).join(', ');
      const paused = (c.methods ?? []).filter((m) => m.status === 'paused').map((m) => m.name).join(', ');
      return {
        text: L(c,
          `Пополнение за 3 шага:\n1. Кошелёк → Пополнить, введите сумму и выберите банк${active ? ` (${active})` : ''}.\n2. Переведите точную сумму по реквизитам — кнопка откроет приложение банка.\n3. Вернитесь и загрузите скриншот чека.${paused ? `\n\nСейчас временно не работает: ${paused}.` : ''}`,
          `Пур кардан дар 3 қадам:\n1. Ҳамён → Пур кардан, маблағро ворид кунед ва бонкро интихоб кунед${active ? ` (${active})` : ''}.\n2. Маблағи дақиқро бо реквизитҳо интиқол диҳед — тугма барномаи бонкро мекушояд.\n3. Баргардед ва скриншоти расидро бор кунед.${paused ? `\n\nҲоло муваққатан кор намекунад: ${paused}.` : ''}`,
          `Top up in 3 steps:\n1. Wallet → Top up, enter the amount and choose a bank${active ? ` (${active})` : ''}.\n2. Transfer the exact amount to the details — the button opens your banking app.\n3. Come back and upload a screenshot of the receipt.${paused ? `\n\nTemporarily unavailable: ${paused}.` : ''}`),
        links: [{ label: L(c, 'Пополнить', 'Пур кардан', 'Top up'), href: '#/wallet/topup' }],
      };
    },
  },
  {
    id: 'fee', words: ['комисс', 'процент', 'минимал', 'минимум', 'комиссия', 'фоиз', 'хадди акал', 'fee', 'commission', 'minimum'],
    answer: (c) => {
      const lines = (c.methods ?? []).map((m) => `• ${m.name}: ${m.fee_bps ? L(c, `комиссия ${m.fee_bps / 100}% (со 100 TJS — ${tjs(m.fee_bps)})`, `комиссия ${m.fee_bps / 100}% (аз 100 TJS — ${tjs(m.fee_bps)})`, `fee ${m.fee_bps / 100}% (on 100 TJS — ${tjs(m.fee_bps)})`) : L(c, 'без комиссии', 'бе комиссия', 'no fee')}, ${L(c, 'минимум', 'ҳадди ақал', 'minimum')} ${tjs(m.min_amount)}`);
      return { text: L(c, `Комиссии при пополнении:\n${lines.join('\n') || '—'}\n\nКомиссия банка показывается перед переводом: вы видите точную сумму к переводу, на баланс приходит сумма без комиссии.`,
        `Комиссияҳо ҳангоми пур кардан:\n${lines.join('\n') || '—'}\n\nКомиссияи бонк пеш аз интиқол нишон дода мешавад: шумо маблағи дақиқро мебинед, ба бақия маблағ бе комиссия меояд.`,
        `Top-up fees:\n${lines.join('\n') || '—'}\n\nThe bank fee is shown before the transfer: you see the exact amount to send, and the amount without the fee is credited.`) };
    },
  },
  {
    id: 'stars', words: ['star', 'звезд', 'звёзд', 'ситора', 'stars'],
    answer: (c) => ({ text: L(c, 'Stars: Главная → Stars. Укажите username получателя (или нажмите «Для меня»), выберите количество и оплатите с баланса. Обычно звёзды приходят за 5–30 минут.',
      'Stars: Асосӣ → Stars. Username-и гирандаро нависед (ё «Барои ман»), миқдорро интихоб карда, аз бақия пардохт кунед. Одатан ситораҳо дар 5–30 дақиқа меоянд.',
      'Stars: Home → Stars. Enter the recipient username (or tap “For me”), choose the amount and pay from your balance. Stars usually arrive in 5–30 minutes.'), links: [{ label: 'Stars', href: '#/stars' }] }),
  },
  {
    id: 'premium', words: ['premium', 'премиум', 'подписк', 'обуна'],
    answer: (c) => ({ text: L(c, 'Premium дарится на указанный username на 3, 6 или 12 месяцев. Получателю придёт подарок от Telegram, вход в аккаунт не нужен.',
      'Premium ба username-и нишондода барои 3, 6 ё 12 моҳ тӯҳфа мешавад. Ба гиранда тӯҳфа аз Telegram меояд, вуруд ба аккаунт лозим нест.',
      'Premium is gifted to the username you enter for 3, 6 or 12 months. The recipient gets a gift from Telegram, no account login needed.'), links: [{ label: 'Premium', href: '#/premium' }] }),
  },
  {
    id: 'steam', words: ['steam', 'стим', 'логин', 'login', 'кошелек стим'],
    answer: (c) => ({ text: L(c, 'Для Steam нужен логин — тот, что вы вводите при входе в Steam (не никнейм в профиле). Сумма указывается в рублях, пополнение для аккаунтов региона РФ/СНГ.',
      'Барои Steam логин лозим аст — он ки ҳангоми вуруд ба Steam менависед (на ник дар профил). Маблағ бо рубл, барои аккаунтҳои минтақаи РФ/ИДМ.',
      'Steam needs your login — the one you type when signing in to Steam (not the profile nickname). The amount is in rubles, top-ups are for RU/CIS region accounts.'), links: [{ label: 'Steam', href: '#/steam' }] }),
  },
  {
    id: 'order', words: ['заказ', 'где мой', 'не приш', 'статус', 'фармоиш', 'омад', 'наомад', 'куҷо', 'куджо', 'kujo', 'order', 'where', 'status'],
    answer: (c) => ({ text: L(c, 'Статус заказа видно в разделе «Заказы». «Оплачен» — ждёт выполнения, «В работе» — продавец выполняет, «Выполнен» — готово. Если заказ выполнен, а товар не пришёл — позовите оператора.',
      'Ҳолати фармоиш дар бахши «Фармоишҳо» аст. «Пардохт шуд» — интизори иҷро, «Дар иҷро» — фурӯшанда иҷро мекунад, «Иҷро шуд» — тайёр. Агар иҷро шуда, вале мол наомада бошад — операторро даъват кунед.',
      'Order status is in “Orders”. “Paid” — waiting, “In progress” — the seller is working on it, “Delivered” — done. If it says delivered but nothing arrived, call an operator.'), links: [{ label: L(c, 'Заказы', 'Фармоишҳо', 'Orders'), href: '#/orders' }] }),
  },
  {
    id: 'refund', words: ['вернут', 'возврат', 'отмен', 'верни', 'вывод', 'вывест', 'баргардон', 'бекор', 'баровардан', 'refund', 'cancel', 'withdraw'],
    answer: (c) => ({ text: L(c, 'Если заказ отменён продавцом, деньги автоматически возвращаются на баланс. Вывести баланс на карту можно через оператора — опишите ситуацию.',
      'Агар фармоиш аз ҷониби фурӯшанда бекор шавад, пул худкор ба бақия бармегардад. Барои баровардани бақия ба корт ба оператор нависед.',
      'If the seller cancels an order, the money returns to your balance automatically. To withdraw your balance to a card, write to an operator and describe the situation.') }),
  },
  {
    id: 'rejected', words: ['отклон', 'рад шуд', 'отказ', 'rejected', 'declined'],
    answer: (c) => ({ text: L(c, 'Чек отклоняют, если деньги не поступили, сумма не совпадает или чек уже использован. Причина видна в кошельке. Если вы уверены, что перевели — позовите оператора и приложите детали.',
      'Расид рад мешавад, агар пул наомада бошад, маблағ мувофиқ набошад ё расид истифода шуда бошад. Сабаб дар ҳамён аст. Агар боварӣ доред — операторро даъват кунед.',
      'A receipt is rejected if the money did not arrive, the amount does not match or the receipt was already used. The reason is shown in the wallet. If you are sure you paid, call an operator with the details.') }),
  },
  {
    id: 'hello', words: ['привет', 'салом', 'салам', 'здравств', 'hello', 'hi', 'ассалом'],
    answer: (c) => ({ text: L(c, 'Салом! Чем помочь? Выберите вопрос ниже или напишите свой.', 'Салом! Чӣ ёрӣ диҳам? Саволро интихоб кунед ё нависед.', 'Salom! How can I help? Pick a question below or type your own.') }),
  },
  {
    id: 'thanks', words: ['спасибо', 'рахмат', 'ташаккур', 'thanks', 'спс'],
    answer: (c) => ({ text: L(c, 'Пожалуйста! Хорошего дня 🙌', 'Марҳамат! Рӯзи хуш 🙌', 'You are welcome! Have a great day 🙌') }),
  },
  {
    id: 'operator', words: ['оператор', 'человек', 'админ', 'живой', 'менеджер', 'одам', 'operator', 'human', 'agent'],
    answer: (c) => ({ text: L(c, 'Нажмите «Позвать оператора» — он ответит здесь же.', 'Тугмаи «Даъвати оператор»-ро пахш кунед — ӯ дар ҳамин ҷо ҷавоб медиҳад.', 'Tap “Call an operator” — they will reply right here.'), unknown: true }),
  },
];

export const quickQuestions = ['q_topup', 'q_pending', 'q_fee', 'q_stars', 'q_steam', 'q_order', 'q_refund', 'q_balance'] as const;
const quickIntent: Record<string, string> = { q_topup: 'topup', q_pending: 'pending', q_fee: 'fee', q_stars: 'stars', q_steam: 'steam', q_order: 'order', q_refund: 'refund', q_balance: 'balance' };

export function answerQuick(key: string, c: AssistantContext): Reply {
  return intents.find((i) => i.id === quickIntent[key])!.answer(c);
}

export function answer(question: string, c: AssistantContext): Reply {
  const q = norm(question);
  let best: Intent | null = null, score = 0;
  for (const intent of intents) {
    const hits = intent.words.filter((w) => q.includes(norm(w))).length;
    if (hits > score) { best = intent; score = hits; }
  }
  if (!best) return { text: '', unknown: true };
  return best.answer(c);
}
