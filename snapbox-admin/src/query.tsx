import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Button, Spin } from 'antd';
import { request, statusText } from './api';

export function useQuery<T>(path: string) {
  const [epoch, setEpoch] = useState(0);
  const [state, setState] = useState<{ key: string; value?: T; error?: string }>();
  const key = `${epoch}:${path}`;
  useEffect(() => {
    const controller = new AbortController();
    request<T>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setState({ key, value });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ key, error: statusText(error) });
    });
    return () => controller.abort();
  }, [key, path]);
  return { value: state?.key === key ? state.value : undefined, error: state?.key === key ? state.error : undefined,
    reload: () => setEpoch(x => x + 1), epoch };
}
export function Result<T>({ query, children }: { query: ReturnType<typeof useQuery<T>>; children: (value: T) => ReactNode }) {
  if (query.error) return <Alert type="error" showIcon message={query.error}
    action={<Button size="small" onClick={query.reload}>重试</Button>} />;
  if (query.value === undefined) return <div className="result-loading"><Spin aria-label="正在读取数据" /></div>;
  return <>{children(query.value)}</>;
}
export function search(path: string, filters: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) if (value !== undefined && value !== '') params.set(name, String(value));
  return `${path}?${params}`;
}
