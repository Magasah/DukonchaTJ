import { tjs } from '../lib/format';
import { Button, Group, Icon, Row, Screen, Tile, useApp } from '../ui';

export function Home() {
  const { t, me } = useApp();
  const open = me.openTopup;
  return <Screen title="Дӯконча">
    <div className="balance-card">
      <div className="grow">
        <span className="t-foot">{t.balance}</span>
        <span className="t-title num">{tjs(me.balance)}</span>
      </div>
      <Button small href="#/wallet/topup" icon={<Icon name="plus" />}>{t.topUp}</Button>
    </div>

    {open && <Group>
      <Row href="#/wallet/topup" icon={<Tile icon={open.status === 'pending' ? 'clock' : 'receipt'} tone={open.status === 'pending' ? 'orange' : 'blue'} />}
        title={open.status === 'pending' ? t.pendingTitle : t.st_draft} sub={tjs(open.amount)} />
    </Group>}

    <section className="group">
      <div className="group-header t-caps">{t.products}</div>
      <div className="products">
        <a className="product" href="#/stars"><span className="hero-tile star"><Icon name="star" /></span><span><div className="t-headline">Stars</div><div className="t-foot">{t.starsHint}</div></span></a>
        <a className="product" href="#/premium"><span className="hero-tile premium"><Icon name="diamond" /></span><span><div className="t-headline">Premium</div><div className="t-foot">{t.premiumHint}</div></span></a>
        <a className="product" href="#/steam"><span className="hero-tile steam"><img src="/icons/steam.svg" alt="" /></span><span><div className="t-headline">Steam</div><div className="t-foot">{t.steamHint}</div></span></a>
      </div>
    </section>

    <Group header={t.howItWorks}>
      <Row icon={<Tile icon="wallet" tone="blue" />} title={t.how1} />
      <Row icon={<Tile icon="bag" tone="green" />} title={t.how2} />
      <Row icon={<Tile icon="check" tone="indigo" />} title={t.how3} />
    </Group>
  </Screen>;
}
