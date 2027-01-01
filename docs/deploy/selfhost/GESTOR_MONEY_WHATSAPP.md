# Gestor Money pelo WhatsApp (final 3858) no servidor self-host

Estado: **preparado e desligado**. Ligar em produção exige autorização específica do dono: cria logins no banco, grava
segredos no servidor, reinicia o sistema da loja (~5 s) e inscreve o webhook na Meta.

## O que faz e o que não faz

- Só perfil **Empresa**. Pessoal pelo WhatsApp depende da resposta da Meta ao App Review e de atualizar `/privacy` antes.
- Só os telefones de `GESTOR_MONEY_WHATSAPP_REMETENTES` e os de quem pediu o código (ou já está vinculado) numa loja
  com "Assistente pelo WhatsApp" ligado em Clientes piloto (`gm_liberacoes`; nenhuma vem ligada). Mensagem de outro número é descartada antes de gravar: sem linha
  no banco, sem resposta, sem custo. Sem a lista, em produção, ninguém entra.
- Toda gravação continua pedindo confirmação na conversa. Texto, foto, áudio e PDF; foto, áudio e frase difícil usam a OpenAI.
- Não toca no 8812 nem no 0730. A ferramenta recusa o 8812 mesmo se o ID dele for passado por engano.
- O 3858 continua enviando pela API para a demonstração do App Review: ligar ou desligar aqui só muda o **recebimento**.

## Como funciona

```
Meta → webhook da loja → grava mensagem (login ingress) → cria /var/lib/omni-gestor-money/acordar
     → systemd (.path) acorda o serviço → atende → 3 min sem trabalho → sai sozinho
```

O serviço não fica de plantão de propósito: consultar a fila a cada segundo manteria o Neon ligado (e cobrando) 24 horas.
Um `.timer` (diário às 11:30 UTC, ao ligar a máquina e ao ligar o assistente) recolhe o que tiver sobrado. Se o aviso falhar, a mensagem já está
na fila do banco. Falha que não passa: novas tentativas espaçadas até 15 min.

| Peça | Onde |
|---|---|
| Serviço e ferramenta do operador | `workers/gastos/{index,ops}.cjs` no pacote (`scripts/selfhost/build-gestor-money-worker.mjs`) |
| Liga/desliga | `scripts/selfhost/gestor-money-whatsapp.sh` → `/usr/local/sbin/omni-gestor-whatsapp` |
| Logins do banco | `scripts/selfhost/gestor-money-papeis.mjs` + `scripts/ci/gestor-money/g006-qa-grants.sql`; o serviço usa `omni_gastos_worker` (fila) e `omni_gestor_app` (dinheiro, herda `omni_runtime_v2`) |
| Ambientes (0600 root) | `/etc/omni-gestao/gestor-money-{whatsapp,worker,operador}.env`; `runtime.env` só é lido |

## Ligar (na ordem; cada passo pode parar ali)

`SRV="ssh -i ~/.ssh/omni_production_ed25519 ubuntu@<servidor>"`. IDs: WABA `3321365464739666`, número `1526396760560471`, app `1474396773642791`.

1. **Publicar** a versão com este código pelo caminho normal (`PRODUCTION_RUNBOOK.md` §2). Nada liga sozinho.
2. **Instalar a ferramenta** e as unidades, desligadas:
   ```bash
   # `git show` garante fim de linha Linux mesmo a partir do Windows
   git show origin/main:scripts/selfhost/gestor-money-whatsapp.sh | $SRV 'sudo install -m 0755 -o root -g root /dev/stdin /usr/local/sbin/omni-gestor-whatsapp'
   $SRV sudo omni-gestor-whatsapp instalar
   ```
3. **Logins do banco** (escreve no Neon: quatro papéis e permissões; nenhuma tabela, linha ou migration). As senhas vão direto
   de um programa para o outro, sem tela e sem arquivo local. `--conferir` antes mostra o que já existe.
   ```bash
   { OMNI_OWNER_DATABASE_URL=… node scripts/selfhost/gestor-money-papeis.mjs --confirmar=CRIAR_PAPEIS_GESTOR_MONEY
     echo GESTOR_MONEY_WHATSAPP_REMETENTES=<telefone do dono>; echo GESTOR_MONEY_WHATSAPP_NUMERO_EXIBICAO=<número do assistente>
   } | $SRV sudo omni-gestor-whatsapp configurar
   ```
   O login de banco da loja nunca vai para o serviço: em 26/12/2026 ele era o do dono (`neondb_owner`, ignora RLS), que o serviço recusa.
   Token e segredo do app saem do `runtime.env`. Se o 3858 usar outro token, enviar `WHATSAPP_CANAL_TOKEN_GESTAO_PROD=…` do mesmo jeito.
4. **Conferir sem ligar:** `sudo omni-gestor-whatsapp verificar` → `ASSISTENTE_PRONTO`, `INICIO`, `PARADA`, sem `FALHA`.
   `CONFIG_INVALIDA` = permissão a mais ou ambiente errado: parar e investigar, nunca afrouxar a trava.
5. **Conferir a Meta (só leitura):**
   `sudo omni-gestor-whatsapp ops meta-check --cred-ref=WHATSAPP_CANAL_TOKEN_GESTAO_PROD --waba-id=… --phone-number-id=…`
   → final `3858`, WABA exclusiva, `CLOUD_API`, nenhum app inscrito.
6. **Canal:** `ops register-channel --phone-number-id=… --waba-id=… --app-id=… --e164=+5514976023858 --cred-ref=WHATSAPP_CANAL_TOKEN_GESTAO_PROD`
   e depois `ops activate-channel --canal-id=… --versao=1`.
7. **Ligar:** `sudo omni-gestor-whatsapp ligar` (se a loja ou o webhook não responderem como esperado, volta sozinho).
8. **Inscrever na Meta:** `ops meta-subscribe-override … --app-id=… --destino=3858 --callback-url=https://app.omnigestaopro.tech/api/gestor-money/whatsapp/webhook`.
   Sem `--confirmar` só simula; com `--confirmar=INSCREVER_OVERRIDE_FINANCEIRO`, inscreve e confere. O callback do app (HUB da loja) não muda.
9. **Vincular:** no sistema, Gestor Money → WhatsApp e preferências → gerar código → enviar o código ao 3858. Testar “gastei 50 no posto”, conferir a pergunta e confirmar.

## Desligar

- **Na hora:** `sudo omni-gestor-whatsapp desligar`. Webhook volta a 404, serviço para, nada é apagado.
- **De vez:** também `ops meta-unsubscribe … --destino=3858 --confirmar=CANCELAR_INSCRICAO_FINANCEIRA` e `ops deactivate-channel --canal-id=… --versao=<atual>`.
- **Uma pessoa:** ela mesma desvincula na tela, ou tirar o telefone da lista (`configurar` com a lista nova e `ligar` de novo).
- **Voltar a versão do sistema** para uma anterior a este código: desligar antes. Se esquecer, a loja funciona e as mensagens esperam na fila.

## Acompanhar

`sudo omni-gestor-whatsapp status`: webhook, unidades e últimos eventos, sem telefone, texto ou valor.
Mensagem enviada e nada acontece: `sudo journalctl -u omni-gestao | grep gestor-money-webhook` mostra o motivo do descarte, só em código.
Trocar senha dos logins: repetir o passo 3 só com o comando dos papéis e depois `ligar`.

## Custos

Servidor: usa memória livre do plano atual (teto de 512 MB, só enquanto atende). Neon: ligado durante o atendimento e ~3 min depois.
Meta: respostas dentro da conversa iniciada pelo dono (franquia mensal da conta e depois tarifa da Meta). OpenAI: foto, áudio e frases que as regras não entendem.
