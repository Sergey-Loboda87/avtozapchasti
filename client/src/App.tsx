import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { Layout } from './components/Layout';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OfflinePage } from './pages/OfflinePage';
import { OrdersWindow } from './pages/OrdersWindow';
import { ProductPage } from './pages/ProductPage';
import { SearchPage } from './pages/SearchPage';
import { AdminDirectories } from './pages/admin/AdminDirectories';
import { AdminImport } from './pages/admin/AdminImport';
import { AdminLayout } from './pages/admin/AdminLayout';
import { AdminLogin } from './pages/admin/AdminLogin';
import { AdminProductEdit } from './pages/admin/AdminProductEdit';
import { AdminProducts } from './pages/admin/AdminProducts';

/** Старые ссылки на отдельное окно подбора ведут в единое окно поиска /search. */
function SelectionRedirect() {
  const [params] = useSearchParams();
  const vin = (params.get('vin') ?? '').trim();
  const part = (params.get('part') ?? '').trim();
  const next = new URLSearchParams();
  if (vin) next.set('q', vin);
  if (part) next.set('part', part);
  for (const key of ['mod', 'chassis']) {
    const v = params.get(key);
    if (v) next.set(key, v);
  }
  const qs = next.toString();
  return <Navigate to={`/search${qs ? `?${qs}` : ''}`} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        {/* Витрина магазина (каталог) и единое окно поиска запчастей — отдельные страницы */}
        <Route path="/" element={<HomePage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/selection" element={<SelectionRedirect />} />
        <Route path="/product/:id" element={<ProductPage />} />
        <Route path="/cart" element={<CartPage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/offline" element={<OfflinePage />} />

        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/orders" element={<OrdersWindow />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Navigate to="/admin/import" replace />} />
          <Route path="import" element={<AdminImport />} />
          <Route path="products" element={<AdminProducts />} />
          <Route path="products/:id" element={<AdminProductEdit />} />
          <Route path="directories" element={<AdminDirectories />} />
          <Route path="orders" element={<Navigate to="/orders" replace />} />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
