import { useEffect, useState } from 'react';

export type Toast = { id: number; message: string; tone: 'ok' | 'error' | 'info' };

type Listener = (toasts: Toast[]) => void;
let toasts: Toast[] = [];
const listeners = new Set<Listener>();
let seq = 1;

function emit() {
  listeners.forEach((l) => l([...toasts]));
}

export function pushToast(message: string, tone: Toast['tone'] = 'ok') {
  const id = seq++;
  toasts = [...toasts, { id, message, tone }].slice(-4);
  emit();
  window.setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    emit();
  }, 4200);
}

export function useToasts(): Toast[] {
  const [state, setState] = useState<Toast[]>(toasts);
  useEffect(() => {
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return state;
}
