import { db } from "./pool.ts";
import type { DigestLot } from "../alerts/digest.ts";
import type { Recipient } from "../alerts/run.ts";

// Acceso a datos del aviso diario de caducidades. El cron es un proceso del sistema, sin sesión
// de usuario: recorre las tiendas con avisos activos y, aun así, cada consulta de lotes lleva el
// store_id de la tienda que se está avisando.

// Propietarios con los avisos activos (un correo por propietario y tienda).
export async function listAlertRecipients(): Promise<Recipient[]> {
  const rows = await db.query<{
    store_id: string;
    store_name: string;
    expiry_alert_days: number;
    user_id: string;
    email: string;
  }>(
    `SELECT s.id AS store_id, s.name AS store_name, s.expiry_alert_days, u.id AS user_id, u.email
       FROM store_members m
       JOIN stores s ON s.id = m.store_id
       JOIN users u ON u.id = m.user_id
      WHERE m.role = 'owner' AND m.email_alerts = 1
      ORDER BY s.created_at, u.email`,
  );
  return rows.map((r) => ({
    storeId: r.store_id,
    storeName: r.store_name,
    alertDays: Number(r.expiry_alert_days),
    userId: r.user_id,
    email: r.email,
  }));
}

// Lotes con existencia que ya vencieron o están por vencer; el estado lo calcula la vista.
// El filtro y el orden por estado se hacen aquí y no en SQL: la columna status de la vista tiene
// otra collation y MariaDB rechaza compararla con literales ("Illegal mix of collations").
export async function listLotsForAlert(storeId: string): Promise<DigestLot[]> {
  const rows = await db.query<{
    product_name: string;
    supplier_lot_code: string | null;
    current_quantity: number;
    unit: string;
    expiration_date: string;
    days_to_expiry: number;
    status: "vencido" | "por_vencer" | "vigente";
  }>(
    `SELECT product_name, supplier_lot_code, current_quantity, unit, expiration_date,
            days_to_expiry, status
       FROM lots_with_status
      WHERE store_id = ? AND current_quantity > 0
      ORDER BY expiration_date ASC, product_name ASC`,
    [storeId],
  );
  const rank = (status: string) => (status === "vencido" ? 0 : 1);
  return rows
    .flatMap((r) =>
      r.status === "vigente"
        ? []
        : [
            {
              productName: r.product_name,
              lotCode: r.supplier_lot_code,
              quantity: Number(r.current_quantity),
              unit: r.unit,
              expirationDate: r.expiration_date,
              daysToExpiry: Number(r.days_to_expiry),
              status: r.status,
            } satisfies DigestLot,
          ],
    )
    .sort((a, b) => rank(a.status) - rank(b.status));
}

// Reserva el envío del día. La clave única (tienda, persona, fecha) hace que solo una ejecución lo
// consiga. Un intento fallido del mismo día se puede reintentar; uno enviado o en curso, no.
export async function claimDigest(recipient: Recipient, localDate: string): Promise<boolean> {
  const { storeId, userId } = recipient;
  const inserted = await db.exec(
    `INSERT IGNORE INTO expiry_email_log (store_id, user_id, local_date, status, lots_count)
     VALUES (?, ?, ?, 'pending', 0)`,
    [storeId, userId, localDate],
  );
  if (inserted.affectedRows === 1) return true;
  const retried = await db.exec(
    `UPDATE expiry_email_log SET status = 'pending', error = NULL
      WHERE store_id = ? AND user_id = ? AND local_date = ? AND status = 'failed'`,
    [storeId, userId, localDate],
  );
  return retried.affectedRows === 1;
}

export async function finishDigest(
  recipient: Recipient,
  localDate: string,
  result: { status: "sent" | "failed"; lotsCount: number; error?: string },
): Promise<void> {
  await db.exec(
    `UPDATE expiry_email_log SET status = ?, lots_count = ?, error = ?
      WHERE store_id = ? AND user_id = ? AND local_date = ?`,
    [
      result.status,
      Math.min(result.lotsCount, 65535),
      result.error ? result.error.slice(0, 200) : null,
      recipient.storeId,
      recipient.userId,
      localDate,
    ],
  );
}

// Preferencia de la persona en SU tienda (store_id y user_id salen de la sesión).
export async function getEmailAlerts(storeId: string, userId: string): Promise<boolean | null> {
  const row = await db.queryOne<{ email_alerts: number }>(
    "SELECT email_alerts FROM store_members WHERE store_id = ? AND user_id = ?",
    [storeId, userId],
  );
  return row ? row.email_alerts === 1 : null;
}

export async function setEmailAlerts(storeId: string, userId: string, enabled: boolean): Promise<void> {
  await db.exec("UPDATE store_members SET email_alerts = ? WHERE store_id = ? AND user_id = ?", [
    enabled ? 1 : 0,
    storeId,
    userId,
  ]);
}
