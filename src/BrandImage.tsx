export function BrandImage({ asset, name, className = 'brand-image' }: { asset?: string; name: string; className?: string }) {
  if (asset) return <img className={className} width="48" height="48" src={'/media/' + asset} loading="lazy" alt="" />;
  return <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
    <rect width="48" height="48" rx="12" fill="var(--wash)" />
    <text x="24" y="31" textAnchor="middle" fill="var(--blue)" fontSize="20" fontWeight="650">{name.slice(0,2).toUpperCase()}</text>
  </svg>;
}
