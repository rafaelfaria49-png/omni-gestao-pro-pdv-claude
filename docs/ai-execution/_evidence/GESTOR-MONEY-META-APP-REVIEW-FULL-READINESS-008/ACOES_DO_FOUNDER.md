# Ações manuais do Founder — ordem de execução (GOAL 009)

> **GOAL 010:** esta lista foi **substituída** por `EXECUCAO_010.md` §2 (decisões D1–D6), §6 (execução pelo
> Codex no navegador, H1–H8) e §7 (o mínimo que continua com o Founder). Itens 3 e 4 abaixo já foram
> resolvidos (R2 = ENAM; Neon = Launch, Databricks, Inc.); resta só a aceitação dos DPAs (H1).

Lista única que substitui as listas parciais de META_APP_REVIEW_FINAL_ANSWERS §8–§9, DEMO_ENVIRONMENT §6
e VIDEO_SCRIPTS "Preparação". Custo adicional autorizado: **R$ 0,00** — os itens marcados 💲 têm o custo
indicado e só seguem com decisão explícita.

## Fase 1 — Decisões (sem tocar em nada)

1. **Aprovar os textos legais** em `TEXTOS_LEGAIS_PARA_APROVACAO.md` (checkboxes no topo) — inclui
   entidade "hoje operado por", e-mail de contato, papel de controlador no perfil Pessoal e a análise de IA
   automática no HUB.
2. **Decidir a hospedagem da demo** (DEMO_ENVIRONMENT §0): 💲 projeto Vercel sem Git + deploy prebuilt
   (≈ US$ 0,01–0,10/mês na conta Pro atual) **ou** sem demo hospedada (o analista só vê os vídeos).
3. **Conferir no Console do Neon** (Billing) o plano e se há organização Free disponível para o projeto
   demo; e confirmar a entidade contratante/DPA do Neon e da Cloudflare (aceitos nos termos da conta).
4. **Conferir no painel Cloudflare** › R2 › bucket › Settings › *Location* e informar a região.
5. **Encerramento do CNPJ em 2027 (planejamento):** antes de encerrar, trocar a entidade em
   `lib/legal/entidade.ts`, republicar as páginas e atualizar a empresa no Business Manager da Meta.
   Nada a fazer agora além de não assumir titularidade definitiva do software.

## Fase 2 — Publicar as páginas (depende da Fase 1, item 1)

6. Autorizar o **merge da PR #433** (CI verde) → Vercel publica `/privacy`, `/terms`, `/data-deletion`.
7. Conferir as três URLs abertas sem login (mobile e desktop).

## Fase 3 — Demo e WABA de teste (depende dos itens 2 e 6)

8. Criar o projeto Vercel demo **sem Git** e o projeto Neon demo (se aprovado no item 2).
9. Gerar o **token de System User** com acesso **só** à WABA de teste `2424…`; salvar como
   `WHATSAPP_ACCESS_TOKEN_META_REVIEW` (Sensitive) no projeto demo. Não usar token pessoal.
10. Cadastrar o **celular de gravação** como destinatário do Test Number (WhatsApp Manager › API Setup).
11. Rodar (ou pedir ao Claude) `migrate deploy` no banco demo + `provision-demo-tenant.ts` + `--verify`
    (DEMO_ENVIRONMENT §2) e o deploy prebuilt (§9). A senha do revisor fica só no arquivo fora do repo.

## Fase 4 — Vídeos (depende da Fase 3)

12. Gravar o **vídeo A** (VIDEO_SCRIPTS): mensagem real do celular → resposta pelo HUB → chegada no celular.
13. Gravar o **vídeo B** criando o modelo `os_pronta_demo` na WABA de teste (única escrita na Meta do roteiro).

## Fase 5 — Painel da Meta e envio (depende das Fases 2–4)

14. Remover `business_management` e `email` das permissões solicitadas.
15. Facebook Login = **Sim**; Termos = `/terms`; Exclusão de dados = `/data-deletion`.
16. Formulário de tratamento de dados: operadores e países de META_APP_REVIEW_FINAL_ANSWERS / DATA_PROCESSORS
    (com a região do R2 do item 4). Pedidos de autoridades: só mudar a resposta depois de adotar
    `docs/compliance/PROCEDIMENTO_SOLICITACOES_AUTORIDADES.md`.
17. Colar as instruções do analista (FINAL_ANSWERS §7) com as credenciais do revisor **só** nesse campo.
18. Anexar os vídeos A e B, revisar e **enviar** o App Review (envio é decisão exclusiva do Founder).

## Fora do App Review (não bloqueia o envio)

- 💲 Forma de pagamento na WABA financeira 3321 (141006): só quando houver conversas iniciadas pela empresa.
- 0730: continua **não conectado**; 8812: inalterado.
- Observação de custo (somente leitura): o projeto Vercel `omni-gestao` (separado do `omni-gestao-pro`)
  faturou US$ 6,55 em nov/2026, quase todo em builds — avaliar em outra tarefa se ele ainda é necessário.
