import { createHash, timingSafeEqual } from "node:crypto";
import { connection } from "next/server";
import { mailerSecrets, sendMail } from "@/lib/alerts/mailer";
import { runExpiryAlerts } from "@/lib/alerts/run";
import { claimDigest, finishDigest, listAlertRecipients, listLotsForAlert } from "@/lib/db/alerts";
import { todayInStoreTimezone } from "@/lib/format";

// Cron diario de Vercel (vercel.json). Vercel envía "Authorization: Bearer <CRON_SECRET>".
// Sin ese secreto válido solo se responde 401; con él, se envían los resúmenes del día.

function authorized(header: string | null, secret: string) {
  if (!header) return false;
  // Se comparan hashes del mismo largo en tiempo constante.
  const a = createHash("sha256").update(header).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  await connection();

  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "No configurado." }, { status: 500 });
  if (!authorized(request.headers.get("authorization"), secret)) {
    return new Response("No autorizado", { status: 401 });
  }

  try {
    const summary = await runExpiryAlerts({
      today: todayInStoreTimezone,
      listRecipients: listAlertRecipients,
      listLots: listLotsForAlert,
      claim: claimDigest,
      finish: finishDigest,
      send: sendMail,
      appUrl: process.env.APP_URL,
      secrets: mailerSecrets(),
    });
    // Solo conteos: nunca correos ni nombres en la respuesta.
    return Response.json(summary);
  } catch (error) {
    console.error("expiry-alerts falló:", error instanceof Error ? error.message : "error");
    return Response.json({ error: "No se pudieron enviar los avisos." }, { status: 500 });
  }
}
