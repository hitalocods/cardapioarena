import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const ESTOQUE_ALVO = 500;

function extractSafeHost(url?: string): string {
  if (!url) return "DESCONHECIDO (DATABASE_URL nao definida)";
  try {
    const parsed = new URL(url);
    return parsed.host || "host-desconhecido";
  } catch {
    return "URL invalida";
  }
}

function makeBackupPath(): string {
  const dir = path.join(process.cwd(), "scripts", "backups");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.join(dir, `estoque-inicial-${stamp}.json`);
}

async function main() {
  const apply = process.argv.includes("--apply");
  const host = extractSafeHost(process.env.DATABASE_URL);

  console.log("=== ESTOQUE INICIAL (500 UNIDADES) ===");
  console.log(`Execucao: ${apply ? "APPLY (ESCRITA)" : "DRY-RUN (somente leitura)"}`);
  console.log(`Banco (host): ${host}`);
  console.log("");

  const [targets, quadras] = await Promise.all([
    prisma.produto.findMany({
      where: {
        controlaEstoque: true,
        NOT: { categoria: "Quadras" },
      },
      orderBy: [{ categoria: "asc" }, { nome: "asc" }],
    }),
    prisma.produto.findMany({
      where: { categoria: "Quadras" },
      orderBy: [{ nome: "asc" }],
      select: { id: true, nome: true, controlaEstoque: true, estoque: true },
    }),
  ]);

  console.log(
    `Produtos elegiveis (controlaEstoque=true e categoria != "Quadras"): ${targets.length}`,
  );
  for (const p of targets) {
    console.log(
      `  • [${p.categoria}] ${p.nome} (${p.id}): estoque atual=${p.estoque} -> ${ESTOQUE_ALVO}`,
    );
  }
  console.log("");

  if (quadras.length > 0) {
    console.log(`Quadras ignoradas (nao entram na regra de estoque): ${quadras.length}`);
    for (const q of quadras) {
      console.log(
        `  - ${q.nome} | controlaEstoque=${q.controlaEstoque} | estoque=${q.estoque}`,
      );
    }
    console.log("");
  }

  if (targets.length === 0) {
    console.log("Nenhum produto elegivel encontrado.");
    return;
  }

  if (!apply) {
    console.log(
      "DRY-RUN concluido. Nenhuma alteracao foi gravada. Para aplicar, passe --apply.",
    );
    return;
  }

  const backupPath = makeBackupPath();
  fs.writeFileSync(
    backupPath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        host,
        targetStock: ESTOQUE_ALVO,
        productsBefore: targets,
      },
      null,
      2,
    ),
    "utf8",
  );
  console.log(`Backup JSON salvo em: ${backupPath}`);

  const updated = await prisma.$transaction(async (tx) => {
    return tx.produto.updateMany({
      where: {
        id: { in: targets.map((p) => p.id) },
        controlaEstoque: true,
        NOT: { categoria: "Quadras" },
      },
      data: {
        estoque: ESTOQUE_ALVO,
      },
    });
  });

  console.log(
    `CONCLUIDO: ${updated.count} produtos atualizados para estoque=${ESTOQUE_ALVO}.`,
  );
}

main()
  .catch((err) => {
    console.error("Erro ao executar estoque-inicial:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
