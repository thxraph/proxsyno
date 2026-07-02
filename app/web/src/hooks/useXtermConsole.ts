import { useEffect, useRef, type MutableRefObject } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { XTERM_THEME } from '../lib/xtermTheme';
import { useConsoleSocket, type ConsoleStatus } from './useConsoleSocket';

interface XtermConsoleOptions {
  // ws path to connect to (any query string already encoded)
  path: string;
  // bump to force a reconnect (the host shell's Reconnect button)
  reconnectKey?: number;
  // dim line written to the terminal when the remote process exits
  exitMessage: (code: number) => string;
  onExit?: (code: number) => void;
  onError?: (message: string) => void;
}

interface XtermConsoleResult {
  containerRef: MutableRefObject<HTMLDivElement | null>;
  status: ConsoleStatus;
  close: () => void;
}

// Owns the xterm instance + PTY socket wiring shared by the community-script
// Terminal and the host Shell tab: creates the terminal once, streams socket
// output into it, forwards keystrokes/resizes back, and writes exit/error lines.
// Callers keep their own chrome and pass callbacks to surface exit/error in UI.
export function useXtermConsole({
  path,
  reconnectKey,
  exitMessage,
  onExit,
  onError,
}: XtermConsoleOptions): XtermConsoleResult {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

  const socket = useConsoleSocket(
    path,
    {
      onOpen: () => {
        const fit = fitRef.current;
        const term = termRef.current;
        if (fit && term) {
          fit.fit();
          socketRef.current?.sendResize(term.cols, term.rows);
          term.focus();
        }
      },
      onOutput: (data) => termRef.current?.write(data),
      onExit: (code) => {
        termRef.current?.write(`\r\n\x1b[90m[${exitMessage(code)}]\x1b[0m\r\n`);
        onExit?.(code);
      },
      onError: (message) => {
        termRef.current?.write(`\r\n\x1b[31m[error] ${message}\x1b[0m\r\n`);
        onError?.(message);
      },
    },
    reconnectKey,
  );

  // Keep a ref to the latest socket so onOpen (created above before `socket` is
  // assigned) reaches the live sender without a stale closure.
  const socketRef = useRef(socket);
  socketRef.current = socket;

  // Create the xterm instance once and wire keystrokes/resize to the socket.
  useEffect(() => {
    if (!containerRef.current) return;
    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      fontFamily:
        'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
      theme: XTERM_THEME,
      convertEol: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    fit.fit();
    term.focus();
    termRef.current = term;
    fitRef.current = fit;

    const dataDisposable = term.onData((data: string) => socketRef.current?.sendInput(data));
    const onResize = () => {
      try {
        fit.fit();
      } catch {
        // container not measurable yet; ignore
      }
      socketRef.current?.sendResize(term.cols, term.rows);
    };
    const observer = new ResizeObserver(onResize);
    observer.observe(containerRef.current);
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
      observer.disconnect();
      dataDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, []);

  return { containerRef, status: socket.status, close: socket.close };
}
