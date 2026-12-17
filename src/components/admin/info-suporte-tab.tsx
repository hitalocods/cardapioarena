"use client";

import * as React from "react";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  Headphones,
  Info,
  MessageCircle,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const SUPORTE_TELEFONE_RAW = "86999540408";
const SUPORTE_TELEFONE_FORMATADO = "(86) 99954-0408";
const PROXIMA_RENOVACAO_LABEL = "Dia 15";
const WHATSAPP_SUPORTE_URL = `https://wa.me/55${SUPORTE_TELEFONE_RAW}?text=${encodeURIComponent(
  "Olá! Preciso de ajuda com o aplicativo Arena Home Beach."
)}`;

export function InfoSuporteTab() {
  const [copied, setCopied] = React.useState(false);

  const handleCopyPhone = async () => {
    try {
      await navigator.clipboard.writeText(SUPORTE_TELEFONE_RAW);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback silencioso se o navegador bloquear clipboard
    }
  };

  return (
    <section className="flex flex-col gap-4 pb-8">
      {/* Status positivo da licença ativa */}
      <div className="rounded-3xl border border-[var(--brand-primary)]/50 bg-[var(--brand-primary-soft)]/70 p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-extrabold text-[var(--foreground)] sm:text-xl">
                  Licença ativa
                </h2>
                <Badge variant="default">Em dia</Badge>
              </div>
              <p className="mt-1 text-sm leading-relaxed text-[var(--foreground)]/85">
                O aplicativo da <strong>Arena Home Beach</strong> está ativo e
                liberado para uso normal. Próxima renovação prevista para todo{" "}
                <strong>{PROXIMA_RENOVACAO_LABEL}</strong>.
              </p>
            </div>
          </div>

          <div className="inline-flex shrink-0 items-center gap-2 rounded-2xl border border-[var(--brand-primary)]/40 bg-white/85 px-4 py-2.5 text-sm font-extrabold text-[var(--foreground)]">
            <CalendarDays className="h-4 w-4 text-[var(--brand-primary-strong)]" />
            Renovação: {PROXIMA_RENOVACAO_LABEL}
          </div>
        </div>
      </div>

      {/* Grid de Informações + Suporte */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Card: Informações do aplicativo e licença */}
        <article className="glass-card flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary-strong)]">
              <Info className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-extrabold text-[var(--foreground)]">
                Informações do aplicativo
              </h3>
              <p className="text-xs text-[var(--muted-foreground)]">
                Dados da sua conta e situação da licença
              </p>
            </div>
          </div>

          <dl className="grid gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <dt className="font-semibold text-[var(--muted-foreground)]">
                Aplicativo
              </dt>
              <dd className="font-extrabold text-[var(--foreground)]">
                Arena Home Beach · Atendimento
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
              <dt className="font-semibold text-[var(--muted-foreground)]">
                Fornecido por
              </dt>
              <dd className="font-bold text-[var(--foreground)]">
                Atlas Software
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
              <dt className="font-semibold text-[var(--muted-foreground)]">
                Situação da licença
              </dt>
              <dd>
                <Badge variant="default">Licença ativa</Badge>
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
              <dt className="font-semibold text-[var(--muted-foreground)]">
                Próxima renovação
              </dt>
              <dd className="font-extrabold text-[var(--brand-primary-strong)]">
                Todo {PROXIMA_RENOVACAO_LABEL}
              </dd>
            </div>
          </dl>

          <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--brand-primary)]/30 bg-[var(--brand-primary-soft)]/50 p-3.5 text-xs text-[var(--foreground)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary-strong)]" />
            <p className="leading-relaxed">
              <strong>Seus dados estão guardados com segurança:</strong> todos
              os produtos, mesas, comandas e vendas permanecem salvos
              normalmente.
            </p>
          </div>

          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
              O que está incluído na licença
            </p>
            <ul className="mt-2 grid gap-1.5 text-sm text-[var(--foreground)]">
              {[
                "Cardápio digital nas mesas e controle de pedidos",
                "Comandas por mesa, contas pagar depois e divisão de pagamento",
                "Vendas de balcão, controle de estoque e locação de quadras",
                "Resumo financeiro do dia e suporte direto pelo WhatsApp",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary-strong)]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </article>

        {/* Card: Suporte e atendimento */}
        <article className="glass-card flex flex-col justify-between gap-4 p-5 sm:p-6">
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary-strong)]">
                <Headphones className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-lg font-extrabold text-[var(--foreground)]">
                  Suporte e atendimento
                </h3>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Fale direto com a nossa equipe pelo WhatsApp
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                WhatsApp / Telefone de suporte
              </p>
              <p className="mt-1 text-2xl font-black tracking-tight text-[var(--foreground)]">
                {SUPORTE_TELEFONE_FORMATADO}
              </p>
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                Atendimento para renovação da licença, dúvidas de uso e ajustes
                no aplicativo.
              </p>

              <div className="mt-4 flex flex-wrap gap-2">
                <a
                  href={WHATSAPP_SUPORTE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-[var(--brand-primary)] px-4 py-2.5 text-sm font-extrabold text-[var(--brand-primary-foreground)] shadow-xs transition hover:brightness-95"
                >
                  <MessageCircle className="h-4 w-4" />
                  Chamar no WhatsApp
                </a>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleCopyPhone()}
                  className="min-h-11"
                >
                  {copied ? (
                    <>
                      <Check className="h-4 w-4 text-[var(--brand-primary-strong)]" />
                      Número copiado!
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      Copiar número
                    </>
                  )}
                </Button>
              </div>
            </div>

            <div>
              <p className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                Quando falar com o suporte
              </p>
              <ul className="mt-2 grid gap-1.5 text-sm text-[var(--foreground)]">
                {[
                  "Renovação da licença (todo dia 15)",
                  "Tirar dúvidas sobre comandas, balcão, estoque ou quadras",
                  "Pedir ajuda para cadastrar produtos, preços ou novas mesas",
                  "Solicitar melhorias ou avisar caso algo não saia como esperado",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary-strong)]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <p className="rounded-2xl bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--muted-foreground)]">
            Sempre que precisar de ajuda durante o expediente, mande uma
            mensagem ou foto da tela no WhatsApp{" "}
            <strong className="text-[var(--foreground)]">
              {SUPORTE_TELEFONE_FORMATADO}
            </strong>
            .
          </p>
        </article>
      </div>
    </section>
  );
}
