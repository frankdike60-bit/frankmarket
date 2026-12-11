import { Routes, Route } from 'react-router-dom'
import MainLayout from './components/layout/MainLayout.jsx'
import RequireAuth from './components/RequireAuth.jsx'
import Home from './pages/Home.jsx'
import Shop from './pages/Shop.jsx'
import ProductDetail from './pages/ProductDetail.jsx'
import Cart from './pages/Cart.jsx'
import Checkout from './pages/Checkout.jsx'
import CheckoutDone from './pages/CheckoutDone.jsx'
import MyOrders from './pages/MyOrders.jsx'
import PaymentReturn from './pages/PaymentReturn.jsx'
import Account from './pages/Account.jsx'
import Login from './pages/auth/Login.jsx'
import Register from './pages/auth/Register.jsx'
import { ForgotPassword, ResetPassword } from './pages/auth/Recovery.jsx'
import SellerLayout from './pages/seller/SellerLayout.jsx'
import SellerHome from './pages/seller/SellerHome.jsx'
import SellerProducts from './pages/seller/SellerProducts.jsx'
import ProductForm from './pages/seller/ProductForm.jsx'
import SellerOrders from './pages/seller/SellerOrders.jsx'
import SellerSettings from './pages/seller/SellerSettings.jsx'
import SellerPlan from './pages/seller/SellerPlan.jsx'
import SellerEarnings from './pages/seller/SellerEarnings.jsx'
import AdminLayout from './pages/admin/AdminLayout.jsx'
import AdminOverview from './pages/admin/AdminOverview.jsx'
import AdminSellers from './pages/admin/AdminSellers.jsx'
import AdminRequests from './pages/admin/AdminRequests.jsx'
import AdminPlans from './pages/admin/AdminPlans.jsx'
import { AdminCategories, AdminOrders, AdminUsers } from './pages/admin/AdminLists.jsx'
import BecomeSeller from './pages/BecomeSeller.jsx'
import AdminApplications from './pages/admin/AdminApplications.jsx'
import AdminDelivery from './pages/admin/AdminDelivery.jsx'
import RiderHome from './pages/rider/RiderHome.jsx'
import RiderApply from './pages/rider/RiderApply.jsx'
import AdminFinance from './pages/admin/AdminFinance.jsx'
import AdminPricing from './pages/admin/AdminPricing.jsx'
import AdminRiderApps from './pages/admin/AdminRiderApps.jsx'
import AdminPayouts from './pages/admin/AdminPayouts.jsx'
import AdminReviews from './pages/admin/AdminReviews.jsx'
import AdminComplaints from './pages/admin/AdminComplaints.jsx'
import Notifications from './pages/Notifications.jsx'
import Health from './pages/Health.jsx'
import NotFound from './pages/NotFound.jsx'
import Privacy from './pages/Privacy.jsx'
import Terms from './pages/Terms.jsx'
import Support from './pages/Support.jsx'
import SellerPayout from './pages/seller/SellerPayout.jsx'

// Route guards only decide what is shown. The database (Row Level Security) is what really
// protects data, so a hand-typed URL can never expose someone else's information.
export default function App() {
  return (
    <Routes>
      <Route element={<MainLayout />}>
        <Route index element={<Home />} />
        <Route path="health" element={<Health />} />
        <Route path="shop" element={<Shop />} />
        <Route path="store/:slug" element={<Shop />} />
        <Route path="product/:id" element={<ProductDetail />} />
        <Route path="support" element={<Support />} />
        <Route path="terms" element={<Terms />} />
        <Route path="privacy" element={<Privacy />} />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />
        <Route path="sell" element={<BecomeSeller />} />
        <Route path="rider/apply" element={<RiderApply />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path="reset-password" element={<ResetPassword />} />

        <Route element={<RequireAuth />}>
          <Route path="account" element={<Account />} />
          <Route path="notifications" element={<Notifications />} />
        </Route>

        <Route element={<RequireAuth roles={['customer', 'seller']} />}>
          <Route path="cart" element={<Cart />} />
          <Route path="checkout" element={<Checkout />} />
          <Route path="checkout/done" element={<CheckoutDone />} />
          <Route path="orders" element={<MyOrders />} />
          <Route path="payment/return" element={<PaymentReturn />} />
        </Route>

        <Route element={<RequireAuth rider />}>
          <Route path="rider" element={<RiderHome />} />
        </Route>

        <Route element={<RequireAuth roles={['seller']} />}>
          <Route path="seller" element={<SellerLayout />}>
            <Route index element={<SellerHome />} />
            <Route path="products" element={<SellerProducts />} />
            <Route path="products/new" element={<ProductForm />} />
            <Route path="products/:id/edit" element={<ProductForm />} />
            <Route path="orders" element={<SellerOrders />} />
            <Route path="settings" element={<SellerSettings />} />
            <Route path="plan" element={<SellerPlan />} />
            <Route path="earnings" element={<SellerEarnings />} />
            <Route path="payout" element={<SellerPayout />} />
          </Route>
        </Route>

        <Route element={<RequireAuth roles={['admin']} />}>
          <Route path="admin" element={<AdminLayout />}>
            <Route index element={<AdminOverview />} />
            <Route path="applications" element={<AdminApplications />} />
            <Route path="delivery" element={<AdminDelivery />} />
            <Route path="rider-applications" element={<AdminRiderApps />} />
            <Route path="finance" element={<AdminFinance />} />
            <Route path="pricing" element={<AdminPricing />} />
            <Route path="payouts" element={<AdminPayouts />} />
            <Route path="complaints" element={<AdminComplaints />} />
            <Route path="sellers" element={<AdminSellers />} />
            <Route path="reviews" element={<AdminReviews />} />
            <Route path="requests" element={<AdminRequests />} />
            <Route path="plans" element={<AdminPlans />} />
            <Route path="orders" element={<AdminOrders />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="categories" element={<AdminCategories />} />
          </Route>
        </Route>

        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
