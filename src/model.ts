import sedan from './assets/products/sedan.webp';
import coupe from './assets/products/coupe.webp';
import music from './assets/products/music.webp';
import video from './assets/products/video.webp';
import coins from './assets/products/coins.webp';
import pack from './assets/products/pack.webp';
import sedanThumb from './assets/thumbnails/sedan.webp?no-inline';
import coupeThumb from './assets/thumbnails/coupe.webp?no-inline';
import musicThumb from './assets/thumbnails/music.webp?no-inline';
import videoThumb from './assets/thumbnails/video.webp?no-inline';
import coinsThumb from './assets/thumbnails/coins.webp?no-inline';
import packThumb from './assets/thumbnails/pack.webp?no-inline';
import type { Language } from './i18n';

export const photos = { sedan, coupe, music, video, coins, pack };
export const thumbnails = { sedan: sedanThumb, coupe: coupeThumb, music: musicThumb, video: videoThumb, coins: coinsThumb, pack: packThumb };
export type Section = Named & { id: number; position: number; slug: string; visible: number; revision: number };
export type Brand = Section & { sectionId: number; logo: string; descriptionRu: string; descriptionTj: string };
export const statuses = ['new', 'processing', 'closed', 'cancelled'] as const;
export type Category = string;
export type Status = typeof statuses[number];
type Named = { starsAmount?:number; nameRu: string; nameTj: string };
export type Product = Named & {
  id: number; category: Category; amount: number; stock: number;
  sectionId: number; brandId: number; sectionRu: string; sectionTj: string; brandRu: string; brandTj: string;
  descriptionRu: string; descriptionTj: string; brandDescriptionRu: string; brandDescriptionTj: string;
  cover: string; logo: string; archived: number; kind: string; denomination: string; region: string;
  delivery: '' | 'activation' | 'gift'; term: string; confirmed: number;
  image: keyof typeof photos; published: number; demo: number; revision: number;
};
export type Order = Named & { serviceCurrency?:string; serviceKind?:string; recipient?:string; units?:number; quoteState?:string; quoteRevision?:number; channel?:'web'|'telegram'; id: number; productId: number; amount: number | null; status: Status; createdAt: string };
export type Session = { starsEnabled?:boolean; channel?: 'web' | 'telegram'; username?: string; demo: boolean; owner: boolean; demoOwnerEnabled: boolean; supportUsername: string; name?: string; avatar?: string; notifications: boolean };

export const productName = (item: Named, lang: Language) => lang === 'ru' ? item.nameRu : item.nameTj;
const wholeMoney = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const fractionalMoney = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (amount: number) => (amount % 100 ? fractionalMoney : wholeMoney).format(amount / 100);
export const orderNumber = (id: number) => '№ ' + String(id).padStart(4, '0');

type Insets = { top: number; right: number; bottom: number; left: number };
type TelegramApp = {
  initData: string; colorScheme: 'light' | 'dark';
  safeAreaInset?: Insets; contentSafeAreaInset?: Insets;
  openInvoice?(url:string, callback:(status:string)=>void):void; openLink?(url:string):void; ready?(): void; expand?(): void; openTelegramLink?(url: string): void;
  isVersionAtLeast?(version: string): boolean;
  setHeaderColor?(color: string): void; setBackgroundColor?(color: string): void;
  BackButton?: { show(): void; hide(): void; onClick(fn: () => void): void; offClick(fn: () => void): void };
  onEvent?(name: string, fn: () => void): void; offEvent?(name: string, fn: () => void): void;
};
export const telegram = (window as Window & { Telegram?: { WebApp: TelegramApp } }).Telegram?.WebApp;

export class ApiError extends Error {
  constructor(readonly code: string) { super(code); }
}

export async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const headers: Record<string, string> = {};
  if(location.pathname==='/web') headers['X-Dukoncha-Channel']='web';
  if (telegram?.initData) headers['X-Telegram-Init-Data'] = telegram.initData;
  if (body) headers['Content-Type'] = body instanceof File ? body.type : 'application/json';
  let response;
  try {
    response = await fetch('/api' + path, { method, headers, body: body instanceof File ? body : body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError('network');
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new ApiError(data?.error ?? 'server');
  }
  return response.json();
}

export const errorCode = (error: unknown) => error instanceof ApiError ? error.code : 'server';
