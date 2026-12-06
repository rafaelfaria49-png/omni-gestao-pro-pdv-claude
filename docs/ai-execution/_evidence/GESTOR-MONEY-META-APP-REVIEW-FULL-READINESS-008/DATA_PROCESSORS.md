# Operadores que recebem Dados da Plataforma Meta (GOAL 008)

Levantado em 2026-12-06 a partir do código (`main` c84849a), das variáveis de Production (só nomes,
`vercel env ls`), de leituras somente leitura (Vercel API, cabeçalho `X-Vercel-Id`, Graph GET) e das
páginas oficiais dos fornecedores. **C** = confirmado; **F** = depende de confirmação do fornecedor/Founder.

## 1. Quem recebe dados da Meta (e por quê)

| Operador | Recebe dados da Meta? | Evidência no código / infraestrutura |
| --- | --- | --- |
| Vercel | **Sim** — webhooks do WhatsApp chegam às funções; envio pela Graph sai delas | `app/api/whatsapp/webhook/route.ts`, `app/api/gestor-money/whatsapp/webhook`, `lib/whatsapp.ts`; `X-Vercel-Id: gru1::gru1` |
| Neon PostgreSQL | **Sim** — conversas, mensagens, contatos, mapeamento número→loja, filas do Gestor Money | tabelas `whatsapp_*`, `gm_assist_*`, `gastos_*` |
| Cloudflare R2 | **Sim** — mídias/comprovantes recebidos pelo WhatsApp do Gestor Money (armazenamento privado G003) | `R2_*`, `GESTOR_MONEY_STORAGE_G003_ENABLED` em Production; `lib/gestor-money-assistente/multimodal/midia-seguranca.ts` |
| OpenAI | **Sim** — (1) HUB WhatsApp: análise de conversa e sugestão de resposta, gerada automaticamente ao abrir a conversa no HUB (`useEffect` em `components/whatsapp/use-whatsapp-ai-analysis.ts`), desligável em "Sugerir respostas" (até 24 mensagens, nome/telefone do contato, OS e vendas em aberto; `suggestionsEnabled` vem ligado por padrão); (2) Gestor Money: áudio (transcrição) e imagem/documento (extração) quando homologados | `lib/whatsapp/ai-conversation-analysis.ts` → fallback `lib/llm-json.ts` (`gpt-4o-mini`) quando não há OpenRouter, acionado por `POST /api/whatsapp/conversations/[id]/ai-analysis` e `mode:"ai_suggestion"` em `/api/whatsapp/messages`; `audio-g009.ts` (`whisper-1`), `documento-g010.ts` (`store:false` explícito; `llm-json.ts` não define, e o padrão do Chat Completions já é não armazenar); `OPENAI_API_KEY` existe em Production |
| Worker Windows (infraestrutura própria) | **Sim** — processa a fila e envia mensagens do Gestor Money | `workers/gastos`; máquina do operador no Brasil; **não instalado** |
| OpenRouter | **Não em Production hoje** — preferida pela análise do HUB se `OPENROUTER_API_KEY` existir; a variável **não existe** em Production, por isso o fluxo cai na OpenAI (linha acima). Se for configurada, passa a ser operador (roteia para vários modelos) e precisa ser declarada | `lib/whatsapp/ai-conversation-analysis.ts` |
| Google Gemini | **Não em Production** — é fallback de `lib/llm-json.ts` e do texto financeiro, mas nenhuma `GEMINI_*`/`GOOGLE_*` existe em Production. Se for configurada, recebe dados do HUB e precisa ser declarada (atenção: camadas gratuitas podem usar dados para treino) | `lib/ai/processar-texto-financeiro.ts` |
| Vercel Web Analytics | **Não** — mede páginas visitadas, não conteúdo de mensagens | `@vercel/analytics` |
| GitHub / CI | **Não** — CI usa só dados sintéticos | `.github/workflows` |
| Stripe, e-mail, Sentry etc. | **Não existem** em Production (nenhuma variável) | `vercel env ls production` |

## 2. Tabela para o formulário da Meta

| Operador (entidade contratante) | Categoria | Dados da Meta tratados | Finalidade | Processamento/armazenamento | Acesso remoto | Retenção / exclusão | Segurança | Fontes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Vercel Inc.** (Delaware, EUA) — C; DPA cobre planos Pro/Enterprise, conta é **Pro** — C | Hospedagem / computação | Payloads de webhook e de envio em trânsito; logs de execução | Receber e enviar mensagens em nome da empresa | Funções em **São Paulo, Brasil (gru1)** — C; instalações principais do fornecedor nos **EUA** — C (DPA) | EUA e onde houver suboperadores (DPA permite transferência global) — C | Logs de execução: **1 dia** no plano Pro — C | TLS, isolamento por projeto, segredos cifrados | vercel.com/legal/dpa · vercel.com/docs/regions · vercel.com/docs/logs/runtime · security.vercel.com |
| **Neon** (entidade contratante **F**: Neon, Inc. / Databricks após aquisição) | Banco de dados gerenciado | Conversas, mensagens, contatos, IDs de WABA/número, filas | Persistir o histórico e o estado do serviço | **AWS São Paulo (aws-sa-east-1)** — C | Suporte do fornecedor fora do Brasil — **F** | Enquanto a conta existir; histórico/backup do Neon — **F** | TLS, papéis sem BYPASSRLS, RLS no Gestor Money | neon.com/docs/introduction/regions · DPA neon.com/dpa (não lido — **F**) |
| **Cloudflare, Inc.** (R2) — entidade **F** (DPA não lido) | Armazenamento de objetos | Mídias e comprovantes recebidos pelo WhatsApp | Guardar comprovantes privados do Gestor Money | **Fora do Brasil**: R2 não tem região/hint na América do Sul (wnam, enam, weur, eeur, apac, oc) — C; bucket exato — **F** (ver no painel R2 › bucket › Settings › Location) | EUA/outros — **F** | Enquanto o lançamento existir; quarentena revista em 30 dias (código) | Bucket privado, URL nunca pública, validação de host da mídia | developers.cloudflare.com/r2/reference/data-location · cloudflare.com/gdpr/subprocessors |
| **OpenAI OpCo, LLC** (EUA; clientes fora do EEE/Suíça) — C | IA (transcrição e extração) | Mensagens recentes e dados do contato no HUB; áudio e comprovantes do Gestor Money | Sugerir/analisar resposta no HUB (atendente aprova) e converter envio do Gestor Money em lançamento sugerido, sempre com confirmação | **EUA** — C (não há residência de dados no Brasil) | EUA | Sem treino com dados da API por padrão — C; logs de abuso até **30 dias** em `/v1/chat/completions`; **nenhum** em `/v1/audio/transcriptions` — C; ZDR exige aprovação da OpenAI — C | Chave só no servidor; `store:false` explícito no Gestor Money (documentos) | openai.com/policies/data-processing-addendum · developers.openai.com/api/docs/guides/your-data · openai.com/policies/sub-processor-list |
| **Infraestrutura própria — worker Windows** (entidade responsável — **F**) | Processamento em servidor próprio | Fila de mensagens do Gestor Money e envio pela Graph | Processar e responder lançamentos | **Brasil** (máquina do operador) | Somente o operador | Logs locais 14 dias, sem segredo nem telefone (script) | Arquivo de ambiente com ACL restrita, instância única, Node 24 isolado | `workers/gastos/windows/*.ps1` |

## 3. Respostas sugeridas (formulário "Tratamento de dados")

- **Operadores/prestadores com acesso a Dados da Plataforma:** Sim — Vercel, Neon, Cloudflare (R2), OpenAI.
- **Países:** Brasil (Vercel gru1, Neon sa-east-1, worker) e Estados Unidos (Vercel, OpenAI, Cloudflare R2 — localização exata do bucket a confirmar). Não declarar outros países sem confirmação.
- **Pendências do Founder antes de enviar (F):** (1) localização do bucket R2 no painel Cloudflare; (2) entidade contratante e DPA do Neon e da Cloudflare (aceitos nos termos da conta); (3) a OpenAI é operador ativo enquanto `OPENAI_API_KEY` existir em Production (análise/sugestão do HUB não tem flag própria); para retirá-la seria preciso desligar esses recursos — decisão de produto, fora deste GOAL.
