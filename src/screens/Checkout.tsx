import { useEffect, useState } from 'react';
import { api, ApiError, newKey } from '../lib/api';
import { fill } from '../i18n';
import { moneyInput, tjs } from '../lib/format';
import { go, invalidate, useStored } from '../lib/hooks';
import { Button, Notice, Sheet, errorText, useApp } from '../ui';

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
  const missing = Math.max(0, price - me.balance);
  // Баланс могли пополнить, пока приложение было открыто (админ одобрил чек) — берём свежий при открытии окна.
  useEffect(() => { reloadMe(); }, [reloadMe]);

  async function pay() {
    const { secret: _secret, ...visible } = body;   // пароль не попадает в sessionStorage (ключ повтора строится без него)
    const sig = JSON.stringify(visible);
    const requestKey = pending.sig === sig ? pending.key : newKey();
    setPending({ sig, key: requestKey });
    try {
      const result = await api<{ order: { id: number } }>('/orders', { body: { ...body, requestKey, expectedPrice: price } });
      setPending({ sig: '', key: '' });
      invalidate('/orders', '/wallet', '/shop');
      reloadMe();
      toast(t.orderCreated);
      go('order/' + result.order.id, true);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'price') { setPrice(error.data.price as number); toast(fill(t.priceChanged, { price: tjs(error.data.price as number) }), 'error'); return; }
      if (error instanceof ApiError && error.code === 'balance') { reloadMe(); return; }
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
        <div className="line total"><span>{t.price}</span><span>{tjs(price)}</span></div>
        {!missing && <div className="line"><span className="muted">{t.balanceAfter}</span><span>{tjs(me.balance - price)}</span></div>}
      </div>
    </div>
    {missing > 0
      ? <>
        <Notice icon="wallet" tone="warning">{fill(t.notEnough, { amount: tjs(missing) })}</Notice>
        <Button onClick={() => { onClose(); go('wallet/topup?amount=' + moneyInput(Math.max(missing, 100))); }}>{fill(t.topUpBy, { amount: tjs(Math.max(missing, 100)) })}</Button>
      </>
      : <Button onClick={pay}>{fill(t.pay, { price: tjs(price) })}</Button>}
    <span className="t-foot" style={{ textAlign: 'center' }}>{title}</span>
  </Sheet>;
}
