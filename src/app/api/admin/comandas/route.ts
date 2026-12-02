import { NextResponse } from "next/server";
import { ComandaStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth";
import {
  buildComandaSummaryDTO,
  reconcileSettledComandaIfNeeded,
} from "@/lib/comandas";

export async function GET(request: Request) {
  const auth = await requireRole("DONO", "ATENDENTE");
  if (auth.response) return auth.response;

  const { searchParams } = new URL(request.url);
  const rawStatus = searchParams.get("status");
  const status: ComandaStatus =
    rawStatus === ComandaStatus.FECHADA
      ? ComandaStatus.FECHADA
      : ComandaStatus.ABERTA;

  try {
    const comandas = await db.comanda.findMany({
      where: { status, tipo: "MESA" },
      orderBy:
        status === ComandaStatus.ABERTA
          ? [{ pediuConta: "desc" }, { abertaEm: "asc" }]
          : [{ fechadaEm: "desc" }],
      take: status === ComandaStatus.ABERTA ? 100 : 50,
      include: {
        pedidos: {
          include: {
            itens: true,
          },
        },
        pagamentos: true,
      },
    });

    const summaries = comandas.map(buildComandaSummaryDTO);

    if (status === ComandaStatus.ABERTA) {
      const settledIds = summaries
        .filter((c) => c.total > 0 && c.saldo <= 0)
        .map((c) => c.id);

      if (settledIds.length > 0) {
        const settledClosedSet = new Set<string>();
        await Promise.all(
          settledIds.map(async (id) => {
            const closed = await reconcileSettledComandaIfNeeded(id);
            if (closed) settledClosedSet.add(id);
          })
        );
        return NextResponse.json(
          {
            comandas: summaries.filter((c) => !settledClosedSet.has(c.id)),
          },
          { headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    return NextResponse.json(
      { comandas: summaries },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Erro ao listar comandas:", error);
    return NextResponse.json(
      { error: "Erro ao buscar comandas." },
      { status: 500 }
    );
  }
}
