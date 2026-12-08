"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChefHat,
  MapPin,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  formatCurrency,
  formatTimeBR,
  isOpenOrderStatus,
  PEDIDO_STATUS_STYLES,
} from "@/lib/format";
import type { PublicPedidoDTO } from "@/lib/orders";

export function PedidoTracker({
  initialPedido,
}: {
  initialPedido: PublicPedidoDTO;
}) {
  const [pedido, setPedido] = React.useState<PublicPedidoDTO>(initialPedido);
  const [refreshing, setRefreshing] = React.useState(false);

  const fetchLatest = React.useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch(`/api/pedidos/${pedido.id}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { pedido?: PublicPedidoDTO };
      if (data.pedido) {
        setPedido(data.pedido);
      }
    } catch {
      // Ignora erro transitório de polling
    } finally {
      setRefreshing(false);
    }
  }, [pedido.id]);

  const isOpen = isOpenOrderStatus(pedido.status);

  React.useEffect(() => {
    // Polling de 8s somente enquanto o pedido estiver aberto e a aba visível; para em ENTREGUE ou CANCELADO
    if (!isOpen) return;

    let cancelled = false;
    let timer: number | null = null;
    let inFlight = false;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      if (cancelled || document.visibilityState !== "visible") return;
      timer = window.setTimeout(() => {
        void runFetch();
      }, 8_000);
    };

    const runFetch = async () => {
      if (cancelled || inFlight || document.visibilityState !== "visible") {
        return;
      }
      inFlight = true;
      clearTimer();
      try {
        await fetchLatest();
      } finally {
        inFlight = false;
        scheduleNext();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void runFetch();
      } else {
        clearTimer();
      }
    };

    scheduleNext();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isOpen, fetchLatest]);

  const isCancelado = pedido.status === "CANCELADO";
  const statusStyle = isCancelado
    ? PEDIDO_STATUS_STYLES.CANCELADO
    : {
        bg: "var(--brand-primary-soft)",
        fg: "var(--brand-primary-foreground)",
      };

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-4 px-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))] sm:px-4 sm:py-6">
      {/* Topo */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={pedido.mesaNumero !== null ? `/mesa/${pedido.mesaNumero}` : "/"}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--border)] bg-white/80 px-3.5 py-2 text-sm font-semibold text-[var(--foreground)] shadow-xs hover:bg-white sm:min-h-9"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar ao cardápio
        </Link>

        {isOpen && (
          <button
            type="button"
            onClick={() => void fetchLatest()}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--border)] bg-white/80 px-3.5 py-2 text-xs font-semibold text-[var(--muted-foreground)] hover:bg-white cursor-pointer sm:min-h-9"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            Atualizar
          </button>
        )}
      </div>

      {/* Card principal */}
      <section className="glass-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
              Arena Home Beach
            </p>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-[var(--foreground)] sm:text-3xl">
              Pedido #{pedido.numero}
            </h1>
            <p className="mt-1 flex items-start gap-1.5 text-sm text-[var(--muted-foreground)]">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary-strong)]" />
              <span className="min-w-0 break-words">
                {pedido.nomeCliente} ·{" "}
                <strong>
                  {pedido.mesaNumero !== null
                    ? `Mesa ${pedido.mesaNumero}`
                    : "Balcão"}
                </strong>{" "}
                · {formatTimeBR(pedido.createdAt)}
              </span>
            </p>
          </div>

          <span
            className="inline-flex items-center rounded-full px-4 py-1.5 text-sm font-bold"
            style={{
              backgroundColor: statusStyle.bg,
              color: statusStyle.fg,
            }}
          >
            {isCancelado ? "Cancelado" : "Enviado para a cozinha"}
          </span>
        </div>

        {isCancelado ? (
          <div className="mt-6 flex items-center gap-3 rounded-2xl bg-[var(--status-cancelado-bg)] p-4 text-[var(--status-cancelado-fg)]">
            <XCircle className="h-6 w-6 shrink-0" />
            <div>
              <p className="font-bold">Pedido cancelado</p>
              <p className="text-sm opacity-90">
                Caso tenha dúvidas, fale com a equipe no bar da arena.
              </p>
            </div>
          </div>
        ) : (
          <div className="mt-6 flex items-center gap-3.5 rounded-2xl border border-[var(--brand-primary)]/40 bg-[var(--brand-primary-soft)]/70 p-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]">
              <ChefHat className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-base font-extrabold text-[var(--foreground)]">
                Pedido enviado para a cozinha
              </p>
              <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                Seu pedido já foi recebido pela nossa equipe. É só aguardar na
                mesa.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Itens e pagamento */}
      <section className="glass-card p-6">
        <h2 className="text-base font-bold text-[var(--foreground)]">
          Itens do pedido
        </h2>
        <ul className="mt-3 flex flex-col gap-2 text-sm">
          {pedido.itens.map((item) => (
            <li
              key={item.id}
              className="flex items-start justify-between gap-2"
            >
              <span className="min-w-0 break-words font-medium text-[var(--foreground)]">
                {item.quantidade}x {item.nomeSnapshot}
              </span>
              <span className="shrink-0 font-semibold text-[var(--foreground)]">
                {formatCurrency(item.precoSnapshot * item.quantidade)}
              </span>
            </li>
          ))}
        </ul>

        {pedido.observacao && (
          <div className="mt-4 break-words rounded-2xl bg-[var(--surface-subtle)] p-3 text-sm text-[var(--foreground)]">
            <span className="font-semibold">Observação:</span>{" "}
            {pedido.observacao}
          </div>
        )}

        <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-4">
          <div>
            <p className="text-sm font-bold text-[var(--foreground)]">
              Total a pagar na arena
            </p>
            <p className="text-xs text-[var(--muted-foreground)]">
              Acerte no bar ou na entrega
            </p>
          </div>
          <span className="text-2xl font-extrabold text-[var(--brand-primary-strong)]">
            {formatCurrency(pedido.total)}
          </span>
        </div>
      </section>

      <Link
        href={pedido.mesaNumero !== null ? `/mesa/${pedido.mesaNumero}` : "/"}
        className="w-full"
      >
        <Button variant="outline" size="lg" className="w-full">
          Fazer outro pedido
        </Button>
      </Link>
    </div>
  );
}
