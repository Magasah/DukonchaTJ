/** Безопасность админки: вход по коду 2FA, включение 2FA, журнал действий. Тексты админки — только на русском (как и вся админка). */
import { useState, type ReactNode } from 'react';
import { api, setAdminProof } from '../lib/api';
import { date } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { haptic } from '../lib/telegram';
import { Button, Card, CopyButton, Empty, ErrorState, Group, Icon, Notice, Row, Screen, Skeleton, Status, Tile, errorText, useApp } from '../ui';

type TwoFa = { enabled: boolean; required: boolean; verified: boolean };

/** Пускает в админку только после кода из приложения-аутентификатора (если 2FA включена или обязательна). */
export function TwoFactorGate({ children }: { children: ReactNode }) {
  const state = useQuery<TwoFa>('/admin/2fa');
  if (state.error && !state.data) return <Screen title="Админка" back="profile" tabs={false}><ErrorState error={state.error} retry={state.reload} /></Screen>;
  if (!state.data) return <Screen title="Админка" back="profile" tabs={false}><Skeleton height={200} /></Screen>;
  const s = state.data;
  if (s.verified || (!s.enabled && !s.required)) return <>{children}</>;
  return <Screen title="Вход в админку" back="profile" tabs={false}>
    {s.enabled ? <CodeForm path="/admin/2fa/verify" done={state.reload} /> : <Setup done={state.reload} />}
  </Screen>;
}

function CodeForm({ path, done, title = 'Код из приложения', button = 'Войти' }: { path: string; done(): void; title?: string; button?: string }) {
  const { t, toast } = useApp();
  const [code, setCode] = useState('');
  async function submit() {
    try {
      const r = await api<{ proof?: string }>(path, { body: { code } });
      if (r.proof) setAdminProof(r.proof);
      haptic.ok(); done();
    } catch (error) { haptic.error(); setCode(''); toast(errorText(t, error), 'error'); }
  }
  return <Card>
    <div className="card-row" style={{ justifyContent: 'flex-start' }}>
      <Tile icon="shield" tone="green" size="lg" />
      <div><div className="t-headline">{title}</div><div className="t-foot">Google Authenticator, Authy или 1Password — 6 цифр, обновляются каждые 30 секунд.</div></div>
    </div>
    <label className="field"><span className="field-box">
      <input className="otp-input" value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus placeholder="••••••"
        onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(v); }} onKeyDown={(e) => { if (e.key === 'Enter' && code.length === 6) void submit(); }} />
    </span></label>
    <Button disabled={code.length !== 6} onClick={submit}>{button}</Button>
  </Card>;
}

function Setup({ done }: { done(): void }) {
  const { t, toast } = useApp();
  const [data, setData] = useState<{ secret: string; uri: string } | null>(null);
  async function start() { try { setData(await api('/admin/2fa/setup', { body: {} })); } catch (error) { toast(errorText(t, error), 'error'); } }
  if (!data) return <>
    <Notice icon="shield">Для админки нужна двухфакторная защита. Даже если кто-то получит доступ к вашему Telegram, без кода с вашего телефона он не сможет менять реквизиты, цены и балансы.</Notice>
    <Group header="Как включить" footer="Ключ показывается один раз. Если потеряете телефон — включите 2FA заново через сервер (см. README).">
      <Row icon={<Tile icon="settings" tone="blue" />} title="1. Установите приложение" sub="Google Authenticator, Authy или 1Password" />
      <Row icon={<Tile icon="copy" tone="indigo" />} title="2. Добавьте ключ" sub="«Ввести ключ настройки» → вставьте ключ" />
      <Row icon={<Tile icon="check" tone="green" />} title="3. Введите код" sub="6 цифр из приложения" />
    </Group>
    <Button onClick={start}>Показать ключ</Button>
  </>;
  return <>
    <Card>
      <span className="t-caps">Ключ настройки</span>
      <div className="card-row"><div className="secret-box" style={{ flex: 1 }}>{data.secret}</div><CopyButton text={data.secret.replace(/\s/g, '')} /></div>
      <span className="t-foot">Тип: по времени · Аккаунт: Dukoncha. Никому не пересылайте этот ключ и не делайте скриншот.</span>
      <Button variant="secondary" href={data.uri} icon={<Icon name="external" />}>Открыть в приложении</Button>
    </Card>
    <CodeForm path="/admin/2fa/enable" done={done} title="Код для проверки" button="Включить 2FA" />
  </>;
}

/* ---------- раздел «Безопасность» ---------- */
type LogRow = { id: number; admin_id: string; source: string; action: string; target: string; details: Record<string, unknown>; ip: string; status: number | null; created_at: string; first_name: string };

const actionNames: [RegExp, string][] = [
  [/^POST \/admin\/topups\/:id\/review/, 'Решение по чеку'], [/^POST \/admin\/orders\/:id\/status/, 'Статус заказа'],
  [/^POST \/admin\/users\/:id\/adjust/, 'Изменение баланса'], [/^POST \/admin\/users\/:id\/block/, 'Блокировка'],
  [/sessions\/reset/, 'Сброс сессий'], [/^PUT \/admin\/methods/, 'Реквизиты'], [/pricing|rate/, 'Цены и курс'],
  [/products|categories|archive/, 'Каталог'], [/banners|media/, 'Баннеры'], [/support/, 'Поддержка'], [/^PUT \/admin\/app/, 'Оформление и режимы'],
  [/^2fa\.fail/, 'Неверный код 2FA'], [/^2fa\./, '2FA'],
];
const actionName = (a: string) => actionNames.find(([re]) => re.test(a))?.[1] ?? a;

export function SecurityAdmin() {
  const { lang } = useApp();
  const state = useQuery<TwoFa>('/admin/2fa');
  const log = useQuery<LogRow[]>('/admin/log');
  return <>
    <Group header="Защита">
      <Row icon={<Tile icon="shield" tone={state.data?.enabled ? 'green' : 'orange'} />} title="Двухфакторная защита"
        sub={state.data?.enabled ? 'Включена · вход по коду на 12 часов' : 'Выключена'} trailing={<Status label={state.data?.enabled ? 'Вкл' : 'Выкл'} tone={state.data?.enabled ? 'success' : 'warning'} />} />
      <Row icon={<Tile icon="logout" tone="red" />} title="Выйти из админки на этом устройстве" sub="Снова понадобится код" onClick={() => { setAdminProof(null); location.hash = '#/profile'; }} />
    </Group>
    <Group header="Журнал действий" footer="Записи нельзя изменить или удалить — даже из базы. Неверные коды 2FA тоже здесь.">
      {log.error && !log.data ? <Row title="Не загрузилось" sub="Потяните, чтобы обновить" />
        : !log.data ? <Row title="Загрузка…" />
        : log.data.length ? log.data.map((l) => <Row key={l.id}
            icon={<Tile icon={l.source === 'bot' ? 'chat' : l.action.startsWith('2fa.fail') ? 'alert' : 'receipt'} tone={l.status && l.status >= 400 ? 'red' : 'gray'} />}
            title={<>{actionName(l.action)}{l.target ? ` · ${l.target.slice(0, 8)}` : ''}</>}
            sub={<>{date(l.created_at, lang)} · {l.first_name || l.admin_id}{l.ip ? ` · ${l.ip}` : ''}{l.status && l.status >= 400 ? ` · ошибка ${l.status}` : ''}</>} />)
        : <Empty icon="receipt" title="Пока пусто" />}
    </Group>
  </>;
}
