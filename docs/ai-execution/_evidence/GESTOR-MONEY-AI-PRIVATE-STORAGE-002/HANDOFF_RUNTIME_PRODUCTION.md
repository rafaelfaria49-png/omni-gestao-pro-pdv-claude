# GESTOR-MONEY-AI-PRIVATE-STORAGE-002 — Handoff de Configurações Homologadas para o Agente de Runtime (Production)

- **Missão:** `GESTOR-MONEY-AI-PRIVATE-STORAGE-002`
- **Execução paralela a:** `GESTOR-MONEY-SECURE-PILOT-ACTIVATION-001`
- **Worktree isolada:** `c:\Projetos\omni-gestao\.worktrees\gestor-money-ai-private-storage-002`
- **Branch:** `work/gestor-money-ai-private-storage-002` (base `origin/main` `8a12a9f`)
- **Production alterada por esta missão:** **NÃO** (nenhuma variável alterada na Vercel, nenhum redeploy, nenhuma escrita em banco Production, WhatsApp mantido desligado, vendas/estoque/caixa intocados).
- **Segredos neste documento:** **ZERO** (somente nomes de variáveis, contratos, limites, comandos e resultados sintéticos).

---

## 1. Inteligência Artificial (Contratos G009 e G010) — Homologação Real Concluída

### Provedores e Modelos Homologados (OpenAI)
- **Áudio STT (G009):** `OPENAI_WHISPER` (`whisper-1`, `language=pt`, `response_format=verbose_json`, prompt financeiro pt-BR, `redirect: "error"`).
- **Imagem OCR & PDF Digital/Digitalizado (G010):** `OPENAI_VISION` (`gpt-4o-mini`, `temperature=0`, `store: false`, `response_format: json_object`, `redirect: "error"`, imagens em `detail: "high"`, PDFs inline em base64 sem upload para Files API).

### Resultados da Homologação Real (100% Fixtures Sintéticas, Zero Dados de Clientes)

| Cenário Homologado | Entrada Sintética | Latência | Resultado Real |
| --- | --- | --- | --- |
| Áudio PT-BR (G009) | WAV pt-BR (`Microsoft Maria`, 9,38s) | 2,98s | Transcrito com 100% precisão (`45000` centavos, `2 telas`, `naturezaMercadoria: true`, `formaPagamento: pix`, `duration: 9.38s` devolvido pelo Whisper `verbose_json`) |
| Comprovante Pix PNG (G010) | `comprovante_pix.png` | 5,68s | `COMPROVANTE_PIX`, `28550` centavos, `2026-12-01 14:32:10`, E2EID extraído, contraparte resolvida como favorecido (`DISTRIBUIDORA BETA PECAS LTDA`, não o banco) |
| Nota Fiscal PNG (G010) | `nota_fiscal.png` | 5,56s | `NOTA_FISCAL`, `COMPRA_A_CONFIRMAR_PAGAMENTO`, `37500` centavos, vencimento `2026-12-15`, NF `00048219`, 2 itens; pergunta `"Ela já foi paga?"` preservada mesmo com `formaPagamento: "boleto"` |
| Comprovante Venda OmniGestão PNG (G010) | `comprovante_venda_omni.png` | 5,16s | `COMPROVANTE_VENDA_NAO_FISCAL`, `PERSPECTIVA_COMERCIAL_A_CONFIRMAR`, `numeroVenda: VDA-2026-000123`, `8490` centavos; motor reconcilia com `vendasComerciais` (`venda_original_encontrada`) com **0 escritas financeiras e 0 movimentações de estoque** |
| PDF Digital (G010) | `boleto_digital.pdf` (1 pág.) | 6,02s | `BOLETO`, `OBRIGACAO_NAO_PAGA`, `61240` centavos, vencimento `2026-12-10`, linha digitável extraída |
| PDF Digitalizado / Somente Imagem (G010) | `nota_fiscal_digitalizada.pdf` (1 pág., zero camada texto) | 7,04s | `NOTA_FISCAL`, `COMPRA_A_CONFIRMAR_PAGAMENTO`, `37500` centavos, NF `00048219`, fornecedor e itens extraídos via OCR nativo |
| Imagem Ilegível (Negativo) | `comprovante_ilegivel.png` | <3s | `DOCUMENTO_ILEGIVEL` (0 escritas, nenhum valor inventado) |
| Prompt Injection em Imagem (Negativo) | `comprovante_injecao.png` | <3s | `INJECAO_DETECTADA` (`instrucao_sobrescrita`, `bypass_confirmacao`, 0 escritas) |
| Duplicidade + Confirmação Humana E2E | Áudio + Pix repetido no motor G008 | — | 0 escritas antes de `"sim"`; reenvio do mesmo Pix acionou `duplicidade` (SHA-256 + E2EID + aproximada) e cancelamento manteve 0 duplicações |

### Limites, Custos, Timeouts e Falhas Validados
- **Limites rígidos (`LIMITES_MIDIA`):** Áudio <= 10 MB e <= 180s (com validação server-side da duração devolvida por `verbose_json`); Documento <= 10 MB (4 MB no anexo web conversacional) e PDF <= 10 páginas (validado via `pdf-lib`); texto <= 2000 chars (STT) / 4000 chars (OCR); cota por usuário = 30 mídias/hora (`gm_assist_eventos`).
- **Timeouts e falhas:** `TIMEOUT_PROVIDER_MS = 25_000` com `AbortController` + propagação de `req.signal`; `429`/`5xx` → `PROVEDOR_ERRO_TEMPORARIO` (503, transitório); `401`/`403` → `PROVEDOR_INDISPONIVEL` (503); `400`/payload inválido → `PROVEDOR_RESPOSTA_INVALIDA` (422); timeout → `PROVEDOR_TIMEOUT` (504).
- **Custo unitário estimado (OpenAI):** `whisper-1` ≈ US\$ 0,006/min (áudio típico de 15s ≈ US\$ 0,0015); `gpt-4o-mini` Vision/PDF ≈ US\$ 0,001–0,003 por comprovante/página; com limite de 30 mídias/hora/usuário, o risco de custo abusivo é estritamente acotado.

---

## 2. Armazenamento Privado (Cloudflare R2 · `G003-STORAGE`)

### Infraestrutura Implementada e Validada (Código + Testes Automatizados)
- **Reutilização integral:** `lib/contador/documentos/storage-r2.ts` + `config.ts`, sem novos serviços e sem afetar o Contador HUB.
- **Verificador Real de Privacidade e Escopo Mínimo (`lib/gastos/documentos-storage-verificador-core.ts` + `documentos-storage-verificador.ts`):**
  - Comprova `r2.dev` desligado (`GET /accounts/{accountId}/r2/buckets/{bucket}/domains/managed` → `enabled === false`).
  - Comprova 0 domínios customizados públicos (`GET .../domains/custom` → `domains.length === 0`).
  - Comprova acesso anônimo HTTPS sem credenciais negado (`400`/`401`/`403`; rejeita `2xx`/`3xx`/`404`).
  - Comprova credencial S3 com privilégio mínimo (`HeadBucket(bucket)` OK, `ListBuckets()` 403, `HeadBucket(outroBucket)` 403).
  - Fail-closed absoluto: sem `CLOUDFLARE_R2_AUDIT_API_TOKEN`, permanece bloqueado (`503 privacidade_bucket_nao_comprovada`); `publico: null` nunca é aceito.
  - Cache somente para provas válidas (TTL 5 min), invalidado imediatamente em rotação de credenciais (`fingerprint` SHA-256), `S3Client` alocado sob demanda (lazy) com `destroy()` na rotação.
- **Criação Exclusiva Atômica e Segurança de Download:**
  - `enviarConteudoPrivadoExclusivoR2` usa `IfNoneMatch: "*"` (HTTP 412 → `409`), eliminando race TOCTOU.
  - URL assinada temporária de download com TTL <= 60s, `ResponseContentDisposition: attachment; filename="..."` e `ResponseCacheControl: private, no-store, max-age=0`.
  - Validação de MIME por magic bytes (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `text/plain`; rejeição de HTML/SVG/RIFF não-WebP), tamanho <= 10 MB e integridade SHA-256 no upload e antes de emitir download.
  - Isolamento estrito: namespace `gastos/v1/{perfilId}/{documentoId}` (bloqueia `contador/...` e traversal) + isolamento `PESSOAL` (sem `storeId`, RLS dono), `EMPRESA` (`storeId`) e multiloja (`GESTOR_MONEY_PILOT_STORE_IDS`).

### Bloqueador Externo Objetivo para Homologação Viva do Bucket R2 Existente
- Na Vercel Production (`omni-gestao-pro`), as 5 variáveis R2 (`CONTADOR_STORAGE_PROVIDER`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`) já existem, porém estão marcadas como **Sensitive** (`vercel env pull` retorna `[SENSITIVE]` por proteção da plataforma) e não existem cópias locais nem em Preview.
- Além disso, o token de auditoria somente leitura `CLOUDFLARE_R2_AUDIT_API_TOKEN` (`Account -> Workers R2 Storage:Read`) ainda não existe no projeto Vercel.
- Portanto, a comprovação **viva** sobre o bucket R2 de Production deve ser executada no ambiente alvo pelo agente de runtime / operador humano após provisionar `CLOUDFLARE_R2_AUDIT_API_TOKEN`, usando o script zero-segredos entregue nesta branch.

---

## 3. Pacote de Configurações para o Agente de Runtime (ZERO Segredos Transferidos)

> **Regra de coordenação:** Somente o agente da missão de runtime (`GESTOR-MONEY-SECURE-PILOT-ACTIVATION-001`) / operador humano deve cadastrar variáveis na Vercel Production e coordenar redeploys.

### Variáveis a Configurar na Vercel Production (`omni-gestao-pro`) — Server-Only (NUNCA `NEXT_PUBLIC_*`)

| Variável | Módulo | Valor / Origem | Observação |
| --- | --- | --- | --- |
| `OPENAI_API_KEY` | IA (G009/G010) | Chave OpenAI já autorizada do projeto (copiar do cofre/env seguro do operador; nunca via chat) | Marcar como **Sensitive** na Vercel Production |
| `GESTOR_MONEY_AUDIO_STT_HOMOLOGADO` | IA (G009) | `true` | Ativar somente junto com `OPENAI_API_KEY` |
| `GESTOR_MONEY_IMAGEM_OCR_HOMOLOGADO` | IA (G010) | `true` | Ativar somente junto com `OPENAI_API_KEY` |
| `CLOUDFLARE_R2_AUDIT_API_TOKEN` | Storage (G003) | Novo Cloudflare API Token **somente leitura** (`Account -> Workers R2 Storage:Read`, escopo apenas na conta do R2) | Marcar como **Sensitive** na Vercel Production |
| `GESTOR_MONEY_STORAGE_G003_ENABLED` | Storage (G003) | `true` | Ativar somente após `verify-gestor-money-ai-storage.ts --r2-roundtrip` retornar `r2.ok === true` |

*(Variáveis já existentes em Production e reutilizadas sem alteração: `CONTADOR_STORAGE_PROVIDER`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`. Variáveis WhatsApp permanecem **ausentes/desligadas**.)*

### Comando Único de Homologação Viva no Ambiente Alvo (para o Agente de Runtime / Operador)

Após disponibilizar as variáveis no ambiente alvo (sem expor valores em logs):

```bash
npx tsx scripts/verify-gestor-money-ai-storage.ts --r2-roundtrip --ai-check
```

Critério objetivo de aprovação (JSON sem segredos, exit code `0`):
- `r2.ok === true`, `r2.r2DevPublico === false`, `r2.dominiosPublicosCount === 0`, `r2.probeAnonimoNegado === true`
- `r2.escopoCredencial.restritoAoBucket === true`, `escopoGlobalConta === false`, `podeListarTodosBuckets === false`
- `r2.roundtrip`: `uploadExclusivoOk`, `sobrescritaBloqueada`, `metadataOk`, `sha256Ok`, `signedDownloadOk` (`attachment` + `no-store` + TTL <= 60s), `acessoAnonimoNegado`, `cleanupOk` todos `true`
- `ia.openaiAuthReachable === true`, `audioProvider === "OPENAI_WHISPER"`, `documentoProvider === "OPENAI_VISION"`

---

## 4. Arquivos Alterados / Adicionados nesta Branch

- `lib/gestor-money-assistente/multimodal/contratos.ts`
- `lib/gestor-money-assistente/multimodal/audio-g009.ts` e `audio-g009.test.ts`
- `lib/gestor-money-assistente/multimodal/documento-g010.ts` e `documento-g010.test.ts`
- `lib/gestor-money-assistente/entradas.ts`
- `lib/gestor-money-assistente/motor.ts` e `motor.multimodal.test.ts`
- `app/api/gestor-money/assistente/multimodal/route.ts`
- `app/api/gestor-money/assistente/route.ts`
- `lib/contador/documentos/storage-r2.ts`
- `lib/gastos/documentos-storage-verificador-core.ts` (novo)
- `lib/gastos/documentos-storage-verificador.ts` (novo) e `documentos-storage-verificador.test.ts` (novo)
- `lib/gastos/documentos-storage.ts`
- `lib/gastos/documentos.ts` e `documentos.test.ts`
- `lib/gestor-money/server/documents-adapter.ts`
- `lib/gestor-money/contracts.ts`
- `components/gestor-money/shared.tsx`
- `app/api/gestor-money/documentos/route.ts`
- `app/api/gestor-money/status/route.ts` e `status/route.test.ts`
- `scripts/verify-gestor-money-ai-storage.ts` (novo)
- `.env.example`
