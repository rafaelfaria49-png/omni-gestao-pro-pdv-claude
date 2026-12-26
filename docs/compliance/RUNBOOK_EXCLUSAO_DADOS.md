# Runbook — atendimento de pedidos de exclusão de dados

Status: **PROPOSTA** (GOAL 008), complementa a página pública `/data-deletion`. Execução manual,
por operador autorizado; não há ferramenta automática de exclusão. Toda execução em produção exige
autorização explícita do Founder para aquele pedido.

## 1. Triagem (dia 0)

1. Registrar o pedido: data, solicitante, canal, escopo pedido.
2. Verificar identidade: resposta a partir do e-mail cadastrado da conta, ou confirmação do
   administrador da empresa. Contato de uma empresa cliente (titular final) → encaminhar à empresa
   (controladora) e acompanhar.
3. Classificar o escopo: (a) conta de usuário; (b) empresa inteira; (c) conexão WhatsApp/Meta;
   (d) dados de um contato/cliente final; (e) itens específicos.

## 2. Plano (até o dia 15 — resposta ao titular)

Levantar, com consultas **somente leitura**, o que existe para o escopo e classificar cada grupo:

| Grupo | Ação | Observação |
| --- | --- | --- |
| Usuário (`admin_users`, `admin_sessions`, `admin_user_stores`) | excluir ou desativar + anonimizar nome/e-mail | FKs financeiras com `Restrict`: anonimizar quando houver lançamentos ligados |
| Mapeamento WhatsApp (`whatsapp_phone_numbers`) e conversas/mensagens/contatos do WhatsApp | excluir | a empresa também remove o app em Integrações empresariais da Meta |
| Gestor Money (`gm_assist_*`, staging/filas) | excluir | worker parado ou fila drenada antes |
| Arquivos no R2 (comprovantes, mídias) | excluir objetos e registros | apagar o objeto no bucket **e** a linha que aponta para ele |
| Lançamentos financeiros, vendas, OS, documentos fiscais | **manter** pelo prazo legal, anonimizando o vínculo pessoal quando possível | registros nunca são apagados por fluxo comum (trilha de auditoria) |

Responder ao titular com o plano (o que será excluído, anonimizado ou mantido, e por quê).

## 3. Execução

1. Backup lógico do escopo (arquivo cifrado, fora do repositório) antes de qualquer escrita.
2. Script/SQL revisado por segunda pessoa, rodado em transação, primeiro em banco descartável restaurado.
3. Executar em produção com autorização registrada; conferir contagens antes/depois.
4. Excluir objetos do R2 listados no plano.
5. Confirmar por e-mail ao titular a conclusão; anotar data no registro.

## 4. Cópias de segurança

Não restaurar dados excluídos a partir de backup, salvo determinação legal; o backup lógico do item
3.1 é eliminado após 30 dias se não houver contestação.

## 5. Pendências para virar rotina

- Ferramenta interna de exclusão/anonimização por loja e por usuário (PLANEJADO).
- Expurgo automático por prazo (não existe hoje; a política pública diz isso).
