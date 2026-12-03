import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth";
import {
  buildComandaDetailDTO,
  reconcileSettledComandaIfNeeded,
} from "@/lib/comandas";

export async function GET() {
  const auth = await requireRole("DONO", "ATENDENTE");
  if (auth.response) return auth.response;

  try {
    const comandas = await db.comanda.findMany({
      where: {
        tipo: "BALCAO",
        status: "ABERTA",
        arquivada: false,
        clienteNome: { not: null },
      },
      orderBy: { abertaEm: "desc" },
      take: 100,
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

    const details = comandas.map(buildComandaDetailDTO);
    const settledIds = details
      .filter((c) => c.total > 0 && c.saldo <= 0)
      .map((c) => c.id);

    if (settledIds.length > 0) {
      const closedSet = new Set<string>();
      await Promise.all(
        settledIds.map(async (id) => {
          const closed = await reconcileSettledComandaIfNeeded(id);
          if (closed) closedSet.add(id);
        })
      );
      return NextResponse.json(
        { contas: details.filter((c) => !closedSet.has(c.id)) },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      { contas: details },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Erro ao listar contas em aberto do balcão:", error);
    return NextResponse.json(
      { error: "Erro ao carregar contas em aberto." },
      { status: 500 }
    );
  }
}
