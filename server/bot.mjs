export function startReply(message, url) {
  if (message?.chat?.type !== 'private' || !/^\/start(?:@DukonchaTJBot)?(?:\s|$)/i.test(message.text ?? '')) return null;
  return {
    chat_id: message.chat.id,
    text: 'Дӯконча / Dukoncha',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть магазин', web_app: { url } }]] },
  };
}

async function call(token, method, body) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(35_000),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(`Bot API ${method} returned ${response.status}`);
  return data.result;
}

if (import.meta.main) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const url = process.env.MINI_APP_URL;
  if (!token || !url || new URL(url).protocol !== 'https:') {
    throw new Error('Set TELEGRAM_BOT_TOKEN and an HTTPS MINI_APP_URL before launching the bot.');
  }
  let offset = 0;
  console.log('Dukoncha Bot · polling');
  while (true) {
    try {
      const updates = await call(token, 'getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
      for (const { update_id: id, message } of updates) {
        const reply = startReply(message, url);
        if (reply) await call(token, 'sendMessage', reply);
        offset = id + 1;
      }
    } catch {
      console.error('Bot API unavailable. Retrying in 5 seconds.');
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}
