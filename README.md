# Cardápio QR Code — Arena Home Beach

Sistema independente de pedidos por QR Code para mesas da **Arena Home Beach** em Next.js (App Router), TypeScript, Prisma + Neon, Tailwind v4, shadcn/ui, Vercel Blob e Web Push.

## Variáveis de ambiente

Copie `.env.example` para `.env` e preencha:

- `DATABASE_URL`: URL do Neon Postgres com `-pooler`
- `NEXT_PUBLIC_SITE_URL`: URL base pública usada para gerar os QR Codes das mesas (ex.: `https://cardapio.arenahomebeach.com.br` ou `http://localhost:3000` em desenvolvimento)
- `ADMIN_PASSWORD`: senha de acesso ao painel `/admin`
- `SESSION_SECRET`: segredo aleatório (mínimo 16 caracteres, recomendado 32+) para assinar cookies HMAC
- `BLOB_READ_WRITE_TOKEN`: token do Vercel Blob para upload de fotos de produtos
- `NEXT_PUBLIC_VAPID_PUBLIC_KEY`: chave pública VAPID para notificações push no `/admin`
- `VAPID_PRIVATE_KEY`: chave privada VAPID
- `VAPID_SUBJECT`: e-mail/URL de contato VAPID (`mailto:...`)
- `NEXT_PUBLIC_HORA_ABRE`: hora de abertura do polling automático do `/admin` no fuso `America/Fortaleza` (`0`–`23`, padrão `10`)
- `NEXT_PUBLIC_HORA_FECHA`: hora de fechamento do polling automático do `/admin` (`0`–`24`, padrão `24`; aceita virada de meia-noite, ex.: abre `17` e fecha `3`)

## Como rodar localmente

```bash
npm install
npx prisma db push
npm run db:seed
npm run dev
```

- Cardápio por mesa: `/mesa/1` (mesas 1 a 10 criadas no seed manual)
- Cardápio somente visualização: `/`
- Painel administrativo: `/admin`

## Testes de concorrência e polling

Com o servidor rodando e `DATABASE_URL` configurada em um banco de teste (não rode contra produção):

```bash
npm run test:concurrency
```

Para validar o motor de polling adaptativo e eleição de aba líder (100% offline, sem tocar no banco):

```bash
npx tsx scripts/test-polling.ts
```

## Otimização de Polling e Consumo no Neon (CU-horas)

Para preservar o plano gratuito do Neon (**100 CU-horas/mês**; compute mínimo `0.25 CU`, hibernação automática após ~5 min sem consultas), o painel `/admin` usa polling adaptativo centralizado em `src/lib/polling-core.ts` e `src/lib/polling.ts`:

### Como funciona
- **Intervalo adaptativo (Pedidos e Comandas):**
  - **10s** enquanto houver pedido aberto (`RECEBIDO`, `PREPARANDO`, `PRONTO`) ou qualquer mudança nos últimos 10 minutos.
  - **30s** quando não há pedidos abertos nem mudanças recentes (10–30 min), dentro do horário de funcionamento.
  - **60s** a partir de 30 minutos consecutivos sem nenhuma mudança.
  - **Pausado** fora do horário configurado por `NEXT_PUBLIC_HORA_ABRE` e `NEXT_PUBLIC_HORA_FECHA` (padrão `10`–`24`, fuso `America/Fortaleza`, com suporte a virada de meia-noite como `17`→`3`) e sempre que a aba estiver oculta (`document.visibilityState !== "visible"`). Fora do horário, o painel exibe **"Painel pausado fora do horário"** com os botões **"Ligar por 2 horas"** (salvo em `localStorage`, voltando a pausar sozinho após 2h) e **"Atualizar"**. O `WakeLock` acompanha o mesmo estado.
- **Acordar imediato:** ao voltar o foco/visibilidade da aba, receber notificação Web Push (`public/admin/sw.js` → `AHB_PUSH_RECEIVED`, inclusive fora do horário) ou clicar em **Atualizar**, o painel faz 1 consulta imediata e volta ao intervalo curto (10s).
- **1 única aba consultando por navegador:** com múltiplas abas do `/admin` abertas no mesmo navegador, uma eleição de líder (`localStorage` com batimento de 4s / lease de 12s) garante que **somente 1 aba** consulta o servidor e distribui o resultado às demais via `BroadcastChannel`. Se a aba líder ficar oculta, ela libera a liderança e outra aba visível assume em até 12s.
- **Consulta leve (`?desde=<cursor>` → `204 No Content`):** `GET /api/admin/pedidos` e `GET /api/admin/comandas` executam primeiro uma única consulta agregada barata (`src/lib/polling-cursor.ts`) usando os índices definidos em `prisma/schema.prisma` (`@@index([updatedAt])` em `Comanda`, `Pedido` e `Pagamento`, mais `@@index([status, createdAt])`, aplicados via `npx prisma db push`). Quando nada mudou, retornam `204` sem corpo e sem rodar joins pesados.
- **Cliente (`/pedido/[id]` e cardápio):**
  - Acompanhamento do pedido faz polling de **8s** somente enquanto o pedido está aberto e a aba visível, parando automaticamente em `ENTREGUE` ou `CANCELADO`.
  - O cardápio público/QR **não** faz polling contínuo de estoque (carrega ao abrir e atualiza ao enviar o pedido).
- **Logs em desenvolvimento:** com `NODE_ENV === "development"`, cada mudança de intervalo imprime no console o novo valor, o status de líder e o motivo.

### Estimativa de consumo mensal no Neon (0.25 CU, 30 dias/mês)

> No Neon, o consumo depende principalmente das horas em que o compute permanece acordado (enquanto houver consultas com espaçamento menor que 5 min). Fora do horário de funcionamento (`00h–10h`), o polling pausa e o Neon hiberna em ~5 min (consumo = 0).

| Funcionamento / dia | Horas acordado / mês (30 dias) | Consumo estimado a `0.25 CU` | Margem no plano grátis (`100 CU-h`) |
| --- | --- | --- | --- |
| **9h / dia** | `270 h` | **~67,5 CU-horas** | Folga de ~32,5 CU-h (~32%) |
| **12h / dia** | `360 h` | **~90,0 CU-horas** | Folga de ~10,0 CU-h (~10%) |
| **14h / dia** | `420 h` | **~105,0 CU-horas** | ~5 CU-h acima do limite (hibernar em períodos parados ou reduzir janela para ≤13h mantém abaixo de 100 CU-h) |

*Obs.: Com a eleição de aba líder + `204 No Content`, manter 3 abas abertas consome o mesmo que 1 aba, e a carga de CPU por consulta cai drasticamente, mantendo o compute no piso mínimo de `0.25 CU` sem disparar autoscaling.*
