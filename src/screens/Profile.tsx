import { InstallRow } from './Install';
import type { Lang } from '../i18n';
import { tjs } from '../lib/format';
import { openLink } from '../lib/telegram';
import { CoinsRow } from './CoinsRow';
import { Avatar } from '../ui/Avatar';
import { Badge, Group, Row, Screen, Segmented, Switch, Tile, useApp } from '../ui';
import { docTitle, legalDocs } from '../legal';
import { langs } from '../i18n';
import { splashPrefs } from './Brand';
import { useState } from 'react';
import { Footer } from './Trust';

export type ThemeMode = 'system' | 'light' | 'dark';

export function Profile({ theme, setTheme, setLang, decor, setDecor }: { theme: ThemeMode; setTheme(v: ThemeMode): void; setLang(v: Lang): void; decor: boolean; setDecor(v: boolean): void }) {
  const { t, lang, me } = useApp();
  const [splash, setSplash] = useState(splashPrefs.enabled);
  const [sound, setSound] = useState(splashPrefs.sound);
  const u = me.user;
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || 'Telegram';
  const initials = name.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  return <Screen>
    <div className="profile-head">
      <Avatar id={u.id} url={u.photo_url} fallback={initials} />
      <h1 className="t-title">{name}</h1>
      {u.username && <span className="t-sub">@{u.username}</span>}
    </div>
    <Group>
      <Row href="#/wallet" icon={<Tile icon="wallet" tone="blue" />} title={t.balance} value={tjs(me.balance)} />
      <CoinsRow />
      <Row href="#/orders" icon={<Tile icon="bag" tone="green" />} title={t.myOrders} />
    </Group>
    <Group header={t.language}>
      <div style={{ padding: 8 }}><Segmented value={lang} onChange={setLang} options={langs.map((l) => ({ value: l.id, label: l.label }))} /></div>
    </Group>
    <Group header={t.theme}>
      <div style={{ padding: 8 }}><Segmented value={theme} onChange={setTheme} options={[
        { value: 'system', label: t.themeSystem }, { value: 'light', label: t.themeLight }, { value: 'dark', label: t.themeDark }]} /></div>
    </Group>
    <Group header={t.appSettings}>
      <Row icon={<Tile icon="star" tone="indigo" />} title={t.splash} sub={t.splashHint} trailing={<Switch label={t.splash} checked={splash} onChange={(v) => { splashPrefs.setEnabled(v); setSplash(v); }} />} />
      {splash && <Row icon={<Tile icon="sparkles" tone="blue" />} title={t.splashSound} trailing={<Switch label={t.splashSound} checked={sound} onChange={(v) => { splashPrefs.setSound(v); setSound(v); }} />} />}
      <InstallRow />
      {me.app.season !== 'default' && <Row icon={<Tile icon="sparkles" tone="indigo" />} title={t.effects} trailing={<Switch label={t.effects} checked={decor} onChange={setDecor} />} />}
    </Group>
    <Group>
      <Row href="#/support" icon={<Tile icon="support" tone="indigo" />} title={t.supportTitle} trailing={<Badge n={me.supportUnread} />} />
      {me.support && <Row onClick={() => openLink('https://t.me/' + me.support)} icon={<Tile icon="chat" tone="blue" />} title="Telegram" value={'@' + me.support} />}
      {me.app.contacts?.channel && <Row onClick={() => openLink(me.app.contacts!.channel)} icon={<Tile icon="send" tone="blue" />} title={t.channel} value={me.app.contacts.channel.replace('https://t.me/', '@')} />}
    </Group>
    {me.isAdmin && <Group>
      <Row href="#/admin" icon={<Tile icon="shield" tone="red" />} title={t.admin} />
    </Group>}
    <Group>{legalDocs.map((d) => <Row key={d.id} href={'#/legal/' + d.id} icon={<Tile icon={d.id === 'safety' ? 'shield' : 'receipt'} tone="gray" />} title={docTitle(d, lang)} />)}
      <Row href="#/reviews" icon={<Tile icon="star" tone="star" />} title={t.reviewsTitle} />
    </Group>
    <Footer contacts={me.app.contacts} seller={me.app.seller} />
    <span className="t-foot" style={{ textAlign: 'center' }}>ID {u.id}</span>
  </Screen>;
}
