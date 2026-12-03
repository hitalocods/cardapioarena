"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowLeftRight,
  BellRing,
  Check,
  CheckCircle2,
  ClipboardPlus,
  Loader2,
  Minus,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import type {
  ComandaDetailDTO,
  ComandaPessoaDTO,
  ComandaSummaryDTO,
} from "@/lib/comandas";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency } from "@/lib/format";
import { formatBrPhoneMask } from "@/lib/phone";
import { generateIdempotencyKey } from "@/lib/utils";

const LANCADO_POR_STORAGE_KEY = "ahb_lancado_por_v1";

interface MesaItem {
  id: string;
  numero: number;
  ativa: boolean;
}

interface CatalogProduto {
  id: string;
  nome: string;
  categoria: string;
  preco: number;
  ativo: boolean;
  controlaEstoque: boolean;
  estoque: number;
}

function produtoPrecisaCozinha(
  produto: Pick<CatalogProduto, "controlaEstoque" | "categoria">
): boolean {
  if (produto.controlaEstoque) return false;
  if (produto.categoria.trim().toLowerCase() === "quadras") return false;
  return true;
}

export function GarcomTab({
  onOrderCreated,
  onOpenComanda,
}: {
  onOrderCreated?: () => void;
  onOpenComanda?: (comandaId: string) => void;
}) {
  const [mesas, setMesas] = React.useState<MesaItem[]>([]);
  const [abertasByMesa, setAbertasByMesa] = React.useState<
    Record<number, ComandaSummaryDTO>
  >({});
  const [produtos, setProdutos] = React.useState<CatalogProduto[]>([]);
  const [loadingInit, setLoadingInit] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);

  const [selectedMesa, setSelectedMesa] = React.useState<number | null>(null);
  const [pessoasMesa, setPessoasMesa] = React.useState<ComandaPessoaDTO[]>([]);
  const [loadingPessoas, setLoadingPessoas] = React.useState(false);

  // Pessoa selecionada: null = Nova pessoa; string = telefone/chave existente
  const [selectedPessoaKey, setSelectedPessoaKey] = React.useState<
    string | null
  >(null);
  const [novoNome, setNovoNome] = React.useState("");
  const [novoTelefone, setNovoTelefone] = React.useState("");

  // Itens do pedido
  const [busca, setBusca] = React.useState("");
  const [categoria, setCategoria] = React.useState("Todos");
  const [cart, setCart] = React.useState<Record<string, number>>({});

  // Opções
  const [enviarCozinhaOverride, setEnviarCozinhaOverride] = React.useState<
    boolean | null
  >(null);
  const [observacao, setObservacao] = React.useState("");
  const [lancadoPor, setLancadoPor] = React.useState("");

  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<{
    message: string;
    mesaNumero: number;
    comandaId?: string;
  } | null>(null);

  const idempotencyKeyRef = React.useRef<string | null>(null);
  const nomeInputRef = React.useRef<HTMLInputElement | null>(null);

  const resetIdempotency = () => {
    idempotencyKeyRef.current = null;
  };

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const saved = localStorage.getItem(LANCADO_POR_STORAGE_KEY);
        if (saved) setLancadoPor(saved);
      } catch {
        // Ignora erro de localStorage
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const loadBaseData = React.useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const [catRes, comRes] = await Promise.all([
        fetch("/api/admin/garcom/catalogo", { cache: "no-store" }),
        fetch("/api/admin/comandas?status=ABERTA", { cache: "no-store" }),
      ]);

      if (catRes.ok) {
        const catJson = (await catRes.json()) as {
          mesas: MesaItem[];
          produtos: CatalogProduto[];
        };
        setMesas(catJson.mesas.filter((m) => m.ativa));
        setProdutos(catJson.produtos.filter((p) => p.ativo));
      } else {
        const catErr = await catRes.json().catch(() => ({}));
        setError(catErr.error ?? "Erro ao carregar mesas e cardápio.");
      }

      if (comRes.ok) {
        const cJson = (await comRes.json()) as { comandas: ComandaSummaryDTO[] };
        const map: Record<number, ComandaSummaryDTO> = {};
        for (const cmd of cJson.comandas) {
          if (cmd.mesaNumero !== null) {
            map[cmd.mesaNumero] = cmd;
          }
        }
        setAbertasByMesa(map);
      }

      if (catRes.ok) {
        setError(null);
      }
    } catch {
      setError("Falha de conexão ao carregar mesas e cardápio.");
    } finally {
      setLoadingInit(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) void loadBaseData(false);
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loadBaseData]);

  const loadPessoasDaComanda = React.useCallback(async (comandaId: string) => {
    setLoadingPessoas(true);
    try {
      const res = await fetch(`/api/admin/comandas/${comandaId}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setPessoasMesa([]);
        return;
      }
      const data = (await res.json()) as { comanda: ComandaDetailDTO };
      setPessoasMesa(data.comanda.pessoas);
    } catch {
      setPessoasMesa([]);
    } finally {
      setLoadingPessoas(false);
    }
  }, []);

  const handleSelectMesa = (mesaNumero: number) => {
    resetIdempotency();
    setError(null);
    setFeedback(null);
    setSelectedMesa(mesaNumero);
    setSelectedPessoaKey(null);
    setNovoNome("");
    setNovoTelefone("");
    setEnviarCozinhaOverride(null);

    const comandaAberta = abertasByMesa[mesaNumero];
    if (comandaAberta) {
      void loadPessoasDaComanda(comandaAberta.id);
    } else {
      setPessoasMesa([]);
      window.setTimeout(() => {
        nomeInputRef.current?.focus();
      }, 40);
    }
  };

  const handleChangeMesa = () => {
    resetIdempotency();
    setSelectedMesa(null);
    setPessoasMesa([]);
    setSelectedPessoaKey(null);
    setNovoNome("");
    setNovoTelefone("");
    setEnviarCozinhaOverride(null);
    setError(null);
  };

  const handleLancadoPorChange = (value: string) => {
    setLancadoPor(value);
    resetIdempotency();
    try {
      if (value.trim()) {
        localStorage.setItem(LANCADO_POR_STORAGE_KEY, value.trim());
      } else {
        localStorage.removeItem(LANCADO_POR_STORAGE_KEY);
      }
    } catch {
      // Ignora erro de localStorage
    }
  };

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
      const catOk =
        categoria === "Todos" || (p.categoria || "Geral") === categoria;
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
        return {
          produto,
          quantidade,
          subtotal: produto.preco * quantidade,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [cart, produtoMap]);

  const totalUnits = React.useMemo(
    () => selectedItems.reduce((acc, i) => acc + i.quantidade, 0),
    [selectedItems]
  );

  const totalCentavos = React.useMemo(
    () => selectedItems.reduce((acc, i) => acc + i.subtotal, 0),
    [selectedItems]
  );

  const cartNeedsKitchen = React.useMemo(
    () => selectedItems.some(({ produto }) => produtoPrecisaCozinha(produto)),
    [selectedItems]
  );

  const enviarCozinha =
    enviarCozinhaOverride !== null ? enviarCozinhaOverride : cartNeedsKitchen;

  const selectedExistingPessoa = React.useMemo(() => {
    if (!selectedPessoaKey) return null;
    return pessoasMesa.find((p) => p.telefone === selectedPessoaKey) ?? null;
  }, [pessoasMesa, selectedPessoaKey]);

  const activeNome = selectedExistingPessoa
    ? selectedExistingPessoa.nome
    : novoNome.trim();

  const submitDisabledReason = React.useMemo(() => {
    if (selectedMesa === null) return "Escolha uma mesa para lançar";
    if (activeNome.length < 2) {
      return "Informe o nome da pessoa (mín. 2 letras)";
    }
    if (selectedItems.length === 0) return "Adicione ao menos 1 item";
    return null;
  }, [activeNome.length, selectedItems.length, selectedMesa]);

  const canSubmit = !submitting && submitDisabledReason === null;

  const handleQtyDelta = (produto: CatalogProduto, delta: number) => {
    resetIdempotency();
    setError(null);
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

  const handleSubmitOrder = async () => {
    if (!canSubmit || selectedMesa === null) return;

    setSubmitting(true);
    setError(null);
    setFeedback(null);

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = generateIdempotencyKey();
    }

    const payload = {
      idempotencyKey: idempotencyKeyRef.current,
      mesaNumero: selectedMesa,
      nomeCliente: activeNome,
      telefone: selectedExistingPessoa
        ? selectedExistingPessoa.telefone
        : novoTelefone.trim() || null,
      observacao: observacao.trim() || null,
      enviarCozinha,
      lancadoPor: lancadoPor.trim() || null,
      itens: selectedItems.map((i) => ({
        produtoId: i.produto.id,
        quantidade: i.quantidade,
      })),
    };

    try {
      const res = await fetch("/api/admin/garcom/pedidos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409) {
          resetIdempotency();
          await loadBaseData(false);
        }
        setError(data.error ?? "Não foi possível lançar o pedido.");
        return;
      }

      const pedidoNumero = data.pedido?.numero;
      const createdPessoaKey = data.pedido?.telefone as string | undefined;
      const cmdId = data.comandaId as string | undefined;
      const targetMesa = selectedMesa;
      const targetNome = activeNome;

      resetIdempotency();
      setCart({});
      setEnviarCozinhaOverride(null);
      setObservacao("");
      setNovoNome("");
      setNovoTelefone("");
      setFeedback({
        message: `Pedido #${pedidoNumero ?? ""} lançado na Mesa ${targetMesa} (${targetNome}) — Não pago (em aberto na comanda).${
          enviarCozinha
            ? " Enviado para a cozinha."
            : " Registrado como entregue."
        }`,
        mesaNumero: targetMesa,
        comandaId: cmdId,
      });

      await loadBaseData(false);
      if (cmdId) {
        await loadPessoasDaComanda(cmdId);
        if (createdPessoaKey) {
          setSelectedPessoaKey(createdPessoaKey);
        }
      }
      onOrderCreated?.();
    } catch {
      setError("Falha de conexão. Toque novamente para reenviar sem duplicar.");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedComanda =
    selectedMesa !== null ? abertasByMesa[selectedMesa] ?? null : null;

  return (
    <section
      className={`flex flex-col gap-4 ${
        selectedMesa !== null
          ? "pb-[calc(6.75rem+env(safe-area-inset-bottom))] lg:pb-8"
          : "pb-8"
      }`}
    >
      {/* Cabeçalho */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-extrabold text-[var(--foreground)]">
            <ClipboardPlus className="h-5 w-5 text-[var(--brand-primary-strong)]" />
            Lançar Pedido (Modo Garçom)
          </h2>
          <p className="text-xs text-[var(--muted-foreground)]">
            Lança itens diretamente na comanda da mesa como{" "}
            <strong>Não pago (em aberto)</strong> para acerto posterior.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void loadBaseData(true);
            if (selectedMesa !== null && abertasByMesa[selectedMesa]) {
              void loadPessoasDaComanda(abertasByMesa[selectedMesa]!.id);
            }
          }}
          disabled={refreshing}
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
          />
          Atualizar
        </Button>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-2xl bg-[var(--status-cancelado-bg)] px-4 py-3 text-sm font-semibold text-[var(--status-cancelado-fg)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--brand-primary-strong)]/35 bg-[var(--brand-primary-soft)] px-4 py-3 text-sm font-bold text-[var(--brand-primary-foreground)]">
          <div className="flex min-w-0 items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary-strong)]" />
            <span className="break-words">{feedback.message}</span>
          </div>
          {feedback.comandaId && onOpenComanda && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onOpenComanda(feedback.comandaId!)}
              className="shrink-0 bg-white"
            >
              <ReceiptText className="h-4 w-4" />
              Abrir comanda da Mesa {feedback.mesaNumero}
            </Button>
          )}
        </div>
      )}

      {/* 1. Seleção da Mesa: grade completa quando nenhuma mesa selecionada; barra compacta quando selecionada */}
      {selectedMesa === null ? (
        <div className="glass-card flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
              1. Escolha a mesa
            </h3>
            <span className="text-xs text-[var(--muted-foreground)]">
              <span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[var(--brand-primary)]" />
              Comanda aberta
            </span>
          </div>

          {loadingInit ? (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="h-16 animate-pulse rounded-2xl bg-[var(--surface-subtle)]"
                />
              ))}
            </div>
          ) : mesas.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">
              Nenhuma mesa ativa cadastrada. Ative mesas na aba Mesas.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6">
              {mesas.map((mesa) => {
                const comanda = abertasByMesa[mesa.numero];
                return (
                  <button
                    key={mesa.id}
                    type="button"
                    onClick={() => handleSelectMesa(mesa.numero)}
                    className={`relative flex min-h-16 flex-col items-center justify-center rounded-2xl border p-2.5 text-center transition active:scale-95 cursor-pointer ${
                      comanda
                        ? "border-[var(--brand-primary)] bg-[var(--brand-primary-soft)]/75 text-[var(--foreground)] hover:bg-[var(--brand-primary-soft)]"
                        : "border-[var(--border)] bg-white/85 text-[var(--foreground)] hover:bg-white"
                    }`}
                  >
                    {comanda?.pediuConta && (
                      <BellRing
                        className="absolute right-1.5 top-1.5 h-3.5 w-3.5 animate-pulse text-amber-600"
                        aria-label="Pediu a conta"
                      />
                    )}
                    <span className="text-[10px] font-bold uppercase opacity-75">
                      Mesa
                    </span>
                    <span className="text-xl font-black leading-tight">
                      {mesa.numero}
                    </span>
                    <span className="mt-0.5 text-[10px] font-semibold opacity-85">
                      {comanda
                        ? `${comanda.qtdPessoas} pess. · ${formatCurrency(
                            comanda.saldo
                          )}`
                        : "Livre"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Barra compacta da mesa selecionada */}
          <div className="glass-card flex flex-wrap items-center justify-between gap-3 p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center rounded-2xl bg-[var(--brand-primary)] px-3.5 py-1.5 text-base font-black text-[var(--brand-primary-foreground)] sm:text-lg">
                MESA {selectedMesa}
              </span>
              {selectedComanda ? (
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[var(--foreground)]">
                  <Badge variant="warning">
                    Comanda aberta · {selectedComanda.qtdPessoas}{" "}
                    {selectedComanda.qtdPessoas === 1 ? "pessoa" : "pessoas"}
                  </Badge>
                  <span className="text-[var(--muted-foreground)]">
                    Saldo em aberto:{" "}
                    <strong className="text-[var(--foreground)]">
                      {formatCurrency(selectedComanda.saldo)}
                    </strong>
                  </span>
                </div>
              ) : (
                <Badge variant="outline">
                  Mesa livre (abrirá nova comanda)
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedComanda && onOpenComanda && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenComanda(selectedComanda.id)}
                >
                  <ReceiptText className="h-4 w-4" />
                  Ver comanda
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleChangeMesa}
              >
                <ArrowLeftRight className="h-4 w-4" />
                Trocar mesa
              </Button>
            </div>
          </div>

          <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-4">
            {/* COLUNA ESQUERDA: Pessoa + Itens */}
            <div className="flex flex-col gap-4">
              {/* 2. Pessoa na Mesa */}
              <div className="glass-card flex flex-col gap-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                    <Users className="h-4 w-4 text-[var(--brand-primary-strong)]" />
                    2. Pessoa na Mesa {selectedMesa}
                  </h3>
                  {loadingPessoas && (
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--muted-foreground)]" />
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {pessoasMesa.map((pessoa) => {
                    const active = selectedPessoaKey === pessoa.telefone;
                    return (
                      <button
                        key={pessoa.telefone}
                        type="button"
                        onClick={() => {
                          resetIdempotency();
                          setSelectedPessoaKey(pessoa.telefone);
                          setError(null);
                        }}
                        className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-bold transition active:scale-95 cursor-pointer ${
                          active
                            ? "border-[var(--brand-primary-strong)] bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)] shadow-xs"
                            : "border-[var(--border)] bg-white text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                        }`}
                      >
                        {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                        <span className="break-words">{pessoa.nome}</span>
                        <span className="text-xs opacity-80">
                          (
                          {pessoa.valorPendente > 0
                            ? `${formatCurrency(pessoa.valorPendente)} em aberto`
                            : "Pago"}
                          )
                        </span>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => {
                      resetIdempotency();
                      setSelectedPessoaKey(null);
                      setError(null);
                      window.setTimeout(() => {
                        nomeInputRef.current?.focus();
                      }, 30);
                    }}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-bold transition active:scale-95 cursor-pointer ${
                      selectedPessoaKey === null
                        ? "border-[var(--brand-primary-strong)] bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)] shadow-xs"
                        : "border-dashed border-[var(--border)] bg-white/80 text-[var(--foreground)] hover:bg-white"
                    }`}
                  >
                    <UserPlus className="h-4 w-4" />
                    Nova pessoa
                  </button>
                </div>

                {selectedPessoaKey === null && (
                  <div className="grid gap-3 pt-1 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="garcom-nome-pessoa">
                        Nome da pessoa{" "}
                        <span className="text-[var(--destructive)]">*</span>
                      </Label>
                      <Input
                        ref={nomeInputRef}
                        id="garcom-nome-pessoa"
                        placeholder="Ex: João"
                        value={novoNome}
                        onChange={(e) => {
                          resetIdempotency();
                          setNovoNome(e.target.value);
                        }}
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="garcom-tel-pessoa">
                        Telefone (opcional)
                      </Label>
                      <Input
                        id="garcom-tel-pessoa"
                        type="tel"
                        inputMode="tel"
                        placeholder="(86) 99999-9999"
                        value={novoTelefone}
                        onChange={(e) => {
                          resetIdempotency();
                          setNovoTelefone(formatBrPhoneMask(e.target.value));
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* 3. Itens do Cardápio */}
              <div className="glass-card flex flex-col gap-3 p-4">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                  3. Escolha os itens
                </h3>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" />
                  <Input
                    placeholder="Buscar item..."
                    className="pl-10"
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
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
                        className={`min-h-11 shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition cursor-pointer sm:min-h-9 ${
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

                {filteredProdutos.length === 0 ? (
                  <p className="py-4 text-center text-sm text-[var(--muted-foreground)]">
                    Nenhum item encontrado.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {filteredProdutos.map((prod) => {
                      const qty = cart[prod.id] ?? 0;
                      const outOfStock =
                        prod.controlaEstoque && prod.estoque <= 0;
                      const atMax =
                        prod.controlaEstoque && qty >= prod.estoque;

                      return (
                        <li
                          key={prod.id}
                          className={`flex items-center justify-between gap-3 rounded-2xl border p-3 transition ${
                            qty > 0
                              ? "border-[var(--brand-primary-strong)] bg-[var(--brand-primary-soft)]/70"
                              : "border-[var(--border)] bg-white/85"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="break-words font-bold text-[var(--foreground)]">
                                {prod.nome}
                              </span>
                              {outOfStock && (
                                <Badge variant="destructive">Esgotado</Badge>
                              )}
                            </div>
                            <p className="text-xs text-[var(--muted-foreground)]">
                              <strong className="text-sm font-extrabold text-[var(--brand-primary-strong)]">
                                {formatCurrency(prod.preco)}
                                {prod.categoria.trim().toLowerCase() === "quadras"
                                  ? "/h"
                                  : ""}
                              </strong>
                              {prod.controlaEstoque && (
                                <span> · Estoque: {prod.estoque}</span>
                              )}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-11 w-11 rounded-full"
                              disabled={qty <= 0}
                              onClick={() => handleQtyDelta(prod, -1)}
                              aria-label={`Remover ${prod.nome}`}
                            >
                              <Minus className="h-4 w-4" />
                            </Button>
                            <span className="min-w-6 text-center text-base font-black">
                              {qty}
                            </span>
                            <Button
                              type="button"
                              size="icon"
                              className="h-11 w-11 rounded-full"
                              disabled={outOfStock || atMax}
                              onClick={() => handleQtyDelta(prod, 1)}
                              aria-label={`Adicionar ${prod.nome}`}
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
            </div>

            {/* COLUNA DIREITA: Resumo, Opções e Envio (sticky no desktop) */}
            <aside className="mt-4 flex flex-col gap-3 lg:sticky lg:top-4 lg:mt-0">
              <div className="glass-card flex flex-col gap-3 p-4">
                <div className="rounded-2xl border border-amber-300 bg-[var(--status-preparando-bg)] px-3.5 py-2.5 text-xs font-bold text-[var(--status-preparando-fg)]">
                  Não pago · Fica em aberto na comanda da Mesa {selectedMesa}
                  <span className="mt-0.5 block font-normal">
                    O cliente paga depois na aba Comandas.
                  </span>
                </div>

                <div>
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                    Resumo do lançamento
                  </h3>
                  <p className="mt-0.5 text-sm font-bold text-[var(--foreground)]">
                    Mesa {selectedMesa} ·{" "}
                    {activeNome || (
                      <span className="text-[var(--destructive)]">
                        Informe o nome da pessoa
                      </span>
                    )}
                  </p>
                </div>

                {selectedItems.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">
                    Nenhum item selecionado ainda.
                  </p>
                ) : (
                  <ul className="flex max-h-60 flex-col gap-1.5 overflow-y-auto pr-1 text-sm">
                    {selectedItems.map(({ produto, quantidade, subtotal }) => (
                      <li
                        key={produto.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-white/80 px-2.5 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-bold text-[var(--foreground)]">
                            {quantidade}x {produto.nome}
                          </p>
                          <p className="text-xs text-[var(--muted-foreground)]">
                            {formatCurrency(subtotal)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleQtyDelta(produto, -quantidade)}
                          aria-label={`Remover todos ${produto.nome}`}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--muted-foreground)] hover:bg-[var(--status-cancelado-bg)] hover:text-[var(--destructive)] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <label
                  className={`flex items-start gap-3 rounded-2xl border p-3 text-xs font-semibold cursor-pointer transition-colors ${
                    enviarCozinha
                      ? "border-[var(--brand-primary)] bg-[var(--brand-primary-soft)]/50"
                      : "border-[var(--border)] bg-[var(--surface-subtle)]"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={enviarCozinha}
                    onChange={(e) => {
                      resetIdempotency();
                      setEnviarCozinhaOverride(e.target.checked);
                    }}
                    className="mt-0.5 h-4 w-4 accent-[var(--brand-primary-strong)]"
                  />
                  <span>
                    <span className="block text-sm font-extrabold text-[var(--foreground)]">
                      Enviar para a cozinha
                    </span>
                    <span className="font-normal text-[var(--muted-foreground)]">
                      {enviarCozinha
                        ? "Marcado = entra na fila da cozinha. Desmarque se já foi entregue na hora."
                        : "Desmarcado automaticamente para bebidas/itens prontos e quadras — entra direto na comanda como entregue (não pago)."}
                    </span>
                  </span>
                </label>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="garcom-obs">Observação (opcional)</Label>
                  <Textarea
                    id="garcom-obs"
                    placeholder="Ex: bem passado, sem cebola, copo com gelo..."
                    value={observacao}
                    onChange={(e) => {
                      resetIdempotency();
                      setObservacao(e.target.value);
                    }}
                    maxLength={300}
                    rows={2}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="garcom-lancado-por">
                    Lançado por (opcional)
                  </Label>
                  <Input
                    id="garcom-lancado-por"
                    placeholder="Seu nome (salvo neste aparelho)"
                    value={lancadoPor}
                    onChange={(e) => handleLancadoPorChange(e.target.value)}
                  />
                </div>

                {error && (
                  <div className="rounded-xl bg-[var(--status-cancelado-bg)] px-3 py-2 text-xs font-semibold text-[var(--status-cancelado-fg)]">
                    {error}
                  </div>
                )}

                <div className="hidden flex-col gap-2 border-t border-[var(--border)] pt-3 lg:flex">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--muted-foreground)]">
                      Total ({totalUnits} {totalUnits === 1 ? "item" : "itens"})
                    </span>
                    <span className="text-xl font-black text-[var(--foreground)]">
                      {formatCurrency(totalCentavos)}
                    </span>
                  </div>

                  {submitDisabledReason && (
                    <p className="text-center text-xs font-semibold text-amber-700">
                      {submitDisabledReason}
                    </p>
                  )}

                  <Button
                    type="button"
                    size="lg"
                    disabled={!canSubmit}
                    onClick={() => void handleSubmitOrder()}
                    className="w-full"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Lançando...
                      </>
                    ) : (
                      <>
                        <ClipboardPlus className="h-4 w-4" />
                        Lançar pedido na Mesa {selectedMesa}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </aside>
          </div>

          {/* Rodapé fixo no mobile/tablet com dica clara e botão */}
          <div className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-7xl px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 lg:hidden">
            <div className="glass-bar flex items-center justify-between gap-3 rounded-[1.5rem] px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-[var(--muted-foreground)]">
                  {submitDisabledReason
                    ? `Mesa ${selectedMesa} · ${submitDisabledReason}`
                    : `Mesa ${selectedMesa} · ${activeNome} · ${totalUnits} ${
                        totalUnits === 1 ? "item" : "itens"
                      } · Não pago`}
                </p>
                <p className="text-xl font-black text-[var(--foreground)]">
                  {formatCurrency(totalCentavos)}
                </p>
              </div>

              <Button
                type="button"
                size="lg"
                disabled={!canSubmit}
                onClick={() => void handleSubmitOrder()}
                className="shrink-0"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Lançando...
                  </>
                ) : (
                  <>
                    <ClipboardPlus className="h-4 w-4" />
                    Lançar pedido
                  </>
                )}
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
