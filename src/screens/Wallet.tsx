import { useEffect, useRef, useState } from 'react';
import { ApiError, api, imageUrl, newKey } from '../lib/api';
import { fill } from '../i18n';
import { date, moneyInput, parseMoney, tjs } from '../lib/format';
import { go, invalidate, useQuery, useRoute, useStored } from '../lib/hooks';
import { haptic, openLink } from '../lib/telegram';
import {
  Button, Card, Chips, CopyButton, Empty, ErrorState, Field, Group, Icon, Notice, Row, Screen, Skeleton, Tile, errorText, useApp,
} from '../ui';

type Method = { id: string; name: string; logo: string; note: string; status: 'active' | 'paused'; fee_bps: number; min_amount: number; paused_text: string };
type Topup = {
  id: string; amount: number; fee: number; pay_amount: number; method_id: string; method_name: string; details: string; recipient: string;
  status: 'draft' | 'pending' | 'approved' | 'rejected'; reason: string; created_at: string; has_receipt: boolean; app_link?: string; logo: string;
};
type WalletData = {
  balance: number; methods: Method[]; open: Topup | null; topups: Topup[];
  history: { id: number; amount: number; kind: 'topup' | 'order' | 'refund' | 'adjust'; note: string; created_at: string; title: string | null; method_name: string | null }[];
};

/* ---------- главный экран кошелька ---------- */
export function Wallet() {
  const { t, lang } = useApp();
  const wallet = useQuery<WalletData>('/wallet');
  const w = wallet.data;
  if (wallet.error && !w) return <Screen title={t.walletTitle}><ErrorState error={wallet.error} retry={wallet.reload} /></Screen>;
  if (!w) return <Screen title={t.walletTitle}><Skeleton height={140} /><Skeleton height={200} /></Screen>;
  const lastRejected = w.topups[0]?.status === 'rejected' ? w.topups[0] : null;
  return <Screen title={t.walletTitle}>
    <Card>
      <span className="t-foot">{t.balance}</span>
      <span className="t-money">{tjs(w.balance)}</span>
      {w.open
        ? <Button variant="secondary" href="#/wallet/topup" icon={<Icon name={w.open.status === 'pending' ? 'clock' : 'receipt'} />}>
            {w.open.status === 'pending' ? t.pendingTitle : t.st_draft} · {tjs(w.open.amount)}</Button>
        : <Button href="#/wallet/topup" icon={<Icon name="plus" />}>{t.topUp}</Button>}
    </Card>
    {lastRejected && <Notice icon="alert" tone="warning"><b>{t.rejectedTitle}</b> · {tjs(lastRejected.amount)}<br />{t.reason}: {lastRejected.reason}</Notice>}
    {w.history.length
      ? <Group header={t.history}>{w.history.map((h) =>
          <Row key={h.id}
            icon={<Tile icon={h.kind === 'topup' ? 'plus' : h.kind === 'refund' ? 'refresh' : 'bag'} tone={h.amount > 0 ? 'green' : 'gray'} />}
            title={h.kind === 'order' || h.kind === 'refund' ? h.title ?? t[`h_${h.kind}`] : h.kind === 'adjust' ? h.note || t.h_adjust : t[`h_${h.kind}`]}
            sub={`${h.kind === 'topup' ? (h.method_name ?? '') + ' · ' : h.kind === 'refund' ? t.h_refund + ' · ' : ''}${date(h.created_at, lang)}`}
            value={<span style={{ color: h.amount > 0 ? 'var(--success)' : 'var(--text)' }}>{h.amount > 0 ? '+' : '−'}{tjs(Math.abs(h.amount))}</span>} />)}
        </Group>
      : <Empty icon="wallet" title={t.noHistory} />}
  </Screen>;
}

/* ---------- пополнение: сумма → реквизиты → чек → проверка ---------- */
export function TopUp() {
  const { t, me, reloadMe, toast } = useApp();
  const { params } = useRoute();
  const [poll, setPoll] = useState(0);
  const wallet = useQuery<WalletData>('/wallet', { poll });
  const w = wallet.data;
  const open = w?.open ?? null;
  const wasPending = useRef(false);

  // Пока чек на проверке — тихо проверяем каждые 8 секунд. Решение админа → сразу показываем.
  useEffect(() => { setPoll(open?.status === 'pending' ? 8000 : 0); }, [open?.status]);
  useEffect(() => {
    if (open?.status === 'pending') { wasPending.current = true; return; }
    if (wasPending.current && w && !open) {
      wasPending.current = false;
      reloadMe();
      const last = w.topups[0];
      if (last?.status === 'approved') { toast(`${t.st_approved}: +${tjs(last.amount)}`); go('wallet', true); }
      else if (last?.status === 'rejected') { toast(t.rejectedTitle, 'error'); go('wallet', true); }
    }
  }, [open, w]);  // eslint-disable-line react-hooks/exhaustive-deps

  if (wallet.error && !w) return <Screen back="wallet" tabs={false}><ErrorState error={wallet.error} retry={wallet.reload} /></Screen>;
  if (!w) return <Screen back="wallet" tabs={false}><Skeleton height={300} /></Screen>;
  const refresh = () => { invalidate('/wallet'); void wallet.reload(); reloadMe(); };
  return <Screen title={t.topUpTitle} back="wallet" tabs={false}>
    {!open && <NewTopup methods={w.methods} preset={params.get('amount') ?? ''} done={refresh} />}
    {open?.status === 'draft' && <Transfer topup={open} done={refresh} />}
    {open?.status === 'pending' && <Pending topup={open} />}
    {me.support && <Button variant="plain" onClick={() => openLink('https://t.me/' + me.support)} icon={<Icon name="support" />}>{t.writeSupport}</Button>}
  </Screen>;
}

function NewTopup({ methods, preset, done }: { methods: Method[]; preset: string; done(): void }) {
  const { t, toast } = useApp();
  const [text, setText] = useStored('topup-amount', preset);
  const firstActive = methods.find((m) => m.status === 'active');
  const [methodId, setMethodId] = useStored('topup-method', firstActive?.id ?? '');
  const [requestKey] = useState(newKey);
  useEffect(() => { if (preset) setText(preset); }, [preset]);  // eslint-disable-line react-hooks/exhaustive-deps
  const amount = parseMoney(text);
  const chosen = methods.find((m) => m.id === methodId && m.status === 'active');
  const method = chosen ?? firstActive;
  const min = method?.min_amount ?? 100;
  const valid = amount !== null && amount >= min;
  const fee = method && amount ? Math.ceil(amount * method.fee_bps / 10_000) : 0;

  async function submit() {
    try {
      await api('/topups', { body: { amount, methodId: method!.id, requestKey } });
      done();
    } catch (error) { toast(errorText(t, error), 'error'); }
  }

  if (!methods.length) return <Empty icon="bank" title={t.noMethods} />;
  if (!firstActive) return <><Group>{methods.map((m) => <div key={m.id} className="row has-icon paused"><Tile img={m.logo} tone="white" />
    <span className="row-main"><span className="row-title">{m.name}</span><span className="row-sub">{m.paused_text || t.methodPaused}</span></span></div>)}</Group>
    <Notice icon="alert" tone="warning">{t.methodPaused}</Notice></>;
  return <>
    <Card>
      <Field label={t.amountTjs} inputMode="decimal" value={text} onChange={(v) => setText(v.replace(/[^\d.,]/g, '').slice(0, 10))}
        prefix={<b style={{ color: 'var(--text-2)', fontSize: 15 }}>TJS</b>} placeholder="0"
        error={text !== '' && !valid && fill(t.minAmount, { amount: tjs(min) })} hint={fill(t.minAmount, { amount: tjs(min) })} />
      <Chips value={amount} options={[2000, 5000, 10000, 20000, 50000].filter((v) => v >= min)} onChange={(v) => setText(moneyInput(v))} format={(v) => String(v / 100)} />
      {valid && method && <div className="summary">
        <div className="line"><span className="muted">{t.willCredit}</span><span>{tjs(amount!)}</span></div>
        {fee > 0 && <div className="line"><span className="muted">{fill(t.bankFee, { fee: `${method.fee_bps / 100}%` })}</span><span>{tjs(fee)}</span></div>}
        <div className="line total"><span>{t.toTransfer}</span><span>{tjs(amount! + fee)}</span></div>
      </div>}
    </Card>
    <Group header={t.method}>
      {methods.map((m) => m.status === 'paused'
        ? <div key={m.id} className="row has-icon paused"><Tile img={m.logo} tone="white" />
            <span className="row-main"><span className="row-title">{m.name}</span><span className="row-sub">{m.paused_text || t.methodPaused}</span></span></div>
        : <Row key={m.id} onClick={() => setMethodId(m.id)} selected={m.id === method?.id} icon={<Tile img={m.logo} tone="white" />} title={m.name}
            sub={[m.fee_bps ? fill(t.bankFee, { fee: `${m.fee_bps / 100}%` }) : '', m.min_amount > 100 ? fill(t.minAmount, { amount: tjs(m.min_amount) }) : '', m.note].filter(Boolean).join(' · ') || undefined} />)}
    </Group>
    <Button disabled={!valid || !method} onClick={submit}>{t.next}</Button>
  </>;
}

/** Реквизиты и чек. Состояние хранится на сервере: можно уйти в банк, свернуть, перезапустить — вернёмся сюда же. */
function Transfer({ topup, done }: { topup: Topup; done(): void }) {
  const { t, toast } = useApp();
  const [file, setFile] = useState<Blob | null>(null);
  const [preview, setPreview] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const amountText = moneyInput(topup.pay_amount);

  async function choose(picked: File | undefined) {
    if (!picked) return;
    try {
      const prepared = await prepareImage(picked);
      setFile(prepared);
      setPreview(URL.createObjectURL(prepared));
      haptic.tap();
    } catch (error) { haptic.error(); toast(errorText(t, error), 'error'); }
  }
  async function send() {
    try {
      await api(`/topups/${topup.id}/receipt`, { raw: file! });
      haptic.ok();
      done();
    } catch (error) { toast(errorText(t, error), 'error'); }
  }
  async function cancel() {
    try { await api(`/topups/${topup.id}/cancel`, { body: {} }); done(); } catch (error) { toast(errorText(t, error), 'error'); }
  }

  return <>
    <Card>
      <div className="card-row" style={{ justifyContent: 'flex-start' }}>
        {topup.logo ? <Tile img={topup.logo} tone="white" size="lg" /> : <Tile icon="bank" tone="blue" size="lg" />}
        <div><div className="t-foot">{topup.method_name}</div><div className="t-title num">{fill(t.transfer, { amount: tjs(topup.pay_amount) })}</div>
          {topup.fee > 0 && <div className="t-foot">{t.willCredit}: {tjs(topup.amount)} · {fill(t.feeNote, { fee: tjs(topup.fee) })}</div>}</div>
      </div>
      <div className="pay-box">
        <div className="pay-line"><div className="grow"><div className="t-foot">{t.details}</div><div className="value">{topup.details}</div></div><CopyButton text={topup.details.replace(/\s/g, '')} /></div>
        <div className="pay-line"><div className="grow"><div className="t-foot">{t.toTransfer}</div><div className="value">{tjs(topup.pay_amount)}</div></div><CopyButton text={amountText} /></div>
        {topup.recipient && <div className="pay-line"><div className="grow"><div className="t-foot">{t.recipientName}</div><div className="value" style={{ fontSize: 17 }}>{topup.recipient}</div></div></div>}
      </div>
      {topup.app_link && <Button variant="secondary" onClick={() => openLink(topup.app_link!)}
        icon={topup.logo ? <img src={topup.logo} alt="" /> : <Icon name="external" />}>{fill(t.openBank, { bank: topup.method_name })}</Button>}
      <ol className="steps t-sub" style={{ margin: 0, padding: 0, listStyle: 'none', color: 'var(--text)' }}>
        <li className="step">{t.step1}</li><li className="step">{fill(t.step2, { amount: tjs(topup.pay_amount) })}</li><li className="step">{t.step3}</li>
      </ol>
    </Card>

    <Card>
      {preview
        ? <><img className="receipt-preview" src={preview} alt="" />
            <div className="btn-row"><Button variant="secondary" onClick={() => input.current?.click()}>{t.changeReceipt}</Button></div></>
        : <label className="drop"><Icon name="upload" /><span className="t-headline" style={{ color: 'var(--text)' }}>{t.uploadReceipt}</span><span className="t-foot">{t.receiptHint}</span>
            <input type="file" accept="image/*" onChange={(e) => void choose(e.target.files?.[0])} /></label>}
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => void choose(e.target.files?.[0])} />
      <Button disabled={!file} onClick={send} icon={<Icon name="check" />}>{t.sendReceipt}</Button>
    </Card>
    <Button variant="danger" onClick={cancel}>{t.cancelTopup}</Button>
  </>;
}

function Pending({ topup }: { topup: Topup }) {
  const { t } = useApp();
  const [src, setSrc] = useState('');
  useEffect(() => {
    let url = '';
    imageUrl(`/topups/${topup.id}/receipt`).then((u) => { url = u; setSrc(u); }).catch(() => {});
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [topup.id]);
  return <>
    <Card>
      <div className="card-row" style={{ justifyContent: 'flex-start' }}>
        <Tile icon="clock" tone="orange" size="lg" />
        <div style={{ flex: 1 }}><div className="t-headline">{t.pendingTitle}</div><div className="t-sub">{tjs(topup.amount)} · {topup.method_name}</div></div>
      </div>
      <span className="t-sub">{t.pendingText}</span>
      {src && <img className="receipt-preview" src={src} alt="" />}
    </Card>
  </>;
}

/**
 * Готовим чек на телефоне: любой формат, который умеет открыть сам телефон (JPEG, PNG, WebP, HEIC на iPhone), → JPEG ≤2000 px.
 * Так чек быстро грузится на мобильном интернете, а сервер получает понятный ему формат. PDF не картинка — просим скриншот.
 */
// accept="image/*" без .heic специально: так iPhone сам отдаёт JPEG вместо HEIC.
async function prepareImage(file: File): Promise<Blob> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) throw new ApiError(415, 'pdf');
  if (file.size > 25 * 1024 * 1024) throw new ApiError(413, 'too_large');
  const draw = (source: CanvasImageSource, w: number, h: number) => {
    const scale = Math.min(1, 2000 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';               // прозрачный PNG → белый фон, а не чёрный
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
  };
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const blob = await draw(bitmap, bitmap.width, bitmap.height);
    bitmap.close();
    if (blob) return blob;
  } catch { /* старый WebView или HEIC — пробуем через <img> */ }
  try {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const blob = await draw(img, img.naturalWidth, img.naturalHeight);
      if (blob) return blob;
    } finally { URL.revokeObjectURL(url); }
  } catch { /* телефон сам не открыл файл */ }
  if (/heic|heif/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) throw new ApiError(415, 'heic');
  return file;   // отправим как есть — сервер проверит содержимое и ответит понятной ошибкой
}
