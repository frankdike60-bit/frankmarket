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
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  profile: 'M12 21a9 9 0 100-18 9 9 0 000 18zm0-9a3 3 0 100-6 3 3 0 000 6zm-5.5 6.2a6 6 0 0111 0',
  play: 'M8 5.5v13l11-6.5z',
  video: 'M3 7h10a2 2 0 012 2v6a2 2 0 01-2 2H3a2 2 0 01-2-2V9a2 2 0 012-2zm12 4l6-3.5v9L15 13',
  photo: 'M4 5h16a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1zm-1 12l5.5-5.5 4 4 3-3L21 17M9 9.5h.01',
  trash: 'M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13M10 11v6m4-6v6',
  chevron: 'M9 6l6 6-6 6',
  edit: 'M4 20h4L19 9l-4-4L4 16v4zm9-13l4 4',
  lock: 'M6 11h12v9H6zm3 0V8a3 3 0 016 0v3',
  eye: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12zm10 3a3 3 0 100-6 3 3 0 000 6z',
  eyeOff: 'M3 3l18 18M10.6 6a9 9 0 011.4-.1c6.4 0 10 6.1 10 6.1a17 17 0 01-3.1 3.8M6.5 7.5A16 16 0 002 12s3.6 6.5 10 6.5c1.5 0 2.8-.3 4-.9M9.9 9.9a3 3 0 004.2 4.2',
  mail: 'M3 6h18v12H3V6zm0 1l9 7 9-7',
  logout: 'M10 4H5v16h5M15 8l4 4-4 4M9 12h10',
  wallet: 'M4 7h14a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2h11M16 14h.01',
  doc: 'M7 3h7l5 5v13H7V3zm7 0v5h5M10 13h6M10 17h6',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.2l2-1.5-2-3.4-2.3.9a7.5 7.5 0 00-2-1.2L14.600 3h-4l-.4 2.6a7.500 7.500 0 00-2 1.200l-2.300-.9-2 3.400 2 1.500a7.400 7.400 0 000 2.400l-2 1.500 2 3.400 2.300-.9c.6.500 1.300.9 2 1.200l.4 2.600h4l.4-2.600c.7-.3 1.400-.7 2-1.200l2.300.9 2-3.400-2-1.500c.1-.4.100-.8.100-1.200z',
  plus: 'M12 5v14M5 12h14',
  star: 'M12 3l2.700 5.600 6.100.9-4.400 4.300 1 6.100L12 17l-5.400 2.900 1-6.100L3.200 9.500l6.100-.9L12 3z',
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
