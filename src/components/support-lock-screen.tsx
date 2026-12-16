"use client";

import * as React from "react";
import { Check, Copy, Headphones, MessageCircle, ShieldCheck } from "lucide-react";
import { ArenaEmblem } from "@/components/brand/arena-emblem";
import { Button } from "@/components/ui/button";

/**
 * Troque para `false` para liberar o acesso normal do aplicativo imediatamente.
 */
export const APP_SUPPORT_LOCK_ACTIVE = false;

const SUPORTE_TELEFONE_RAW = "86999540408";
const SUPORTE_TELEFONE_FORMATADO = "(86) 99954-0408";
const WHATSAPP_URL = `https://wa.me/55${SUPORTE_TELEFONE_RAW}?text=${encodeURIComponent(
  "Olá! Gostaria de falar com o suporte sobre o acesso ao aplicativo Arena Home Beach."
)}`;

export function SupportLockScreen() {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(SUPORTE_TELEFONE_RAW);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Ignora erro caso clipboard não esteja disponível
    }
  };

  return (
    <main className="arena-grid flex min-h-dvh w-full items-center justify-center px-4 py-8">
      <div className="glass-card flex w-full max-w-md flex-col items-center gap-5 p-6 text-center sm:p-8">
        <div className="flex flex-col items-center gap-3">
          <ArenaEmblem className="h-16 w-16" />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3.5 py-1 text-xs font-extrabold text-amber-900">
            <Headphones className="h-3.5 w-3.5" />
            Atendimento temporariamente pausado
          </span>
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl font-black tracking-tight text-[var(--foreground)]">
            Entre em contato com o suporte
          </h1>
        </div>

        <div className="w-full rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
            WhatsApp do suporte
          </p>
          <p className="mt-1 text-2xl font-black tracking-tight text-[var(--foreground)]">
            {SUPORTE_TELEFONE_FORMATADO}
          </p>

          <div className="mt-4 flex flex-col gap-2">
            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--brand-primary)] px-4 py-3 text-sm font-extrabold text-[var(--brand-primary-foreground)] shadow-xs transition hover:brightness-95"
            >
              <MessageCircle className="h-5 w-5" />
              Falar com o suporte no WhatsApp
            </a>

            <Button
              type="button"
              variant="outline"
              onClick={() => void handleCopy()}
              className="min-h-11 w-full"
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

        <div className="flex w-full items-start gap-2.5 rounded-2xl border border-[var(--brand-primary)]/30 bg-[var(--brand-primary-soft)]/50 p-3 text-left text-xs text-[var(--foreground)]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary-strong)]" />
          <p className="leading-relaxed">
            Todos os seus produtos, mesas, comandas e registros continuam salvos
            com segurança.
          </p>
        </div>

        <p className="text-xs font-medium text-[var(--muted-foreground)]">
          Atlas Software · Suporte {SUPORTE_TELEFONE_FORMATADO}
        </p>
      </div>
    </main>
  );
}
