import {ServiceLinks,ServiceQuote,ReviewForm,serviceText} from './Services';
import {PaymentStatus} from './Wallet';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import type { Labels, Language } from './i18n';
import { BrandImage } from './BrandImage';
import { api, errorCode, orderNumber, photos, productName, telegram, thumbnails, type Category, type Order, type Product, type Session } from './model';
import { Button, errorText, LoadState, Notice, Price, useResource } from './ui';

type Locale = { lang: Language; labels: Labels };

function ProductPhoto({ product, lazy, thumbnail = false }: { product: Product; lazy?: boolean; thumbnail?: boolean }) {
  if (product.cover || !product.image) return <BrandImage asset={product.cover || product.logo}
    name={product.nameRu} className={thumbnail ? 'thumb' : 'product-photo'} />;
  const size = thumbnail ? 144 : 440;
  return <img alt="" src={(thumbnail ? thumbnails : photos)[product.image]} width={size} height={size}
    className={thumbnail ? 'thumb' : 'product-photo'} fetchPriority={lazy ? 'auto' : 'high'}
    loading={lazy ? 'lazy' : 'eager'} decoding="async" />;
}

export function Catalog({ products, labels, lang, query, setQuery, filter, setFilter }: Locale & {
  products: Product[]; query: string; setQuery: (value: string) => void; filter: Category | 'all'; setFilter: (value: Category | 'all') => void;
}) {
  const sections = new Map(products.map(p => [String(p.sectionId), lang === 'ru' ? p.sectionRu : p.sectionTj]));
  const active = Array.from(sections.keys());
  const selected = filter !== 'all' && active.includes(filter) ? filter : 'all';
  const groups = selected === 'all' ? active : [selected];
  const search = query.trim().normalize('NFC').toLowerCase();
  let cardIndex = 0;
  return <>
    <h1>{labels.shop}</h1>
    <div className="search">
      <Icon name="search" />
      <input type="search" aria-label={labels.search} placeholder={labels.search} value={query}
        onChange={(event) => setQuery(event.target.value)} />
      {query && <Button variant="compact" icon="cross" aria-label={labels.clearSearch} onClick={() => setQuery('')} />}
    </div>
    {active.length > 0 && <div className="categories" aria-label={labels.category} role="group">
      {(['all', ...active] as const).map((category) => <Button key={category} aria-pressed={category === selected}
        onClick={() => setFilter(category)}>{category === 'all' ? labels.all : sections.get(category)}</Button>)}
    </div>}
    {selected==='all'&&!query.trim()&&<ServiceLinks lang={lang}/>}
    {groups.map((category) => {
      const group = products.filter((item) => String(item.sectionId) === category &&
        [item.nameRu, item.nameTj, item.brandRu, item.brandTj, item.sectionRu, item.sectionTj].some((name) => name.normalize('NFC').toLowerCase().includes(search)));
      if (!group.length) return null;
      return <section className="catalog-group" key={category}>
        <h2>{sections.get(category)}</h2>
        {Array.from(new Map(group.map(p => [p.brandId,p])).values()).map(brand => <div key={brand.brandId}>
          <div className="brand-row"><BrandImage asset={brand.logo} name={brand.brandRu} />
            <div><strong>{lang === 'ru' ? brand.brandRu : brand.brandTj}</strong>
            <small>{lang === 'ru' ? brand.brandDescriptionRu : brand.brandDescriptionTj}</small></div>
          </div>
          <div className="tickets">
          {group.filter(p => p.brandId === brand.brandId).map((product) => <a href={`#product/${product.id}`} className="ticket" key={product.id}>
            <ProductPhoto product={product} lazy={cardIndex++ > 0} thumbnail />
            <div className="ticket-copy">
              <div className="ticket-meta"><span className="demo-label">{labels.demo}</span><span className={product.stock ? 'in-stock' : 'muted'}>{product.stock ? labels.available : labels.unavailable}</span></div>
              <strong className="ticket-title">{productName(product, lang)}</strong>
              <span className="ticket-delivery">{labels.deliveryShort}</span>
            </div>
            <div className="ticket-price"><Price xtr={product.starsAmount} amount={product.amount} labels={labels} /></div>
          </a>)}
          </div>
        </div>)}
      </section>;
    })}
    {!cardIndex && (products.length
      ? <Notice title={labels.nothing}>{labels.trySearch}</Notice>
      : <Notice title={labels.emptyCatalog}>{labels.emptyCatalogText}</Notice>)}
  </>;
}

export function ProductScreen({ product, lang, labels }: Locale & { product?: Product }) {
  return <>
    {!product ? <Notice title={labels.sold}>{labels.soldText}</Notice> : <article className="product-layout">
      <ProductPhoto product={product} />
      <div className="product-info">
        <div className="product-category">{lang === 'ru' ? product.brandRu : product.brandTj} <span className="demo-label">{labels.demo}</span></div>
        <div className="product-title"><h1>{productName(product, lang)}</h1><Price xtr={product.starsAmount} amount={product.amount} labels={labels} /></div>
        <p className="description">{lang === 'ru' ? product.descriptionRu : product.descriptionTj}</p>
        <dl className="specs">
          {product.region && <div><dt>{labels.region}</dt><dd>{product.region}</dd></div>}
          {product.denomination && <div><dt>{labels.denomination}</dt><dd>{product.denomination}</dd></div>}
          {product.delivery && <div><dt>{labels.method} · {labels.demo}</dt><dd>{labels[product.delivery]}</dd></div>}
          <div><dt>{labels.availability}</dt><dd className={product.stock ? 'in-stock' : ''}>{product.stock ? labels.available : labels.unavailable}</dd></div>
          <div><dt>{labels.method}</dt><dd>{labels.noDelivery}</dd></div>
          <div><dt>{labels.term}</dt><dd>{product.term || labels.noTerm}</dd></div>
        </dl>
      </div>
      {product.stock
        ? <div className="product-action"><Button variant="primary" wide icon="next" href={`#checkout/${product.id}`}>{labels.order}</Button></div>
        : <Notice title={labels.sold}>{labels.soldText}</Notice>}
    </article>}
  </>;
}

type PendingOrder = { product: Product; requestKey: string };

export function Checkout({ id, product, labels, lang, done, refresh }: Locale & {
  id: number; product?: Product; done: (order: Order) => void; refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const key = `dukoncha-pending-order-${id}`;
  const [pending, setPending] = useState<PendingOrder | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  });
  const quote = pending?.product ?? product;
  function clearPending() {
    sessionStorage.removeItem(key);
    setPending(null);
  }
  async function submit() {
    if (!quote || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const intent = pending ?? { product: quote, requestKey: crypto.randomUUID() };
      sessionStorage.setItem(key, JSON.stringify(intent));
      setPending(intent);
      const order = await api<Order>('/orders', 'POST', { productId: id, amount: quote.amount, requestKey: intent.requestKey });
      clearPending();
      done(order);
    } catch (failure) {
      const code = errorCode(failure);
      if (['price', 'unavailable', 'duplicate', 'invalid'].includes(code)) clearPending();
      setError(code);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return <>
    <h1>{labels.check}</h1>
    {!quote || (!quote.stock && !pending) ? <Notice title={labels.sold}>{labels.soldText}</Notice> : <>
      <div className="review-item">
        <ProductPhoto product={quote} thumbnail />
        <div><span className="demo-label">{labels.demo}</span><h2>{productName(quote, lang)}</h2></div>
      </div>
      <dl className="specs">
        {quote.region && <div><dt>{labels.region}</dt><dd>{quote.region}</dd></div>}
        {quote.denomination && <div><dt>{labels.denomination}</dt><dd>{quote.denomination}</dd></div>}
        <div><dt>{labels.total}</dt><dd><Price settlement xtr={quote.starsAmount} amount={quote.amount} labels={labels} /></dd></div>
        <div><dt>{labels.method}</dt><dd>{labels.noDelivery}</dd></div>
      </dl>
      <p className="muted">{labels.testNotice}</p>
      {error && <Notice error title={errorText(error, labels)}
        action={error === 'price' || error === 'unavailable' ? <Button onClick={refresh}>{labels.refresh}</Button> : undefined} />}
      <Button variant="primary" wide icon="next" loading={busy} disabled={error === 'price' || error === 'unavailable'} onClick={submit}>
        {labels.submit}
      </Button>
    </>}
  </>;
}

export function OrderSummary({ order, labels, lang, compact = false }: Locale & { order: Order; compact?: boolean }) {
  return <>
    <div className="order-main">
      <span className="order-number">{labels.orderNo} {orderNumber(order.id)}</span>
      <span className={`order-status status-${order.status}`}>{order.serviceKind&&order.status==='closed'?serviceText[lang].done:labels[order.status]}</span>
    </div>
    <div className="order-main"><strong>{productName(order, lang)}</strong>{order.amount===null?<span className="muted quote-pending">{serviceText[lang].pending}</span>:<Price settlement xtr={order.starsAmount} amount={order.amount} labels={labels} />}</div>
    {!compact && <time className="muted" dateTime={order.createdAt}>
      {new Intl.DateTimeFormat(lang === 'ru' ? 'ru-RU' : 'tg-TJ', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(order.createdAt))}
    </time>}
  </>;
}

export function Orders({ labels, lang }: Locale) {
  const state = useResource<Order[]>('/orders');
  return <>
    <h1>{labels.orders}</h1>
    {!state.data ? <LoadState labels={labels} error={state.error} retry={state.refresh} /> : state.data.length
      ? <div className="order-list">{state.data.map((order) => <a className="order-slip" href={`#order/${order.id}`} key={order.id}>
        <OrderSummary order={order} labels={labels} lang={lang} />
      </a>)}</div>
      : <Notice title={labels.noOrders} action={<Button href="#shop">{labels.openShop}</Button>}>{labels.noOrdersText}</Notice>}
  </>;
}

export function OrderDetail({ id, labels, lang, session }: Locale & { id: number; session: Session }) {
  const state = useResource<Order>(`/orders/${id}`);
  useEffect(()=>{const timer=setInterval(()=>{if(!document.hidden)state.refresh(true);},15000);return()=>clearInterval(timer);},[id]);
  return <>
    <h1>{labels.orderNo} {orderNumber(id)}</h1>
    {state.data
      ? <><div className="order-slip"><OrderSummary order={state.data} labels={labels} lang={lang} /></div>
      {state.data.serviceKind?<ServiceQuote order={state.data} lang={lang} web={session.channel==='web'&&state.data.channel==='web'} refresh={state.refresh}/>:<><p className="muted">{labels.testNotice}</p><PaymentStatus stars={session.starsEnabled} id={id} lang={lang} web={session.channel==='web'&&state.data.channel==='web'}/></>}
      {state.data.status==='closed'&&<ReviewForm order={state.data} lang={lang}/>}
      {session.supportUsername ? <Button href={'https://t.me/'+session.supportUsername+'?text='+encodeURIComponent(labels.orderNo+' '+orderNumber(id))} target="_blank" rel="noreferrer">{labels.support}</Button>:<p>{labels.contactUnavailable}</p>}</>
      : <LoadState labels={labels} error={state.error} retry={state.refresh} />}
  </>;
}

export function Help({ labels, session }: { labels: Labels; session: Session }) {
  const link = session.supportUsername && `https://t.me/${session.supportUsername}`;
  return <>
    <h1>{labels.help}</h1>
    <section className="panel help">
      <h2>{labels.support}</h2>
      {link ? <Button icon="headset" href={link} target="_blank" rel="noreferrer"
        onClick={telegram?.openTelegramLink ? (event) => { event.preventDefault(); telegram?.openTelegramLink?.(link); } : undefined}>
        @{session.supportUsername}
      </Button> : <p>{labels.contactUnavailable}</p>}
    </section>
    <section className="panel help">
      <h2>{labels.helpOrder}</h2><p>{labels.helpText}</p><p>{labels.helpPrivacy}</p>
    </section>
  </>;
}
