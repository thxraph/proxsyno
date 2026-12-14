import { useEffect, useRef, useState } from 'react';
import { wsUrl } from '../api/client';
import { useT } from '../lib/i18n';
import type { ConsoleClientMessage, ConsoleServerMessage } from '../lib/types';

export type ConsoleStatus = 'connecting' | 'open' | 'closed';

interface ConsoleHandlers {
  onOpen?: () => void;
  onOutput?: (data: string) => void;
  onExit?: (code: number) => void;
  onError?: (message: string) => void;
}

interface UseConsoleSocketResult {
  status: ConsoleStatus;
  sendInput: (data: string) => void;
  sendResize: (cols: number, rows: number) => void;
  close: () => void;
}

// Connects to a PTY WebSocket (`path`, e.g. /ws/proxmox/console?script=<slug>
// or /ws/host/shell) and speaks the SPEC JSON protocol. Unlike the system
// socket this does NOT auto-reconnect on close — a community-script process runs
// once, and reconnecting would re-run it. Bump `reconnectKey` to force a fresh
// connection (the host shell's Reconnect button).
export function useConsoleSocket(
  path: string,
  handlers: ConsoleHandlers,
  reconnectKey?: number,
): UseConsoleSocketResult {
  const [status, setStatus] = useState<ConsoleStatus>('connecting');
  const wsRef = useRef<WebSocket | null>(null);
  // Keep handlers in a ref so changing identities don't re-open the socket.
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  // Same for `t`, so a language change doesn't re-open the socket.
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    setStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl(path));
    } catch {
      setStatus('closed');
      handlersRef.current.onError?.(tRef.current('shell.consoleOpenFailed'));
      return;
    }
    wsRef.current = ws;

    ws.onopen = () => {
      setStatus('open');
      handlersRef.current.onOpen?.();
    };

    ws.onmessage = (ev) => {
      let msg: ConsoleServerMessage;
      try {
        msg = JSON.parse(ev.data as string) as ConsoleServerMessage;
      } catch {
        return; // ignore malformed frames
      }
      switch (msg.type) {
        case 'output':
          handlersRef.current.onOutput?.(msg.data);
          break;
        case 'exit':
          handlersRef.current.onExit?.(msg.code);
          break;
        case 'error':
          handlersRef.current.onError?.(msg.message);
          break;
      }
    };

    ws.onerror = () => {
      handlersRef.current.onError?.(tRef.current('shell.consoleConnectionError'));
    };

    ws.onclose = () => {
      setStatus('closed');
    };

    return () => {
      // Detach handlers before closing so the unmount close is silent.
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
      wsRef.current = null;
    };
  }, [path, reconnectKey]);

  const send = (msg: ConsoleClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  };

  return {
    status,
    sendInput: (data: string) => send({ type: 'input', data }),
    sendResize: (cols: number, rows: number) => send({ type: 'resize', cols, rows }),
    close: () => wsRef.current?.close(),
  };
}
