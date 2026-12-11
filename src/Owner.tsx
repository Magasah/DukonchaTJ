import {PricingSettings} from './PricingSettings';
import {ServicePricing,serviceText} from './Services';
import {FilePicker} from './FilePicker';
import {Disclosure} from './Panels';
import { useState, type FormEvent } from 'react';
import type { Labels, Language } from './i18n';
import { BrandImage } from './BrandImage';
import { api, type Brand, type Section, errorCode, photos, productName, statuses, type Order, type Product, type Session } from './model';
import { OrderSummary } from './Shop';
import { Button, errorText, LoadState, Notice, useResource } from './ui';

type Locale = { lang: Language; labels: Labels };
type Dashboard = { products: Product[]; orders: Order[]; brands: Brand[]; sections: Section[] };

function useMutation(onSuccess: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(path: string, method: string, body: object) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api(path, method, body);
      onSuccess();
    } catch (failure) {
      setError(errorCode(failure));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function ErrorMessage({ error, labels }: { error: string; labels: Labels }) {
  return error ? <p role="alert" className="form-error">{errorText(error, labels)}</p> : null;
}

type Table = 'products' | 'brands' | 'sections';

function Editor({ labels: t, lang, table, data, entry, saved, refresh }: Locale & {
  table: Table; data: Dashboard; entry?: Product | Brand | Section; saved: () => void; refresh: () => void;
}) {
  const item = entry && 'brandId' in entry ? entry : undefined;
  const brand = entry && 'sectionId' in entry && 'slug' in entry ? entry : undefined;
  const section = entry && 'slug' in entry ? entry : undefined;
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [open,setOpen] = useState(false);
  const [confirmed,setConfirmed] = useState(!!item?.confirmed);
  const isProduct = table === 'products';
  const artwork = item?.cover || brand?.logo || '';
  const add = { products:t.add, sections:t.addSection, brands:t.addBrand };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const file = form.get('upload');
      let asset = artwork;
      if (file instanceof File && file.size) {
        if (file.size > 3145728 || !['image/webp','image/jpeg','image/png'].includes(file.type)) {
          setError('upload');
          return;
        }
        asset = (await api<{id:string}>('/owner/media','POST',file)).id;
      }
      const names = {nameRu: form.get('nameRu'),nameTj:form.get('nameTj'),revision:entry?.revision};
      const descriptions = {descriptionRu:form.get('descriptionRu'),descriptionTj:form.get('descriptionTj')};
      const body = isProduct ? {
        ...names,...descriptions,brandId:Number(form.get('brandId')),image:form.get('image'),cover:asset,
        amount:form.get('amount') ? Math.round(Number(form.get('amount'))*100) : null,stock:Number(form.get('stock')),
        demo:item ? !!item.demo : form.has('demo'),published:form.has('published'),archived:form.has('archived'),
        region:form.get('region'),denomination:form.get('denomination'),kind:form.get('kind'),
        term:form.get('term'),confirmed,delivery:confirmed ? form.get('delivery') : '',
      } : {
        ...names,slug:form.get('slug'),position:Number(form.get('position')),visible:form.has('visible'),
        ...(table === 'brands' ? {...descriptions,sectionId:Number(form.get('sectionId')),logo:asset} : {}),
      };
      await api('/owner/'+table+(entry ? '/'+entry.id : ''),entry ? 'PATCH' : 'POST',body);
      saved();
    } catch (failure) { setError(errorCode(failure)); } finally { setBusy(false); }
  }
  return <Disclosure labels={t} className="panel owner-panel" onOpenChange={setOpen} title={entry ? <><strong>{productName(entry,lang)}</strong>
      <span>{item?.archived ? t.archive : item?.published || section?.visible ? t.published : t.draft}</span></> : add[table]}>
    {open && <form onSubmit={submit}>
      <label>{t.nameRu}<input name="nameRu" defaultValue={entry?.nameRu} maxLength={90} required /></label>
      <label>{t.nameTj}<input name="nameTj" defaultValue={entry?.nameTj} maxLength={90} required /></label>
      {table !== 'sections' && <>
        <label>{t.descRu}<textarea name="descriptionRu" defaultValue={(brand || item)?.descriptionRu} maxLength={600} /></label>
        <label>{t.descTj}<textarea name="descriptionTj" defaultValue={(brand || item)?.descriptionTj} maxLength={600} /></label>
        {entry && <BrandImage asset={artwork} name={entry.nameRu} />}
        <FilePicker lang={lang} label={isProduct?t.cover:t.logo} name="upload" disabled={busy}/>
      </>}
      {table === 'brands' && <label>{t.section}<select name="sectionId" defaultValue={brand?.sectionId}>
        {data.sections.map(s => <option key={s.id} value={s.id}>{productName(s,lang)}</option>)}</select></label>}
      {isProduct ? <>
        <label>{t.brand}<select name="brandId" defaultValue={item?.brandId}>
          {data.brands.map(b => <option key={b.id} value={b.id}>{productName(b,lang)}</option>)}</select></label>
        <div className="field-pair">
          <label>{t.kind}<select name="kind" defaultValue={item?.kind || 'other'}>
            {Array.from(new Set(['other','card',...data.products.map(p => p.kind)])).map(key =>
              <option key={key} value={key}>{key === 'other' || key === 'card' ? t[key] : key}</option>)}</select></label>
          <label>{t.image}<select name="image" defaultValue={item?.image ?? ''}>
            <option value="">{t.logo}</option>
            {(Object.keys(photos) as (keyof typeof photos)[]).map(key => <option key={key} value={key}>{t[key]}</option>)}</select></label>
          <label>{t.amount}<input type="number" name="amount" step=".01" min=".01" max="1000000" defaultValue={item?.amount ? item.amount/100 : ''} /></label>
          <label>{t.stock}<input type="number" name="stock" min="0" max="100000" required defaultValue={item?.stock ?? 0} /></label>
          <label>{t.region}<input name="region" maxLength={90} defaultValue={item?.region} /></label>
          <label>{t.denomination}<input name="denomination" maxLength={90} defaultValue={item?.denomination} /></label>
        </div>
        <label>{t.term}<input name="term" maxLength={90} defaultValue={item?.term} /></label>
        <label className="checkbox"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{t.verified}</label>
        <label>{t.method}<select name="delivery" disabled={!confirmed} defaultValue={item?.delivery}>
          <option value="">{t.unspecified}</option><option value="gift">{t.gift}</option><option value="activation">{t.activation}</option>
        </select></label>
        {!item && <label className="checkbox"><input type="checkbox" name="demo" defaultChecked />{t.demoProduct}</label>}
        {item && (item.demo ? <label className="checkbox"><input type="checkbox" name="published" defaultChecked={!!item.published} />{t.published}</label>
          : <p className="muted">{t.draftOnly}</p>)}
        {item && <label className="checkbox"><input type="checkbox" name="archived" defaultChecked={!!item.archived} />{t.archive}</label>}
      </> : <>
        <label>Slug<input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={60} defaultValue={section?.slug} /></label>
        <label>{t.position}<input name="position" type="number" min="0" max="100000" defaultValue={section?.position ?? 0} required /></label>
        <label className="checkbox"><input name="visible" type="checkbox" defaultChecked={!!section?.visible} />{t.visible}</label>
      </>}
      <ErrorMessage error={error} labels={t} />
      {error === 'stale' ? <Button onClick={refresh}>{t.refresh}</Button> :
        <Button variant="primary" type="submit" loading={busy}>{t.save}</Button>}
    </form>}
  </Disclosure>;
}

function EditOrder({ order, lang, labels, saved, demo }: Locale & { order: Order; saved: () => void; demo: boolean }) {
  const locked = (!demo && order.status === 'closed') || order.status === 'cancelled';
  const mutation = useMutation(saved);
  return <div className="order-slip">
    <OrderSummary order={order} labels={labels} lang={lang} compact />
    {order.serviceKind&&<ServicePricing order={order} lang={lang} saved={saved}/>}
    <form className="status-form" onSubmit={(event) => {
      event.preventDefault();
      const status = new FormData(event.currentTarget).get('status');
      void mutation.run(`/owner/orders/${order.id}`, 'PATCH', { status });
    }}>
      <label>{labels.status}<select name="status" defaultValue={order.status} disabled={locked}>
        {statuses.slice(statuses.indexOf(order.status)).map((status) => <option key={status} value={status}>{order.serviceKind&&status==='closed'?serviceText[lang].done:labels[status]}</option>)}
      </select></label>
      <Button type="submit" loading={mutation.busy} disabled={locked}>{labels.save}</Button>
    </form>
    <ErrorMessage error={mutation.error} labels={labels} />
  </div>;
}

function OwnerDashboard({ lang, labels, session, refreshCatalog, refreshSession }: Locale & {
  session: Session; refreshCatalog: () => void; refreshSession: () => void;
}) {
  const [table,setTable] = useState<Table>('products');
  const state = useResource<Dashboard>('/owner');
  const [notice, setNotice] = useState(false);
  const logout = useMutation(refreshSession);
  function saved() {
    setNotice(true);
    state.refresh();
    refreshCatalog();
  }
  return <>
    {session.owner && <Button href="#review">{lang==='ru'?'Проверка пополнений':'Санҷиши пуркунӣ'}</Button>}
    {session.demo && <Button loading={logout.busy}
      onClick={() => logout.run('/demo-owner', 'POST', { signOut: true })}>{labels.signOut}</Button>}
    <ErrorMessage error={logout.error} labels={labels} />
    {notice && <p className="in-stock" role="status">{labels.saved}</p>}
    {state.data ? <>
      <PricingSettings lang={lang}/>
      <section className="owner-section">
        <div className="categories">
          {(['sections','brands','products'] as const).map(key => <Button key={key} aria-pressed={table===key}
            onClick={() => setTable(key)}>{key==='products' ? labels.items : labels[key]}</Button>)}
        </div>
        <Editor key={table} table={table} data={state.data} lang={lang} labels={labels} saved={saved} refresh={state.refresh} />
        {state.data[table].map(entry => <Editor key={table+entry.id} table={table} data={state.data!} entry={entry} lang={lang}
          labels={labels} saved={saved} refresh={state.refresh} />)}
      </section>
      <section className="owner-section">
        <h2>{labels.orders}</h2>
        {state.data.orders.length ? state.data.orders.map((order) => <EditOrder demo={session.demo} order={order} labels={labels} lang={lang}
          saved={saved} key={order.id} />) : <p className="muted">{labels.emptyOwnerOrders}</p>}
      </section>
    </> : <LoadState labels={labels} error={state.error} retry={state.refresh} />}
  </>;
}

export function Owner({ lang, labels, session, refreshSession, refreshCatalog }: Locale & {
  session: Session; refreshSession: () => void; refreshCatalog: () => void;
}) {
  const login = useMutation(refreshSession);
  return <>
    <h1>{labels.owner}</h1>{session.owner && <Button href="#review">{lang==='ru'?'Проверка пополнений':'Санҷиши пуркунӣ'}</Button>}
    {session.owner
      ? <OwnerDashboard session={session} lang={lang} labels={labels} refreshSession={refreshSession} refreshCatalog={refreshCatalog} />
      : session.demoOwnerEnabled ? <form className="panel owner-login" onSubmit={(event) => {
        event.preventDefault();
        void login.run('/demo-owner', 'POST', { key: new FormData(event.currentTarget).get('key') });
      }}>
        <h2>{labels.demoOwner}</h2>
        <label>{labels.key}<input type="password" name="key" autoComplete="current-password" required /></label>
        <ErrorMessage error={login.error} labels={labels} />
        <Button type="submit" variant="primary" loading={login.busy}>{labels.signIn}</Button>
      </form> : <Notice error title={labels.forbidden} />}
  </>;
}
