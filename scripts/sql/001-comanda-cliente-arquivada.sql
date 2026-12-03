-- Migration 001 (aditiva e idempotente): Comanda.clienteNome, Comanda.arquivada e indice
-- Segura para executar mais de uma vez no Neon SQL Editor (branch de teste e producao).

BEGIN;

ALTER TABLE "Comanda"
  ADD COLUMN IF NOT EXISTS "clienteNome" TEXT,
  ADD COLUMN IF NOT EXISTS "arquivada" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "Comanda_arquivada_tipo_status_idx"
  ON "Comanda"("arquivada", "tipo", "status");

COMMIT;
