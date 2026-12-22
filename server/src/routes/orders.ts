import { Router } from 'express';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { authRequired, requireRole } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';

interface OrderItemInput {
  productId: number;
  quantity: number;
}

type OrderEventType = 'new-order' | 'order-updated';
type OrderEventListener = (event: { type: OrderEventType; payload: unknown }) => void;

/** Подписчики SSE (админ-панель и окно заказов) для мгновенного обновления колокольчика и списка. */
const orderEventListeners = new Set<OrderEventListener>();

function broadcastOrderEvent(type: OrderEventType, payload: unknown): void {
  for (const listener of orderEventListeners) {
    try {
      listener({ type, payload });
    } catch {
      /* соединение подписчика закрылось — уберётся по close */
    }
  }
}

function parseOrderBody(body: any): {
  customerName: string;
  phone: string;
  email: string | null;
  comment: string | null;
  items: OrderItemInput[];
} {
  const customerName = String(body?.customerName ?? '').trim();
  const phone = String(body?.phone ?? '').trim();
  const email = String(body?.email ?? '').trim();
  const comment = String(body?.comment ?? '').trim();
  if (customerName.length < 2) throw new HttpError(400, 'Укажите имя (минимум 2 символа)');
  if (customerName.length > 150) throw new HttpError(400, 'Имя слишком длинное');
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) throw new HttpError(400, 'Укажите корректный номер телефона');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Некорректный e-mail');
  if (email.length > 150) throw new HttpError(400, 'E-mail слишком длинный');
  if (comment.length > 2000) throw new HttpError(400, 'Комментарий слишком длинный (максимум 2000 символов)');
  if (!Array.isArray(body?.items) || body.items.length === 0) throw new HttpError(400, 'Корзина пуста');
  if (body.items.length > 100) throw new HttpError(400, 'Слишком много позиций в заказе');

  const merged = new Map<number, number>();
  for (const raw of body.items) {
    const productId = Number(raw?.productId);
    const quantity = Number(raw?.quantity);
    if (!Number.isInteger(productId) || productId <= 0) throw new HttpError(400, 'Некорректный товар в корзине');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw new HttpError(400, 'Количество товара должно быть целым числом от 1 до 99');
    }
    merged.set(productId, (merged.get(productId) ?? 0) + quantity);
  }
  const items = [...merged.entries()].map(([productId, quantity]) => ({ productId, quantity }));
  if (items.some((i) => i.quantity > 99)) throw new HttpError(400, 'Количество товара в заказе не может превышать 99');
  return { customerName, phone, email: email || null, comment: comment || null, items };
}

export function createOrdersRouter(db: Db): Router {
  const router = Router();

  router.post(
    '/orders',
    rateLimit({ windowMs: 10 * 60 * 1000, max: 30, message: 'Слишком много заказов подряд. Попробуйте позже.' }),
    async (req, res) => {
      const data = parseOrderBody(req.body);
      const order = await db.tx(async (tx) => {
        const ids = data.items.map((i) => i.productId);
        const prodRes = await tx.query<{ id: number; article: string; name: string; price: number; stock: number }>(
          'SELECT id, article, name, price::float8 AS price, stock FROM products WHERE id = ANY($1::int[]) FOR UPDATE',
          [ids],
        );
        const byId = new Map(prodRes.rows.map((p) => [p.id, p]));

        const lines = data.items.map((item) => {
          const p = byId.get(item.productId);
          if (!p) throw new HttpError(409, 'Некоторые товары из корзины больше недоступны. Обновите корзину.');
          if (p.stock < item.quantity) {
            throw new HttpError(409, `Недостаточно товара «${p.name}» на складе (доступно: ${p.stock} шт.)`);
          }
          return { productId: p.id, article: p.article, name: p.name, price: Number(p.price), quantity: item.quantity };
        });
        const total = Math.round(lines.reduce((s, l) => s + l.price * l.quantity, 0) * 100) / 100;

        const orderRes = await tx.query<{ id: number; number: string }>(
          `INSERT INTO orders (number, customer_name, phone, email, comment, total)
           VALUES ('ORD-' || lpad(nextval('order_number_seq')::text, 6, '0'), $1, $2, $3, $4, $5)
           RETURNING id, number`,
          [data.customerName, data.phone, data.email, data.comment, total],
        );
        const { id: orderId, number } = orderRes.rows[0];

        for (const line of lines) {
          await tx.query(
            'INSERT INTO order_items (order_id, product_id, article, name, price, quantity) VALUES ($1, $2, $3, $4, $5, $6)',
            [orderId, line.productId, line.article, line.name, line.price, line.quantity],
          );
          await tx.query('UPDATE products SET stock = stock - $1, updated_at = now() WHERE id = $2', [
            line.quantity,
            line.productId,
          ]);
        }
        return {
          id: orderId,
          number,
          total,
          status: 'new',
          customerName: data.customerName,
          phone: data.phone,
          email: data.email,
          items: lines.map((l) => ({ ...l, lineTotal: Math.round(l.price * l.quantity * 100) / 100 })),
        };
      });
      broadcastOrderEvent('new-order', { id: order.id, number: order.number, total: order.total });
      res.status(201).json(order);
    },
  );

  // Количество новых заказов — для колокольчика в админ-панели
  router.get('/admin/orders/new-count', authRequired, requireRole('admin', 'manager'), async (_req, res) => {
    const r = await db.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM orders WHERE status = 'new'");
    res.json({ count: r.rows[0]?.count ?? 0 });
  });

  // Смена статуса заказа: new → assembled («Заказ собран») → issued («Заказ выдан»)
  router.patch('/admin/orders/:id/status', authRequired, requireRole('admin', 'manager'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Некорректный id заказа');
    const status = String(req.body?.status ?? '').trim();
    if (status !== 'assembled' && status !== 'issued') {
      throw new HttpError(400, 'Некорректный статус заказа. Допустимо: assembled (заказ собран) или issued (заказ выдан)');
    }
    const updated = await db.tx(async (tx) => {
      const cur = await tx.query<{ id: number; status: string }>('SELECT id, status FROM orders WHERE id = $1 FOR UPDATE', [id]);
      if (!cur.rows.length) throw new HttpError(404, 'Заказ не найден');
      const current = cur.rows[0].status;
      if (status === 'assembled' && current !== 'new') {
        throw new HttpError(409, current === 'assembled' ? 'Заказ уже собран' : 'Заказ уже выдан', undefined, 'INVALID_ORDER_STATUS');
      }
      if (status === 'issued' && current !== 'assembled') {
        throw new HttpError(
          409,
          current === 'new' ? 'Сначала отметьте заказ собранным' : 'Заказ уже выдан',
          undefined,
          'INVALID_ORDER_STATUS',
        );
      }
      await tx.query('UPDATE orders SET status = $1 WHERE id = $2', [status, id]);
      return { id, status };
    });
    broadcastOrderEvent('order-updated', updated);
    res.json(updated);
  });

  // SSE-поток событий заказов: новый заказ / смена статуса (для колокольчика и списка без перезагрузки)
  router.get('/admin/orders/events', authRequired, requireRole('admin', 'manager'), (req, res) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(`event: hello\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);

    const listener: OrderEventListener = (evt) => {
      res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt.payload)}\n\n`);
    };
    orderEventListeners.add(listener);
    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* поток уже закрыт */
      }
    }, 20000);
    const cleanup = () => {
      clearInterval(ping);
      orderEventListeners.delete(listener);
    };
    req.on('close', cleanup);
    req.on('aborted', cleanup);
  });

  // Просмотр заказов — для администратора и менеджера
  router.get('/admin/orders', authRequired, requireRole('admin', 'manager'), async (_req, res) => {
    const orders = await db.query(
      `SELECT id, number, customer_name AS "customerName", phone, email, comment,
              total::float8 AS total, status, created_at AS "createdAt"
       FROM orders ORDER BY id DESC LIMIT 100`,
    );
    const ids = orders.rows.map((o) => o.id);
    const items = ids.length
      ? await db.query(
          `SELECT order_id AS "orderId", product_id AS "productId", article, name, price::float8 AS price, quantity
           FROM order_items WHERE order_id = ANY($1::int[]) ORDER BY id`,
          [ids],
        )
      : { rows: [] };
    const byOrder = new Map<number, any[]>();
    for (const it of items.rows) {
      const list = byOrder.get(it.orderId) ?? [];
      list.push({ productId: it.productId, article: it.article, name: it.name, price: Number(it.price), quantity: it.quantity });
      byOrder.set(it.orderId, list);
    }
    res.json({
      items: orders.rows.map((o) => ({ ...o, total: Number(o.total), items: byOrder.get(o.id) ?? [] })),
    });
  });

  return router;
}
