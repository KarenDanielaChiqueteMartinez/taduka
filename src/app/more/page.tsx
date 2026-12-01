import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { toggleEmailAlerts } from "@/lib/alerts/actions";
import { signOut } from "@/lib/auth/actions";
import { getEmailAlerts } from "@/lib/db/alerts";
import { ROLE_LABELS, getCurrentContext } from "@/lib/stores/context";
import { AppShell } from "@/components/app/app-shell";
import { LoadError, LoadingState } from "@/components/app/page-states";
import { ScreenHeader } from "@/components/app/screen-header";
import { Card } from "@/components/ui/card";
import { Icon, type IconName } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";

export const metadata: Metadata = { title: "Más · TADUKA" };

export default function MorePage() {
  return (
    <AppShell>
      <Suspense fallback={<LoadingState />}>
        <More />
      </Suspense>
    </AppShell>
  );
}

const LINKS: { href: string; label: string; hint: string; icon: IconName }[] = [
  { href: "/categories", label: "Categorías", hint: "Organiza tus productos", icon: "tag" },
  { href: "/lots", label: "Lotes", hint: "Caducidades y existencias por lote", icon: "calendar" },
  { href: "/products/new", label: "Nuevo producto", hint: "Agrega un artículo al catálogo", icon: "plus" },
];

async function More() {
  await connection();
  const { user, membership, storeError } = await getCurrentContext();
  const initial = (user.email ?? "?").slice(0, 1).toUpperCase();

  if (storeError) return <LoadError message="No pudimos cargar tu tienda." />;

  // Solo la persona propietaria recibe el resumen. Si la consulta falla, la tarjeta se oculta.
  let alertsOn: boolean | null = null;
  if (membership?.role === "owner") {
    alertsOn = await getEmailAlerts(membership.store.id, user.id).catch(() => null);
  }

  return (
    <>
      <ScreenHeader title="Más" storeName={membership?.store.name} />

      <Card className="tadu-rise mb-5 flex items-center gap-4 p-4">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary-deep text-xl font-bold text-accent">
          {initial}
        </span>
        <div className="min-w-0">
          <p className="truncate text-base font-bold">{user.email}</p>
          <p className="truncate text-sm text-text-secondary">
            {membership
              ?`${ROLE_LABELS[membership.role]} · ${membership.store.name}`
              : "Aún sin tienda"}
          </p>
        </div>
      </Card>

      <ul className="mb-5 space-y-2.5">
        {LINKS.map((l) => (
          <li key={l.href}>
            <Link
              href={l.href}
              className="tadu-rise flex items-center gap-3 rounded-card border border-border/70 bg-surface p-3.5 shadow-card transition-transform active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary">
                <Icon name={l.icon} className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold">{l.label}</span>
                <span className="block text-sm text-text-secondary">{l.hint}</span>
              </span>
              <Icon name="chevron-right" className="size-5 text-text-secondary" />
            </Link>
          </li>
        ))}
      </ul>

      {alertsOn !== null && (
        <Card className="tadu-rise mb-5 p-4">
          <div className="flex items-start gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary">
              <Icon name="bell" className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-bold">
                Avisos por correo{" "}
                <span className={`text-sm font-semibold ${alertsOn ? "text-action" : "text-text-secondary"}`}>
                  · {alertsOn ? "Activados" : "Desactivados"}
                </span>
              </p>
              <p className="text-sm text-text-secondary">
                Un resumen diario de los lotes por vencer y vencidos, a {user.email}. No se envía si no hay lotes por revisar.
              </p>
            </div>
          </div>
          <form action={toggleEmailAlerts} className="mt-3">
            <input type="hidden" name="enabled" value={alertsOn ? "0" : "1"} />
            <SubmitButton variant={alertsOn ? "secondary" : "primary"} pendingLabel="Guardando…" className="w-full">
              {alertsOn ? "Desactivar avisos" : "Activar avisos"}
            </SubmitButton>
          </form>
        </Card>
      )}

      <form action={signOut}>
        <SubmitButton variant="danger" size="lg" pendingLabel="Cerrando sesión…" className="w-full">
          <Icon name="log-out" className="size-5" />
          Cerrar sesión
        </SubmitButton>
      </form>
    </>
  );
}
