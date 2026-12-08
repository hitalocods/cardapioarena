"use client";

import * as React from "react";
import type { PedidoStatus } from "@prisma/client";
import {
  Check,
  Clock,
  Loader2,
  PackageCheck,
  RefreshCw,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { LiveStatusBar } from "@/components/admin/live-status-bar";
import { useWakeLock } from "@/hooks/use-wake-lock";
import {
  formatCurrency,
  formatDurationSince,
  formatTimeBR,
} from "@/lib/format";
import {
  formatOperatingHoursLabel,
  PAUSED_OUTSIDE_HOURS_MESSAGE,
  useAdaptivePolling,
} from "@/lib/polling";
import type { AdaptivePollResult } from "@/lib/polling-core";

export interface AdminPedido {
  id: string;
  numero: number;
  origem?: "CLIENTE" | "BALCAO" | "GARCOM";
  lancadoPor?: string | null;
  nomeCliente: string;
  telefone: string;
  mesaNumero: number | null;
  observacao: string | null;
  status: PedidoStatus;
  total: number;
  createdAt: string;
  itens: Array<{
    id: string;
    nomeSnapshot: string;
    precoSnapshot: number;
    quantidade: number;
    pagamentoId?: string | null;
  }>;
}

function playAlertChime(ctx: AudioContext) {
  try {
    const now = ctx.currentTime;
    const notes = [659.25, 880]; // Mi5 -> Lá5
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.22, now + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.27);
    });
  } catch {
    // Ignora falha de áudio caso o dispositivo esteja bloqueado
  }
}

export function PedidosTab({
  onCountChange,
}: {
  onCountChange?: (count: number) => void;
}) {
  const [pedidos, setPedidos] = React.useState<AdminPedido[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<string | null>(null);
  const [updatingId, setUpdatingId] = React.useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = React.useState<string | null>(
    null
  );
  const [lastUpdatedAt, setLastUpdatedAt] = React.useState<number | null>(null);
  const [nowMs, setNowMs] = React.useState<number | null>(null);

  React.useEffect(() => {
    const init = window.setTimeout(() => setNowMs(Date.now()), 0);
    const timer = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => {
      window.clearTimeout(init);
      window.clearInterval(timer);
    };
  }, []);

  const [soundEnabled, setSoundEnabled] = React.useState(false);
  const audioCtxRef = React.useRef<AudioContext | null>(null);
  const knownIdsRef = React.useRef<Set<string> | null>(null);
  const soundEnabledRef = React.useRef(false);

  React.useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const applyIncomingPedidos = React.useCallback(
    async (incoming: AdminPedido[], fetchedAt: number) => {
      setError(null);
      setLastUpdatedAt(fetchedAt);
      setPedidos(incoming);
      onCountChange?.(incoming.length);

      const incomingIds = new Set(incoming.map((p) => p.id));
      if (knownIdsRef.current !== null) {
        const hasNew = incoming.some((p) => !knownIdsRef.current!.has(p.id));
        if (hasNew && soundEnabledRef.current && audioCtxRef.current) {
          if (audioCtxRef.current.state === "suspended") {
            await audioCtxRef.current.resume().catch(() => {});
          }
          playAlertChime(audioCtxRef.current);
        }
      }
      knownIdsRef.current = incomingIds;
      setLoading(false);
    },
    [onCountChange]
  );

  const pollPedidosFetcher = React.useCallback(
    async (
      cursor: string | null
    ): Promise<AdaptivePollResult<AdminPedido[]>> => {
      try {
        const url = cursor
          ? `/api/admin/pedidos?abertos=true&desde=${encodeURIComponent(cursor)}`
          : "/api/admin/pedidos?abertos=true";
        const res = await fetch(url, { cache: "no-store" });

        if (res.status === 204) {
          return { status: "unchanged" };
        }
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setError(data.error ?? "Erro ao carregar pedidos.");
          return { status: "error" };
        }

        const data = (await res.json()) as {
          pedidos: AdminPedido[];
          cursor?: string | null;
          hasOpenOrders?: boolean;
          lastChangedAt?: string | null;
        };
        return {
          status: "changed",
          data: data.pedidos,
          cursor: data.cursor ?? null,
          hasOpenOrders: data.hasOpenOrders ?? data.pedidos.length > 0,
          lastChangeAtMs: data.lastChangedAt
            ? new Date(data.lastChangedAt).getTime()
            : null,
        };
      } catch {
        setError("Falha de conexão ao buscar pedidos.");
        return { status: "error" };
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const {
    isWithinHours,
    isPausedOutsideHours,
    currentIntervalMs,
    triggerNow,
    enableForTwoHours,
  } = useAdaptivePolling<AdminPedido[]>({
    channel: "admin-pedidos",
    fetcher: pollPedidosFetcher,
    onData: (incoming, meta) => {
      void applyIncomingPedidos(incoming, meta.fetchedAt);
    },
    onNoChange: (meta) => {
      setError(null);
      setLastUpdatedAt(meta.fetchedAt);
      setLoading(false);
    },
  });

  React.useEffect(() => {
    if (!isPausedOutsideHours) return;
    const t = window.setTimeout(() => setLoading(false), 0);
    return () => window.clearTimeout(t);
  }, [isPausedOutsideHours]);

  const fetchPedidos = React.useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      try {
        await triggerNow({ ignoreCursor: true });
      } finally {
        if (manual) setRefreshing(false);
      }
    },
    [triggerNow]
  );

  const { supported: wakeLockSupported, active: wakeLockActive } =
    useWakeLock(isWithinHours);

  const handleToggleSound = async () => {
    if (soundEnabled) {
      setSoundEnabled(false);
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;

    if (!AudioCtx) return;

    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === "suspended") {
      await audioCtxRef.current.resume().catch(() => {});
    }
    playAlertChime(audioCtxRef.current);
    setSoundEnabled(true);
  };

  const handleStatusChange = async (
    pedidoId: string,
    numero: number,
    nextStatus: PedidoStatus
  ) => {
    if (updatingId) return;
    setUpdatingId(pedidoId);
    setError(null);
    setFeedback(null);
    setConfirmCancelId(null);

    try {
      const res = await fetch(`/api/admin/pedidos/${pedidoId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Não foi possível atualizar o pedido.");
        await fetchPedidos();
        return;
      }

      if (nextStatus === "CANCELADO") {
        setFeedback(
          `Pedido #${numero} cancelado e estoque devolvido automaticamente.`
        );
      }
      await fetchPedidos();
    } catch {
      setError("Erro de conexão ao atualizar pedido.");
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <section className="flex flex-col gap-4">
      {/* Barra de controles */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="text-xl font-extrabold text-[var(--foreground)]">
            Pedidos Abertos ({pedidos.length})
          </h2>
          <p className="text-xs text-[var(--muted-foreground)]">
            {currentIntervalMs !== null
              ? `Atualização adaptativa a cada ${Math.round(currentIntervalMs / 1000)}s com a tela visível (${formatOperatingHoursLabel()}).`
              : `${PAUSED_OUTSIDE_HOURS_MESSAGE} (${formatOperatingHoursLabel()}).`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={soundEnabled ? "default" : "outline"}
            size="lg"
            onClick={() => void handleToggleSound()}
          >
            {soundEnabled ? (
              <>
                <Volume2 className="h-5 w-5" />
                Som ativo
              </>
            ) : (
              <>
                <VolumeX className="h-5 w-5" />
                Ativar som
              </>
            )}
          </Button>

          <Button
            variant="outline"
            size="lg"
            onClick={() => void fetchPedidos(true)}
            disabled={refreshing}
          >
            <RefreshCw
              className={`h-5 w-5 ${refreshing ? "animate-spin" : ""}`}
            />
            Atualizar
          </Button>
        </div>
      </div>

      <LiveStatusBar
        lastUpdatedAt={lastUpdatedAt}
        onRetry={() => void fetchPedidos(true)}
        onEnableTwoHours={() => void enableForTwoHours()}
        wakeLockSupported={wakeLockSupported}
        wakeLockActive={wakeLockActive}
        pausedMessage={
          isPausedOutsideHours ? PAUSED_OUTSIDE_HOURS_MESSAGE : null
        }
      />

      {error && (
        <div className="rounded-2xl bg-[var(--status-cancelado-bg)] px-4 py-3 text-sm font-semibold text-[var(--status-cancelado-fg)]">
          {error}
        </div>
      )}

      {feedback && (
        <div className="rounded-2xl bg-[var(--brand-primary-soft)] px-4 py-3 text-sm font-semibold text-[var(--brand-primary-foreground)]">
          {feedback}
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <div className="glass-card h-64 animate-pulse" />
          <div className="glass-card h-64 animate-pulse" />
          <div className="glass-card h-64 animate-pulse" />
        </div>
      ) : pedidos.length === 0 ? (
        <div className="glass-card p-10 text-center">
          <PackageCheck className="mx-auto h-12 w-12 text-[var(--brand-primary-strong)]" />
          <p className="mt-3 text-xl font-bold text-[var(--foreground)]">
            Nenhum pedido aberto no momento
          </p>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            Novos pedidos aparecerão aqui automaticamente.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {pedidos.map((pedido) => {
            const isBusy = updatingId === pedido.id;
            const confirmingCancel = confirmCancelId === pedido.id;
            const paidItemsCount = pedido.itens.filter(
              (item) => Boolean(item.pagamentoId)
            ).length;
            const isFullyPaid =
              pedido.itens.length > 0 && paidItemsCount === pedido.itens.length;
            const isPartiallyPaid =
              paidItemsCount > 0 && paidItemsCount < pedido.itens.length;

            const elapsedMin =
              nowMs !== null
                ? Math.max(
                    0,
                    Math.floor(
                      (nowMs - new Date(pedido.createdAt).getTime()) / 60000
                    )
                  )
                : null;
            const waitDuration =
              nowMs !== null
                ? formatDurationSince(pedido.createdAt, nowMs)
                : null;
            const waitLabel =
              waitDuration === null
                ? formatTimeBR(pedido.createdAt)
                : waitDuration === "agora"
                ? "Agora"
                : `Há ${waitDuration}`;
            const waitToneClass =
              elapsedMin !== null && elapsedMin >= 20
                ? "bg-[var(--status-cancelado-bg)] text-[var(--status-cancelado-fg)]"
                : elapsedMin !== null && elapsedMin >= 10
                ? "bg-[var(--status-preparando-bg)] text-[var(--status-preparando-fg)]"
                : "bg-[var(--brand-primary-soft)] text-[var(--brand-primary-foreground)]";

            return (
              <article
                key={pedido.id}
                className="glass-card flex flex-col justify-between gap-4 p-4 sm:p-6"
              >
                <div className="min-w-0">
                  {/* Topo do card com MESA N em destaque */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="inline-flex items-center rounded-2xl bg-[var(--brand-primary)] px-4 py-1.5 text-xl font-black tracking-tight text-[var(--brand-primary-foreground)] shadow-xs sm:text-2xl">
                        {pedido.mesaNumero !== null
                          ? `MESA ${pedido.mesaNumero}`
                          : "BALCÃO"}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="break-words text-lg font-extrabold text-[var(--foreground)]">
                          {pedido.nomeCliente}
                        </span>
                        <span className="text-sm font-semibold text-[var(--muted-foreground)]">
                          · #{pedido.numero} · {formatTimeBR(pedido.createdAt)}
                        </span>
                        {pedido.origem === "GARCOM" && (
                          <span className="rounded-full bg-[var(--brand-primary-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--brand-primary-foreground)]">
                            Manual · Garçom
                            {pedido.lancadoPor ? ` (${pedido.lancadoPor})` : ""}
                          </span>
                        )}
                        {pedido.origem === "BALCAO" && (
                          <span className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-bold text-[var(--foreground)]">
                            Balcão
                          </span>
                        )}
                        {isFullyPaid ? (
                          <span className="rounded-full bg-[var(--status-pronto-bg)] px-2.5 py-0.5 text-xs font-extrabold text-[var(--status-pronto-fg)]">
                            Pago
                          </span>
                        ) : isPartiallyPaid ? (
                          <span className="rounded-full bg-[var(--status-preparando-bg)] px-2.5 py-0.5 text-xs font-extrabold text-[var(--status-preparando-fg)]">
                            Pago parcial
                          </span>
                        ) : (
                          <span className="rounded-full bg-[var(--status-cancelado-bg)] px-2.5 py-0.5 text-xs font-extrabold text-[var(--status-cancelado-fg)]">
                            Não pago
                          </span>
                        )}
                      </div>
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-extrabold sm:px-4 sm:text-sm ${waitToneClass}`}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      {waitLabel}
                    </span>
                  </div>

                  {/* Itens com texto grande */}
                  <ul className="mt-4 flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 sm:p-4">
                    {pedido.itens.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-start justify-between gap-2 text-base font-bold text-[var(--foreground)] sm:text-lg"
                      >
                        <span className="min-w-0 break-words">
                          <span className="mr-1.5 inline-block rounded-lg bg-[var(--brand-primary)] px-2 py-0.5 text-sm font-black text-[var(--brand-primary-foreground)] sm:text-base">
                            {item.quantidade}x
                          </span>
                          {item.nomeSnapshot}
                        </span>
                        <span className="shrink-0 text-sm font-semibold text-[var(--muted-foreground)] sm:text-base">
                          {formatCurrency(item.precoSnapshot * item.quantidade)}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {pedido.observacao && (
                    <div className="mt-3 break-words rounded-2xl bg-[var(--status-preparando-bg)] px-4 py-3 text-sm font-semibold text-[var(--status-preparando-fg)] sm:text-base">
                      Obs: {pedido.observacao}
                    </div>
                  )}
                </div>

                {/* Total e botões grandes */}
                <div className="flex flex-col gap-3 border-t border-[var(--border)] pt-4">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-bold text-[var(--muted-foreground)]">
                      {isFullyPaid
                        ? "Já pago"
                        : isPartiallyPaid
                        ? "Parcialmente pago"
                        : "Em aberto · Não pago"}
                    </span>
                    <span className="text-2xl font-black text-[var(--foreground)]">
                      {formatCurrency(pedido.total)}
                    </span>
                  </div>

                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <Button
                      size="xl"
                      className="flex-1"
                      disabled={isBusy}
                      onClick={() =>
                        void handleStatusChange(
                          pedido.id,
                          pedido.numero,
                          "ENTREGUE"
                        )
                      }
                    >
                      {isBusy ? (
                        <Loader2 className="h-5 w-5 animate-spin" />
                      ) : (
                        <Check className="h-5 w-5" />
                      )}
                      Entregue
                    </Button>

                    {!confirmingCancel ? (
                      <Button
                        variant="outline"
                        size="xl"
                        disabled={isBusy}
                        onClick={() => setConfirmCancelId(pedido.id)}
                        className="border-[var(--destructive)]/40 text-[var(--destructive)] hover:bg-[var(--status-cancelado-bg)]"
                      >
                        <XCircle className="h-5 w-5" />
                        Cancelar
                      </Button>
                    ) : (
                      <div className="flex flex-1 gap-2">
                        <Button
                          variant="destructive"
                          size="xl"
                          className="flex-1"
                          disabled={isBusy}
                          onClick={() =>
                            void handleStatusChange(
                              pedido.id,
                              pedido.numero,
                              "CANCELADO"
                            )
                          }
                        >
                          Confirmar
                        </Button>
                        <Button
                          variant="outline"
                          size="xl"
                          disabled={isBusy}
                          onClick={() => setConfirmCancelId(null)}
                        >
                          Voltar
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
