"use client";

import * as React from "react";
import {
  Clock,
  DollarSign,
  Loader2,
  Plus,
  RefreshCw,
  Store,
  UserCheck,
  XCircle,
} from "lucide-react";
import type { BalcaoVendaDTO } from "@/app/api/admin/balcao/vendas/route";
import type { ComandaDetailDTO } from "@/lib/comandas";
import type { AdminRole } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  FORMA_PAGAMENTO_LABELS,
  formatCurrency,
  formatDateTimeBR,
  formatTimeBR,
  PEDIDO_STATUS_LABELS,
} from "@/lib/format";

type PeriodoBalcao = "hoje" | "7d" | "30d";
type BalcaoSubView = "pagas" | "abertas";

export function BalcaoTab({
  refreshKey = 0,
  onNewSaleClick,
  onOpenConta,
  role = "DONO",
}: {
  refreshKey?: number;
  onNewSaleClick?: () => void;
  onOpenConta?: (comandaId: string) => void;
  role?: AdminRole;
}) {
  const [subView, setSubView] = React.useState<BalcaoSubView>("pagas");
  const [periodo, setPeriodo] = React.useState<PeriodoBalcao>("hoje");
  const [vendas, setVendas] = React.useState<BalcaoVendaDTO[]>([]);
  const [contas, setContas] = React.useState<ComandaDetailDTO[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<string | null>(null);

  const [cancelTarget, setCancelTarget] = React.useState<BalcaoVendaDTO | null>(
    null
  );
  const [cancelMotivo, setCancelMotivo] = React.useState("");
  const [cancelError, setCancelError] = React.useState<string | null>(null);
  const [submittingCancel, setSubmittingCancel] = React.useState(false);

  const fetchAll = React.useCallback(
    async (targetPeriodo: PeriodoBalcao = periodo, manual = false) => {
      if (manual) setRefreshing(true);
      try {
        const [vendasRes, contasRes] = await Promise.all([
          fetch(`/api/admin/balcao/vendas?periodo=${targetPeriodo}`, {
            cache: "no-store",
          }),
          fetch("/api/admin/balcao/contas", { cache: "no-store" }),
        ]);

        if (!vendasRes.ok) {
          const data = await vendasRes.json().catch(() => ({}));
          setError(data.error ?? "Erro ao carregar vendas de balcão.");
          return;
        }
        const vendasData = (await vendasRes.json()) as {
          vendas: BalcaoVendaDTO[];
        };
        setVendas(vendasData.vendas);

        if (contasRes.ok) {
          const contasData = (await contasRes.json()) as {
            contas: ComandaDetailDTO[];
          };
          setContas(contasData.contas);
        }

        setError(null);
      } catch {
        setError("Falha de conexão ao carregar vendas de balcão.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [periodo]
  );

  React.useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) void fetchAll(periodo, false);
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [fetchAll, periodo, refreshKey]);

  const ativas = React.useMemo(
    () => vendas.filter((v) => !v.cancelada),
    [vendas]
  );
  const totalAtivo = React.useMemo(
    () => ativas.reduce((acc, v) => acc + v.total, 0),
    [ativas]
  );
  const totalContasAbertas = React.useMemo(
    () => contas.reduce((acc, c) => acc + c.saldo, 0),
    [contas]
  );

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget || submittingCancel) return;
    if (cancelMotivo.trim().length < 3) {
      setCancelError("Informe o motivo do cancelamento (mínimo 3 caracteres).");
      return;
    }

    setSubmittingCancel(true);
    setCancelError(null);
    try {
      const res = await fetch(
        `/api/admin/balcao/vendas/${cancelTarget.comandaId}/cancelar`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ motivo: cancelMotivo.trim() }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setCancelError(data.error ?? "Não foi possível cancelar a venda.");
        return;
      }

      setCancelTarget(null);
      setCancelMotivo("");
      setFeedback(
        `Venda #${cancelTarget.numero} cancelada, pagamento estornado e estoque devolvido.`
      );
      await fetchAll(periodo, true);
    } catch {
      setCancelError("Erro de conexão ao cancelar venda.");
    } finally {
      setSubmittingCancel(false);
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="glass-card flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold text-[var(--foreground)]">
              {subView === "pagas"
                ? `Vendas de Balcão ${periodo === "hoje" ? "de Hoje" : ""} (${
                    ativas.length
                  })`
                : `Contas em Aberto — Pagar depois (${contas.length})`}
            </h2>
            <p className="text-xs text-[var(--muted-foreground)]">
              {subView === "pagas" ? (
                <>
                  Total pago no período:{" "}
                  <strong className="text-[var(--foreground)]">
                    {formatCurrency(totalAtivo)}
                  </strong>
                </>
              ) : (
                <>
                  Saldo total a receber:{" "}
                  <strong className="text-[var(--foreground)]">
                    {formatCurrency(totalContasAbertas)}
                  </strong>{" "}
                  · Só entra no caixa quando recebido.
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {subView === "pagas" && role === "DONO" && (
              <div className="flex rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
                {(
                  [
                    { value: "hoje", label: "Hoje" },
                    { value: "7d", label: "7 dias" },
                    { value: "30d", label: "30 dias" },
                  ] as Array<{ value: PeriodoBalcao; label: string }>
                ).map((opt) => {
                  const active = periodo === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setLoading(true);
                        setPeriodo(opt.value);
                      }}
                      className={`min-h-11 rounded-xl px-3 py-1.5 text-xs font-bold transition cursor-pointer sm:min-h-9 ${
                        active
                          ? "bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)] shadow-xs"
                          : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            <Button
              variant="outline"
              size="sm"
              onClick={() => void fetchAll(periodo, true)}
              disabled={refreshing}
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              />
              Atualizar
            </Button>

            {onNewSaleClick && (
              <Button size="sm" onClick={onNewSaleClick}>
                <Plus className="h-4 w-4" />
                Nova venda
              </Button>
            )}
          </div>
        </div>

        {/* Alternador entre Vendas pagas e Contas em aberto */}
        <div className="grid grid-cols-2 rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-1 sm:max-w-md">
          <button
            type="button"
            onClick={() => setSubView("pagas")}
            className={`min-h-11 rounded-xl px-3 py-1.5 text-xs font-bold transition cursor-pointer sm:min-h-9 ${
              subView === "pagas"
                ? "bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)] shadow-xs"
                : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            }`}
          >
            Vendas pagas ({ativas.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView("abertas")}
            className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition cursor-pointer sm:min-h-9 ${
              subView === "abertas"
                ? "bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)] shadow-xs"
                : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            }`}
          >
            <span>Contas em aberto</span>
            {contas.length > 0 && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-black ${
                  subView === "abertas"
                    ? "bg-[var(--brand-primary-foreground)] text-white"
                    : "bg-amber-200 text-amber-900"
                }`}
              >
                {contas.length}
              </span>
            )}
          </button>
        </div>
      </div>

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
        <div className="grid gap-3">
          <div className="glass-card h-28 animate-pulse" />
          <div className="glass-card h-28 animate-pulse" />
        </div>
      ) : subView === "abertas" ? (
        contas.length === 0 ? (
          <div className="glass-card p-10 text-center">
            <UserCheck className="mx-auto h-12 w-12 text-[var(--brand-primary-strong)]" />
            <p className="mt-3 text-lg font-bold text-[var(--foreground)]">
              Nenhuma conta em aberto
            </p>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              Quando registrar uma venda com &ldquo;Pagar depois&rdquo;, a conta
              do cliente aparecerá aqui até ser quitada.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {contas.map((conta) => {
              const parcial = conta.pago > 0 && conta.saldo > 0;
              return (
                <article
                  key={conta.id}
                  className="glass-card flex flex-col gap-3 p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-xl bg-[var(--brand-primary)] px-3 py-1 text-sm font-black text-[var(--brand-primary-foreground)]">
                          {conta.clienteNome ?? "Cliente"}
                        </span>
                        <Badge variant="warning">
                          {parcial ? "Parcialmente paga" : "Aberta · Não paga"}
                        </Badge>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--muted-foreground)]">
                          <Clock className="h-3.5 w-3.5" />
                          Aberta em {formatDateTimeBR(conta.abertaEm)}
                        </span>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-3 text-xs">
                        <span>
                          Total: <strong>{formatCurrency(conta.total)}</strong>
                        </span>
                        {conta.pago > 0 && (
                          <span className="text-[var(--brand-primary-strong)]">
                            Pago: <strong>{formatCurrency(conta.pago)}</strong>
                          </span>
                        )}
                        <span>
                          Restante:{" "}
                          <strong className="text-sm font-black text-[var(--foreground)]">
                            {formatCurrency(conta.saldo)}
                          </strong>
                        </span>
                      </div>
                    </div>

                    {onOpenConta && (
                      <Button
                        size="sm"
                        onClick={() => onOpenConta(conta.id)}
                        className="shrink-0"
                      >
                        <DollarSign className="h-4 w-4" />
                        Receber
                      </Button>
                    )}
                  </div>

                  {/* Lançamentos com data/hora e itens */}
                  <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs">
                    <p className="mb-1.5 font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                      Lançamentos ({conta.pedidos.filter((p) => p.status !== "CANCELADO").length})
                    </p>
                    <ul className="flex flex-col gap-1.5">
                      {conta.pedidos
                        .filter((p) => p.status !== "CANCELADO")
                        .map((ped) => (
                          <li
                            key={ped.id}
                            className="flex flex-wrap items-baseline justify-between gap-2 border-b border-dashed border-[var(--border)]/70 pb-1 last:border-b-0 last:pb-0"
                          >
                            <span className="min-w-0 break-words font-semibold text-[var(--foreground)]">
                              <span className="mr-1.5 font-mono text-[11px] text-[var(--muted-foreground)]">
                                {formatDateTimeBR(ped.createdAt)}
                              </span>
                              ·{" "}
                              {ped.itens
                                .map((i) => `${i.quantidade}x ${i.nomeSnapshot}`)
                                .join(", ")}
                            </span>
                            <strong className="shrink-0">
                              {formatCurrency(ped.total)}
                            </strong>
                          </li>
                        ))}
                    </ul>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : vendas.length === 0 ? (
        <div className="glass-card p-10 text-center">
          <Store className="mx-auto h-12 w-12 text-[var(--brand-primary-strong)]" />
          <p className="mt-3 text-lg font-bold text-[var(--foreground)]">
            Nenhuma venda de balcão neste período
          </p>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            Use o botão &ldquo;Nova venda de balcão&rdquo; no topo do painel para
            lançar uma venda rápida.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {vendas.map((venda) => {
            const formasResumo = venda.pagamentos
              .map(
                (p) =>
                  `${FORMA_PAGAMENTO_LABELS[p.forma]} (${formatCurrency(p.valor)})`
              )
              .join(" + ");
            const recebidoPor = venda.pagamentos.find(
              (p) => p.recebidoPor
            )?.recebidoPor;

            return (
              <article
                key={venda.comandaId}
                className={`glass-card flex flex-col gap-3 p-4 sm:p-5 ${
                  venda.cancelada
                    ? "border border-[var(--destructive)]/30 bg-[var(--status-cancelado-bg)]/35 opacity-85"
                    : ""
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-xl bg-[var(--brand-primary)] px-2.5 py-0.5 text-xs font-black text-[var(--brand-primary-foreground)]">
                        BALCÃO #{venda.numero}
                      </span>
                      <span className="break-words text-base font-extrabold text-[var(--foreground)]">
                        {venda.nomeCliente}
                      </span>
                      <span className="text-xs font-semibold text-[var(--muted-foreground)]">
                        {periodo === "hoje"
                          ? formatTimeBR(venda.createdAt)
                          : formatDateTimeBR(venda.createdAt)}
                      </span>
                      {venda.cancelada ? (
                        <Badge variant="destructive">Cancelada</Badge>
                      ) : venda.status !== "ENTREGUE" ? (
                        <Badge variant="warning">
                          Cozinha: {PEDIDO_STATUS_LABELS[venda.status]}
                        </Badge>
                      ) : (
                        <Badge variant="default">Concluída</Badge>
                      )}
                    </div>

                    <p className="mt-1.5 break-words text-sm font-semibold text-[var(--foreground)]">
                      {venda.itens
                        .map((i) => `${i.quantidade}x ${i.nomeSnapshot}`)
                        .join(" · ")}
                    </p>

                    <p className="mt-1 break-words text-xs text-[var(--muted-foreground)]">
                      Pagamento: <strong>{formasResumo}</strong>
                      {recebidoPor ? ` · Recebido por: ${recebidoPor}` : ""}
                    </p>

                    {venda.observacao && (
                      <p className="mt-1 break-words text-xs text-[var(--muted-foreground)]">
                        Obs: {venda.observacao}
                      </p>
                    )}

                    {venda.cancelada && venda.motivoCancelamento && (
                      <p className="mt-1 break-words text-xs font-semibold text-[var(--status-cancelado-fg)]">
                        Motivo do cancelamento: {venda.motivoCancelamento}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <span
                      className={`text-xl font-black ${
                        venda.cancelada
                          ? "line-through text-[var(--muted-foreground)]"
                          : "text-[var(--foreground)]"
                      }`}
                    >
                      {formatCurrency(venda.total)}
                    </span>

                    {!venda.cancelada && role === "DONO" && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setCancelError(null);
                          setCancelMotivo("");
                          setCancelTarget(venda);
                        }}
                        className="border-[var(--destructive)]/40 text-[var(--destructive)] hover:bg-[var(--status-cancelado-bg)]"
                      >
                        <XCircle className="h-4 w-4" />
                        Cancelar venda
                      </Button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null);
        }}
        title={
          cancelTarget
            ? `Cancelar venda #${cancelTarget.numero}`
            : "Cancelar venda"
        }
        description={
          cancelTarget
            ? `${cancelTarget.nomeCliente} · ${formatCurrency(cancelTarget.total)}`
            : undefined
        }
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCancelTarget(null)}
              disabled={submittingCancel}
            >
              Voltar
            </Button>
            <Button
              type="submit"
              form="cancelar-balcao-form"
              variant="destructive"
              disabled={submittingCancel || cancelMotivo.trim().length < 3}
            >
              {submittingCancel ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Cancelando...
                </>
              ) : (
                "Confirmar cancelamento"
              )}
            </Button>
          </div>
        }
      >
        <form
          id="cancelar-balcao-form"
          onSubmit={handleConfirmCancel}
          className="flex flex-col gap-3"
        >
          {cancelError && (
            <div className="rounded-2xl bg-[var(--status-cancelado-bg)] px-4 py-3 text-sm font-semibold text-[var(--status-cancelado-fg)]">
              {cancelError}
            </div>
          )}
          <p className="text-sm text-[var(--muted-foreground)]">
            A venda será marcada como cancelada, os pagamentos serão estornados e
            os itens retornarão ao estoque automaticamente.
          </p>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="motivo-cancelar-balcao">
              Motivo do cancelamento{" "}
              <span className="text-[var(--destructive)]">*</span>
            </Label>
            <Textarea
              id="motivo-cancelar-balcao"
              placeholder="Ex: Cliente desistiu / lançamento duplicado..."
              value={cancelMotivo}
              onChange={(e) => setCancelMotivo(e.target.value)}
              required
            />
          </div>
        </form>
      </Dialog>
    </section>
  );
}
