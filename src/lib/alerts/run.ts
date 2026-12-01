import { buildDigest, type DigestLot } from "./digest.ts";

// Orquesta el envío diario de avisos de caducidad. Recibe sus dependencias (base de datos, correo,
// fecha) para poder probarse sin red ni base de datos reales.

export type Recipient = {
  storeId: string;
  storeName: string;
  alertDays: number;
  userId: string;
  email: string;
};

export type Mail = { to: string; subject: string; text: string; html: string };

export type AlertDeps = {
  // Fecha local de la tienda (YYYY-MM-DD).
  today: () => string;
  // Propietarios que tienen los avisos activos.
  listRecipients: () => Promise<Recipient[]>;
  // Lotes con existencia vencidos o por vencer de UNA tienda.
  listLots: (storeId: string) => Promise<DigestLot[]>;
  // Reserva el envío de hoy; false si ya se envió o está en curso.
  claim: (recipient: Recipient, localDate: string) => Promise<boolean>;
  finish: (
    recipient: Recipient,
    localDate: string,
    result: { status: "sent" | "failed"; lotsCount: number; error?: string },
  ) => Promise<void>;
  send: (mail: Mail) => Promise<void>;
  appUrl?: string;
  // Texto que nunca debe aparecer en el registro de errores (p. ej. la contraseña del correo).
  secrets?: string[];
};

export type AlertSummary = {
  recipients: number;
  sent: number;
  failed: number;
  withoutLots: number;
  alreadyHandled: number;
};

function describeError(error: unknown, secrets: string[]) {
  let message = error instanceof Error ? error.message : String(error);
  for (const secret of secrets) if (secret) message = message.split(secret).join("***");
  return message.slice(0, 200);
}

export async function runExpiryAlerts(deps: AlertDeps): Promise<AlertSummary> {
  const localDate = deps.today();
  const recipients = await deps.listRecipients();
  const summary: AlertSummary = {
    recipients: recipients.length,
    sent: 0,
    failed: 0,
    withoutLots: 0,
    alreadyHandled: 0,
  };

  // Una consulta de lotes por tienda, aunque tenga varios propietarios.
  const lotsByStore = new Map<string, DigestLot[]>();

  for (const recipient of recipients) {
    let lots = lotsByStore.get(recipient.storeId);
    if (!lots) {
      lots = await deps.listLots(recipient.storeId);
      lotsByStore.set(recipient.storeId, lots);
    }
    if (lots.length === 0) {
      summary.withoutLots += 1;
      continue;
    }
    if (!(await deps.claim(recipient, localDate))) {
      summary.alreadyHandled += 1;
      continue;
    }

    const digest = buildDigest({
      storeName: recipient.storeName,
      alertDays: recipient.alertDays,
      lots,
      appUrl: deps.appUrl,
    });
    try {
      await deps.send({
        to: recipient.email,
        subject: digest.subject,
        text: digest.text,
        html: digest.html,
      });
      await deps.finish(recipient, localDate, { status: "sent", lotsCount: digest.lotsCount });
      summary.sent += 1;
    } catch (error) {
      await deps.finish(recipient, localDate, {
        status: "failed",
        lotsCount: digest.lotsCount,
        error: describeError(error, deps.secrets ?? []),
      });
      summary.failed += 1;
    }
  }
  return summary;
}
