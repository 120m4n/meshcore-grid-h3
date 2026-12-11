import { aggregate } from './aggregate.ts';

// Entrada: { csv, resolution }. Salida: AggregateResult, o { error } si el archivo no cumple el contrato.
self.onmessage = (e: MessageEvent<{ csv: string; resolution: number }>) => {
  try {
    (self as any).postMessage(aggregate(e.data.csv, e.data.resolution));
  } catch (err) {
    (self as any).postMessage({ error: (err as Error).message });
  }
};
