import { useEffect, useState } from "react";

export function useFetch<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let ignore = false;
    (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const json = await response.json();
        if (!ignore) {
          setData(json);
        }
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          console.warn("useFetch failed:", err);
        }
      }
    })();
    return () => {
      ignore = true;
      controller.abort();
    };
  }, [url]);
  return data;
}
