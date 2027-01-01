# ADR-0028 — Chave do WhatsApp por loja, guardada cifrada

> **Status:** proposto (PR em rascunho, 2027-01-01). Altera só o ponto "o token NUNCA é persistido" da [ADR-0006](./ADR-0006-whatsapp-router-multi-loja.md). O roteamento por `phone_number_id` e a regra "sem fallback global" continuam valendo.

## Contexto

Como Provedor de Tecnologia, a Meta entrega um token de negócio **por cliente** no Embedded Signup. A ADR-0006 guardava no
banco só o nome da variável do servidor. Com isso, cada cliente novo exigia alguém entrar no servidor, criar uma variável
e reiniciar o sistema, e o token recebido na conexão era jogado fora.

## Decisão

- `whatsapp_phone_numbers.tokenCifrado` guarda o token da loja em AES-256-GCM (`lib/whatsapp/token-cofre.ts`).
- A chave do cofre fica só no servidor: `WHATSAPP_TOKEN_ENCRYPTION_KEY`, 32 bytes em base64. Nunca no banco nem no código.
- O texto cifrado é amarrado a loja + número (AAD): copiado para outra linha, não abre.
- Ordem de uso: chave guardada válida → variável em `tokenEnvKey` → recusa. Nunca a chave de outra loja.
- `WHATSAPP_COEX_TOKEN_ENV_KEY` vale só para loja própria; loja `cliente-…` a ignora.
- Sem a chave do cofre, loja de cliente não conecta (`COFRE_AUSENTE`). Loja própria segue pela variável, como hoje.
- A chave nunca volta ao navegador. Ela é apagada quando a loja desliga o número ou quando a Meta avisa
  `PARTNER_REMOVED` / `ACCOUNT_OFFBOARDED`.

## Consequências

- Cliente novo conecta sozinho, sem mexer no servidor.
- Cópia do banco sem a chave do cofre não expõe nenhum token.
- Trocar a chave do cofre obriga cada loja a conectar de novo. Não há rotação automática.

## Como ligar

Gerar a chave no próprio servidor, sem mostrar na tela, e gravar no `runtime.env`:

```
node -e "process.stdout.write('WHATSAPP_TOKEN_ENCRYPTION_KEY='+require('crypto').randomBytes(32).toString('base64')+'\n')" >> runtime.env
```

Antes disso, aplicar a migration `20270101140000_whatsapp_multicliente`.
