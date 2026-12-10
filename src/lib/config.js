export const APP_NAME = 'BlitzMarket'

// Optional: BlitzMarket's own WhatsApp number (digits only, international format) used on the
// seller "Plan" page so sellers can send payment confirmation. Set VITE_PLATFORM_WHATSAPP in .env.
export const PLATFORM_WHATSAPP = (import.meta.env.VITE_PLATFORM_WHATSAPP || '').replace(/\D/g, '')

// Used only on the homepage while the database is not connected. Once connected, categories
// are read from the `categories` table.
export const HOME_CATEGORIES = [
  { slug: 'fashion', name: 'Fashion', icon: '👗' },
  { slug: 'phones-gadgets', name: 'Phones & Gadgets', icon: '📱' },
  { slug: 'food-groceries', name: 'Food & Groceries', icon: '🛒' },
  { slug: 'beauty-health', name: 'Beauty & Health', icon: '💄' },
  { slug: 'home-living', name: 'Home & Living', icon: '🏠' },
  { slug: 'services', name: 'Services', icon: '🛠️' },
]

export const CATEGORY_ICONS = Object.fromEntries(HOME_CATEGORIES.map((c) => [c.slug, c.icon]))

export const ORDER_STATUS = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  processing: 'Processing',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
}

export const PAYMENT_STATUS = { unpaid: 'Unpaid', paid: 'Paid', failed: 'Failed', refunded: 'Refunded' }

// Both are real Paystack payments, confirmed by the server. One payment covers products and delivery.
export const PAYMENT_METHODS = {
  card: 'Card (secure payment by Paystack)',
  transfer: 'Bank transfer (you get an account number from Paystack)',
}

export const paymentMethodLabel = (m, channel) => {
  if (m === 'pay_on_delivery') return 'Pay on delivery (old order)'
  if (m === 'bank_transfer') return 'Bank transfer to seller (old order)'
  if (m === 'card') return channel === 'transfer' ? 'Bank transfer (Paystack)' : 'Card (Paystack)'
  return m
}
