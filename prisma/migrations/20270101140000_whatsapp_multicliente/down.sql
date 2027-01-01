-- Reversão manual de 20270101140000_whatsapp_multicliente.
-- Apaga as chaves guardadas: cada loja conectada por elas precisa conectar o WhatsApp de novo.
BEGIN;
DROP TABLE IF EXISTS "whatsapp_respostas_automaticas";
ALTER TABLE "whatsapp_phone_numbers"
  DROP CONSTRAINT IF EXISTS "whatsapp_phone_numbers_token_cifrado_chk",
  DROP COLUMN IF EXISTS "tokenCifrado",
  DROP COLUMN IF EXISTS "tokenExpiraEm";
COMMIT;
