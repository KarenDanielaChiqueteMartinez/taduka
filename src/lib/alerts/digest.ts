import { formatDate, formatQty } from "../format.ts";
import { expiryText } from "../inventory/summary.ts";

// Contenido del correo de caducidades. Son funciones puras: no tocan la red ni la base de datos.
// El estado (vencido / por vencer) y los días restantes los calcula la base de datos en la vista
// lots_with_status; aquí solo se agrupan y se redactan.

export type DigestLot = {
  productName: string;
  lotCode: string | null;
  quantity: number;
  unit: string;
  expirationDate: string; // YYYY-MM-DD
  daysToExpiry: number;
  status: "vencido" | "por_vencer";
};

export type Digest = { subject: string; text: string; html: string; lotsCount: number };

// Tope de renglones por correo: el resto se resume como "y N más".
const MAX_LINES = 40;

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Los nombres de producto y de tienda los escribe la gente: nunca se insertan sin escapar.
function lotLine(lot: DigestLot) {
  const code = lot.lotCode ? ` · lote ${lot.lotCode}` : "";
  return `${lot.productName}${code} · ${formatQty(lot.quantity, lot.unit)} · ${expiryText(lot.daysToExpiry).toLowerCase()} (${formatDate(lot.expirationDate)})`;
}

function section(title: string, lots: DigestLot[]) {
  if (lots.length === 0) return null;
  const shown = lots.slice(0, MAX_LINES);
  const more = lots.length - shown.length;
  return { title: `${title} (${lots.length})`, lines: shown.map(lotLine), more };
}

export function buildDigest(input: {
  storeName: string;
  alertDays: number;
  lots: DigestLot[];
  appUrl?: string;
}): Digest {
  const expired = input.lots.filter((l) => l.status === "vencido");
  const soon = input.lots.filter((l) => l.status === "por_vencer");
  const sections = [
    section("Vencidos con existencia", expired),
    section(
      `Por vencer en ${input.alertDays} ${input.alertDays === 1 ? "día" : "días"} o menos`,
      soon,
    ),
  ].filter((s): s is NonNullable<typeof s> => s !== null);

  const total = input.lots.length;
  const subject = `TADUKA · ${input.storeName}: ${total} ${total === 1 ? "lote" : "lotes"} por revisar`;
  const link = input.appUrl ? `${input.appUrl.replace(/\/+$/, "")}/lots` : null;
  const footer =
    "Recibes este correo porque eres propietario(a) de la tienda. Puedes desactivarlo en TADUKA, en Más > Avisos por correo.";

  const text = [
    `Resumen de caducidades de ${input.storeName}:`,
    "",
    ...sections.flatMap((s) => [
      s.title.toUpperCase(),
      ...s.lines.map((line) => `- ${line}`),
      ...(s.more > 0 ? [`- y ${s.more} más`] : []),
      "",
    ]),
    ...(link ? [`Revisa el detalle en TADUKA: ${link}`, ""] : []),
    footer,
  ].join("\n");

  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#17211d">`,
    `<h2 style="margin:0 0 4px;font-size:18px">Resumen de caducidades</h2>`,
    `<p style="margin:0 0 16px;color:#66736c">${escapeHtml(input.storeName)}</p>`,
    ...sections.map(
      (s) =>
        `<h3 style="margin:16px 0 6px;font-size:15px;color:${s.title.startsWith("Vencidos") ? "#b93838" : "#a96812"}">${escapeHtml(s.title)}</h3>` +
        `<ul style="margin:0;padding-left:18px">` +
        s.lines.map((line) => `<li style="margin:4px 0">${escapeHtml(line)}</li>`).join("") +
        (s.more > 0 ? `<li style="margin:4px 0">y ${s.more} más</li>` : "") +
        `</ul>`,
    ),
    link
      ? `<p style="margin:20px 0 0"><a href="${escapeHtml(link)}" style="background:#0a8a47;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;display:inline-block">Ver lotes en TADUKA</a></p>`
      : "",
    `<p style="margin:20px 0 0;font-size:12px;color:#66736c">${escapeHtml(footer)}</p>`,
    `</div>`,
  ].join("");

  return { subject, text, html, lotsCount: total };
}
