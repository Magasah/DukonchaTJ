/** Маленькие части «Танга» для главной и профиля — без тяжёлого экрана (он грузится отдельно). */
import { fill } from '../i18n';
import { num } from '../lib/format';
import { Battery, batteryLevel, Card, Row, Tile, useApp } from '../ui';

export const COIN = '/brand/tanga/coin.svg';

/** Монета + число танга (в балансе, в строках). */
export function CoinAmount({ n, sign }: { n: number; sign?: boolean }) {
  return <span className="coin-amount num"><img src={COIN} alt="" />{sign && n > 0 ? '+' : ''}{num(n)}</span>;
}

/** Строка «Танга» для главной и профиля. */
export function CoinsRow() {
  const { t, me } = useApp();
  if (!me.coinsEnabled) return null;
  return <Row href="#/coins" icon={<Tile img={COIN} tone="plain" />} title={t.coinsTitle} sub={t.earnCoins} value={<CoinAmount n={me.coins} />} />;
}

/** Карточка «Батарейка»: заряд и сколько заказов она оплатит. Кошелёк и экран танга. */
export function BatteryCard({ charges }: { charges: number }) {
  const { t } = useApp();
  const body = <div className="battery-card">
    <Battery level={batteryLevel(charges)} size={44} />
    <div className="grow">
      <span className="t-headline">{t.batteryTitle} · <span className="num">{fill(t.batteryCharges, { n: num(charges) })}</span></span>
      <span className="t-foot">{charges > 0 ? t.batteryChargeSub : t.batteryEmpty}</span>
    </div>
  </div>;
  return <Card>{body}</Card>;
}

