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

### 3.2 APKs privados (2026-12-21, commit e6c1a5a, fora do repositório em `C:\Projetos\builds\gestor-money-android\`)
| Arquivo | Pacote / rótulo | Servidor | SHA-256 do APK |
|---|---|---|---|
| `GestorMoney-1.0.0-staging.apk` | `tech.omnigestaopro.money.staging` · "Gestor Money (staging)" | só `staging.omnigestaopro.tech` | `66ad69a598def5f46572d81042c18b84521c02eaf2570c9348946adddbf3a10b` |
| `GestorMoney-1.0.0.apk` | `tech.omnigestaopro.money` · "Gestor Money" | só `app.omnigestaopro.tech` | `c50ce3a0d1979a1dd82b331b0110f717bca0a2bba6551145b9599b2513fccbf4` |
- Os dois: `apksigner verify` OK (esquema v2), certificado SHA-256 `449158354c73e519599987d7b614f5032a4dbb5b2c1226b7bdda1e6f5939ea27`. Pacotes distintos: instalam lado a lado.
- O APK anterior (`188e610e…`) foi substituído: não tinha a correção da reinstalação nem o cabeçalho próprio.
- Keystore e senha ficam só em `C:\Projetos\secrets\gestor-money-android\` (ACL do usuário); `.gitignore` do app bloqueia `*.jks`, `*.apk`, `keystore.properties`. **Perder a keystore = não dá para atualizar o app instalado.**
- O APK de staging **não embute** a senha do ambiente: o usuário digita uma vez e ela fica cifrada no Keystore do Android.

### 3.3 Staging real (GOAL 002, 2026-12-21)
Release `e6c1a5a0f253` publicada por `publish-staging.sh` (trava código×schema OK, 51 migrations); migration desta PR aplicada no banco de staging com GRANT mínimo a `staging_runtime`; flags `GESTOR_MONEY_ENABLED=true`, `GESTOR_MONEY_DISPOSITIVOS=ligado`, `GESTOR_MONEY_PILOT_STORE_IDS=preview-loja-1` (backup `runtime.env.bak-gm002-20261221T005517Z`). Conta de teste `stg-founder-s22` (ADMIN, loja sintética `preview-loja-1`, perfis Pessoal + Empresa); credencial só em `C:\Projetos\secrets\omni-staging-005\founder-s22.env`.

| Verificação (HTTP real contra staging) | Resultado |
|---|---|
| `/api/version` / `/api/gestor-money/status` | `e6c1a5a0f253` / READY |
| Sem basic auth · sem sessão · código inválido | 401 · 401 · 400 |
| Gerar código → parear → reusar o mesmo código | OK → token → 400 |
| Lote de 3 capturas (Pix, cartão, Pix igual) · reenvio | 3 CRIADA, 2º Pix marcado "possível duplicata" · JA_RECEBIDA |
| Descartar · descartar de novo | 200 · 409 |
| Reinstalar (mesmo id de instalação) | antigo → REVOGADO/SUBSTITUIDO (`dispositivo_revogado`), novo 200 |
| Revogar no painel | token 401 na hora, evento REVOGADO(USUARIO) |
| **APK de staging no emulador** (Android 15): senha do ambiente errada | "Acesso ao servidor recusado…", código preservado, nada apagado |
| APK de staging: senha certa + código | pareado (ATIVO no painel, v1.0.0-staging); WebView passa o basic auth e abre o login do staging |
| APK de staging: revogar no painel | app volta ao pareamento; acesso do ambiente continua salvo |

**GOAL 015 (2026-12-21):** a limitação P3 foi corrigida. Confirmar agora exige um lançamento real do usuário (operação G004 aplicada de que ele é autor, ou título a receber ativo, em perfil dele ou de loja em que é membro ativo), e um índice único (`20261221110000`) impede o mesmo lançamento de confirmar duas capturas. PG 37/37. Staging `009f48c0ffc0` com as duas migrations: ref inexistente → 422 `operacao_invalida`. `/privacy` traz a cláusula do app Android (PT/EN). APKs inalterados (app sem mudança desde `e6c1a5a`).

## 4. Como ativar (somente com autorização do Founder)
1. Janela própria: backup/snapshot Neon; aplicar **só** esta migration (diretório curado, como nas anteriores); conferir GRANT em `omni_runtime_v2`.
2. Merge na `main` (CI verde) e publicação AWS pelo fluxo oficial.
3. Ligar `GESTOR_MONEY_DISPOSITIVOS=ligado` no ambiente (com `GESTOR_MONEY_ENABLED=true` já ativo).
4. Instalar o APK no celular do Founder, parear, ligar a captura só para 1 banco, observar 48 h antes de ampliar.
**Rollback:** desligar a flag (efeito imediato, 404); se preciso, `down.sql` (recusa havendo dados).

## 5. Instalação no Galaxy S22 (staging primeiro)
1. Copiar `GestorMoney-1.0.0-staging.apk` para o celular (cabo USB ou Drive pessoal) e conferir o SHA-256 (§3.2).
2. Abrir o arquivo → permitir "Instalar apps desconhecidos" **só para o app usado para abrir** → Instalar → depois desligar essa permissão.
3. Play Protect pode avisar "app desconhecido" (APK privado): "Mais detalhes" → "Instalar assim mesmo".
4. Samsung: Configurações › Bateria › Limites de uso em segundo plano → "Gestor Money (staging)" em "Nunca em suspensão".

## 6. Pareamento (staging)
1. No computador: `https://staging.omnigestaopro.tech` → acesso do ambiente (`basic-auth.txt`) → login com a conta de `founder-s22.env` → Gestor Money › **Conexões** › **Gerar código** (QR + código).
2. No celular, abrir "Gestor Money (staging)" → usuário e senha do **ambiente** (as mesmas do passo 1, linha 1 e 2 do `basic-auth.txt`) → digitar o código **ou** ler o QR com a câmera → "Conectar este celular".
3. Desconectar: no painel (Conexões) ou no app (Captura › Desconectar).

## 8. Homologação assistida no S22 — roteiro e evidências
Executado em 22/12/2026 no S22 (SM-S901E, Android 16) com o app 1.0.0 e avisos gerados por um aplicativo de teste. Avisos reais do PagBank foram vistos em 23/12 e o formato deles virou teste com dados fictícios.

| # | Item | Como | Esperado | Resultado |
|---|---|---|---|---|
| H1 | Login | Abrir o app pareado → login da conta de teste no WebView | Painel do Gestor Money | OK |
| H2 | Pareamento por QR | Gerar código → câmera do S22 no QR → abrir com o app | Celular aparece ATIVO em Conexões (modelo SM-S901…) | PARCIAL: link do QR pareou; câmera do S22 não usada |
| H3 | Pareamento por código | Desconectar → gerar outro → digitar | ATIVO; o anterior fica REVOGADO | OK |
| H4 | Consentimento | App › Captura → ler aviso → ligar → Android "Acesso a notificações" → permitir → marcar **1** banco | Painel mostra captura ligada + o banco escolhido | OK |
| H5 | Pix recebido | Receber um Pix pequeno (ex.: R$ 1,00 de outra conta sua) | Pendente em Conexões › Capturas com valor e instituição, sem chave/conta | OK (aviso sintético) |
| H6 | Compra no cartão | Uma compra pequena no cartão do banco marcado | Pendente "Compra no cartão" | OK (aviso sintético) |
| H7 | Confirmação | Confirmar a captura do H5 → escolher conta/categoria | Lançamento criado no Gestor Money; captura CONFIRMADA | OK |
| H8 | Sincronização offline | Modo avião → gerar notificação → tirar do modo avião | Chega em até ~15 min (WorkManager) | OK |
| H9 | Sem duplicar | Dois Pix iguais em sequência | 2º marcado "possível duplicata"; nada é lançado sozinho | OK |
| H10 | Código/OTP descartado | Receber um código de verificação do banco | **Não** aparece no painel | OK (aviso sintético) |
| H11 | Revogação | Painel › Conexões › Desconectar | App volta à tela de pareamento; fila e token apagados | OK |
| H12 | Reinstalação | Desinstalar → instalar → parear de novo | Registro antigo REVOGADO "app reinstalado neste celular" | OK |

Risco a observar no H5/H6: o Android 15 / One UI 7 entrega como "conteúdo sensível oculto" notificações que o sistema classifica como OTP; o app descarta essas (comportamento correto). Se um banco cair nessa regra para Pix, registrar o banco: é proteção nativa e não deve ser contornada.

## 9. Assistente responde sobre a loja (2026-12-25)
Autorizado pelo Founder **só no ambiente de teste**. Consulta apenas; nenhuma pergunta cria ou altera venda, OS, cliente ou título.

- **Responde:** quanto vendi (dia, semana, mês, período, forma de pagamento, a prazo), produtos mais vendidos, ordens de serviço (abertas, prontas, atrasadas, por cliente ou número), quem está devendo, quanto um cliente deve ou comprou.
- **De onde vem:** `loja-servidor.ts`, transação READ ONLY, com as mesmas CTEs dos relatórios (`lib/relatorios`, que só ganhou `export`). "A receber" continua vindo do G005.
- **Acesso:** só perfil Empresa, só a loja do contexto autorizado; papel e módulos relidos do banco a cada pergunta, pela regra dos relatórios (`canReadReport`). Sem acesso, nenhum número.
- **Só na tela do app/web.** O WhatsApp responde que essa consulta é feita no app.
- **Erros corrigidos:** "Quanto vendi hoje?" abria um lançamento; "Quanto a Maria está devendo?" respondia as contas a pagar. Pergunta sem resposta agora diz que não sabe e não registra nada.
- **Prova:** `test/gestor-money/loja.pg.test.ts` (duas lojas, paridade com `buildReport`, acesso retirado, contagem de linhas igual antes e depois), `motor.loja.test.ts`, `perguntas-loja.test.ts`.
- **Conferido no staging (2026-12-25, versão 993c683, Loja Preview Sintética):** 2026 inteiro = R$ 2.189,80 em 14 vendas, 22 produtos e 4 OS, iguais aos relatórios Geral, Produtos e OS do próprio sistema.
- **Fora do escopo:** estoque, lucro/CMV e a última venda isolada.

## 10. App 1.2.x no S22 (2026-12-25)
S22 físico, ambiente de teste. App 1.2.0 instalado por cima da 1.1.1 e depois a 1.2.1, mantendo conexão e permissão de avisos. Produção não foi tocada.

| Conferência | Resultado |
|---|---|
| Abertura | cerca de 0,6 s |
| Digital do sensor | abre; recusada, o app continua trancado; tranca de novo depois do prazo |
| Telas: Início, Movimentos, Cartões, Dívidas, Contas, Categorias, Relatórios, Segurança, Avisos do banco | OK |
| Assistente na loja de teste | vendas do dia e do mês certas (R$ 2.189,80 em 14 vendas) |
| Dívida fictícia de R$ 100,00 em 3 parcelas | R$ 33,34 + 33,33 + 33,33; parcela 1 paga, depois quitação de R$ 66,66 |
| Planilha | salva em Downloads com o conteúdo certo |
| Compartilhar comprovante fictício | valor, banco e destinatário lidos no aparelho; foi para conferir, abriu preenchido e foi descartado sem lançar |
| Trancar "Na hora" | trancou assim que o app saiu da frente |
| "Abrir com os valores escondidos" | ligada na tela Segurança; a abertura com valores escondidos foi vista só no celular virtual, falta no S22 |

**Defeitos achados no aparelho e corrigidos:**
- Perfil sem categoria não conseguia registrar dívida, gasto, entrada nem compra no cartão. Agora existe "Sem categoria" (5ce9846).
- Perfil sem conta, ou transferência com uma conta só, ficava sem saída. Agora a tela avisa e leva a Contas (5d10475).
- Trancado, o app ainda entregava o conteúdo a leitores de tela; e o ícone de "Destrancar" saía escuro (9a95529, app 1.2.1). Conferido: trancado, só a capa é lida.
- O convite "mais informações" do aviso virava nome de loja (9a95529). Provado em teste; falta ver num aviso real.

**Não conferido:** voz e foto nas telas novas (conta da OpenAI sem crédito), comprovante real do PagBank e compra no crédito com cartão cadastrado.

- APK: `GestorMoney-1.2.1-staging.apk` (versionCode 5), SHA-256 `2e814f10cb06d55eb527b84beea3fb92904a4402d259690ea2e5e9da2a0300a0`.
- Página: versão 5d10475fc847 no ambiente de teste, sem migration nova.

## 7. Pendências externas reais
- **Meta:** App Review **enviado em 23/12/2026, em análise** (não é aprovação). Não bloqueia o app Android.
- **Banco:** autorização para aplicar a migration desta entrega em produção.
- **Celular:** ver os itens não conferidos do §10.
- **Distribuição futura:** Play Store exige declaração de uso de `NotificationListenerService` e política de dados financeiros; até lá, APK privado assinado (chave fora do repositório).
