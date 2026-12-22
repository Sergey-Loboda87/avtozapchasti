import { useEffect, useRef } from 'react';
import { getToken } from '../api';

interface OrderEventHandlers {
  onNewOrder?: () => void;
  onOrderUpdated?: () => void;
}

/**
 * Подписка на SSE-поток событий заказов (GET /api/admin/orders/events):
 * новый заказ и смена статуса приходят сразу, без перезагрузки страницы.
 * При обрыве соединения переподключается с нарастающей паузой.
 */
export function useOrdersEvents(handlers: OrderEventHandlers, enabled = true): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled || typeof fetch === 'undefined') return;
    let stopped = false;
    let controller: AbortController | null = null;
    let retryTimer: number | undefined;
    let retryDelay = 1000;
    const apiBase: string = (import.meta as any).env?.VITE_API_URL ?? '';

    const connect = async () => {
      if (stopped) return;
      const token = getToken();
      if (!token) return;
      controller = new AbortController();
      try {
        const res = await fetch(`${apiBase}/api/admin/orders/events`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok || !res.body) throw new Error(`SSE ${res.status}`);
        retryDelay = 1000;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!stopped) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx = buffer.indexOf('\n\n');
          while (idx !== -1) {
            const raw = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            let event = 'message';
            for (const line of raw.split('\n')) {
              if (line.startsWith('event:')) event = line.slice(6).trim();
            }
            if (event === 'new-order') handlersRef.current.onNewOrder?.();
            else if (event === 'order-updated') handlersRef.current.onOrderUpdated?.();
            idx = buffer.indexOf('\n\n');
          }
        }
      } catch (err) {
        if (stopped || (err as Error)?.name === 'AbortError') return;
      }
      if (!stopped) {
        retryTimer = window.setTimeout(() => void connect(), retryDelay);
        retryDelay = Math.min(retryDelay * 2, 10000);
      }
    };

    void connect();
    return () => {
      stopped = true;
      controller?.abort();
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [enabled]);
}
