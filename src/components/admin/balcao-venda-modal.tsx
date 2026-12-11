"use client";

import * as React from "react";
import type { FormaPagamento } from "@prisma/client";
import {
  Banknote,
  Check,
  Clock,
  CreditCard,
  Loader2,
  Minus,
  Plus,
  QrCode,
  Search,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import type { BalcaoVendaDTO } from "@/app/api/admin/balcao/vendas/route";
import type { ComandaDetailDTO } from "@/lib/comandas";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  FORMA_PAGAMENTO_LABELS,
  FORMAS_PAGAMENTO_ORDEM,
  formatCentavosInput,
  formatCurrency,
  parseCurrencyToCentavos,
} from "@/lib/format";
import { generateIdempotencyKey } from "@/lib/utils";

const RECEBIDO_POR_STORAGE_KEY = "ahb_recebido_por_v1";

interface CatalogProduto {
  id: string;
  nome: string;
  categoria: string;
  preco: number;
  ativo: boolean;
  controlaEstoque: boolean;
  estoque: number;
}

interface PagamentoDraft {
  id: string;
  forma: FormaPagamento | null;
  valorInput: string;
  valorEdited: boolean;
  dinheiroRecebidoInput: string;
}

function FormaIcon({ forma }: { forma: FormaPagamento }) {
  if (forma === "PIX") return <QrCode className="h-4 w-4" />;
  if (forma === "DINHEIRO") return <Banknote className="h-4 w-4" />;
  return <CreditCard className="h-4 w-4" />;
}

function normalizeNameKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

function isQuadraProduto(produto: Pick<CatalogProduto, "categoria">): boolean {
  return produto.categoria.trim().toLowerCase() === "quadras";
}

function produtoPrecisaCozinha(
  produto: Pick<CatalogProduto, "controlaEstoque" | "categoria">
): boolean {
  if (produto.controlaEstoque) return false;
  if (isQuadraProduto(produto)) return false;
  return true;
}

export interface BalcaoTargetComanda {
  id: string;
  clienteNome: string;
  saldo: number;
}

export function BalcaoVendaModal({
  open,
  onOpenChange,
  onSuccess,
  targetComanda = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (
    venda: BalcaoVendaDTO,
    opts?: { pagarDepois?: boolean; comanda?: ComandaDetailDTO | null }
  ) => void;
  targetComanda?: BalcaoTargetComanda | null;
}) {
  const isAddToExistingMode = Boolean(targetComanda);
  const [produtos, setProdutos] = React.useState<CatalogProduto[]>([]);
  const [contasAbertas, setContasAbertas] = React.useState<ComandaDetailDTO[]>(
    []
  );
  const [loadingProdutos, setLoadingProdutos] = React.useState(false);
  const [busca, setBusca] = React.useState("");
  const [categoria, setCategoria] = React.useState("Todos");
  const [cart, setCart] = React.useState<Record<string, number>>({});
  const [quadraPriceInputs, setQuadraPriceInputs] = React.useState<
    Record<string, string>
  >({});
  const [pagarDepois, setPagarDepois] = React.useState(false);
  const [contaDestinoMode, setContaDestinoMode] = React.useState<
    "existente" | "nova" | null
  >(null);
  const [selectedContaId, setSelectedContaId] = React.useState<string | null>(
    null
  );
  const [nomeCliente, setNomeCliente] = React.useState("");
  const [observacao, setObservacao] = React.useState("");
  const [enviarCozinhaOverride, setEnviarCozinhaOverride] = React.useState<
    boolean | null
  >(null);
  const [recebidoPor, setRecebidoPor] = React.useState("");
  const [pagamentos, setPagamentos] = React.useState<PagamentoDraft[]>([
    {
      id: "p1",
      forma: null,
      valorInput: "",
      valorEdited: false,
      dinheiroRecebidoInput: "",
    },
  ]);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const idempotencyKeyRef = React.useRef<string | null>(null);
  const nextDraftSeqRef = React.useRef(2);
  const targetComandaId = targetComanda?.id ?? null;
  const targetComandaRef = React.useRef(targetComanda);

  React.useEffect(() => {
    targetComandaRef.current = targetComanda;
  }, [targetComanda]);

  React.useEffect(() => {
    if (!open) return;

    let active = true;
    idempotencyKeyRef.current = null;
    const initialTarget = targetComandaRef.current;

    const initTimer = window.setTimeout(() => {
      if (!active) return;
      setLoadingProdutos(true);
      setError(null);
      setBusca("");
      setCategoria("Todos");
      setCart({});
      setQuadraPriceInputs({});
      if (initialTarget) {
        setPagarDepois(true);
        setContaDestinoMode("existente");
        setSelectedContaId(initialTarget.id);
        setNomeCliente(initialTarget.clienteNome);
      } else {
        setPagarDepois(false);
        setContaDestinoMode(null);
        setSelectedContaId(null);
        setNomeCliente("");
      }
      setObservacao("");
      setEnviarCozinhaOverride(null);
      setPagamentos([
        {
          id: "p1",
          forma: null,
          valorInput: "",
          valorEdited: false,
          dinheiroRecebidoInput: "",
        },
      ]);
      try {
        const saved = localStorage.getItem(RECEBIDO_POR_STORAGE_KEY);
        if (saved) setRecebidoPor(saved);
      } catch {
        // Ignora erro de localStorage
      }
    }, 0);

    const requests: Promise<Response>[] = [
      fetch("/api/admin/garcom/catalogo", { cache: "no-store" }),
    ];
    if (!initialTarget) {
      requests.push(fetch("/api/admin/balcao/contas", { cache: "no-store" }));
    }

    Promise.all(requests)
      .then(async ([catRes, contasRes]) => {
        if (!active) return;
        if (!catRes.ok) {
          setError("Não foi possível carregar o catálogo.");
          return;
        }
        const data = (await catRes.json()) as { produtos: CatalogProduto[] };
        if (active) {
          setProdutos(data.produtos.filter((p) => p.ativo));
        }
        if (contasRes && contasRes.ok) {
          const cData = (await contasRes.json()) as {
            contas: ComandaDetailDTO[];
          };
          if (active) setContasAbertas(cData.contas);
        }
      })
      .catch(() => {
        if (active) setError("Erro de conexão ao carregar catálogo.");
      })
      .finally(() => {
        if (active) setLoadingProdutos(false);
      });

    return () => {
      active = false;
      window.clearTimeout(initTimer);
    };
  }, [open, targetComandaId]);

  const categorias = React.useMemo(() => {
    const set = new Set<string>(["Todos"]);
    for (const p of produtos) {
      set.add(p.categoria || "Geral");
    }
    return Array.from(set);
  }, [produtos]);

  const filteredProdutos = React.useMemo(() => {
    const q = busca.trim().toLowerCase();
    return produtos.filter((p) => {
      const catOk = categoria === "Todos" || (p.categoria || "Geral") === categoria;
      const qOk = !q || p.nome.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [busca, categoria, produtos]);

  const produtoMap = React.useMemo(
    () => new Map(produtos.map((p) => [p.id, p])),
    [produtos]
  );

  const selectedItems = React.useMemo(() => {
    return Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([produtoId, quantidade]) => {
        const produto = produtoMap.get(produtoId);
        if (!produto) return null;
        const isQuadra = isQuadraProduto(produto);
        const customInput = quadraPriceInputs[produto.id];
        const parsedCustom =
          isQuadra && customInput !== undefined
            ? parseCurrencyToCentavos(customInput)
            : null;
        const hasInvalidPrice =
          isQuadra && customInput !== undefined && parsedCustom === null;
        const precoUnitario =
          isQuadra && parsedCustom !== null ? parsedCustom : produto.preco;
        return {
          produto,
          isQuadra,
          quantidade,
          precoUnitario,
          hasInvalidPrice,
          subtotal: precoUnitario * quantidade,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [cart, produtoMap, quadraPriceInputs]);

  const cartNeedsKitchen = React.useMemo(
    () => selectedItems.some(({ produto }) => produtoPrecisaCozinha(produto)),
    [selectedItems]
  );

  const enviarCozinha =
    enviarCozinhaOverride !== null ? enviarCozinhaOverride : cartNeedsKitchen;

  const totalVenda = React.useMemo(
    () => selectedItems.reduce((acc, item) => acc + item.subtotal, 0),
    [selectedItems]
  );

  // Mantém linha única sincronizada com o total enquanto não editada manualmente
  const effectivePagamentos = React.useMemo(() => {
    if (pagamentos.length === 1 && !pagamentos[0]!.valorEdited) {
      return [
        {
          ...pagamentos[0]!,
          valorCentavos: totalVenda,
          displayValorInput:
            totalVenda > 0 ? formatCentavosInput(totalVenda) : "",
        },
      ];
    }
    return pagamentos.map((p) => ({
      ...p,
      valorCentavos: parseCurrencyToCentavos(p.valorInput) ?? 0,
      displayValorInput: p.valorInput,
    }));
  }, [pagamentos, totalVenda]);

  const totalAlocado = React.useMemo(
    () => effectivePagamentos.reduce((acc, p) => acc + p.valorCentavos, 0),
    [effectivePagamentos]
  );

  const diferenca = totalVenda - totalAlocado;

  const matchingContas = React.useMemo(() => {
    if (isAddToExistingMode) return [];
    const key = normalizeNameKey(nomeCliente);
    if (key.length < 2) return [];
    return contasAbertas.filter(
      (c) => c.clienteNome && normalizeNameKey(c.clienteNome) === key
    );
  }, [contasAbertas, isAddToExistingMode, nomeCliente]);

  const suggestedContas = React.useMemo(() => {
    if (isAddToExistingMode) return [];
    const key = normalizeNameKey(nomeCliente);
    if (!key) return contasAbertas;
    return contasAbertas.filter(
      (c) => c.clienteNome && normalizeNameKey(c.clienteNome).includes(key)
    );
  }, [contasAbertas, isAddToExistingMode, nomeCliente]);

  const selectedExistingConta = React.useMemo(() => {
    if (!selectedContaId) return null;
    if (targetComanda && targetComanda.id === selectedContaId) {
      return targetComanda;
    }
    const found = contasAbertas.find((c) => c.id === selectedContaId);
    if (!found || !found.clienteNome) return null;
    return {
      id: found.id,
      clienteNome: found.clienteNome,
      saldo: found.saldo,
    };
  }, [contasAbertas, selectedContaId, targetComanda]);

  const hasInvalidQuadraPrice = React.useMemo(
    () => selectedItems.some((i) => i.hasInvalidPrice),
    [selectedItems]
  );

  const canSubmit = React.useMemo(() => {
    if (submitting || selectedItems.length === 0 || hasInvalidQuadraPrice) {
      return false;
    }
    if (!isAddToExistingMode && totalVenda <= 0) {
      return false;
    }
    if (isAddToExistingMode) {
      return Boolean(targetComanda?.id);
    }
    if (pagarDepois) {
      if (nomeCliente.trim().length < 2) return false;
      if (matchingContas.length > 0) {
        if (contaDestinoMode === null) return false;
        if (contaDestinoMode === "existente" && !selectedContaId) return false;
      }
      return true;
    }
    if (diferenca !== 0) return false;
    return effectivePagamentos.every(
      (p) => p.forma !== null && p.valorCentavos > 0
    );
  }, [
    contaDestinoMode,
    diferenca,
    effectivePagamentos,
    hasInvalidQuadraPrice,
    isAddToExistingMode,
    matchingContas.length,
    nomeCliente,
    pagarDepois,
    selectedContaId,
    selectedItems.length,
    submitting,
    targetComanda?.id,
    totalVenda,
  ]);

  const resetIdempotency = () => {
    idempotencyKeyRef.current = null;
  };

  const handleQtyDelta = (produto: CatalogProduto, delta: number) => {
    resetIdempotency();
    const current = cart[produto.id] ?? 0;
    const maxAllowed = produto.controlaEstoque ? produto.estoque : 100;
    const next = Math.max(0, Math.min(maxAllowed, current + delta));
    const nextCart = { ...cart };
    if (next === 0) {
      delete nextCart[produto.id];
    } else {
      nextCart[produto.id] = next;
    }
    setCart(nextCart);
    if (Object.keys(nextCart).length === 0) {
      setEnviarCozinhaOverride(null);
    }
  };

  const handleAddPagamento = () => {
    resetIdempotency();
    const id = `p${nextDraftSeqRef.current++}`;
    setPagamentos((prev) => {
      // Se só havia 1 linha em modo automático, fixa seu valor atual antes de adicionar a 2ª
      const normalized =
        prev.length === 1 && !prev[0]!.valorEdited
          ? [
              {
                ...prev[0]!,
                valorInput: totalVenda > 0 ? formatCentavosInput(totalVenda) : "",
                valorEdited: true,
              },
            ]
          : prev;

      const alocado = normalized.reduce(
        (acc, p) => acc + (parseCurrencyToCentavos(p.valorInput) ?? 0),
        0
      );
      const restante = Math.max(0, totalVenda - alocado);
      return [
        ...normalized,
        {
          id,
          forma: null,
          valorInput: restante > 0 ? formatCentavosInput(restante) : "",
          valorEdited: true,
          dinheiroRecebidoInput: "",
        },
      ];
    });
  };

  const handleRemovePagamento = (id: string) => {
    resetIdempotency();
    setPagamentos((prev) => {
      const filtered = prev.filter((p) => p.id !== id);
      if (filtered.length === 0) {
        return [
          {
            id: "p1",
            forma: null,
            valorInput: "",
            valorEdited: false,
            dinheiroRecebidoInput: "",
          },
        ];
      }
      if (filtered.length === 1) {
        return [{ ...filtered[0]!, valorEdited: false, valorInput: "" }];
      }
      return filtered;
    });
  };

  const handleRecebidoPorChange = (val: string) => {
    setRecebidoPor(val);
    resetIdempotency();
    try {
      if (val.trim()) {
        localStorage.setItem(RECEBIDO_POR_STORAGE_KEY, val.trim());
      } else {
        localStorage.removeItem(RECEBIDO_POR_STORAGE_KEY);
      }
    } catch {
      // Ignora erro de localStorage
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setError(null);
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = generateIdempotencyKey();
    }

    const effectivePagarDepois = isAddToExistingMode || pagarDepois;
    const effectiveComandaId = isAddToExistingMode
      ? targetComanda!.id
      : effectivePagarDepois &&
          contaDestinoMode === "existente" &&
          selectedContaId
        ? selectedContaId
        : null;
    const effectiveNome = isAddToExistingMode
      ? targetComanda!.clienteNome
      : nomeCliente.trim() || null;

    try {
      const res = await fetch("/api/admin/balcao/vendas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: idempotencyKeyRef.current,
          nomeCliente: effectiveNome,
          observacao: observacao.trim() || null,
          enviarCozinha,
          recebidoPor: effectivePagarDepois ? null : recebidoPor.trim() || null,
          pagarDepois: effectivePagarDepois,
          ...(effectiveComandaId
            ? { comandaIdExistente: effectiveComandaId }
            : {}),
          itens: selectedItems.map((i) => ({
            produtoId: i.produto.id,
            quantidade: i.quantidade,
            ...(i.isQuadra ? { precoUnitario: i.precoUnitario } : {}),
          })),
          ...(effectivePagarDepois
            ? {}
            : {
                pagamentos: effectivePagamentos.map((p) => ({
                  forma: p.forma,
                  valor: p.valorCentavos,
                })),
              }),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Não foi possível registrar a venda.");
        idempotencyKeyRef.current = null;
        return;
      }

      onSuccess?.(data.venda as BalcaoVendaDTO, {
        pagarDepois: effectivePagarDepois,
        comanda: (data.comanda as ComandaDetailDTO | null) ?? null,
      });
      onOpenChange(false);
    } catch {
      setError("Falha de conexão. Clique novamente para tentar de novo.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      mobileSheet
      closeOnOverlayClick={false}
      closeOnEscape={false}
      title={
        isAddToExistingMode
          ? `Adicionar itens · ${targetComanda!.clienteNome}`
          : "Nova venda de balcão"
      }
      description={
        isAddToExistingMode
          ? "Os itens entram direto nesta conta sem pedir forma de pagamento."
          : "Escolha os itens, a(s) forma(s) de pagamento e registre a venda."
      }
      className="sm:max-w-2xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="block text-xs font-semibold text-[var(--muted-foreground)]">
              {isAddToExistingMode ? "Total a adicionar" : "Total da venda"} (
              {selectedItems.reduce((s, i) => s + i.quantidade, 0)} un.)
            </span>
            <strong className="text-xl font-black text-[var(--foreground)]">
              {formatCurrency(totalVenda)}
            </strong>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              form="balcao-venda-form"
              className="min-h-11"
              disabled={!canSubmit}
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {isAddToExistingMode ? "Adicionando..." : "Registrando..."}
                </>
              ) : (
                <>
                  <Check className="h-4 w-4" />
                  {isAddToExistingMode
                    ? "Adicionar à conta"
                    : pagarDepois
                      ? "Salvar na conta"
                      : "Registrar venda"}
                </>
              )}
            </Button>
          </div>
        </div>
      }
    >
      <form
        id="balcao-venda-form"
        onSubmit={handleSubmit}
        className="flex flex-col gap-4"
      >
        {error && (
          <div className="rounded-2xl bg-[var(--status-cancelado-bg)] px-4 py-3 text-sm font-semibold text-[var(--status-cancelado-fg)]">
            {error}
          </div>
        )}

        {/* Busca e filtro de categoria */}
        <div className="flex flex-col gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" />
            <Input
              placeholder="Buscar item do cardápio..."
              className="min-h-11 pl-10 text-base"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                }
              }}
            />
          </div>

          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {categorias.map((cat) => {
              const active = categoria === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoria(cat)}
                  className={`min-h-11 shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition cursor-pointer sm:min-h-8 ${
                    active
                      ? "bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]"
                      : "border border-[var(--border)] bg-white text-[var(--muted-foreground)]"
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Lista de produtos */}
        {loadingProdutos ? (
          <div className="h-40 animate-pulse rounded-2xl bg-[var(--surface-subtle)]" />
        ) : (
          <div className="max-h-60 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-2">
            {filteredProdutos.length === 0 ? (
              <p className="p-4 text-center text-sm text-[var(--muted-foreground)]">
                Nenhum item encontrado.
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {filteredProdutos.map((prod) => {
                  const qty = cart[prod.id] ?? 0;
                  const outOfStock = prod.controlaEstoque && prod.estoque <= 0;
                  const atMax =
                    prod.controlaEstoque && qty >= prod.estoque;

                  return (
                    <li
                      key={prod.id}
                      className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm ${
                        qty > 0
                          ? "bg-[var(--brand-primary-soft)]/70 border border-[var(--brand-primary-strong)]/40"
                          : "bg-white/90"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-bold text-[var(--foreground)]">
                          {prod.nome}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted-foreground)]">
                          <span className="font-extrabold text-[var(--brand-primary-strong)]">
                            {formatCurrency(prod.preco)}
                            {prod.categoria.trim().toLowerCase() === "quadras"
                              ? "/h"
                              : ""}
                          </span>
                          {prod.controlaEstoque && (
                            <span>
                              · Estoque: <strong>{prod.estoque}</strong>
                            </span>
                          )}
                          {outOfStock && (
                            <Badge variant="destructive">Esgotado</Badge>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-11 w-11 rounded-full sm:h-9 sm:w-9"
                          disabled={qty <= 0}
                          onClick={() => handleQtyDelta(prod, -1)}
                          aria-label={`Remover 1 ${prod.nome}`}
                        >
                          <Minus className="h-4 w-4" />
                        </Button>
                        <span className="min-w-6 text-center text-sm font-black">
                          {qty}
                        </span>
                        <Button
                          type="button"
                          size="icon"
                          className="h-11 w-11 rounded-full sm:h-9 sm:w-9"
                          disabled={outOfStock || atMax}
                          onClick={() => handleQtyDelta(prod, 1)}
                          aria-label={`Adicionar 1 ${prod.nome}`}
                        >
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* Resumo dos itens escolhidos */}
        {selectedItems.length > 0 && (
          <div className="rounded-2xl border border-[var(--border)] bg-white p-3 text-xs">
            <p className="mb-1.5 flex items-center gap-1.5 font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
              <ShoppingBag className="h-3.5 w-3.5" />
              {isAddToExistingMode ? "Itens a adicionar" : "Itens na venda"}
            </p>
            <ul className="flex flex-col gap-2">
              {selectedItems.map((item) => (
                <li
                  key={item.produto.id}
                  className="flex flex-col gap-1.5 rounded-xl bg-[var(--surface-subtle)]/70 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--foreground)]">
                      {item.quantidade}
                      {item.isQuadra ? "h" : "x"} {item.produto.nome}
                    </span>
                    <span className="font-bold whitespace-nowrap">
                      {formatCurrency(item.subtotal)}
                    </span>
                  </div>
                  {item.isQuadra && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label
                        htmlFor={`quadra-preco-${item.produto.id}`}
                        className="text-xs font-semibold text-[var(--muted-foreground)]"
                      >
                        Preço/hora só neste lançamento (R$)
                      </Label>
                      <Input
                        id={`quadra-preco-${item.produto.id}`}
                        inputMode="decimal"
                        className="min-h-11 w-28 bg-white text-right text-base font-bold sm:min-h-9"
                        value={
                          quadraPriceInputs[item.produto.id] ??
                          formatCentavosInput(item.produto.preco)
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          resetIdempotency();
                          setQuadraPriceInputs((prev) => ({
                            ...prev,
                            [item.produto.id]: val,
                          }));
                        }}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {hasInvalidQuadraPrice && (
              <p className="mt-2 text-xs font-bold text-[var(--destructive)]">
                Informe um preço/hora válido (ex: 60,00).
              </p>
            )}
          </div>
        )}

        {/* Modo de registro: Pagar agora vs Pagar depois (oculto quando adicionando a uma conta já escolhida) */}
        {!isAddToExistingMode && (
        <div className="flex flex-col gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                resetIdempotency();
                setPagarDepois(false);
                setContaDestinoMode(null);
                setSelectedContaId(null);
              }}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-extrabold transition cursor-pointer ${
                !pagarDepois
                  ? "border-[var(--brand-primary-strong)] bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)] shadow-xs"
                  : "border-[var(--border)] bg-white text-[var(--foreground)]"
              }`}
            >
              <Check className="h-4 w-4" />
              Pagar agora
            </button>

            <button
              type="button"
              onClick={() => {
                resetIdempotency();
                setPagarDepois(true);
              }}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-extrabold transition cursor-pointer ${
                pagarDepois
                  ? "border-amber-500 bg-[var(--status-preparando-bg)] text-[var(--status-preparando-fg)] shadow-xs"
                  : "border-[var(--border)] bg-white text-[var(--foreground)]"
              }`}
            >
              <Clock className="h-4 w-4" />
              Pagar depois
            </button>
          </div>

          {pagarDepois ? (
            <div className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-white p-3.5">
              <div className="rounded-xl bg-[var(--status-preparando-bg)] px-3 py-2 text-xs font-bold text-[var(--status-preparando-fg)]">
                Deixar na conta · O estoque baixa na hora, mas o valor{" "}
                <strong>não entra no financeiro</strong> até ser pago.
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="balcao-cliente-fiado">
                  Nome do cliente{" "}
                  <span className="text-[var(--destructive)]">*</span>
                </Label>
                <Input
                  id="balcao-cliente-fiado"
                  placeholder="Ex: Marcelo"
                  className="min-h-11 text-base"
                  value={nomeCliente}
                  onChange={(e) => {
                    setNomeCliente(e.target.value);
                    setContaDestinoMode(null);
                    setSelectedContaId(null);
                    resetIdempotency();
                  }}
                />
              </div>

              {selectedExistingConta && contaDestinoMode === "existente" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--brand-primary-strong)] bg-[var(--brand-primary-soft)]/70 px-3 py-2.5 text-xs font-bold text-[var(--brand-primary-foreground)]">
                  <span>
                    Adicionando na conta existente de{" "}
                    <strong>{selectedExistingConta.clienteNome}</strong> (Saldo:{" "}
                    {formatCurrency(selectedExistingConta.saldo)})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      resetIdempotency();
                      setContaDestinoMode("nova");
                      setSelectedContaId(null);
                    }}
                    className="min-h-9 rounded-lg border border-[var(--brand-primary-strong)]/40 bg-white px-2.5 text-xs font-extrabold text-[var(--foreground)] hover:bg-white/80 cursor-pointer"
                  >
                    Criar conta nova
                  </button>
                </div>
              ) : (
                suggestedContas.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                      Contas em aberto ({suggestedContas.length}) — toque para
                      adicionar direto
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {suggestedContas.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            resetIdempotency();
                            setNomeCliente(c.clienteNome ?? "");
                            setContaDestinoMode("existente");
                            setSelectedContaId(c.id);
                          }}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-bold text-[var(--foreground)] transition hover:border-[var(--brand-primary-strong)] hover:bg-[var(--brand-primary-soft)]/60 cursor-pointer"
                        >
                          <span>{c.clienteNome}</span>
                          <span className="text-[11px] font-semibold text-[var(--muted-foreground)]">
                            · {formatCurrency(c.saldo)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}

              {matchingContas.length > 0 &&
                contaDestinoMode !== "existente" && (
                  <div className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50/70 p-3">
                    <p className="text-xs font-extrabold text-amber-900">
                      Já existe{" "}
                      {matchingContas.length === 1
                        ? "uma conta aberta"
                        : `${matchingContas.length} contas abertas`}{" "}
                      com esse nome. Escolha como lançar:
                    </p>

                    {matchingContas.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          resetIdempotency();
                          setContaDestinoMode("existente");
                          setSelectedContaId(c.id);
                        }}
                        className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-left text-xs font-bold text-[var(--foreground)] transition hover:border-[var(--brand-primary-strong)] hover:bg-[var(--brand-primary-soft)]/50 cursor-pointer"
                      >
                        <span>
                          Adicionar na conta existente de{" "}
                          <strong>{c.clienteNome}</strong>
                        </span>
                        <span>Saldo: {formatCurrency(c.saldo)}</span>
                      </button>
                    ))}

                    <button
                      type="button"
                      onClick={() => {
                        resetIdempotency();
                        setContaDestinoMode("nova");
                        setSelectedContaId(null);
                      }}
                      className={`flex min-h-11 items-center justify-center rounded-xl border px-3 py-2 text-xs font-bold transition cursor-pointer ${
                        contaDestinoMode === "nova"
                          ? "border-[var(--brand-primary-strong)] bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]"
                          : "border-dashed border-[var(--border)] bg-white text-[var(--foreground)]"
                      }`}
                    >
                      + Criar nova conta separada para {nomeCliente.trim()}
                    </button>
                  </div>
                )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-sm font-extrabold">
                  Forma(s) de pagamento{" "}
                  <span className="text-[var(--destructive)]">*</span>
                </Label>
                {totalVenda > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddPagamento}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar outra forma
                  </Button>
                )}
              </div>

              {effectivePagamentos.map((pag, idx) => {
                const recebidoCentavos = parseCurrencyToCentavos(
                  pag.dinheiroRecebidoInput
                );
                return (
                  <div
                    key={pag.id}
                    className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-white p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[var(--muted-foreground)]">
                        Pagamento {idx + 1}
                      </span>
                      {effectivePagamentos.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemovePagamento(pag.id)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--destructive)] hover:underline cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remover
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {FORMAS_PAGAMENTO_ORDEM.map((forma) => {
                        const active = pag.forma === forma;
                        return (
                          <button
                            key={forma}
                            type="button"
                            onClick={() => {
                              resetIdempotency();
                              setPagamentos((prev) =>
                                prev.map((item) =>
                                  item.id === pag.id ? { ...item, forma } : item
                                )
                              );
                            }}
                            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-bold transition cursor-pointer ${
                              active
                                ? "border-[var(--brand-primary-strong)] bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]"
                                : "border-[var(--border)] bg-white text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                            }`}
                          >
                            <FormaIcon forma={forma} />
                            {FORMA_PAGAMENTO_LABELS[forma]}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-col gap-1">
                      <Label
                        htmlFor={`balcao-valor-${pag.id}`}
                        className="text-xs"
                      >
                        Valor desta forma (R$)
                      </Label>
                      <Input
                        id={`balcao-valor-${pag.id}`}
                        inputMode="decimal"
                        placeholder="0,00"
                        className="min-h-11 text-base"
                        value={pag.displayValorInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          resetIdempotency();
                          setPagamentos((prev) =>
                            prev.map((item) =>
                              item.id === pag.id
                                ? { ...item, valorInput: val, valorEdited: true }
                                : item
                            )
                          );
                        }}
                      />
                    </div>

                    {pag.forma === "DINHEIRO" && (
                      <div className="rounded-xl bg-[var(--brand-primary-soft)]/50 p-2.5">
                        <Label
                          htmlFor={`balcao-dinheiro-${pag.id}`}
                          className="text-xs"
                        >
                          Valor recebido em dinheiro (opcional — só para troco)
                        </Label>
                        <Input
                          id={`balcao-dinheiro-${pag.id}`}
                          inputMode="decimal"
                          placeholder="Ex: 50,00"
                          className="mt-1 min-h-11 bg-white text-base"
                          value={pag.dinheiroRecebidoInput}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPagamentos((prev) =>
                              prev.map((item) =>
                                item.id === pag.id
                                  ? { ...item, dinheiroRecebidoInput: val }
                                  : item
                              )
                            );
                          }}
                        />
                        {recebidoCentavos !== null && pag.valorCentavos > 0 && (
                          <p className="mt-1 text-xs font-bold">
                            {recebidoCentavos >= pag.valorCentavos ? (
                              <span className="text-[var(--brand-primary-strong)]">
                                Troco:{" "}
                                {formatCurrency(
                                  recebidoCentavos - pag.valorCentavos
                                )}
                              </span>
                            ) : (
                              <span className="text-[var(--destructive)]">
                                Falta:{" "}
                                {formatCurrency(
                                  pag.valorCentavos - recebidoCentavos
                                )}
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {totalVenda > 0 && diferenca !== 0 && (
                <p className="text-xs font-bold text-[var(--destructive)]">
                  {diferenca > 0
                    ? `Faltam ${formatCurrency(diferenca)} para completar o total da venda.`
                    : `Os pagamentos excedem o total em ${formatCurrency(Math.abs(diferenca))}.`}
                </p>
              )}
            </>
          )}
        </div>
        )}

        {/* Opções da venda */}
        {!isAddToExistingMode && !pagarDepois && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="balcao-cliente">Nome do cliente (opcional)</Label>
              <Input
                id="balcao-cliente"
                placeholder="Ex: Carlos / Balcão"
                className="min-h-11 text-base"
                value={nomeCliente}
                onChange={(e) => {
                  setNomeCliente(e.target.value);
                  resetIdempotency();
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="balcao-recebido-por">Recebido por (opcional)</Label>
              <Input
                id="balcao-recebido-por"
                placeholder="Nome de quem cobrou"
                className="min-h-11 text-base"
                value={recebidoPor}
                onChange={(e) => handleRecebidoPorChange(e.target.value)}
              />
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="balcao-obs">Observação (opcional)</Label>
          <Input
            id="balcao-obs"
            placeholder="Ex: Sem cebola, copo com gelo e limão..."
            className="min-h-11 text-base"
            value={observacao}
            onChange={(e) => {
              setObservacao(e.target.value);
              resetIdempotency();
            }}
          />
        </div>

        <label
          className={`flex min-h-11 items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-sm font-semibold cursor-pointer transition-colors ${
            enviarCozinha
              ? "border-[var(--brand-primary)] bg-[var(--brand-primary-soft)]/50"
              : "border-[var(--border)] bg-[var(--surface-subtle)]"
          }`}
        >
          <input
            type="checkbox"
            checked={enviarCozinha}
            onChange={(e) => {
              setEnviarCozinhaOverride(e.target.checked);
              resetIdempotency();
            }}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--brand-primary-strong)]"
          />
          <span>
            Enviar para a cozinha{" "}
            <span className="block text-xs font-normal text-[var(--muted-foreground)]">
              {enviarCozinha
                ? "Marcado = entra em Pedidos Abertos para a cozinha (desmarque se já entregue)."
                : "Desmarcado automaticamente para bebidas/itens prontos e quadras."}
            </span>
          </span>
        </label>
      </form>
    </Dialog>
  );
}
