import { useEffect, useRef, useState } from 'react';
import { getAuthToken, notifyUnauthorized } from './api';

export interface LiveEvent {
  event: string;
  data: Record<string, unknown>;
}

/**
 * Authorized fetch-based SSE subscriber that sends the Bearer token in headers
 * (never in query strings) and falls back to 10-second polling if disconnected.
 */
export function useLiveUpdates(
  enabled: boolean,
  onEvent: (evt: LiveEvent) => void,
  onPollFallback: () => void
): { mode: 'live' | 'polling' | 'idle' } {
  const [mode, setMode] = useState<'live' | 'polling' | 'idle'>('idle');
  const onEventRef = useRef(onEvent);
  const onPollRef = useRef(onPollFallback);
  onEventRef.current = onEvent;
  onPollRef.current = onPollFallback;

  useEffect(() => {
    const token = getAuthToken();
    if (!enabled || !token) {
      setMode('idle');
      return;
    }

    let cancelled = false;
    let controller: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let pollTimer: number | null = null;

    const startPolling = () => {
      if (pollTimer !== null) return;
      setMode('polling');
      pollTimer = window.setInterval(() => {
        if (!cancelled) onPollRef.current();
      }, 10_000);
    };

    const stopPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const connect = async () => {
      if (cancelled) return;
      controller = new AbortController();
      try {
        const res = await fetch('/api/events/stream', {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        });

        if (res.status === 401) {
          cancelled = true;
          stopPolling();
          setMode('idle');
          notifyUnauthorized();
          return;
        }
        if (!res.ok || !res.body) {
          throw new Error(`SSE unavailable (${res.status})`);
        }

        stopPolling();
        setMode('live');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';

          for (const block of blocks) {
            if (!block.trim() || block.startsWith(':')) continue;
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of block.split('\n')) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length > 0 && eventName !== 'connected') {
              try {
                const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
                onEventRef.current({ event: eventName, data: parsed });
              } catch {
                // Ignore malformed event chunk
              }
            }
          }
        }
      } catch {
        if (!cancelled) {
          startPolling();
        }
      } finally {
        if (!cancelled) {
          startPolling();
          reconnectTimer = window.setTimeout(() => {
            void connect();
          }, 12_000);
        }
      }
    };

    void connect();

    return () => {
      cancelled = true;
      controller?.abort();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      stopPolling();
    };
  }, [enabled]);

  return { mode };
}
