import type { PrismaClient } from "@prisma/client";

export interface PanelCursorProbe {
  maxUpdatedAt: Date | null;
  openOrders: number;
  totalPedidos: number;
  canceledPedidos: number;
  itemCount: number;
  itemQtySum: number;
  itemSubtotalSum: number;
  itemPaidCount: number;
  openComandas: number;
  totalComandas: number;
  pediuContaCount: number;
  activePagamentosCount: number;
  activePagamentosSum: number;
  estornadoPagamentosCount: number;
}

/**
 * Monta um cursor determinístico que muda em qualquer alteração exibida no painel:
 * novo pedido, mudança de status, item adicionado/removido/editado, pagamento,
 * estorno, comanda fechada/reaberta e pedido de conta.
 */
export function buildPanelCursor(
  probe: PanelCursorProbe,
  scope: string
): string {
  const ts =
    probe.maxUpdatedAt && probe.maxUpdatedAt.getTime() > 0
      ? probe.maxUpdatedAt.toISOString()
      : "0";
  return [
    ts,
    probe.openOrders,
    probe.totalPedidos,
    probe.canceledPedidos,
    probe.itemCount,
    probe.itemQtySum,
    probe.itemSubtotalSum,
    probe.itemPaidCount,
    probe.openComandas,
    probe.totalComandas,
    probe.pediuContaCount,
    probe.activePagamentosCount,
    probe.activePagamentosSum,
    probe.estornadoPagamentosCount,
    scope,
  ].join("|");
}

interface RawProbeRow {
  maxUpdatedAt: Date | null;
  openOrders: bigint;
  totalPedidos: bigint;
  canceledPedidos: bigint;
  itemCount: bigint;
  itemQtySum: bigint;
  itemSubtotalSum: bigint;
  itemPaidCount: bigint;
  openComandas: bigint;
  totalComandas: bigint;
  pediuContaCount: bigint;
  activePagamentosCount: bigint;
  activePagamentosSum: bigint;
  estornadoPagamentosCount: bigint;
}

/**
 * Executa uma única consulta agregada leve para detectar qualquer alteração
 * antes de rodar queries pesadas com joins.
 */
export async function fetchPanelCursorProbe(
  db: PrismaClient
): Promise<PanelCursorProbe> {
  const [row] = await db.$queryRaw<RawProbeRow[]>`
    SELECT
      GREATEST(
        COALESCE((SELECT MAX("updatedAt") FROM "Comanda"), TIMESTAMPTZ '1970-01-01 00:00:00+00'),
        COALESCE((SELECT MAX("updatedAt") FROM "Pedido"), TIMESTAMPTZ '1970-01-01 00:00:00+00'),
        COALESCE((SELECT MAX("updatedAt") FROM "Pagamento"), TIMESTAMPTZ '1970-01-01 00:00:00+00')
      ) AS "maxUpdatedAt",
      (SELECT COUNT(*) FROM "Pedido" WHERE "status" IN ('RECEBIDO', 'PREPARANDO', 'PRONTO')) AS "openOrders",
      (SELECT COUNT(*) FROM "Pedido") AS "totalPedidos",
      (SELECT COUNT(*) FROM "Pedido" WHERE "status" = 'CANCELADO') AS "canceledPedidos",
      (SELECT COUNT(*) FROM "ItemPedido") AS "itemCount",
      (SELECT COALESCE(SUM("quantidade"), 0) FROM "ItemPedido") AS "itemQtySum",
      (SELECT COALESCE(SUM("precoSnapshot" * "quantidade"), 0) FROM "ItemPedido") AS "itemSubtotalSum",
      (SELECT COUNT("pagamentoId") FROM "ItemPedido") AS "itemPaidCount",
      (SELECT COUNT(*) FROM "Comanda" WHERE "status" = 'ABERTA' AND "arquivada" = false) AS "openComandas",
      (SELECT COUNT(*) FROM "Comanda" WHERE "arquivada" = false) AS "totalComandas",
      (SELECT COUNT(*) FROM "Comanda" WHERE "status" = 'ABERTA' AND "arquivada" = false AND "pediuConta" = true) AS "pediuContaCount",
      (SELECT COUNT(*) FROM "Pagamento" WHERE "status" = 'ATIVO') AS "activePagamentosCount",
      (SELECT COALESCE(SUM("valor"), 0) FROM "Pagamento" WHERE "status" = 'ATIVO') AS "activePagamentosSum",
      (SELECT COUNT(*) FROM "Pagamento" WHERE "status" = 'ESTORNADO') AS "estornadoPagamentosCount"
  `;

  return {
    maxUpdatedAt:
      row?.maxUpdatedAt && row.maxUpdatedAt.getTime() > 0
        ? row.maxUpdatedAt
        : null,
    openOrders: Number(row?.openOrders ?? 0),
    totalPedidos: Number(row?.totalPedidos ?? 0),
    canceledPedidos: Number(row?.canceledPedidos ?? 0),
    itemCount: Number(row?.itemCount ?? 0),
    itemQtySum: Number(row?.itemQtySum ?? 0),
    itemSubtotalSum: Number(row?.itemSubtotalSum ?? 0),
    itemPaidCount: Number(row?.itemPaidCount ?? 0),
    openComandas: Number(row?.openComandas ?? 0),
    totalComandas: Number(row?.totalComandas ?? 0),
    pediuContaCount: Number(row?.pediuContaCount ?? 0),
    activePagamentosCount: Number(row?.activePagamentosCount ?? 0),
    activePagamentosSum: Number(row?.activePagamentosSum ?? 0),
    estornadoPagamentosCount: Number(row?.estornadoPagamentosCount ?? 0),
  };
}
