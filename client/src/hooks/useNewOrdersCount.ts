import { useEffect, useState } from 'react';
import { api } from '../api';
import { useOrdersEvents } from './useOrdersEvents';

/**
 * Количество новых заказов для колокольчика в админке и окне заказов.
 * Обновляется мгновенно по SSE-событию нового заказа, плюс резервный опрос раз в 30 секунд.
 */
export function useNewOrdersCount(enabled: boolean): number {
  const [count, setCount] = useState(0);
  const [tick, setTick] = useState(0);

  useOrdersEvents(
    {
      onNewOrder: () => setTick((t) => t + 1),
      onOrderUpdated: () => setTick((t) => t + 1),
    },
    enabled,
  );

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () => {
      api
        .newOrdersCount()
        .then((res) => {
          if (!cancelled) setCount(res.count);
        })
        .catch(() => {
          /* временная ошибка сети — попробуем при следующем опросе */
        });
    };
    load();
    const timer = window.setInterval(load, 30000);
    const onChanged = () => load();
    const onFocus = () => load();
    window.addEventListener('orders:changed', onChanged);
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('orders:changed', onChanged);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled, tick]);

  return count;
}
