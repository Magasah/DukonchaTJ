const sections = [
  ['cars','Авто в играх','Мошинҳо дар бозиҳо'],
  ['subscriptions','Подписки','Обунаҳо'],
  ['topups','Пополнения','Пуркунӣ'],
  ['games','Игры','Бозиҳо'],
  ['social','Соцсети','Шабакаҳои иҷтимоӣ'],
  ['services','Подписки и сервисы','Обунаҳо ва хизматҳо'],
  ['cards','Подарочные карты','Кортҳои туҳфавӣ'],
];

// The asset column is the only allowlist of brand artwork. Blank uses the monogram.
const brands = [
  ['cars','demo-cars','Автосалон','Автосалон','',[]],
  ['subscriptions','demo-media','Медиатека','Медиатека','',[]],
  ['topups','demo-games','Игровые монеты','Тангаҳои бозӣ','',[]],
  ['games','pubg-mobile','PUBG Mobile','','pubg-mobile',['UC']],
  ['games','roblox','Roblox','','roblox',['Robux','card']],
  ['games','cpm','Car Parking Multiplayer','','car-parking',['service']],
  ['games','cpm2','Car Parking Multiplayer 2','','',['cars']],
  ['games','dushanbe-drift','Dushanbe Drift','','',['cars','coins','diamonds']],
  ['games','steam','Steam','','steam',['topup','card']],
  ['games','free-fire','Free Fire','','free-fire',['diamonds','voucher']],
  ['games','standoff2','Standoff 2','','standoff2',['gold']],
  ['social','telegram','Telegram','','telegram',['Premium','Stars','gift']],
  ['social','tiktok','TikTok','','tiktok',['coins']],
  ['services','chatgpt','ChatGPT','','chatgpt',['subscription']],
  ['services','claude','Claude','','claude',['subscription']],
  ['services','gemini','Gemini','','gemini',['subscription']],
  ['services','grok','Grok','','grok',['subscription']],
  ['services','elevenlabs','ElevenLabs','','elevenlabs',['subscription']],
  ['services','capcut','CapCut','','capcut',['subscription']],
  ['cards','apple','Apple / App Store & iTunes','','apple',['card']],
  ['cards','steam-wallet','Steam Wallet','','steam',['card']],
];
const names = {
  card:['Подарочная карта','Корти туҳфавӣ'], cars:['Автомобили','Мошинҳо'],
  coins:['Монеты','Тангаҳо'], diamonds:['Алмазы','Алмосҳо'], topup:['Пополнение','Пуркунӣ'],
  voucher:['Ваучеры','Ваучерҳо'], gold:['Золото','Тилло'], gift:['Коллекционные подарки / NFT','Туҳфаҳои коллексионӣ / NFT'],
  subscription:['Подписка','Обуна'], service:['Предложение','Пешниҳод'],
};
export const artwork = new Map(brands.filter(row => row[4]).map(([,slug,,,asset]) =>
  [slug, asset === 'chatgpt' ? 'images/products/ai/chatgpt-cover.webp' : 'icons/thumb/' + asset + '.webp']));

export function seedCatalog(db) {
  const ids = new Map();
  sections.forEach(([slug,ru,tj], i) => {
    const result = db.prepare('INSERT INTO sections(slug,nameRu,nameTj,position,visible) VALUES(?,?,?,?,?)')
      .run(slug,ru,tj,i,Number(i < 3));
    ids.set(slug,result.lastInsertRowid);
  });
  brands.forEach(([section,slug,ru,tj,asset,offers], i) => {
    const {lastInsertRowid: brand} = db.prepare('INSERT INTO brands(sectionId,slug,nameRu,nameTj,logo,position,visible) VALUES(?,?,?,?,?,?,?)')
      .run(ids.get(section),slug,ru,tj || ru,asset ? slug : '',i,Number(i < 3));
    if (i < 3) db.prepare('UPDATE products SET brandId=? WHERE category=? AND brandId IS NULL').run(brand,section);
    for (const key of offers) {
      const [title,translation] = names[key] ?? [key,key];
      db.prepare(`INSERT INTO products(category,brandId,nameRu,nameTj,kind,stock,image,demo)
        VALUES(?,?,?,?,?,0,'',0)`).run(section,brand,ru + ' · ' + title,(tj || ru) + ' · ' + translation,key);
    }
  });
}
