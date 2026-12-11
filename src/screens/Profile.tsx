import type { Lang } from '../i18n';
import { tjs } from '../lib/format';
import { openLink } from '../lib/telegram';
import { Badge, Group, Row, Screen, Segmented, Switch, Tile, useApp } from '../ui';
import { legalDocs } from '../legal';
import { Footer } from './Trust';

export type ThemeMode = 'system' | 'light' | 'dark';

export function Profile({ theme, setTheme, setLang, decor, setDecor }: { theme: ThemeMode; setTheme(v: ThemeMode): void; setLang(v: Lang): void; decor: boolean; setDecor(v: boolean): void }) {
  const { t, lang, me } = useApp();
  const u = me.user;
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || 'Telegram';
  const initials = name.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  return <Screen>
    <div className="profile-head">
      <div className="avatar">{u.photo_url ? <img src={u.photo_url} alt="" referrerPolicy="no-referrer" /> : initials}</div>
      <h1 className="t-title">{name}</h1>
      {u.username && <span className="t-sub">@{u.username}</span>}
    </div>
    <Group>
      <Row href="#/wallet" icon={<Tile icon="wallet" tone="blue" />} title={t.balance} value={tjs(me.balance)} />
      <Row href="#/orders" icon={<Tile icon="bag" tone="green" />} title={t.myOrders} />
    </Group>
    <Group header={t.language}>
      <div style={{ padding: 8 }}><Segmented value={lang} onChange={setLang} options={[{ value: 'ru', label: 'Русский' }, { value: 'tj', label: 'Тоҷикӣ' }]} /></div>
    </Group>
    <Group header={t.theme}>
      <div style={{ padding: 8 }}><Segmented value={theme} onChange={setTheme} options={[
        { value: 'system', label: t.themeSystem }, { value: 'light', label: t.themeLight }, { value: 'dark', label: t.themeDark }]} /></div>
    </Group>
    {me.app.season !== 'default' && <Group>
      <Row icon={<Tile icon="sparkles" tone="indigo" />} title={t.effects} trailing={<Switch label={t.effects} checked={decor} onChange={setDecor} />} />
    </Group>}
    <Group>
      <Row href="#/support" icon={<Tile icon="support" tone="indigo" />} title={t.supportTitle} trailing={<Badge n={me.supportUnread} />} />
      {me.support && <Row onClick={() => openLink('https://t.me/' + me.support)} icon={<Tile icon="chat" tone="blue" />} title="Telegram" value={'@' + me.support} />}
    </Group>
    {me.isAdmin && <Group>
      <Row href="#/admin" icon={<Tile icon="shield" tone="red" />} title={t.admin} />
    </Group>}
    <Group>{legalDocs.map((d) => <Row key={d.id} href={'#/legal/' + d.id} icon={<Tile icon={d.id === 'safety' ? 'shield' : 'receipt'} tone="gray" />} title={lang === 'tj' ? d.title_tj : d.title} />)}
      <Row href="#/reviews" icon={<Tile icon="star" tone="star" />} title={t.reviewsTitle} />
    </Group>
    <Footer contacts={me.app.contacts} />
    <span className="t-foot" style={{ textAlign: 'center' }}>ID {u.id}</span>
  </Screen>;
}
