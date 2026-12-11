import house from '../public/svgicons/house.svg?url';
import headset from '../public/svgicons/headset.svg?url';
import search from '../public/svgicons/list-magnifying-glass.svg?url';

import user from '../public/svgicons/user.svg?url';
import share from '../public/svgicons/share.svg?url';
import star from '../public/svgicons/star.svg?url';
import bell from '../public/svgicons/bell.svg?url';

import check from '../public/svgicons/check.svg?url';
const supplied = { house, headset, search, user, share, star, bell, check };
const paths = {
  store: 'M4 10h16l-2-5H6z M4 10v2a2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0v-2 M6 14v6h12v-6 M10 20v-4h4v4',
  package: 'm3.5 7 8.5-4 8.5 4v10l-8.5 4-8.5-4z M3.5 7l8.5 4 8.5-4 M12 11v10 M8 5l8 4v3',
  arrow: 'm14 6-6 6 6 6 M8 12h12',
  next: 'm10 6 6 6-6 6',
  moon: 'M20 15A8 8 0 0 1 9 4a8 8 0 1 0 11 11Z',
  sun: 'M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5 19 19 M5 19l1.5-1.5 M17.5 6.5 19 5 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3 M6 10h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z M12 14v2',
  cross: 'm6 6 12 12 M6 18 18 6',
};

export function Icon({ name }: { name: keyof typeof supplied | keyof typeof paths }) {
  if (name in supplied) {
    const url = supplied[name as keyof typeof supplied];
    return <span aria-hidden="true" className="icon icon-mask" style={{ maskImage: `url("${url}")` }} />;
  }
  return <svg aria-hidden="true" className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name as keyof typeof paths]} />
  </svg>;
}
