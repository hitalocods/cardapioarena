import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth";
import {
  computeComandaTotals,
  loadComandaDetail,
  lockComandaForUpdate,
} from "@/lib/comandas";

const patchItemSchema = z
  .object({
    itemIds: z
      .array(z.string().trim().min(1))
      .min(1, "Item inválido.")
      .max(100),
    delta: z.union([z.literal(1), z.literal(-1)]).optional(),
    precoUnitario: z
      .number()
      .int("Preço unitário inválido.")
      .min(0, "Preço não pode ser negativo.")
      .max(1000000, "Preço excede o limite permitido.")
      .optional(),
  })
  .refine(
    (d) => d.delta !== undefined || d.precoUnitario !== undefined,
    "Informe a alteração desejada."
  );

const deleteItemSchema = z.object({
  itemIds: z
    .array(z.string().trim().min(1))
    .min(1, "Item inválido.")
    .max(100),
});

class ItemActionError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function recalculateAffectedPedidos(
  tx: Parameters<Parameters<typeof db.$transaction>[0]>[0],
  pedidoIds: string[],
  comandaId: string,
  lockedTipo: "MESA" | "BALCAO",
  executorRole: "DONO" | "ATENDENTE"
) {
  const uniquePedidoIds = Array.from(new Set(pedidoIds));
  for (const pedidoId of uniquePedidoIds) {
    const remaining = await tx.itemPedido.findMany({
      where: { pedidoId },
      select: { precoSnapshot: true, quantidade: true },
    });

    if (remaining.length === 0) {
      await tx.pedido.update({
        where: { id: pedidoId },
        data: {
          status: "CANCELADO",
          total: 0,
          canceladoPorPerfil: executorRole,
        },
      });
    } else {
      const novoTotal = remaining.reduce(
        (acc, it) => acc + it.precoSnapshot * it.quantidade,
        0
      );
      await tx.pedido.update({
        where: { id: pedidoId },
        data: { total: novoTotal },
      });
    }
  }

  // Se a comanda ficou sem nenhum pedido válido e sem pagamentos ativos, fecha-a
  const [validPedidosCount, activePagamentosCount] = await Promise.all([
    tx.pedido.count({
      where: { comandaId, status: { not: "CANCELADO" } },
    }),
    tx.pagamento.count({
      where: { comandaId, status: "ATIVO" },
    }),
  ]);

  if (
    validPedidosCount === 0 &&
    activePagamentosCount === 0 &&
    (lockedTipo === "MESA" || lockedTipo === "BALCAO")
  ) {
    await tx.comanda.update({
      where: { id: comandaId },
      data: {
        status: "FECHADA",
        mesaAberta: null,
        fechadaEm: new Date(),
        pediuConta: false,
        pediuContaDetalhes: null,
        fechadaPorPerfil: executorRole,
      },
    });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole("DONO", "ATENDENTE");
  if (auth.response) return auth.response;
  const executorRole = auth.role;

  const { id: comandaId } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  const parsed = patchItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const uniqueItemIds = Array.from(new Set(parsed.data.itemIds));

  try {
    const comanda = await db.$transaction(
      async (tx) => {
        const locked = await lockComandaForUpdate(tx, comandaId);
        if (!locked) {
          throw new ItemActionError(404, "Comanda não encontrada.");
        }
        if (locked.status !== "ABERTA") {
          throw new ItemActionError(
            409,
            "Não é possível editar itens de uma comanda já fechada."
          );
        }

        const items = await tx.itemPedido.findMany({
          where: {
            id: { in: uniqueItemIds },
            pedido: {
              comandaId,
              status: { not: "CANCELADO" },
            },
          },
          include: {
            produto: {
              select: {
                id: true,
                nome: true,
                categoria: true,
                controlaEstoque: true,
              },
            },
            pedido: {
              select: { id: true, createdAt: true },
            },
          },
          orderBy: [{ pedido: { createdAt: "desc" } }, { id: "desc" }],
        });

        if (items.length !== uniqueItemIds.length) {
          throw new ItemActionError(
            404,
            "Um ou mais itens não pertencem a esta comanda."
          );
        }

        if (items.some((i) => i.pagamentoId !== null)) {
          throw new ItemActionError(
            409,
            "Não é possível alterar item já pago. Estorne o pagamento antes."
          );
        }

        const [allPedidos, activePagamentos] = await Promise.all([
          tx.pedido.findMany({
            where: { comandaId, status: { not: "CANCELADO" } },
            include: { itens: true },
          }),
          tx.pagamento.findMany({
            where: { comandaId, status: "ATIVO" },
          }),
        ]);

        const { total: totalAtual, pago: pagoAtivo } = computeComandaTotals(
          allPedidos,
          activePagamentos
        );

        const target = items[0]!;

        if (parsed.data.precoUnitario !== undefined) {
          const isQuadra = items.every(
            (i) => i.produto?.categoria?.trim().toLowerCase() === "quadras"
          );
          if (!isQuadra) {
            throw new ItemActionError(
              400,
              "O ajuste de preço unitário é permitido apenas para itens da categoria Quadras."
            );
          }

          const newPrice = parsed.data.precoUnitario;
          const oldSubtotal = items.reduce(
            (acc, i) => acc + i.precoSnapshot * i.quantidade,
            0
          );
          const newSubtotal = items.reduce(
            (acc, i) => acc + newPrice * i.quantidade,
            0
          );
          const novoTotalComanda = totalAtual - oldSubtotal + newSubtotal;
          if (novoTotalComanda < pagoAtivo) {
            throw new ItemActionError(
              409,
              "O novo total ficaria menor que o valor já pago nesta comanda. Estorne o pagamento parcial antes."
            );
          }

          await tx.itemPedido.updateMany({
            where: { id: { in: uniqueItemIds } },
            data: { precoSnapshot: newPrice },
          });

          await recalculateAffectedPedidos(
            tx,
            items.map((i) => i.pedidoId),
            comandaId,
            locked.tipo,
            executorRole
          );
        } else if (parsed.data.delta === 1) {
          if (target.produto?.controlaEstoque && target.produtoId) {
            const affected = await tx.$executeRaw`
              UPDATE "Produto"
              SET "estoque" = "estoque" - 1, "updatedAt" = NOW()
              WHERE "id" = ${target.produtoId}
                AND "controlaEstoque" = true
                AND "estoque" >= 1
            `;
            if (affected === 0) {
              throw new ItemActionError(
                409,
                `Sem estoque suficiente para ${target.nomeSnapshot}.`
              );
            }
          }

          await tx.itemPedido.update({
            where: { id: target.id },
            data: { quantidade: target.quantidade + 1 },
          });

          await recalculateAffectedPedidos(
            tx,
            [target.pedidoId],
            comandaId,
            locked.tipo,
            executorRole
          );
        } else if (parsed.data.delta === -1) {
          const novoTotalComanda = totalAtual - target.precoSnapshot;
          if (novoTotalComanda < pagoAtivo) {
            throw new ItemActionError(
              409,
              "Não é possível reduzir porque os pagamentos já registrados superam o novo total. Estorne antes."
            );
          }

          if (target.produto?.controlaEstoque && target.produtoId) {
            await tx.$executeRaw`
              UPDATE "Produto"
              SET "estoque" = "estoque" + 1, "updatedAt" = NOW()
              WHERE "id" = ${target.produtoId}
                AND "controlaEstoque" = true
            `;
          }

          if (target.quantidade > 1) {
            await tx.itemPedido.update({
              where: { id: target.id },
              data: { quantidade: target.quantidade - 1 },
            });
          } else {
            await tx.itemPedido.delete({
              where: { id: target.id },
            });
          }

          await recalculateAffectedPedidos(
            tx,
            [target.pedidoId],
            comandaId,
            locked.tipo,
            executorRole
          );
        }

        return loadComandaDetail(comandaId, tx);
      },
      { maxWait: 20000, timeout: 20000 }
    );

    return NextResponse.json({ comanda });
  } catch (error) {
    if (error instanceof ItemActionError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    console.error("Erro ao alterar item da comanda:", error);
    return NextResponse.json(
      { error: "Não foi possível atualizar o item da comanda." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole("DONO", "ATENDENTE");
  if (auth.response) return auth.response;
  const executorRole = auth.role;

  const { id: comandaId } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  const parsed = deleteItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
      { status: 400 }
    );
  }

  const uniqueItemIds = Array.from(new Set(parsed.data.itemIds));

  try {
    const comanda = await db.$transaction(
      async (tx) => {
        const locked = await lockComandaForUpdate(tx, comandaId);
        if (!locked) {
          throw new ItemActionError(404, "Comanda não encontrada.");
        }
        if (locked.status !== "ABERTA") {
          throw new ItemActionError(
            409,
            "Não é possível excluir itens de uma comanda já fechada."
          );
        }

        const items = await tx.itemPedido.findMany({
          where: {
            id: { in: uniqueItemIds },
            pedido: {
              comandaId,
              status: { not: "CANCELADO" },
            },
          },
          include: {
            produto: {
              select: { id: true, controlaEstoque: true },
            },
          },
        });

        if (items.length !== uniqueItemIds.length) {
          throw new ItemActionError(
            404,
            "Um ou mais itens não pertencem a esta comanda."
          );
        }

        if (items.some((i) => i.pagamentoId !== null)) {
          throw new ItemActionError(
            409,
            "Não é possível excluir item já pago. Estorne o pagamento antes."
          );
        }

        const [allPedidos, activePagamentos] = await Promise.all([
          tx.pedido.findMany({
            where: { comandaId, status: { not: "CANCELADO" } },
            include: { itens: true },
          }),
          tx.pagamento.findMany({
            where: { comandaId, status: "ATIVO" },
          }),
        ]);

        const { total: totalAtual, pago: pagoAtivo } = computeComandaTotals(
          allPedidos,
          activePagamentos
        );
        const subtotalRemovido = items.reduce(
          (acc, i) => acc + i.precoSnapshot * i.quantidade,
          0
        );
        if (totalAtual - subtotalRemovido < pagoAtivo) {
          throw new ItemActionError(
            409,
            "Não é possível excluir este item porque os pagamentos já registrados superam o saldo restante. Estorne o pagamento antes."
          );
        }

        const restockMap = new Map<string, number>();
        for (const item of items) {
          if (item.produtoId && item.produto?.controlaEstoque) {
            restockMap.set(
              item.produtoId,
              (restockMap.get(item.produtoId) ?? 0) + item.quantidade
            );
          }
        }

        const sortedRestock = Array.from(restockMap.entries()).sort((a, b) =>
          a[0].localeCompare(b[0])
        );
        for (const [produtoId, qty] of sortedRestock) {
          await tx.$executeRaw`
            UPDATE "Produto"
            SET "estoque" = "estoque" + ${qty}, "updatedAt" = NOW()
            WHERE "id" = ${produtoId}
              AND "controlaEstoque" = true
          `;
        }

        await tx.itemPedido.deleteMany({
          where: { id: { in: uniqueItemIds } },
        });

        await recalculateAffectedPedidos(
          tx,
          items.map((i) => i.pedidoId),
          comandaId,
          locked.tipo,
          executorRole
        );

        return loadComandaDetail(comandaId, tx);
      },
      { maxWait: 20000, timeout: 20000 }
    );

    return NextResponse.json({ comanda });
  } catch (error) {
    if (error instanceof ItemActionError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    console.error("Erro ao excluir item da comanda:", error);
    return NextResponse.json(
      { error: "Não foi possível excluir o item da comanda." },
      { status: 500 }
    );
  }
}
