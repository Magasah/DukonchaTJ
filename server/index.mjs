import {readBankMethods} from './bank-methods.mjs';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp, requireTelegramConfig } from './app.mjs';
import { openDatabase } from './database.mjs';

const { TELEGRAM_BOT_TOKEN: token = '', TELEGRAM_OWNER_ID: ownerId = '',
  DEMO_OWNER_KEY: ownerKey = '', SUPPORT_USERNAME: support = '', PORT = '4173' } = process.env;
const production = process.env.NODE_ENV === 'production';
requireTelegramConfig(token, ownerId, production);
if (!token && ownerKey && ownerKey.length < 24) throw new Error('DEMO_OWNER_KEY requires at least 24 characters.');

const data = new URL('../data/', import.meta.url);
mkdirSync(data, { recursive: true });
const db = openDatabase(fileURLToPath(new URL(token ? 'telegram.sqlite' : 'stage3.sqlite', data)), !token);
const app = createApp(db, { bankMethods:readBankMethods(new URL('web-bank-methods.json',data)), token, ownerId, ownerKey, support, production, webOrigin:process.env.WEB_ORIGIN, googleId:process.env.GOOGLE_CLIENT_ID, googleSecret:process.env.GOOGLE_CLIENT_SECRET });
app.listen(Number(PORT), '127.0.0.1', () => console.log(`Dukoncha · http://127.0.0.1:${PORT} · ${token ? 'Telegram' : 'demo'}`));
