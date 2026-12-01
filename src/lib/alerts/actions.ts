"use server";

import { revalidatePath } from "next/cache";
import { setEmailAlerts } from "@/lib/db/alerts";
import { getCurrentContext } from "@/lib/stores/context";

// Activa o desactiva el resumen diario por correo de la persona propietaria. La tienda y la
// persona salen de la sesión, nunca del formulario.
export async function toggleEmailAlerts(formData: FormData): Promise<void> {
  const enabled = formData.get("enabled") === "1";
  const { user, membership } = await getCurrentContext();
  if (!membership || membership.role !== "owner") return;
  try {
    await setEmailAlerts(membership.store.id, user.id, enabled);
  } catch {
    return;
  }
  revalidatePath("/more");
}
