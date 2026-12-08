// Small inline SVG icon set (no external requests, inherits text colour).
const P = {
  bag: 'M6 7h12l1 13H5L6 7zm3 0a3 3 0 016 0',
  cart: 'M3 4h2l2.4 11h10.2L20 8H6.2M10 20h.01M17 20h.01',
  card: 'M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7zm0 3h18M7 15h3',
  bank: 'M3 10l9-6 9 6M5 10v8m4-8v8m6-8v8m4-8v8M3 20h18',
  shield: 'M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6l8-3zm-3.5 9l2.5 2.5L15.5 10',
  store: 'M4 9l1.5-5h13L20 9M4 9v11h16V9M4 9a2.7 2.7 0 005.3 0 2.7 2.7 0 005.4 0A2.7 2.7 0 0020 9M10 20v-5h4v5',
  truck: 'M3 6h11v10H3zM14 9h4l3 3v4h-7M7 19.5h.01M17 19.5h.01',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zm9 16l-4-4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6L6 18',
  tag: 'M3 12V4h8l10 10-8 8L3 12zm5-5h.01',
  shirt: 'M8 3l-5 3 2 4 3-1v11h8V9l3 1 2-4-5-3a4 4 0 01-8 0z',
  phone: 'M8 2h8a1 1 0 011 1v18a1 1 0 01-1 1H8a1 1 0 01-1-1V3a1 1 0 011-1zm3 17h2',
  basket: 'M3 9h18l-2 11H5L3 9zm5-5l-3 5m11-5l3 5m-11 3v5m4-5v5',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z',
  home: 'M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6',
  wrench: 'M14.5 6.5a4 4 0 005 5L20 15l-5 5-9-9 3.5-3.5 1 1a4 4 0 005-5L14.5 6.5z',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4V7zm0 0l9 4 9-4M12 11v10',
  chat: 'M4 5h16v11H9l-5 4V5zm4 4h8M8 12h5',
  phoneCall: 'M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z',
  bell: 'M6 16V11a6 6 0 1112 0v5l2 2H4l2-2zm4 4a2 2 0 004 0',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zm-7 9a7 7 0 0114 0',
  pin: 'M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11zm0-8a3 3 0 100-6 3 3 0 000 6z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
}
export const CATEGORY_ICON_NAME = {
  fashion: 'shirt', 'phones-gadgets': 'phone', 'food-groceries': 'basket',
  'beauty-health': 'sparkle', 'home-living': 'home', services: 'wrench',
}
export function Icon({ name, size = 20, className = '' }) {
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={P[name] || P.tag} />
    </svg>
  )
}
