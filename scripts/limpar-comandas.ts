import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

type ModoLimpeza = "arquivar" | "apagar";

function extractSafeHost(url?: string): string {
  if (!url) return "DESCONHECIDO (DATABASE_URL nao definida)";
  try {
    const parsed = new URL(url);
    return parsed.host || "host-desconhecido";
  } catch {
    return "URL invalida";
  }
}

function formatBRL(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function getFortalezaTodayBounds(): {
  todayStr: string;
  startOfToday: Date;
} {
  const todayStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  return {
    todayStr,
    startOfToday: new Date(`${todayStr}T00:00:00-03:00`),
  };
}

function formatFortaleza(date: Date): string {
  return date.toLocaleString("pt-BR", { timeZone: "America/Fortaleza" });
}

function parseModo(argv: string[]): { modo: ModoLimpeza | null; explicit: boolean } {
  const flag = argv.find((arg) => arg.startsWith("--modo="));
  if (!flag) return { modo: null, explicit: false };
  const value = flag.slice("--modo=".length).trim().toLowerCase();
  if (value === "arquivar" || value === "apagar") {
    return { modo: value, explicit: true };
  }
  throw new Error(
    `Valor invalido para --modo: "${value}". Use --modo=arquivar ou --modo=apagar.`,
  );
}

function makeBackupPath(modo: ModoLimpeza): string {
  const dir = path.join(process.cwd(), "scripts", "backups");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.join(dir, `limpar-comandas-${modo}-${stamp}.json`);
}

async function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes("--apply");
  const parsed = parseModo(argv);

  if (apply && !parsed.explicit) {
    throw new Error(
      "Ao usar --apply, especifique obrigatoriamente --modo=arquivar (Versao A) ou --modo=apagar (Versao B).",
    );
  }

  const modo: ModoLimpeza = parsed.modo ?? "arquivar";
  const host = extractSafeHost(process.env.DATABASE_URL);
  const { todayStr, startOfToday } = getFortalezaTodayBounds();

  console.log("=== LIMPAR COMANDAS ANTERIORES A HOJE ===");
  console.log(`Execucao: ${apply ? "APPLY (ESCRITA)" : "DRY-RUN (somente leitura)"}`);
  console.log(
    `Modo selecionado: ${modo.toUpperCase()} (${modo === "arquivar" ? "Versao A: arquiva comandas, preserva financeiro" : "Versao B: apaga comandas de teste, pedidos e pagamentos"})${!parsed.explicit ? " [padrao para dry-run]" : ""}`,
  );
  console.log(`Banco (host): ${host}`);
  console.log(
    `Data de corte (America/Fortaleza): anterior a ${todayStr} 00:00:00-03:00`,
  );
  console.log("");

  const [allActivePaymentsBefore, oldComandas, todayComandas, orphanOldPedidos] =
    await Promise.all([
      prisma.pagamento.findMany({
        where: { status: "ATIVO" },
        select: { id: true, valor: true, comandaId: true },
      }),
      prisma.comanda.findMany({
        where: {
          createdAt: { lt: startOfToday },
        },
        orderBy: [{ createdAt: "asc" }],
        include: {
          pedidos: {
            orderBy: { createdAt: "asc" },
            include: {
              itens: true,
            },
          },
          pagamentos: {
            orderBy: { createdAt: "asc" },
          },
        },
      }),
      prisma.comanda.findMany({
        where: {
          createdAt: { gte: startOfToday },
        },
        orderBy: [{ createdAt: "asc" }],
        include: {
          pagamentos: true,
        },
      }),
      prisma.pedido.findMany({
        where: {
          comandaId: null,
          createdAt: { lt: startOfToday },
        },
        orderBy: [{ createdAt: "asc" }],
        include: {
          itens: true,
        },
      }),
    ]);

  const totalFinanceiroAntes = allActivePaymentsBefore.reduce(
    (sum, p) => sum + p.valor,
    0,
  );

  const targetComandas =
    modo === "arquivar"
      ? oldComandas.filter((c) => !c.arquivada)
      : oldComandas;

  let oldActivePaymentsSum = 0;
  let oldActivePaymentsCount = 0;

  console.log(
    `Comandas anteriores a ${todayStr}: ${oldComandas.length} encontradas (${targetComandas.length} elegiveis no modo ${modo}):`,
  );
  console.log("");

  for (const comanda of oldComandas) {
    const label =
      comanda.mesaNumero !== null
        ? `Mesa ${comanda.mesaNumero}`
        : comanda.clienteNome
          ? `Conta (${comanda.clienteNome})`
          : `Balcao`;

    const itensAtivos = comanda.pedidos
      .filter((p) => p.status !== "CANCELADO")
      .flatMap((p) => p.itens);
    const totalConsumo = itensAtivos.reduce(
      (s, item) => s + item.precoSnapshot * item.quantidade,
      0,
    );
    const activePags = comanda.pagamentos.filter((p) => p.status === "ATIVO");
    const sumPags = activePags.reduce((s, p) => s + p.valor, 0);

    oldActivePaymentsSum += sumPags;
    oldActivePaymentsCount += activePags.length;

    console.log(
      `  • ${comanda.id} | ${formatFortaleza(comanda.createdAt)} | ${label} | tipo=${comanda.tipo} status=${comanda.status} arquivada=${comanda.arquivada}`,
    );
    console.log(
      `    Total itens: ${formatBRL(totalConsumo)} | Pagamentos ativos (${activePags.length}): ${formatBRL(sumPags)}`,
    );
    if (itensAtivos.length > 0) {
      for (const item of itensAtivos) {
        const subtotal = item.precoSnapshot * item.quantidade;
        console.log(
          `      - ${item.quantidade}x ${item.nomeSnapshot} (${formatBRL(subtotal)})`,
        );
      }
    } else {
      console.log(`      - (sem itens ativos)`);
    }
    if (comanda.pagamentos.length > 0) {
      for (const pag of comanda.pagamentos) {
        console.log(
          `      $ ${pag.forma} ${formatBRL(pag.valor)} | ${pag.status} | ${formatFortaleza(pag.createdAt)}`,
        );
      }
    }
  }

  const todayActiveSum = todayComandas
    .flatMap((c) => c.pagamentos)
    .filter((p) => p.status === "ATIVO")
    .reduce((sum, p) => sum + p.valor, 0);

  if (orphanOldPedidos.length > 0) {
    console.log("");
    console.log(
      `Pedidos orfaos (comandaId=null) anteriores a ${todayStr}: ${orphanOldPedidos.length} (${modo === "apagar" ? "SERAO APAGADOS no --modo=apagar" : "intocados no --modo=arquivar"}):`,
    );
    for (const ped of orphanOldPedidos) {
      console.log(
        `  • #${ped.numero} (${ped.id}) | ${formatFortaleza(ped.createdAt)} | ${ped.nomeCliente} | status=${ped.status} | total=${formatBRL(ped.total)}`,
      );
      for (const item of ped.itens) {
        console.log(
          `      - ${item.quantidade}x ${item.nomeSnapshot} (${formatBRL(item.precoSnapshot * item.quantidade)})`,
        );
      }
    }
  }

  console.log("");
  console.log(
    `Comandas de hoje (${todayStr}, NAO serao tocadas): ${todayComandas.length} | Financeiro de hoje: ${formatBRL(todayActiveSum)}`,
  );
  console.log("");
  console.log("--- RESUMO FINANCEIRO ---");
  console.log(
    `Financeiro ATUAL (pagamentos ativos): ${formatBRL(totalFinanceiroAntes)} (${allActivePaymentsBefore.length} pagamentos)`,
  );
  console.log(
    `Pagamentos ativos nas comandas antigas: ${formatBRL(oldActivePaymentsSum)} (${oldActivePaymentsCount} pagamentos)`,
  );
  console.log(
    `Previsto se --modo=arquivar (Versao A): ${formatBRL(totalFinanceiroAntes)} (inalterado)`,
  );
  console.log(
    `Previsto se --modo=apagar   (Versao B): ${formatBRL(totalFinanceiroAntes - oldActivePaymentsSum)}`,
  );
  console.log("");

  const hasChanges =
    modo === "apagar"
      ? targetComandas.length > 0 || orphanOldPedidos.length > 0
      : targetComandas.length > 0;

  if (!hasChanges) {
    console.log("Nenhuma comanda ou pedido antigo elegivel para alteracao.");
    return;
  }

  if (!apply) {
    console.log("DRY-RUN concluido. Nenhuma alteracao foi gravada.");
    console.log(
      `Para aplicar Versao A (arquivar): npx tsx --env-file=.env scripts/limpar-comandas.ts --modo=arquivar --apply`,
    );
    console.log(
      `Para aplicar Versao B (apagar):   npx tsx --env-file=.env scripts/limpar-comandas.ts --modo=apagar --apply`,
    );
    return;
  }

  const backupPath = makeBackupPath(modo);
  fs.writeFileSync(
    backupPath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        host,
        modo,
        cutoffTodayFortaleza: todayStr,
        totalFinanceiroAntesCentavos: totalFinanceiroAntes,
        targetComandas,
        orphanOldPedidos: modo === "apagar" ? orphanOldPedidos : [],
      },
      null,
      2,
    ),
    "utf8",
  );
  console.log(`Backup JSON salvo em: ${backupPath}`);

  const targetIds = targetComandas.map((c) => c.id);
  const orphanIds = orphanOldPedidos.map((p) => p.id);

  if (modo === "arquivar") {
    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.comanda.updateMany({
        where: { id: { in: targetIds } },
        data: { arquivada: true },
      });

      const afterAgg = await tx.pagamento.aggregate({
        where: { status: "ATIVO" },
        _sum: { valor: true },
      });
      const totalDepois = afterAgg._sum?.valor ?? 0;

      if (totalDepois !== totalFinanceiroAntes) {
        throw new Error(
          `Inconsistencia detectada: financeiro mudou de ${totalFinanceiroAntes} para ${totalDepois} ao arquivar. Transacao abortada.`,
        );
      }

      return { count: updated.count, totalDepois };
    });

    console.log(
      `CONCLUIDO (arquivar): ${result.count} comandas marcadas com arquivada=true. Financeiro mantido em ${formatBRL(result.totalDepois)}.`,
    );
    return;
  }

  const result = await prisma.$transaction(async (tx) => {
    const deletedPedidos =
      targetIds.length > 0
        ? await tx.pedido.deleteMany({
            where: { comandaId: { in: targetIds } },
          })
        : { count: 0 };

    const deletedOrphanPedidos =
      orphanIds.length > 0
        ? await tx.pedido.deleteMany({
            where: { id: { in: orphanIds } },
          })
        : { count: 0 };

    const deletedComandas =
      targetIds.length > 0
        ? await tx.comanda.deleteMany({
            where: { id: { in: targetIds } },
          })
        : { count: 0 };

    const afterAgg = await tx.pagamento.aggregate({
      where: { status: "ATIVO" },
      _sum: { valor: true },
    });
    const totalDepois = afterAgg._sum?.valor ?? 0;

    return {
      pedidosRemovidos: deletedPedidos.count,
      pedidosOrfaosRemovidos: deletedOrphanPedidos.count,
      comandasRemovidas: deletedComandas.count,
      totalDepois,
    };
  });

  console.log(
    `CONCLUIDO (apagar): ${result.comandasRemovidas} comandas, ${result.pedidosRemovidos} pedidos de comandas e ${result.pedidosOrfaosRemovidos} pedidos orfaos removidos (com itens e pagamentos em cascata). Financeiro atualizado: ${formatBRL(totalFinanceiroAntes)} -> ${formatBRL(result.totalDepois)}.`,
  );
}

main()
  .catch((err) => {
    console.error("Erro ao executar limpar-comandas:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
