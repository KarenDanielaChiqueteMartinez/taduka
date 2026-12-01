"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { removeProduct } from "@/lib/catalog/actions";
import { buttonClass } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";

type Props = { productId: string; name: string; lotCount: number };

// Zona de peligro de la pantalla de editar. Un producto con lotes no se puede eliminar (la base de
// datos lo impide para conservar el historial), así que se explica en lugar de ofrecer el botón.
export function DeleteProductButton({ productId, name, lotCount }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (lotCount > 0) {
    return (
      <section className="tadu-rise rounded-card border border-border bg-surface-muted/60 p-4">
        <p className="flex items-start gap-2 text-sm text-text-secondary">
          <Icon name="info" className="mt-0.5 size-4 shrink-0" />
          Este producto no se puede eliminar porque tiene {lotCount === 1 ? "1 lote registrado" : `${lotCount} lotes registrados`}:
          se perdería su historial de existencias.
        </p>
      </section>
    );
  }

  function confirm() {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      const result = await removeProduct(productId);
      setOpen(false);
      if (result.ok) {
        toast.show(`Producto «${result.name}» eliminado.`);
        router.push("/products");
      } else {
        setError(result.error);
      }
    });
  }

  return (
    <>
      <section className="tadu-rise space-y-3 rounded-card border border-danger/30 bg-danger-soft/40 p-4">
        <div>
          <p className="text-[15px] font-bold text-danger">Eliminar producto</p>
          <p className="text-sm text-text-secondary">
            Se borra del catálogo junto con su foto. No se puede deshacer.
          </p>
        </div>
        {error && (
          <p role="alert" className="flex items-start gap-2 text-sm font-medium text-danger">
            <Icon name="alert-triangle" className="mt-0.5 size-4 shrink-0" />
            {error}
          </p>
        )}
        <button type="button" onClick={() => setOpen(true)} className={buttonClass("danger", "lg", "w-full")}>
          Eliminar producto
        </button>
      </section>

      <ConfirmDialog
        open={open}
        title="¿Eliminar este producto?"
        confirmLabel={pending ? "Eliminando…" : "Eliminar"}
        cancelLabel="Cancelar"
        danger
        onCancel={() => setOpen(false)}
        onConfirm={confirm}
      >
        <p className="text-sm text-text-secondary">
          «<strong className="text-text-primary">{name}</strong>» se eliminará junto con su foto. Esta acción no se puede
          deshacer.
        </p>
      </ConfirmDialog>
    </>
  );
}
