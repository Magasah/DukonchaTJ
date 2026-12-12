import { useEffect, useState } from 'react';
import { api, ApiError, newKey } from '../lib/api';
import { fill } from '../i18n';
import { moneyInput, num, tjs } from '../lib/format';
import { haptic } from '../lib/telegram';
import { go, invalidate, useStored } from '../lib/hooks';
import { Button, Icon, Notice, Sheet, errorText, useApp } from '../ui';

/**
 * Подтверждение покупки для любого товара: Stars/Premium/Steam или товар каталога.
 * Ключ запроса хранится в sessionStorage — повторное нажатие после сворачивания не создаст второй заказ.
 */
export function Checkout({ body, what, recipientText, price: initialPrice, title, onClose, login }: {
  body: Record<string, unknown>; what: string; recipientText?: string; price: number; title: string; onClose(): void; login?: boolean;
}) {
  const { t, me, reloadMe, toast } = useApp();
  const [price, setPrice] = useState(initialPrice);
  const [pending, setPending] = useStored('order-key', { sig: '', key: '' });
  // Танга: сколько можно списать в этот заказ — считает сервер (не больше доли цены и не в убыток магазину).
  const [maxCoins, setMaxCoins] = useState(0);
  const [useCoins, setUseCoins] = useStored('use-coins', true);
  const coins = useCoins ? maxCoins : 0;
  const pay = price - coins;
  const missing = Math.max(0, pay - me.balance);
  // Баланс могли пополнить, пока приложение было открыто (админ одобрил чек) — берём свежий при открытии окна.
  useEffect(() => { reloadMe(); }, [reloadMe]);
  const loadMax = () => {
    if (!me.coinsEnabled || me.coins <= 0) { setMaxCoins(0); return; }
    api<{ max: number }>('/coins/max', { body: { kind: body.kind, units: body.units, productId: body.productId } }).then((r) => setMaxCoins(r.max)).catch(() => setMaxCoins(0));
  };
  useEffect(loadMax, [price]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function submit() {
    const { secret: _secret, ...visible } = body;   // пароль не попадает в sessionStorage (ключ повтора строится без него)
    const sig = JSON.stringify({ ...visible, coins });
    const requestKey = pending.sig === sig ? pending.key : newKey();
    setPending({ sig, key: requestKey });
    try {
      const result = await api<{ order: { id: number } }>('/orders', { body: { ...body, requestKey, expectedPrice: price, ...(coins ? { coins } : {}) } });
      setPending({ sig: '', key: '' });
      invalidate('/orders', '/wallet', '/shop', '/coins');
      reloadMe();
      toast(t.orderCreated);
      go('order/' + result.order.id, true);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'price') { setPrice(error.data.price as number); toast(fill(t.priceChanged, { price: tjs(error.data.price as number) }), 'error'); return; }
      if (error instanceof ApiError && error.code === 'balance') { reloadMe(); return; }
      if (error instanceof ApiError && error.code === 'coins') { setMaxCoins((error.data.max as number) ?? 0); reloadMe(); toast(t.errCoins, 'error'); return; }
      if (error instanceof ApiError && error.code === 'unavailable') { toast(t.soldOut, 'error'); onClose(); return; }
      toast(errorText(t, error), 'error');
    }
  }

  return <Sheet title={t.confirmTitle} onClose={onClose}>
    <div className="card">
      <div className="summary">
        <div className="line"><span className="muted">{t.product}</span><span>{what}</span></div>
        {recipientText && <div className="line"><span className="muted">{t.recipient}</span><span>{recipientText}</span></div>}
        {login && <div className="line"><span className="muted">🔐</span><span>{t.loginSecured}</span></div>}
        <div className="line"><span className="muted">{t.balance}</span><span>{tjs(me.balance)}</span></div>
        {coins > 0 && <div className="line"><span className="muted">{t.coinsTitle}</span><span className="plus">−{tjs(coins)}</span></div>}
        <div className="line total"><span>{t.price}</span><span>{coins > 0 && <s className="price-old">{tjs(price)}</s>} {tjs(pay)}</span></div>
        {!missing && <div className="line"><span className="muted">{t.balanceAfter}</span><span>{tjs(me.balance - pay)}</span></div>}
      </div>
    </div>
    {maxCoins > 0 && <button type="button" className="check-row coin-toggle" aria-pressed={useCoins} onClick={() => { haptic.tap(); setUseCoins(!useCoins); }}>
      <span className="checkbox">{useCoins && <Icon name="check" size={16} />}</span>
      <img src="/brand/tanga/coin.svg" alt="" />
      <span className="grow"><span className="t-headline">{fill(t.useCoins, { n: num(maxCoins) })}</span><br /><span className="t-foot">{fill(t.useCoinsSub, { amount: tjs(maxCoins) })} · {fill(t.coinsAvailable, { n: num(me.coins) })}</span></span>
    </button>}
    {missing > 0
      ? <>
        <Notice icon="wallet" tone="warning">{fill(t.notEnough, { amount: tjs(missing) })}</Notice>
        <Button onClick={() => { onClose(); go('wallet/topup?amount=' + moneyInput(Math.max(missing, 100))); }}>{fill(t.topUpBy, { amount: tjs(Math.max(missing, 100)) })}</Button>
      </>
      : <Button onClick={submit}>{fill(t.pay, { price: tjs(pay) })}</Button>}
    <span className="t-foot" style={{ textAlign: 'center' }}>{title}</span>
  </Sheet>;
}
