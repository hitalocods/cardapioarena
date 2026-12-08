import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth";
import { OPEN_ORDER_STATUSES } from "@/lib/format";
import {
  buildPanelCursor,
  fetchPanelCursorProbe,
} from "@/lib/polling-cursor";

export async function GET(request: Request) {
  const auth = await requireRole("DONO", "ATENDENTE");
  if (auth.response) return auth.response;

  const { searchParams } = new URL(request.url);
  const onlyOpen = searchParams.get("abertos") !== "false";
  const desde = searchParams.get("desde")?.trim() || null;

  try {
    // Única consulta agregada leve para detectar qualquer alteração no painel
    const probe = await fetchPanelCursorProbe(db);
    const scope = `pedidos:${onlyOpen ? "open" : "all"}`;
    const cursor = buildPanelCursor(probe, scope);
    const lastChangedAt = probe.maxUpdatedAt
      ? probe.maxUpdatedAt.toISOString()
      : null;

    if (desde && desde === cursor) {
      return new NextResponse(null, {
        status: 204,
        headers: {
          "Cache-Control": "no-store",
          "X-Polling-Cursor": cursor,
        },
      });
    }

    const pedidos = await db.pedido.findMany({
      where: onlyOpen ? { status: { in: OPEN_ORDER_STATUSES } } : undefined,
      orderBy: { createdAt: "desc" },
      take: onlyOpen ? 100 : 150,
      include: {
        itens: {
          orderBy: { id: "asc" },
        },
      },
    });

    return NextResponse.json(
      {
        pedidos,
        cursor,
        hasOpenOrders: probe.openOrders > 0,
        lastChangedAt,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Erro ao listar pedidos no admin:", error);
    return NextResponse.json(
      { error: "Erro ao buscar pedidos." },
      { status: 500 }
    );
  }
}
