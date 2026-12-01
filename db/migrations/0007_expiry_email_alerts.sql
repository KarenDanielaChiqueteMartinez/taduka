-- Avisos por correo de caducidades: preferencia por persona y registro de lo enviado.
-- email_alerts: la persona (propietaria de la tienda) puede desactivar el resumen diario.
-- expiry_email_log: una fila por persona, tienda y día (America/Mazatlan); la clave única
-- impide enviar dos veces el mismo resumen aunque el cron se repita o se lance a mano.
ALTER TABLE store_members
  ADD COLUMN email_alerts TINYINT(1) NOT NULL DEFAULT 1,
  ADD CONSTRAINT store_members_email_alerts_check CHECK (email_alerts IN (0, 1));
-- ;;

CREATE TABLE expiry_email_log (
  id UUID NOT NULL DEFAULT UUID(),
  store_id UUID NOT NULL,
  user_id UUID NOT NULL,
  local_date DATE NOT NULL,
  status VARCHAR(10) NOT NULL,
  lots_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  error VARCHAR(200) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY expiry_email_once_a_day (store_id, user_id, local_date),
  KEY expiry_email_log_user_idx (user_id),
  CONSTRAINT expiry_email_status_check CHECK (status IN ('pending', 'sent', 'failed')),
  CONSTRAINT expiry_email_store_fk FOREIGN KEY (store_id) REFERENCES stores (id) ON DELETE CASCADE,
  CONSTRAINT expiry_email_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
