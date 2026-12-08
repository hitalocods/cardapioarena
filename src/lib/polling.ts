"use client";

import * as React from "react";
import {
  formatOperatingHoursLabel,
  HORA_ABRE,
  HORA_FECHA,
  INTERVALO_ATIVO_MS,
  INTERVALO_LONGO_MS,
  INTERVALO_OCIOSO_MS,
  isWithinOperatingHours,
  LEADER_HEARTBEAT_MS,
  MAX_BACKOFF_MS,
  PAUSED_OUTSIDE_HOURS_MESSAGE,
  POLLING_OVERRIDE_DURATION_MS,
  POLLING_TIMEZONE,
  TabPollingCoordinator,
  type AdaptiveIntervalDecision,
  type AdaptivePollResult,
  type PollingBroadcastMessage,
  type PollingChannelLike,
  type PollingStorageLike,
} from "@/lib/polling-core";

export {
  formatOperatingHoursLabel,
  HORA_ABRE,
  HORA_FECHA,
  INTERVALO_ATIVO_MS,
  INTERVALO_LONGO_MS,
  INTERVALO_OCIOSO_MS,
  isWithinOperatingHours,
  MAX_BACKOFF_MS,
  PAUSED_OUTSIDE_HOURS_MESSAGE,
  POLLING_TIMEZONE,
};

function createBrowserChannel<T>(
  channelName: string
): PollingChannelLike<T> | null {
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    const bc = new BroadcastChannel(`ahb_polling:${channelName}`);
    return {
      postMessage(msg) {
        bc.postMessage(msg);
      },
      subscribe(handler) {
        const listener = (ev: MessageEvent<PollingBroadcastMessage<T>>) => {
          if (ev.data && typeof ev.data === "object" && "type" in ev.data) {
            handler(ev.data);
          }
        };
        bc.addEventListener("message", listener);
        return () => bc.removeEventListener("message", listener);
      },
      close() {
        bc.close();
      },
    };
  } catch {
    return null;
  }
}

function getBrowserStorage(): PollingStorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function makeTabId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `tab_${Math.random().toString(36).slice(2)}_${Date.now()}`;
}

export interface UseAdaptivePollingOptions<T> {
  channel: string;
  fetcher: (cursor: string | null) => Promise<AdaptivePollResult<T>>;
  onData: (data: T, meta: { fetchedAt: number; fromBroadcast: boolean }) => void;
  onNoChange?: (meta: { fetchedAt: number; fromBroadcast: boolean }) => void;
  enabled?: boolean;
}

export interface UseAdaptivePollingState {
  isWithinHours: boolean;
  isPausedOutsideHours: boolean;
  overrideUntilMs: number | null;
  isLeader: boolean;
  currentIntervalMs: number | null;
  intervalReason: string;
  triggerNow: (opts?: { ignoreCursor?: boolean }) => Promise<void>;
  enableForTwoHours: () => Promise<void>;
}

/**
 * Hook de polling adaptativo (10s / 30s / 60s / pausado fora do horário) com:
 * - Horário configurável via NEXT_PUBLIC_HORA_ABRE e NEXT_PUBLIC_HORA_FECHA (com virada de meia-noite)
 * - Botão "Ligar por 2 horas" fora do horário (salvo em localStorage, volta a pausar sozinho)
 * - Eleição de aba líder (se a líder ficar oculta, libera a liderança e outra aba visível assume em até 12s)
 * - Consulta leve via ?desde=<cursor> (204 sem corpo quando nada mudou)
 * - Acordar imediato ao voltar à aba, receber push do Service Worker ou clicar em "Atualizar"
 */
export function useAdaptivePolling<T>(
  options: UseAdaptivePollingOptions<T>
): UseAdaptivePollingState {
  const { channel, enabled = true } = options;

  const [isWithinHours, setIsWithinHours] = React.useState<boolean>(true);
  const [overrideUntilMs, setOverrideUntilMs] = React.useState<number | null>(
    null
  );
  const [isLeader, setIsLeader] = React.useState<boolean>(false);
  const [currentIntervalMs, setCurrentIntervalMs] = React.useState<
    number | null
  >(INTERVALO_ATIVO_MS);
  const [intervalReason, setIntervalReason] = React.useState<string>(
    "inicializando"
  );

  const fetcherRef = React.useRef(options.fetcher);
  const onDataRef = React.useRef(options.onData);
  const onNoChangeRef = React.useRef(options.onNoChange);
  const coordinatorRef = React.useRef<TabPollingCoordinator<T> | null>(null);
  const scheduleNextRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    fetcherRef.current = options.fetcher;
  }, [options.fetcher]);

  React.useEffect(() => {
    onDataRef.current = options.onData;
  }, [options.onData]);

  React.useEffect(() => {
    onNoChangeRef.current = options.onNoChange;
  }, [options.onNoChange]);

  React.useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let pollTimer: number | null = null;
    let lastFocusWakeAt = 0;

    const clearPollTimer = () => {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const tabId = makeTabId();
    const coordinator = new TabPollingCoordinator<T>({
      channelName: channel,
      tabId,
      isVisible: () =>
        typeof document !== "undefined" &&
        document.visibilityState === "visible",
      storage: getBrowserStorage(),
      channel: createBrowserChannel<T>(channel),
      fetcher: (cursor) => fetcherRef.current(cursor),
      onData: (data, meta) => {
        if (!cancelled) onDataRef.current(data, meta);
      },
      onNoChange: (meta) => {
        if (!cancelled) onNoChangeRef.current?.(meta);
      },
      onDecisionChange: (decision: AdaptiveIntervalDecision, meta) => {
        if (cancelled) return;
        setIsWithinHours(meta.isWithinHours);
        setOverrideUntilMs(meta.overrideUntilMs);
        setIsLeader(meta.isLeader);
        setCurrentIntervalMs(decision.intervalMs);
        setIntervalReason(decision.reason);

        if (process.env.NODE_ENV === "development") {
          const label =
            decision.intervalMs === null
              ? "pausado"
              : `${Math.round(decision.intervalMs / 1000)}s`;
          console.info(
            `[polling:${channel}] intervalo -> ${label} | líder=${meta.isLeader} | motivo: ${decision.reason}`
          );
        }
      },
    });

    coordinatorRef.current = coordinator;

    const scheduleNext = () => {
      clearPollTimer();
      if (cancelled) return;
      const decision = coordinator.evaluateDecision();
      if (decision.intervalMs === null) return;

      pollTimer = window.setTimeout(() => {
        void coordinator.pollTick().then(() => {
          scheduleNext();
        });
      }, decision.intervalMs);
    };

    scheduleNextRef.current = scheduleNext;

    // Carga inicial: somente dentro do horário (ou override ativo); fora do horário não consulta automaticamente
    const initTimer = window.setTimeout(() => {
      if (cancelled) return;
      const decision = coordinator.evaluateDecision();
      if (decision.intervalMs !== null) {
        void coordinator.pollTick({ ignoreCursor: true }).then(() => {
          scheduleNext();
        });
      }
    }, 0);

    // Batimento da eleição de líder e checagem de virada de horário/override (zero consulta ao banco)
    const heartbeatInterval = window.setInterval(() => {
      if (cancelled) return;
      const prevLeader = coordinator.isLeader();
      const decision = coordinator.evaluateDecision();
      const nowLeader = coordinator.isLeader();

      if (decision.intervalMs === null) {
        clearPollTimer();
      } else if (!prevLeader && nowLeader) {
        // Assumiu liderança (ex.: líder anterior ficou oculta ou fechou) -> consulta imediata e agenda
        clearPollTimer();
        void coordinator.pollTick().then(() => {
          scheduleNext();
        });
      } else if (pollTimer === null) {
        scheduleNext();
      }
    }, LEADER_HEARTBEAT_MS);

    const wakeNow = (source: "focus" | "push") => {
      if (cancelled) return;
      if (source === "focus" && document.visibilityState !== "visible") {
        clearPollTimer();
        coordinator.releaseLeadership();
        return;
      }
      const now = Date.now();
      if (source === "focus" && now - lastFocusWakeAt < 1000) {
        return;
      }
      if (source === "focus") {
        lastFocusWakeAt = now;
      }
      clearPollTimer();
      void coordinator
        .pollTick({
          force: true,
          // Push sempre consulta na hora mesmo fora do horário
          allowOutsideHoursOnce: source === "push",
          ignoreCursor: source === "push",
        })
        .then(() => {
          scheduleNext();
        });
    };

    const onVisibilityChange = () => wakeNow("focus");
    const onFocus = () => wakeNow("focus");
    const onBeforeUnload = () => coordinator.releaseLeadership();

    const onSwMessage = (event: MessageEvent) => {
      if (
        event.data &&
        typeof event.data === "object" &&
        (event.data as { type?: string }).type === "AHB_PUSH_RECEIVED"
      ) {
        wakeNow("push");
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onFocus);
    window.addEventListener("beforeunload", onBeforeUnload);
    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener("message", onSwMessage);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(initTimer);
      clearPollTimer();
      window.clearInterval(heartbeatInterval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (typeof navigator !== "undefined" && navigator.serviceWorker) {
        navigator.serviceWorker.removeEventListener("message", onSwMessage);
      }
      coordinator.destroy();
      if (coordinatorRef.current === coordinator) {
        coordinatorRef.current = null;
      }
      scheduleNextRef.current = null;
    };
  }, [channel, enabled]);

  const triggerNow = React.useCallback(
    async (opts?: { ignoreCursor?: boolean }) => {
      const coordinator = coordinatorRef.current;
      if (!coordinator) return;
      await coordinator.pollTick({
        force: true,
        allowOutsideHoursOnce: true,
        ignoreCursor: opts?.ignoreCursor ?? true,
      });
      scheduleNextRef.current?.();
    },
    []
  );

  const enableForTwoHours = React.useCallback(async () => {
    const coordinator = coordinatorRef.current;
    if (!coordinator) return;
    coordinator.enableOverrideFor(POLLING_OVERRIDE_DURATION_MS);
    await coordinator.pollTick({
      force: true,
      allowOutsideHoursOnce: true,
      ignoreCursor: true,
    });
    scheduleNextRef.current?.();
  }, []);

  return {
    isWithinHours,
    isPausedOutsideHours: !isWithinHours,
    overrideUntilMs,
    isLeader,
    currentIntervalMs,
    intervalReason,
    triggerNow,
    enableForTwoHours,
  };
}
