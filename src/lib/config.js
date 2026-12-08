export const APP_NAME = 'FrankMarket'

// Optional: FrankMarket's own WhatsApp number (digits only, international format) used on the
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

// Only these two can be chosen at checkout.
export const PAYMENT_METHODS = {
  bank_transfer: 'Bank transfer (pay into the seller’s account)',
  card: 'Card (secure payment by Paystack)',
}

export const paymentMethodLabel = (m) => (m === 'pay_on_delivery' ? 'Pay on delivery (old order)' : PAYMENT_METHODS[m] || m)
