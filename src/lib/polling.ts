"use client";

import * as React from "react";

export const HORA_ABRE = 10;
export const HORA_FECHA = 24;
export const POLLING_TIMEZONE = "America/Fortaleza";
export const MAX_BACKOFF_MS = 60_000;
export const PAUSED_OUTSIDE_HOURS_MESSAGE =
  "Atualização automática pausada (fora do horário)";

export function isWithinOperatingHours(date: Date = new Date()): boolean {
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: POLLING_TIMEZONE,
    hour: "numeric",
    hour12: false,
  }).format(date);
  const parsed = Number.parseInt(hourStr, 10);
  const hour = Number.isFinite(parsed) ? parsed % 24 : 0;

  if (HORA_ABRE < HORA_FECHA) {
    return hour >= HORA_ABRE && hour < HORA_FECHA;
  }
  return hour >= HORA_ABRE || hour < HORA_FECHA;
}

export interface UsePollingOptions {
  enabled?: boolean;
  runOnMount?: boolean;
}

export interface UsePollingState {
  isWithinHours: boolean;
  isPausedOutsideHours: boolean;
}

/**
 * Executa polling controlado para economizar compute do banco:
 * - Só dispara com document.visibilityState === "visible"
 * - Só dispara dentro de HORA_ABRE..HORA_FECHA (America/Fortaleza)
 * - Faz 1 consulta imediata ao voltar foco/visibilidade da aba
 * - Evita requisições simultâneas (aguarda a anterior terminar)
 * - Dobra o intervalo (até 60s) em caso de erro e reseta ao normalizar
 */
export function usePolling(
  fn: () => Promise<boolean | void> | boolean | void,
  intervaloMs: number,
  options?: UsePollingOptions
): UsePollingState {
  const enabled = options?.enabled ?? true;
  const runOnMount = options?.runOnMount ?? true;

  const [isWithinHours, setIsWithinHours] = React.useState<boolean>(true);
  const fnRef = React.useRef(fn);

  React.useEffect(() => {
    fnRef.current = fn;
  }, [fn]);

  React.useEffect(() => {
    let cancelled = false;
    let pollTimer: number | null = null;
    let inFlight = false;
    let currentDelayMs = intervaloMs;
    let lastFocusTriggerAt = 0;

    const clearPollTimer = () => {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const syncOperatingHours = () => {
      const openNow = isWithinOperatingHours();
      if (!cancelled) {
        setIsWithinHours(openNow);
      }
      return openNow;
    };

    const scheduleNext = () => {
      clearPollTimer();
      if (cancelled || !enabled) return;
      if (document.visibilityState !== "visible") return;
      if (!syncOperatingHours()) return;

      pollTimer = window.setTimeout(() => {
        void executePoll(false);
      }, currentDelayMs);
    };

    const executePoll = async (allowOutsideHoursOnce: boolean) => {
      if (cancelled || inFlight) return;
      const openNow = syncOperatingHours();
      if (!allowOutsideHoursOnce) {
        if (!enabled || document.visibilityState !== "visible" || !openNow) {
          clearPollTimer();
          return;
        }
      }

      inFlight = true;
      clearPollTimer();

      let ok = true;
      try {
        const result = await fnRef.current();
        if (result === false) {
          ok = false;
        }
      } catch {
        ok = false;
      } finally {
        inFlight = false;
      }

      if (cancelled) return;

      if (ok) {
        currentDelayMs = intervaloMs;
      } else {
        currentDelayMs = Math.min(currentDelayMs * 2, MAX_BACKOFF_MS);
      }

      scheduleNext();
    };

    const handleReturnToTab = () => {
      if (cancelled || !enabled) return;
      if (document.visibilityState !== "visible") {
        clearPollTimer();
        return;
      }
      const openNow = syncOperatingHours();
      if (!openNow) {
        clearPollTimer();
        return;
      }
      const now = Date.now();
      if (now - lastFocusTriggerAt < 1000) {
        return;
      }
      lastFocusTriggerAt = now;
      void executePoll(false);
    };

    const initTimer = window.setTimeout(() => {
      syncOperatingHours();
      if (runOnMount) {
        void executePoll(true);
      } else {
        scheduleNext();
      }
    }, 0);

    // Relógio local leve (sem consulta ao banco) para retomar/pausar na virada do horário
    const hoursCheckInterval = window.setInterval(() => {
      if (cancelled) return;
      const openNow = syncOperatingHours();
      if (openNow && enabled && document.visibilityState === "visible") {
        if (pollTimer === null && !inFlight) {
          scheduleNext();
        }
      } else {
        clearPollTimer();
      }
    }, 60_000);

    document.addEventListener("visibilitychange", handleReturnToTab);
    window.addEventListener("focus", handleReturnToTab);

    return () => {
      cancelled = true;
      window.clearTimeout(initTimer);
      clearPollTimer();
      window.clearInterval(hoursCheckInterval);
      document.removeEventListener("visibilitychange", handleReturnToTab);
      window.removeEventListener("focus", handleReturnToTab);
    };
  }, [enabled, intervaloMs, runOnMount]);

  return {
    isWithinHours,
    isPausedOutsideHours: !isWithinHours,
  };
}
