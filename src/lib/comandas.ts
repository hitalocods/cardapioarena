import crypto from "node:crypto";
import type {
  AdminPerfil,
  ComandaStatus,
  ComandaTipo,
  FormaPagamento,
  ItemPedido,
  Pagamento,
  PagamentoStatus,
  Pedido,
  PedidoOrigem,
  PedidoStatus,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { db } from "@/lib/db";
import { isOpenOrderStatus, splitEquallyCentavos } from "@/lib/format";

export { splitEquallyCentavos };

export type DbOrTx = PrismaClient | Prisma.TransactionClient;

export interface LockedComandaRow {
  id: string;
  tipo: ComandaTipo;
  mesaNumero: number | null;
  clienteNome: string | null;
  status: ComandaStatus;
  mesaAberta: number | null;
  abertaEm: Date;
  fechadaEm: Date | null;
  pediuConta: boolean;
  pediuContaEm: Date | null;
  pediuContaDetalhes: string | null;
  motivoFechamentoPendente: string | null;
}

export interface ComandaItemDTO {
  id: string;
  itemIds: string[];
  produtoId: string | null;
  produtoCategoria: string | null;
  observacao: string | null;
  pedidoId: string;
  pedidoNumero: number;
  pedidoOrigem: PedidoOrigem;
  lancadoPor: string | null;
  pedidoStatus: PedidoStatus;
  nomeSnapshot: string;
  precoSnapshot: number;
  quantidade: number;
  subtotal: number;
  pagamentoId: string | null;
  pago: boolean;
  createdAt: string;
}

export interface ComandaPessoaDTO {
  telefone: string;
  nome: string;
  itens: ComandaItemDTO[];
  subtotal: number;
  valorPago: number;
  valorPendente: number;
  tudoPago: boolean;
}

export interface ComandaPedidoDTO {
  id: string;
  numero: number;
  origem: PedidoOrigem;
  lancadoPor: string | null;
  nomeCliente: string;
  telefone: string;
  status: PedidoStatus;
  observacao: string | null;
  total: number;
  createdAt: string;
  itens: Array<{
    id: string;
    nomeSnapshot: string;
    precoSnapshot: number;
    quantidade: number;
    pagamentoId: string | null;
  }>;
}

export interface ComandaPagamentoDTO {
  id: string;
  valor: number;
  forma: FormaPagamento;
  pagador: string | null;
  recebidoPor: string | null;
  executadoPorPerfil: AdminPerfil | null;
  status: PagamentoStatus;
  motivoEstorno: string | null;
  estornadoPorPerfil: AdminPerfil | null;
  createdAt: string;
  itensCount: number;
}

export interface ComandaSummaryDTO {
  id: string;
  tipo: ComandaTipo;
  mesaNumero: number | null;
  clienteNome: string | null;
  status: ComandaStatus;
  abertaEm: string;
  fechadaEm: string | null;
  pediuConta: boolean;
  pediuContaEm: string | null;
  pediuContaDetalhes: string | null;
  qtdPessoas: number;
  total: number;
  pago: number;
  saldo: number;
  qtdPedidosAbertosCozinha: number;
}

export interface ComandaDetailDTO extends ComandaSummaryDTO {
  motivoFechamentoPendente: string | null;
  pessoas: ComandaPessoaDTO[];
  pedidos: ComandaPedidoDTO[];
  pagamentos: ComandaPagamentoDTO[];
}

export type ComandaItemWithProduto = ItemPedido & {
  produto?: { categoria: string } | null;
};

export type ComandaWithRelations = {
  id: string;
  tipo: ComandaTipo;
  mesaNumero: number | null;
  clienteNome: string | null;
  status: ComandaStatus;
  mesaAberta: number | null;
  abertaEm: Date;
  fechadaEm: Date | null;
  pediuConta: boolean;
  pediuContaEm: Date | null;
  pediuContaDetalhes: string | null;
  motivoFechamentoPendente: string | null;
  pedidos: Array<Pedido & { itens: ComandaItemWithProduto[] }>;
  pagamentos: Array<
    Pagamento & {
      _count?: { itens: number };
      itens?: Array<{ id: string }>;
    }
  >;
};

/**
 * Garante exatamente 1 comanda ABERTA por mesa em cenários concorrentes.
 * Usa FOR SHARE na leitura (bloqueia contra fechamento simultâneo sem serializar
 * pedidos concorrentes na mesma mesa) e ON CONFLICT ("mesaAberta") DO NOTHING na criação.
 * Se encontrar uma comanda legada já 100% quitada presa como ABERTA, encerra-a
 * antes de abrir uma nova comanda limpa para o novo cliente.
 */
export async function ensureOpenComandaForMesa(
  tx: Prisma.TransactionClient,
  mesaNumero: number
): Promise<{ id: string }> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const existing = await tx.$queryRaw<
      Array<{ id: string; isSettled: boolean }>
    >`
      SELECT
        c."id",
        (
          COALESCE((
            SELECT SUM(ip."precoSnapshot" * ip."quantidade")
            FROM "Pedido" p
            JOIN "ItemPedido" ip ON ip."pedidoId" = p."id"
            WHERE p."comandaId" = c."id"
              AND p."status" <> 'CANCELADO'::"PedidoStatus"
          ), 0) > 0
          AND COALESCE((
            SELECT SUM(pag."valor")
            FROM "Pagamento" pag
            WHERE pag."comandaId" = c."id"
              AND pag."status" = 'ATIVO'::"PagamentoStatus"
          ), 0) >= COALESCE((
            SELECT SUM(ip."precoSnapshot" * ip."quantidade")
            FROM "Pedido" p
            JOIN "ItemPedido" ip ON ip."pedidoId" = p."id"
            WHERE p."comandaId" = c."id"
              AND p."status" <> 'CANCELADO'::"PedidoStatus"
          ), 0)
        ) AS "isSettled"
      FROM "Comanda" c
      WHERE c."mesaAberta" = ${mesaNumero}
        AND c."tipo" = 'MESA'::"ComandaTipo"
        AND c."status" = 'ABERTA'::"ComandaStatus"
      FOR SHARE
    `;

    if (existing[0]?.id) {
      if (existing[0].isSettled) {
        await tx.$executeRaw`
          UPDATE "Comanda"
          SET
            "status" = 'FECHADA'::"ComandaStatus",
            "mesaAberta" = NULL,
            "fechadaEm" = NOW(),
            "pediuConta" = false,
            "pediuContaDetalhes" = NULL,
            "updatedAt" = NOW()
          WHERE "id" = ${existing[0].id}
            AND "status" = 'ABERTA'::"ComandaStatus"
        `;
        continue;
      }

      return { id: existing[0].id };
    }

    const candidateId = `cmd_${crypto.randomBytes(12).toString("hex")}`;
    const inserted = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "Comanda" (
        "id",
        "tipo",
        "mesaNumero",
        "status",
        "mesaAberta",
        "abertaEm",
        "pediuConta",
        "createdAt",
        "updatedAt"
      )
      VALUES (
        ${candidateId},
        'MESA'::"ComandaTipo",
        ${mesaNumero},
        'ABERTA'::"ComandaStatus",
        ${mesaNumero},
        NOW(),
        false,
        NOW(),
        NOW()
      )
      ON CONFLICT ("mesaAberta") DO NOTHING
      RETURNING "id"
    `;

    if (inserted[0]?.id) {
      return { id: inserted[0].id };
    }
  }

  throw new Error(`Não foi possível obter comanda aberta para a mesa ${mesaNumero}.`);
}

/**
 * Reconcilia uma comanda ABERTA legada que já esteja 100% quitada (total > 0 e saldo <= 0),
 * encerrando-a para que novas mesas não sejam mescladas com ela.
 */
export async function reconcileSettledComandaIfNeeded(
  comandaId: string
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const locked = await lockComandaForUpdate(tx, comandaId);
    if (!locked || locked.status !== "ABERTA") {
      return false;
    }
    if (locked.tipo !== "MESA" && locked.clienteNome === null) {
      return false;
    }

    const [pedidos, pagamentosAtivos] = await Promise.all([
      tx.pedido.findMany({
        where: { comandaId, status: { not: "CANCELADO" } },
        include: { itens: true },
      }),
      tx.pagamento.findMany({
        where: { comandaId, status: "ATIVO" },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const { total, saldo } = computeComandaTotals(pedidos, pagamentosAtivos);
    if (total <= 0 || saldo > 0) {
      return false;
    }

    const latestPaymentDate = pagamentosAtivos[0]?.createdAt ?? new Date();

    await tx.comanda.update({
      where: { id: comandaId },
      data: {
        status: "FECHADA",
        mesaAberta: null,
        fechadaEm: latestPaymentDate,
        pediuConta: false,
        pediuContaDetalhes: null,
      },
    });

    return true;
  });
}

export async function lockComandaForUpdate(
  tx: Prisma.TransactionClient,
  comandaId: string
): Promise<LockedComandaRow | null> {
  const rows = await tx.$queryRaw<LockedComandaRow[]>`
    SELECT
      "id",
      "tipo",
      "mesaNumero",
      "clienteNome",
      "status",
      "mesaAberta",
      "abertaEm",
      "fechadaEm",
      "pediuConta",
      "pediuContaEm",
      "pediuContaDetalhes",
      "motivoFechamentoPendente"
    FROM "Comanda"
    WHERE "id" = ${comandaId}
    FOR UPDATE
  `;
  return rows[0] ?? null;
}

export function computeComandaTotals(
  pedidos: Array<Pick<Pedido, "status"> & { itens: Array<Pick<ItemPedido, "precoSnapshot" | "quantidade">> }>,
  pagamentos: Array<Pick<Pagamento, "status" | "valor">>
): { total: number; pago: number; saldo: number } {
  let total = 0;
  for (const pedido of pedidos) {
    if (pedido.status === "CANCELADO") continue;
    for (const item of pedido.itens) {
      total += item.precoSnapshot * item.quantidade;
    }
  }

  let pago = 0;
  for (const pagamento of pagamentos) {
    if (pagamento.status === "ATIVO") {
      pago += pagamento.valor;
    }
  }

  return {
    total,
    pago,
    saldo: total - pago,
  };
}

export function buildComandaSummaryDTO(
  comanda: ComandaWithRelations
): ComandaSummaryDTO {
  const { total, pago, saldo } = computeComandaTotals(
    comanda.pedidos,
    comanda.pagamentos
  );

  const pessoasTelefones = new Set<string>();
  let qtdPedidosAbertosCozinha = 0;

  for (const pedido of comanda.pedidos) {
    if (pedido.status !== "CANCELADO") {
      pessoasTelefones.add(pedido.telefone);
    }
    if (isOpenOrderStatus(pedido.status)) {
      qtdPedidosAbertosCozinha += 1;
    }
  }

  return {
    id: comanda.id,
    tipo: comanda.tipo,
    mesaNumero: comanda.mesaNumero,
    clienteNome: comanda.clienteNome,
    status: comanda.status,
    abertaEm: comanda.abertaEm.toISOString(),
    fechadaEm: comanda.fechadaEm ? comanda.fechadaEm.toISOString() : null,
    pediuConta: comanda.pediuConta,
    pediuContaEm: comanda.pediuContaEm ? comanda.pediuContaEm.toISOString() : null,
    pediuContaDetalhes: comanda.pediuContaDetalhes,
    qtdPessoas: pessoasTelefones.size,
    total,
    pago,
    saldo,
    qtdPedidosAbertosCozinha,
  };
}

export function buildComandaDetailDTO(
  comanda: ComandaWithRelations
): ComandaDetailDTO {
  const summary = buildComandaSummaryDTO(comanda);

  // Agrupar pedidos não cancelados por TELEFONE para manter homônimos separados
  const pessoasMap = new Map<
    string,
    {
      telefone: string;
      nome: string;
      latestCreatedAt: number;
      itens: ComandaItemDTO[];
      unpaidGroups: Map<string, ComandaItemDTO>;
      subtotal: number;
      valorPago: number;
      valorPendente: number;
    }
  >();

  const pedidosOrdenados = [...comanda.pedidos].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
  );

  for (const pedido of pedidosOrdenados) {
    if (pedido.status === "CANCELADO") continue;

    const existing = pessoasMap.get(pedido.telefone);
    const entry = existing ?? {
      telefone: pedido.telefone,
      nome: pedido.nomeCliente,
      latestCreatedAt: pedido.createdAt.getTime(),
      itens: [],
      unpaidGroups: new Map<string, ComandaItemDTO>(),
      subtotal: 0,
      valorPago: 0,
      valorPendente: 0,
    };

    if (pedido.createdAt.getTime() >= entry.latestCreatedAt) {
      entry.nome = pedido.nomeCliente;
      entry.latestCreatedAt = pedido.createdAt.getTime();
    }

    const pedidoObs = pedido.observacao?.trim() || null;

    for (const item of pedido.itens) {
      const subtotal = item.precoSnapshot * item.quantidade;
      const isPaid = item.pagamentoId !== null;
      const produtoCategoria = item.produto?.categoria ?? null;

      if (isPaid) {
        entry.itens.push({
          id: item.id,
          itemIds: [item.id],
          produtoId: item.produtoId,
          produtoCategoria,
          observacao: pedidoObs,
          pedidoId: pedido.id,
          pedidoNumero: pedido.numero,
          pedidoOrigem: pedido.origem,
          lancadoPor: pedido.lancadoPor,
          pedidoStatus: pedido.status,
          nomeSnapshot: item.nomeSnapshot,
          precoSnapshot: item.precoSnapshot,
          quantidade: item.quantidade,
          subtotal,
          pagamentoId: item.pagamentoId,
          pago: true,
          createdAt: pedido.createdAt.toISOString(),
        });
      } else {
        const groupKey = `${
          item.produtoId ?? `snap:${item.nomeSnapshot}`
        }|${item.precoSnapshot}|${pedidoObs ?? ""}`;
        const grouped = entry.unpaidGroups.get(groupKey);
        if (grouped) {
          grouped.quantidade += item.quantidade;
          grouped.subtotal += subtotal;
          grouped.itemIds.push(item.id);
          grouped.pedidoId = pedido.id;
          grouped.pedidoNumero = pedido.numero;
          grouped.pedidoOrigem = pedido.origem;
          grouped.lancadoPor = pedido.lancadoPor ?? grouped.lancadoPor;
          grouped.pedidoStatus = pedido.status;
          grouped.createdAt = pedido.createdAt.toISOString();
        } else {
          const dto: ComandaItemDTO = {
            id: item.id,
            itemIds: [item.id],
            produtoId: item.produtoId,
            produtoCategoria,
            observacao: pedidoObs,
            pedidoId: pedido.id,
            pedidoNumero: pedido.numero,
            pedidoOrigem: pedido.origem,
            lancadoPor: pedido.lancadoPor,
            pedidoStatus: pedido.status,
            nomeSnapshot: item.nomeSnapshot,
            precoSnapshot: item.precoSnapshot,
            quantidade: item.quantidade,
            subtotal,
            pagamentoId: null,
            pago: false,
            createdAt: pedido.createdAt.toISOString(),
          };
          entry.unpaidGroups.set(groupKey, dto);
          entry.itens.push(dto);
        }
      }

      entry.subtotal += subtotal;
      if (isPaid) {
        entry.valorPago += subtotal;
      } else {
        entry.valorPendente += subtotal;
      }
    }

    pessoasMap.set(pedido.telefone, entry);
  }

  const pessoas: ComandaPessoaDTO[] = Array.from(pessoasMap.values())
    .sort((a, b) => b.valorPendente - a.valorPendente || a.nome.localeCompare(b.nome))
    .map((p) => ({
      telefone: p.telefone,
      nome: p.nome,
      itens: p.itens,
      subtotal: p.subtotal,
      valorPago: p.valorPago,
      valorPendente: p.valorPendente,
      tudoPago: p.valorPendente === 0,
    }));

  const pedidos: ComandaPedidoDTO[] = [...comanda.pedidos]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((p) => ({
      id: p.id,
      numero: p.numero,
      origem: p.origem,
      lancadoPor: p.lancadoPor,
      nomeCliente: p.nomeCliente,
      telefone: p.telefone,
      status: p.status,
      observacao: p.observacao,
      total: p.total,
      createdAt: p.createdAt.toISOString(),
      itens: p.itens.map((i) => ({
        id: i.id,
        nomeSnapshot: i.nomeSnapshot,
        precoSnapshot: i.precoSnapshot,
        quantidade: i.quantidade,
        pagamentoId: i.pagamentoId,
      })),
    }));

  const pagamentos: ComandaPagamentoDTO[] = [...comanda.pagamentos]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((pag) => ({
      id: pag.id,
      valor: pag.valor,
      forma: pag.forma,
      pagador: pag.pagador,
      recebidoPor: pag.recebidoPor,
      executadoPorPerfil: pag.executadoPorPerfil,
      status: pag.status,
      motivoEstorno: pag.motivoEstorno,
      estornadoPorPerfil: pag.estornadoPorPerfil,
      createdAt: pag.createdAt.toISOString(),
      itensCount: pag._count?.itens ?? pag.itens?.length ?? 0,
    }));

  return {
    ...summary,
    motivoFechamentoPendente: comanda.motivoFechamentoPendente,
    pessoas,
    pedidos,
    pagamentos,
  };
}

export async function loadComandaDetail(
  comandaId: string,
  client: DbOrTx = db
): Promise<ComandaDetailDTO | null> {
  const comanda = await client.comanda.findUnique({
    where: { id: comandaId },
    include: {
      pedidos: {
        orderBy: { createdAt: "asc" },
        include: {
          itens: {
            orderBy: { id: "asc" },
            include: {
              produto: {
                select: { categoria: true },
              },
            },
          },
        },
      },
      pagamentos: {
        orderBy: { createdAt: "desc" },
        include: {
          _count: { select: { itens: true } },
        },
      },
    },
  });

  if (!comanda) return null;
  return buildComandaDetailDTO(comanda);
}
