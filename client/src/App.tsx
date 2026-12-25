import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { Layout } from './components/Layout';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { HomePage } from './pages/HomePage';
import { ManagerWorkplace } from './pages/ManagerWorkplace';
import { NotFoundPage } from './pages/NotFoundPage';
import { OfflinePage } from './pages/OfflinePage';
import { OrdersWindow } from './pages/OrdersWindow';
import { ProductPage } from './pages/ProductPage';
import { AdminDirectories } from './pages/admin/AdminDirectories';
import { AdminImport } from './pages/admin/AdminImport';
import { AdminLayout } from './pages/admin/AdminLayout';
import { AdminLogin } from './pages/admin/AdminLogin';
import { AdminProductEdit } from './pages/admin/AdminProductEdit';
import { AdminProducts } from './pages/admin/AdminProducts';

/** Старые ссылки /search и /selection ведут на главную страницу с поиском и каталогом. */
function SearchRedirect() {
  const [params] = useSearchParams();
  const q = (params.get('q') ?? params.get('vin') ?? '').trim();
  const part = (params.get('part') ?? '').trim();
  const next = new URLSearchParams();
  if (q) next.set('q', q);
  if (part) next.set('part', part);
  for (const key of ['mod', 'chassis']) {
    const v = params.get(key);
    if (v) next.set(key, v);
  }
  if (params.get('catalog') === '1') next.set('catalog', '1');
  const qs = next.toString();
  return <Navigate to={`/${qs ? `?${qs}` : ''}`} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        {/* Единая страница: каталог с деревом категорий + поиск по артикулу, VIN, кузову и наименованию */}
        <Route path="/" element={<HomePage />} />
        <Route path="/search" element={<SearchRedirect />} />
        <Route path="/selection" element={<SearchRedirect />} />
        <Route path="/product/:id" element={<ProductPage />} />
        <Route path="/cart" element={<CartPage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/offline" element={<OfflinePage />} />

        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/manager" element={<ManagerWorkplace />} />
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
