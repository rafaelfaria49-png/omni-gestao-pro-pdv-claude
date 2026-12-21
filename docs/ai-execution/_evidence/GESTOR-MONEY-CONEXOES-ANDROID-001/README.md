# GESTOR-MONEY-CONEXOES-ANDROID-001 — Central de Conexões, app Android e captura de notificações

**Data:** 2026-12-20 · **Base:** `main` 39cc3cf (o que está em produção na AWS) · **Branch:** `claude/gestor-money-conexoes-android-001`
**Estado:** implementado e testado localmente, **DESLIGADO** (`GESTOR_MONEY_DISPOSITIVOS` ausente = 404). Migration **não aplicada** em nenhum ambiente real.

## 1. Diagnóstico inicial (auditoria)

| Área | Estado encontrado na `main`/produção | Fonte |
|---|---|---|
| Dashboard, Pessoal/Empresa, contas, cartões, receitas/despesas, categorias, dívidas, relatórios | **Pronto e ativo** no piloto `loja-1` (`/api/gestor-money/status` = READY em app.omnigestaopro.tech) | G001–G006, #405/#421/#422/#447 |
| Assistente web (texto) | Pronto, ativo no piloto | `gm_assist_web_conversas` |
| Áudio / imagem / PDF (G009/G010) | Implementado; depende de provedor de IA e R2, desligados ou parciais em prod | #423/#426 |
| Armazenamento privado de comprovantes (R2) | Implementado; ligado em prod pelo Founder | #426 |
| Pareamento WhatsApp do usuário (código 6 dígitos, hash, 10 min, uso único, limites) | **Pronto** (backend + UI), canal desligado | #417/#424/#425 |
| Assistente pelo WhatsApp (Cloud API oficial, worker) | Implementado e desligado (`GESTOR_MONEY_WHATSAPP_GESTAO`) | #424/#428/#432 |
| Coexistence / Embedded Signup | Código pronto; bloqueado na Meta (#3441107 → exige App Review com acesso avançado) | #428/#476 |
| **Central de conexões / dispositivos** | **Não existia** | — |
| **App Android / APK** | **Não existia** (só PWA web) | — |
| **Captura de notificações bancárias** | **Não existia** | — |
| Páginas legais `/terms`, `/data-deletion` | Em produção respondem **307 → /login** (só `/privacy` é pública); correção está na PR #433 (outra sessão) | curl 2026-12-20 |

## 2. O que esta entrega acrescenta

### 2.1 Backend (desligado por flag)
- Migration aditiva `20261221100000_gestor_money_dispositivos_capturas`: 4 tabelas novas (`gm_dispositivo_pareamentos`, `gm_dispositivos`, `gm_dispositivo_eventos`, `gm_capturas_notificacao`), CHECKs de domínio, `REVOKE ALL FROM PUBLIC`, GRANT condicional a `omni_runtime_v2` (só DML necessário, sem DELETE). Nenhuma tabela existente alterada. `down.sql` recusa se houver dados.
- `lib/gestor-money/dispositivos/` — `codigo.ts` (código 8 caracteres/40 bits, hash com domínio, token `gmd_` 256 bits, só hash no banco), `captura.ts` (contrato e sanitização), `servico.ts` (pareamento, sessão, revogação, capturas), `http.ts` (portões).
- Rotas web (sessão): `GET /api/gestor-money/conexoes`, `POST|DELETE …/conexoes/pareamento`, `DELETE …/conexoes/dispositivos/[id]`, `GET …/conexoes/capturas`, `POST …/conexoes/capturas/[id]`.
- Rotas do aparelho (Bearer): `POST …/dispositivo/parear`, `GET|DELETE …/dispositivo/sessao`, `PUT …/dispositivo/permissoes`, `POST …/dispositivo/capturas`.

### 2.2 Garantias de segurança
- **Reinstalação (GOAL 002):** o app envia `sha256("gm-aparelho:v1:" + ANDROID_ID)`. No Android 8+, o ANDROID_ID é próprio do app assinado naquele celular e sobrevive à reinstalação. O servidor guarda outro hash, amarrado ao usuário. Ao concluir um pareamento válido, os registros ATIVOS do **mesmo usuário** com o mesmo hash são revogados com motivo `SUBSTITUIDO` (evento visível no histórico). Não alcança outro usuário nem outro celular; id ausente ou malformado = pareia sem substituir; o hash nunca sai na API.
- Código: 10 min, uso único (UPDATE condicional), um aberto por usuário, 6 por hora, 10 tentativas por IP / 15 min, erro genérico.
- Token: só hash SHA-256 no banco; revogação imediata e definitiva; conta desativada revoga o aparelho no próximo contato.
- Isolamento: toda leitura/decisão filtra `adminUserId` da sessão; outro usuário recebe 404.
- Capturas: o servidor recusa campos extras (texto bruto não entra), deriva a direção pelo tipo, recusa valores/horários absurdos e apaga descrições com código/senha/token/CPF/conta/cartão.
- **Nenhuma captura vira lançamento sozinha.** "Lançar" abre o lançamento rápido existente (G001/G004) preenchido; só depois do sucesso a captura vira `CONFIRMADA` com `operacaoRef`. Não há segundo sistema financeiro.

### 2.3 UI — seção **Conexões** no Gestor Money
WhatsApp (atalho ao pareamento existente), conectar celular (código + QR próprio `omnimoney://parear`), dispositivos vinculados (status, último contato, última sincronização, permissões), desconectar/reconectar, movimentações capturadas (Lançar/Descartar, alerta de possível duplicata), diagnóstico e histórico.

### 2.4 App Android (`apps/gestor-money-android`)
Kotlin, minSdk 26, targetSdk 35 (Galaxy S22 ok). Sem bibliotecas além de AndroidX + WorkManager.
- Pareamento por código ou QR (deep link aceito só para o host oficial).
- Painel = WebView restrita a `app.omnigestaopro.tech` (login normal do OmniGestão; áudio e foto de comprovante com permissões do Android; página offline).
- `NotificationListenerService`: só com captura ligada E só nos apps marcados; interpretação local; ignora código/senha/token/verificação; envia só instituição, tipo, valor, horário e descrição limpa.
- Fila local (sobrevive sem rede) + WorkManager com backoff; reenvio idempotente; verificação periódica de sessão (revogação remota desliga a captura e apaga a fila).
- Token cifrado com AES-256-GCM em chave do Android Keystore; backup em nuvem desligado.
- Não acessa apps bancários, não pede senha, não faz pagamentos.

## 3. Testes executados (2026-12-20)

| Suíte | Resultado |
|---|---|
| `lib/gestor-money/dispositivos/captura.test.ts` (unit) | 19/19 |
| `test/gestor-money/dispositivos.pg.test.ts` (rotas reais, PG 17 descartável, runtime NOBYPASSRLS) | 11/11 |
| Suítes Gestor Money existentes junto (App, gateway, money, real-integration.pg) | 66/66 (6 arquivos); `conversa-web.pg` não carrega localmente por `pdf-lib` ausente no `node_modules` compartilhado (ambiental, fora desta entrega) |
| `scripts/aparelhos/prepare-pg.mjs` (baseline + todas as migrations + nova) | MIGRATION_OK + **DRIFT_ZERO** |
| Kotlin `NotificationParserTest` (JVM) | 16/16 |
| Typecheck focado Gestor Money (mesmo tsconfig do CI) | limpo, exceto o mesmo `pdf-lib` ambiental; `npm run typecheck` do repo inteiro não coube na memória desta máquina (8 GB com outros servidores ativos) — fica para o CI |
| APK release (`apksigner verify`) | assinatura v2 válida |

### 3.1 E2E no emulador (Pixel 6, Android 15, APK debug contra as rotas reais + PG descartável)
| Cenário | Resultado |
|---|---|
| Deep link com `servidor` estranho | recusado na tela ("não é do servidor oficial… nada foi enviado") |
| Pareamento por deep link (código gerado no servidor) | 201; dispositivo ATIVO; eventos PAREAMENTO_GERADO → PAREADO |
| Pix recebido (app monitorado) | chegou ao servidor: `PIX_RECEBIDO 35000 "Maria Souza"` PENDENTE |
| Notificação com código de verificação | descartada no aparelho (nada enviado) |
| Mensagem pessoal | descartada no aparelho |
| Offline: Pix enviado sem rede | ficou na fila local (1 item); ao voltar a rede, sincronizou (`PIX_ENVIADO SAIDA 4250`) e a fila esvaziou |
| Revogação remota | próxima sincronização recebeu 401 → token e fila apagados, captura desligada, aviso genérico; captura posterior recusada; app abre na tela de pareamento |

**Achado de plataforma (Android 15+):** o sistema entrega a listeners de terceiros o texto de notificações "parecidas com OTP" já ocultado ("Sensitive notification content hidden"). Qualquer sequência de 4+ dígitos (ex.: "cartão final 4321", "conta 12345678") pode disparar isso. Nesses casos o app **não recebe** valor nem tipo e descarta a notificação (teste `conteudoOcultadoPeloSistemaEhDescartado`). Consequência: no S22 (One UI 7 / Android 15) algumas notificações de banco não serão capturadas. Isso é proteção do próprio Android; não há contorno legítimo e não deve haver.

### 3.2 APK privado
- `C:\Projetos\builds\gestor-money-android\GestorMoney-1.0.0.apk` (fora do repositório) — `tech.omnigestaopro.money` 1.0.0 (1), targetSdk 35.
- SHA-256 do APK: `188e610ee65113ab3f1465418e21e78772f1b674f7368b5c525376ef3a1b35e6`
- SHA-256 do certificado: `449158354c73e519599987d7b614f5032a4dbb5b2c1226b7bdda1e6f5939ea27`
- Keystore e senha ficam só em `C:\Projetos\secrets\gestor-money-android\` (ACL do usuário); `.gitignore` do app bloqueia `*.jks`, `*.apk`, `keystore.properties`. **Perder a keystore = não dá para atualizar o app instalado** (seria preciso desinstalar e reinstalar).

## 4. Como ativar (somente com autorização do Founder)
1. Janela própria: backup/snapshot Neon; aplicar **só** esta migration (diretório curado, como nas anteriores); conferir GRANT em `omni_runtime_v2`.
2. Merge na `main` (CI verde) e publicação AWS pelo fluxo oficial.
3. Ligar `GESTOR_MONEY_DISPOSITIVOS=ligado` no ambiente (com `GESTOR_MONEY_ENABLED=true` já ativo).
4. Instalar o APK no celular do Founder, parear, ligar a captura só para 1 banco, observar 48 h antes de ampliar.
**Rollback:** desligar a flag (efeito imediato, 404); se preciso, `down.sql` (recusa havendo dados).

## 5. Instalação no Galaxy S22
1. Copiar `GestorMoney-1.0.0.apk` para o celular (cabo USB ou Drive pessoal) e conferir o SHA-256 acima.
2. Abrir o arquivo → permitir "Instalar apps desconhecidos" **só para o app usado para abrir** → Instalar → depois desligar essa permissão.
3. Play Protect pode avisar "app desconhecido" (APK privado, fora da loja): escolher "Instalar assim mesmo".
4. A captura de notificações é opcional e começa desligada: Captura → ler o aviso → ligar → o Android abre "Acesso a notificações" → permitir "Gestor Money" → marcar só os bancos desejados.
5. Samsung: em Configurações › Bateria › Limites de uso em segundo plano, deixar o Gestor Money como "Nunca em suspensão" (senão a One UI pode matar o listener).

## 6. Pareamento (usuário)
Gestor Money › Conexões › **Gerar código** → no celular, abrir o app → digitar o código (ou escanear o QR com a câmera) → pronto. Desconectar: no painel (Conexões) ou no app (Captura › Desconectar).

## 7. Pendências externas reais
- **Meta:** App Review **Não enviado** (rascunho com `whatsapp_business_messaging`, `whatsapp_business_management`, `public_profile`); empresa **Verificada**; app **Publicado**. Faltam: aceite dos textos legais e publicação de `/terms` + `/data-deletion` (PR #433), vídeos de demonstração, instruções ao revisor e o **envio pelo Founder**. #3441107 só some após acesso avançado aprovado.
- **Banco:** autorização para aplicar a migration desta entrega em produção.
- **Celular:** instalação e homologação assistida no aparelho do Founder (nenhum dispositivo conectado por USB nesta sessão).
- **Distribuição futura:** Play Store exige declaração de uso de `NotificationListenerService` e política de dados financeiros; até lá, APK privado assinado (chave fora do repositório).
