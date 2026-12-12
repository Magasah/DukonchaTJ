/** Маленькие части «Танга» для главной и профиля — без тяжёлого экрана (он грузится отдельно). */
import { fill } from '../i18n';
import { num } from '../lib/format';
import { Row, Tile, useApp } from '../ui';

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
void fill;
