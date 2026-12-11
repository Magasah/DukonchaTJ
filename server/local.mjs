// Local preview deliberately never loads .env or a Telegram token.
process.env.TELEGRAM_BOT_TOKEN='';
process.env.NODE_ENV='development';
await import('./index.mjs');
