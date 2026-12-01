import nodemailer from "nodemailer";
import type { Mail } from "./run.ts";

// Envío por Gmail (SMTP) con una CONTRASEÑA DE APLICACIÓN de Google, no la contraseña de la
// cuenta. Las credenciales viven solo en variables de entorno del servidor.
//   GMAIL_USER          cuenta de Gmail que envía, p. ej. tucuenta@gmail.com
//   GMAIL_APP_PASSWORD  contraseña de aplicación de 16 letras (se aceptan los espacios)
// Solo código de servidor: nunca se importa desde componentes de cliente.

export function mailerSecrets() {
  return [process.env.GMAIL_APP_PASSWORD ?? "", (process.env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, "")];
}

export async function sendMail(mail: Mail): Promise<void> {
  const user = process.env.GMAIL_USER?.trim();
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  if (!user || !pass) {
    throw new Error("Faltan GMAIL_USER y GMAIL_APP_PASSWORD en el servidor.");
  }
  const transport = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
  });
  try {
    await transport.sendMail({ from: `"TADUKA" <${user}>`, ...mail });
  } finally {
    transport.close();
  }
}
