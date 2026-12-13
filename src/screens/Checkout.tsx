import { useEffect, useState } from 'react';
import { api, ApiError, newKey } from '../lib/api';
import { fill } from '../i18n';
import { moneyInput, num, tjs } from '../lib/format';
import { haptic } from '../lib/telegram';
import { go, invalidate, useStored } from '../lib/hooks';
import { markOrdered } from './Install';
import { Battery, batteryLevel, Button, Icon, Notice, Sheet, errorText, serviceFee, useApp } from '../ui';

/**
 * Подтверждение покупки для любого товара: Stars/Premium/Steam или товар каталога.
 * Цена товара всегда оплачивается деньгами. Сервисный сбор — деньгами или «батарейкой» (танга), целиком.
 * Ключ запроса хранится в sessionStorage — повторное нажатие после сворачивания не создаст второй заказ.
 */
export function Checkout({ body, what, recipientText, price: initialPrice, title, onClose, login }: {
  body: Record<string, unknown>; what: string; recipientText?: string; price: number; title: string; onClose(): void; login?: boolean;
}) {
  const { t, me, reloadMe, toast } = useApp();
  const [price, setPrice] = useState(initialPrice);
  const [feeOverride, setFeeOverride] = useState<number | null>(null);
  const fee = feeOverride ?? serviceFee(me, price);
  const [pending, setPending] = useStored('order-key', { sig: '', key: '' });
  const [wantBattery, setWantBattery] = useStored('fee-battery', true);
  const canBattery = me.coinsEnabled && fee > 0 && me.coins >= fee;
  const battery = canBattery && wantBattery;
  const pay = price + (battery ? 0 : fee);
  const missing = Math.max(0, pay - me.balance);
  const chargesLeft = me.fee?.fixed ? Math.floor((me.coins - (battery ? fee : 0)) / me.fee.fixed) : 0;
  const [info, setInfo] = useState(false);
  // Баланс и танга могли измениться, пока приложение было открыто — берём свежие при открытии окна.
  useEffect(() => { reloadMe(); }, [reloadMe]);

  async function submit() {
    const { secret: _secret, ...visible } = body;   // пароль не попадает в sessionStorage (ключ повтора строится без него)
    const sig = JSON.stringify({ ...visible, price, fee, battery });
    const requestKey = pending.sig === sig ? pending.key : newKey();
    setPending({ sig, key: requestKey });
    try {
      const result = await api<{ order: { id: number } }>('/orders', { body: { ...body, requestKey, expectedPrice: price, expectedFee: fee, feeCoins: battery } });
      setPending({ sig: '', key: '' });
      markOrdered();
      invalidate('/orders', '/wallet', '/shop', '/coins');
      reloadMe();
      toast(t.orderCreated);
      go('order/' + result.order.id, true);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'price') {
        const p = error.data.price as number, f = error.data.fee as number | undefined;
        if (f !== undefined && f !== fee) { setFeeOverride(f); toast(fill(t.feeChanged, { fee: tjs(f) }), 'error'); }
        if (p !== price) { setPrice(p); toast(fill(t.priceChanged, { price: tjs(p) }), 'error'); }
        reloadMe();
        return;
      }
      if (error instanceof ApiError && error.code === 'balance') { reloadMe(); return; }
      if (error instanceof ApiError && error.code === 'coins') { reloadMe(); toast(t.errCoins, 'error'); return; }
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
        <div className="line"><span className="muted">{t.price}</span><span className="num">{tjs(price)}</span></div>
        {fee > 0 && <div className="line">
          <span className="muted fee-label">{t.feeTitle}
            <button type="button" aria-label={t.feeInfo} onClick={() => { haptic.tap(); setInfo(!info); }}><Icon name="info" size={16} /></button></span>
          {battery
            ? <span className="fee-label"><s className="price-old num">{tjs(fee)}</s><span className="battery-paid"><Battery level={1} size={16} />{t.feeByBattery}</span></span>
            : <span className="num">{tjs(fee)}</span>}
        </div>}
        {info && <span className="t-foot">{t.feeInfo}</span>}
        <div className="line total"><span>{t.toPay}</span><span className="num">{tjs(pay)}</span></div>
        <div className="line"><span className="muted">{t.balance}</span><span className="num">{tjs(me.balance)}</span></div>
        {!missing && <div className="line"><span className="muted">{t.balanceAfter}</span><span className="num">{tjs(me.balance - pay)}</span></div>}
      </div>
    </div>
    {fee > 0 && me.coinsEnabled && (canBattery
      ? <button type="button" className="check-row battery-toggle" aria-pressed={wantBattery} onClick={() => { haptic.tap(); setWantBattery(!wantBattery); }}>
          <Battery level={batteryLevel(Math.floor(me.coins / (me.fee?.fixed || fee)))} size={32} />
          <span className="grow"><span className="t-headline">{t.payFeeBattery}</span><br />
            <span className="t-foot">{fill(t.payFeeBatterySub, { n: num(fee), left: chargesLeft })}</span></span>
          <span className="checkbox">{wantBattery && <Icon name="check" size={16} />}</span>
        </button>
      : <a className="check-row battery-toggle" aria-disabled="true" href="#/coins" onClick={onClose}>
          <Battery level={0} size={32} />
          <span className="grow"><span className="t-headline">{fill(t.batteryShort, { n: num(fee - Math.max(0, me.coins)) })}</span><br />
            <span className="t-foot" style={{ color: 'var(--accent)' }}>{t.batteryHow}</span></span>
        </a>)}
    {missing > 0
      ? <>
        <Notice icon="wallet" tone="warning">{fill(t.notEnough, { amount: tjs(missing) })}</Notice>
        <Button onClick={() => { onClose(); go('wallet/topup?amount=' + moneyInput(Math.max(missing, 100))); }}>{fill(t.topUpBy, { amount: tjs(Math.max(missing, 100)) })}</Button>
      </>
      : <Button onClick={submit}>{fill(t.pay, { price: tjs(pay) })}</Button>}
    <span className="t-foot" style={{ textAlign: 'center' }}>{title}</span>
  </Sheet>;
}
