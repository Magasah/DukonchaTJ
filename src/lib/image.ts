import { ApiError } from './api';

/**
 * Готовим чек на телефоне: любой формат, который умеет открыть сам телефон (JPEG, PNG, WebP, HEIC на iPhone), → JPEG ≤2000 px.
 * Так чек быстро грузится на мобильном интернете, а сервер получает понятный ему формат. PDF не картинка — просим скриншот.
 */
// accept="image/*" без .heic специально: так iPhone сам отдаёт JPEG вместо HEIC.
export async function prepareImage(file: File): Promise<Blob> {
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
