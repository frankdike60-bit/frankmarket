import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useAuth } from './AuthContext.jsx'
import { fetchCart, removeCartItem, saveCartQuantity } from '../lib/api/orders.js'

const CartContext = createContext(null)
export const useCart = () => useContext(CartContext)

export function CartProvider({ children }) {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    if (!userId) {
      setItems([])
      return
    }
    setLoading(true)
    try {
      setItems(await fetchCart())
    } catch (e) {
      console.error('Could not load cart', e)
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => { refresh() }, [refresh])

  // Adds to the quantity already in the cart (max 99, and never above known stock).
  const add = useCallback(async (product, quantity = 1) => {
    if (!userId) throw new Error('Please log in to add items to your cart.')
    const existing = items.find((i) => i.product?.id === product.id)
    let next = Math.min(99, (existing?.quantity || 0) + quantity)
    if (product.stock != null) next = Math.min(next, Math.max(product.stock, 0))
    if (next < 1) throw new Error('This product is out of stock.')
    await saveCartQuantity(userId, product.id, next)
    await refresh()
  }, [userId, items, refresh])

  const setQuantity = useCallback(async (item, quantity) => {
    const q = Math.max(1, Math.min(99, quantity))
    await saveCartQuantity(userId, item.product.id, q)
    await refresh()
  }, [userId, refresh])

  const remove = useCallback(async (item) => {
    await removeCartItem(item.id)
    await refresh()
  }, [refresh])

  const value = useMemo(() => {
    const valid = items.filter((i) => i.product)
    return {
      items: valid,
      loading,
      count: valid.reduce((n, i) => n + i.quantity, 0),
      total: valid.reduce((n, i) => n + i.quantity * Number(i.product.price), 0),
      currency: valid[0]?.product.currency || 'NGN',
      add, setQuantity, remove, refresh,
    }
  }, [items, loading, add, setQuantity, remove, refresh])

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}
