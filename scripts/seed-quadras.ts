import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const QUADRAS_INICIAIS = [
  {
    nome: "Quadra 1",
    categoria: "Quadras",
    descricao: "Locacao por hora (1x = 1h)",
    preco: 6000,
    ordem: 1,
  },
  {
    nome: "Quadra 2",
    categoria: "Quadras",
    descricao: "Locacao por hora (1x = 1h)",
    preco: 6000,
    ordem: 2,
  },
  {
    nome: "Quadra 3",
    categoria: "Quadras",
    descricao: "Locacao por hora (1x = 1h)",
    preco: 5000,
    ordem: 3,
  },
  {
    nome: "Quadra 4",
    categoria: "Quadras",
    descricao: "Locacao por hora (1x = 1h)",
    preco: 5000,
    ordem: 4,
  },
] as const;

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

function makeBackupPath(prefix: string): string {
  const dir = path.join(process.cwd(), "scripts", "backups");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.join(dir, `${prefix}-${stamp}.json`);
}

async function main() {
  const apply = process.argv.includes("--apply");
  const modeLabel = apply ? "APPLY (ESCRITA)" : "DRY-RUN (somente leitura)";
  const host = extractSafeHost(process.env.DATABASE_URL);

  console.log("=== SEED QUADRAS ===");
  console.log(`Modo: ${modeLabel}`);
  console.log(`Banco (host): ${host}`);
  console.log("");

  const existing = await prisma.produto.findMany({
    where: {
      OR: [
        { categoria: "Quadras" },
        { nome: { in: QUADRAS_INICIAIS.map((q) => q.nome) } },
      ],
    },
    orderBy: [{ ordem: "asc" }, { nome: "asc" }],
  });

  const existingByName = new Map(
    existing.map((item) => [item.nome.trim().toLowerCase(), item]),
  );

  const toCreate = QUADRAS_INICIAIS.filter(
    (q) => !existingByName.has(q.nome.toLowerCase()),
  );
  const alreadyPresent = QUADRAS_INICIAIS.filter((q) =>
    existingByName.has(q.nome.toLowerCase()),
  );

  if (alreadyPresent.length > 0) {
    console.log(`Ja cadastradas (${alreadyPresent.length}):`);
    for (const q of alreadyPresent) {
      const found = existingByName.get(q.nome.toLowerCase())!;
      console.log(
        `  - [MANTER] ${found.nome} | categoria=${found.categoria} | preco=${formatBRL(found.preco)} | controlaEstoque=${found.controlaEstoque} | ativo=${found.ativo}`,
      );
    }
    console.log("");
  }

  if (toCreate.length === 0) {
    console.log("Nenhuma quadra nova para criar. Tudo ja existe.");
    return;
  }

  console.log(`Serao criadas (${toCreate.length}):`);
  for (const q of toCreate) {
    console.log(
      `  + ${q.nome} | categoria=${q.categoria} | preco=${formatBRL(q.preco)}/h | controlaEstoque=false | ativo=true`,
    );
  }
  console.log("");

  if (!apply) {
    console.log(
      "DRY-RUN concluido. Nenhuma alteracao foi feita. Para aplicar, passe --apply.",
    );
    return;
  }

  const backupPath = makeBackupPath("seed-quadras");
  fs.writeFileSync(
    backupPath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        host,
        existingProducts: existing,
        toCreate,
      },
      null,
      2,
    ),
    "utf8",
  );
  console.log(`Backup salvo em: ${backupPath}`);

  const created = await prisma.$transaction(async (tx) => {
    const inserted = [];
    for (const q of toCreate) {
      const produto = await tx.produto.create({
        data: {
          nome: q.nome,
          categoria: q.categoria,
          descricao: q.descricao,
          preco: q.preco,
          ativo: true,
          ordem: q.ordem,
          controlaEstoque: false,
          estoque: 0,
          estoqueMinimo: 0,
        },
      });
      inserted.push(produto);
    }
    return inserted;
  });

  console.log(`Criadas com sucesso (${created.length}):`);
  for (const item of created) {
    console.log(`  OK ${item.nome} (${item.id}) - ${formatBRL(item.preco)}/h`);
  }
}

main()
  .catch((err) => {
    console.error("Erro ao executar seed-quadras:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
