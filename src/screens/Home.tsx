import { fill } from '../i18n';
import { tjs } from '../lib/format';
import { Badge, Button, Group, Icon, Row, Screen, Tile, useApp } from '../ui';
import { Banners } from '../ui/Banners';
import { Garland } from '../ui/Decor';
import { CategoryStrip, QuickBuy } from './Catalog';
import { InstallCard } from './Install';
import { CoinsRow } from './CoinsRow';
import { Footer, TrustBlock } from './Trust';

export function Home({ decor }: { decor: boolean }) {
  const { t, me, banners } = useApp();
  const open = me.openTopup;
  const winter = me.app.season === 'winter' && decor;
  return <Screen title="Дӯконча">
    {winter && <Garland />}
    <div className={'balance-card' + (winter ? ' capped' : '')}>
      {winter && <img className="snowcap" src="/seasonal/winter/snowcap.webp" alt="" />}
      <div className="grow">
        <span className="t-foot">{t.balance}</span>
        <span className="t-title num">{tjs(me.balance)}</span>
      </div>
      <Button small href="#/wallet/topup" icon={<Icon name="plus" />}>{t.topUp}</Button>
    </div>

    {me.fixOrder && <Group>
      <Row href={'#/order/' + me.fixOrder} icon={<Tile icon="alert" tone="orange" />} title={fill(t.fixHome, { id: me.fixOrder })} sub={t.fixSend} />
    </Group>}
    {(open || me.coinsEnabled) && <Group>
      {open && <Row href="#/wallet/topup" icon={<Tile icon={open.status === 'pending' ? 'clock' : 'receipt'} tone={open.status === 'pending' ? 'orange' : 'blue'} />}
        title={open.status === 'pending' ? t.pendingTitle : t.st_draft} sub={tjs(open.amount)} />}
      <CoinsRow />
    </Group>}

    <InstallCard />

    <Banners items={banners} />

    <CategoryStrip />
    <QuickBuy />
    <TrustBlock />

    <Group>
      <Row href="#/support" icon={<Tile icon="support" tone="indigo" />} title={t.supportTitle} sub={t.supportPlaceholder.replace('…', '')} trailing={<Badge n={me.supportUnread} />} />
    </Group>

    <Group header={t.howItWorks}>
      <Row icon={<Tile icon="wallet" tone="blue" />} title={t.how1} />
      <Row icon={<Tile icon="bag" tone="green" />} title={t.how2} />
      <Row icon={<Tile icon="check" tone="indigo" />} title={t.how3} />
    </Group>
    <Footer contacts={me.app.contacts} seller={me.app.seller} />
  </Screen>;
}
