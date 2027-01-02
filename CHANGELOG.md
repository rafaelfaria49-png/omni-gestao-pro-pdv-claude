# Changelog

## 2027-01-02

### Operações V3 — novo atendimento falando ou digitando (draft)

- Em "Novo atendimento", o botão "Falar ou digitar" monta o orçamento ou a O.S. a partir de uma frase só ("Orçamento para o João, 99111-0001, iPhone 11, trocar a tela, 350, fica pronto amanhã"). A pessoa confere, muda o que quiser e salva; a mensagem para o cliente já sai pronta para o WhatsApp.
- Reconhece cliente que já tem cadastro, completa o DDD da loja e busca o preço na tabela de telas ou no cadastro de serviços. O preço nunca vem da IA.
- Digitar não usa IA. Falar usa a transcrição, com limite de 60 gravações por hora por loja.
- No celular, segurar o ícone do aplicativo mostra o atalho "Novo atendimento".

## 2027-01-01

### Marketing — marca, arte e legenda (draft, etapa 1)

- Tela nova "Marketing" no menu do dono: sugestões tiradas do estoque e das vendas, arte de feed e de story em seis modelos, legenda pronta, galeria das artes feitas e a marca da loja (logo, cores, jeito de falar e parcelas).
- O preço vem sempre do cadastro. A IA escreve títulos e legenda e, só quando o dono pede, tira o fundo ou faz um cenário para a foto, com limite de 60 por mês por loja.
- Nada é postado sozinho: a arte é baixada ou mandada pelo celular. Calendário, postagem e resultados ficam para a próxima etapa; vídeo aparece desligado.

## 2026-11-26

### Configurações — PDV e impressão vira a “Estação de caixa” (draft, fase 1)

- A aba reúne numa tela o PDV que abre no caixa, o modo inicial do Clássico, o leitor de código de barras, a balança e a impressão. Ao lado, o que está em vigor e o que vai mudar, com a prévia do cupom em tamanho real (mesma estrutura do cupom impresso, inclusive endereço e rodapé).
- Uma barra única salva ou descarta tudo. Cada parte é gravada separadamente: se uma falhar, a barra diz qual e as outras ficam salvas.
- A impressora do app Windows continua gravada só no computador; a bobina do teste agora também pode ser salva sozinha.
- Nada pode ser editado antes de as configurações da unidade carregarem, e trocar de unidade descarta o que não foi salvo daquela unidade.
- Mesmas chaves e os mesmos salvamentos parciais de antes. A publicação depende da PR #406 (guardas de alterações pendentes) — ver `docs/design/CONFIGURACOES_PDV_ESTACAO_HANDOFF_FASE2.md`.

## 2026-11-24

### Marketplace · Mercado Livre (draft)

- Conexão por OAuth e consulta de anúncios e variações na unidade autorizada. A ativação por loja fica desligada até a configuração do proprietário.
- O HUB identifica conexões, publicações e sincronizações de demonstração como simuladas. O histórico local é preservado.

## 2026-11-23

### Cadastros — padrão global de nomes, busca e duplicidade (todos os ramos)

- Nomes gravados com espaços limpos em todos os cadastros. Cliente, técnico e contato de fornecedor digitados todo em maiúsculas ou minúsculas viram "João da Silva"; categoria, serviço e tipo de equipamento todo em minúsculas ganham a primeira letra maiúscula. Grafia mista ("iPhone", "McDonald"), siglas (PJ, LTDA, ME), marcas, modelos, produtos, SKU, EAN e IMEI nunca são recapitalizados.
- Editar um cadastro sem mudar o nome (inativar, trocar telefone) mantém a grafia já gravada.
- Duplicidade sem diferença de caixa, acento ou espaço: categorias e marcas (por tipo), fornecedores (mesmo CNPJ, ou mesmo nome sem CNPJs diferentes), técnicos, modelos de equipamento (marca + modelo) e serviços (nome dentro da categoria). O formulário avisa qual cadastro já existe antes de enviar; cadastros duplicados antigos continuam editáveis. Sempre por loja.
- Busca das abas Clientes, Serviços, Fornecedores, Técnicos e Equipamentos e do campo Categoria/Marca do produto sem acento e por vários termos; telefone e CNPJ também pelos dígitos. Listas e chips em ordem alfabética pt-BR.
- Mensagens de sucesso e erro por aviso na tela (fim do `alert` do navegador), em português mesmo quando o servidor recusa em produção. Formulários em uma coluna no celular, rótulos ligados aos campos e campos obrigatórios marcados. Inativar categoria/marca visível no celular.
- Busca de produtos no servidor continua sensível a acento (exige migration) — ver `docs/modules/CADASTROS_PADRAO_GLOBAL.md`.

### Operações V3 — "Nova OS" abre o seletor Novo atendimento

- O botão **Nova OS** da V3 abre um seletor com três opções: **Nova OS**, **Orçamento** e **Retorno / Garantia**. "Atendimento rápido" não aparece no seletor (a tela própria continua no menu).
- **Nova OS** abre o formulário completo de sempre, sem mudança.
- **Orçamento** usa o mesmo formulário sem o passo Pagamento e com a entrada do aparelho opcional; grava um orçamento pré-OS (proposta de hoje, validade de 7 dias). Nada é recebido e nenhum serviço é concluído; aprovação e envio seguem no painel de orçamento da OS.
- **Retorno / Garantia** localiza a OS original (número, cliente, telefone ou aparelho) e abre o retorno vinculado a ela. Repetir o mesmo relato não cria um segundo atendimento; retorno já em andamento abre o atendimento existente; OS não entregue ou cancelada não oferece abertura.
- Modal responsivo, com botão Fechar e tecla ESC. Operações V4, Caixa, PDV, Financeiro e Fiscal não mudaram.

## 2026-10-22

### Cadastros — Contato por QR Code no cadastro de Clientes

- Em **Clientes → Novo → Importar contato**, a nova área "QR Code do contato" lê um QR com vCard 3.0/4.0 pela câmera ("Ler QR Code com câmera", só por clique) ou por imagem PNG, JPG ou WebP ("Escolher imagem de QR Code"). O contato lido cai na mesma prévia do vCard: escolha de valores, divergências, "Aplicar aos campos vazios", revisão, confirmação e "Salvar cliente" pelo fluxo canônico. Nada é salvo automaticamente.
- Decodificação só no navegador (jsQR local, carregado sob demanda; detector nativo do sistema quando existir). Imagem, quadros da câmera e conteúdo do QR não vão ao servidor, storage, URL nem log; links do QR nunca são abertos.
- QR com link, PIX, Wi-Fi, MECARD, texto comum ou conteúdo desconhecido recebe recusa clara. Imagens acima de 10 MiB, de 10.000 px de lado ou 36 megapixels, ou que não sejam PNG/JPG/WebP pelo conteúdo, são recusadas.
- A câmera desliga ao reconhecer o QR, ao cancelar, fechar, trocar de loja, ocultar a aba, sair da página, em erro e após 60 s. Sem câmera ou sem permissão, a mensagem indica imagem, `.vcf` ou texto colado.
- O cabeçalho `Permissions-Policy` passou de `camera=()` (câmera bloqueada no site inteiro) para `camera=(self)`: câmera só na própria origem, por clique e com o pedido de permissão do navegador.
- Câmera física ainda não homologada: os testes usam dispositivo sintético do navegador.

## 2026-10-21

### Cadastros — Importar contato (vCard) no cadastro de Clientes

- Em **Clientes → Novo**, "Importar contato" lê um `.vcf` ou vCard colado (3.0/4.0, UTF-8) só no navegador: escolha de um contato, prévia editável, escolha explícita entre vários telefones/emails/endereços e "Aplicar aos campos vazios". Campos já digitados ficam intactos; divergências só mudam com "Substituir … pelo do contato".
- Nada é salvo ao importar: o cadastro continua exigindo revisão, confirmação e "Salvar cliente" pelo fluxo canônico, com as mesmas regras de duplicidade (sem fusão). Arquivo, nome do arquivo e contatos não escolhidos não saem do navegador nem são guardados.
- vCard 2.1, QUOTED-PRINTABLE, codificação que não UTF-8 e arquivos acima de 256 KiB ou 50 contatos são recusados com mensagem clara. CPF/CNPJ e tipo PF/PJ nunca vêm do arquivo.
- Salvar sem resposta do servidor agora informa que o cadastro pode ter sido gravado e pede conferência da lista antes de salvar de novo.

## 2026-10-20

### Cadastros — Microfone dentro do campo e diagnóstico da voz de Clientes (CAD-R2-021)

- O microfone fica dentro da caixa "Descreva o novo cliente". Durante o ditado, a própria caixa mostra a etapa comprovada pelo navegador (microfone, som, fala, texto), o tempo e os botões Parar/Cancelar.
- Texto que o navegador só deixou provisório não se perde mais ao parar: aparece rotulado como não confirmado e só entra no campo com "Usar trecho provisório". Nada é interpretado ou salvo sozinho.
- "Diagnóstico da voz" mostra em que etapa o ditado parou e oferece um teste mínimo do próprio navegador, sem guardar áudio ou texto.
- "Recusa do reconhecimento local" deixou de aparecer como "Microfone bloqueado". A qualidade `dictation` é usada só quando o navegador a declara local para pt-BR (no Chrome 155 não está disponível).
- Reconhecimento real em dispositivo segue não demonstrado.

## 2026-10-19

### Cadastros — Voz no cadastro de Clientes, somente local (CAD-R2-021)

- Em **Novo cliente**, "Ditar por voz" aparece só quando o navegador confirma reconhecimento pt-BR no próprio dispositivo (`processLocally`). Reconhecimento que pode ser remoto nunca é usado e não há fallback; sem suporte, o cadastro continua por texto.
- Pacote de idioma ausente exige clique em "Instalar voz local pt-BR". Parar/cancelar, limite de 30 s e indicador de escuta; fechar, trocar de loja, descartar ou sair encerram o microfone.
- A transcrição vira texto editável → mesmo interpretador determinístico → revisão → confirmação → ClientWriteService. Nada é salvo automaticamente; áudio e transcrição não são gravados. Voz de Produto, schema e migrations sem mudança.
- Reconhecimento real em dispositivo ainda não demonstrado: no host de testes o motor local iniciou offline e recebeu a fala, mas não devolveu texto (causa não determinada); ver evidências do CAD-R2-021.

## 2026-09-19

### PDV — Ciclo de vida da tentativa após confirmação

- Confirmação (sucesso imediato, Reenviar, retry automático, merge da lista) encerra só a identidade daquela tentativa, por loja. Não apaga o mapa inteiro.
- Nova venda legítima com o mesmo conteúdo recebe `clientSaleId` nova. Retry/reload da mesma pending reutiliza a identidade.
- Confirmação tardia de A não apaga tentativa B mais nova no mesmo fingerprint.

## 2026-09-18

### PDV — Drift residual de estoque (P0-002)

- O PR #212 só reconcilia SUM(depósitos) > `Produto.stock` absorvível no principal. A saída PDV agora reconcilia também linha-zero/bootstrap, undercount com livro e cache obsoleto, sempre com ledger estrutural separado da baixa.
- Ajuste humano (cadastro/inventário) fecha o depósito alvo quando o novo saldo cabe — não sofre o mesmo bloqueio cego. Casos ambíguos (múltiplos depósitos que não cabem, principal que não absorve, livro em conflito) continuam HTTP 409 com produto, saldos, diferença e motivo. Reenviar usa a mesma `clientSaleId`.

### PDV — Atomicidade de pending sync (P0)

- Writer V1/V2 passa a devolver HTTP 409 com `STOCK_INVARIANT_DRIFT` em vez de 500, interrompendo o reenvio automático infinito.
- Saída PDV ao vivo pode realinhar o depósito principal para baixo quando SUM(depósitos) > `Produto.stock` (cadastros continuam fail-closed).
- PENDING não muta estoque/caixa/ledger até CONFIRMED; a mesma `clientSaleId` não reaplica efeitos; descarte 404 recompõe o estado local.

## 2026-09-17

### Cadastros — Revisão de duplicados + merge de Cliente (CAD-R2-018-B)

- Capability server-only própria (`ClientMergeService`): discovery read-only store-scoped, preview com plano/fingerprint determinístico e execução em UMA transaction (lock consultivo → revalidar → reassign das 6 referências vivas → campos via ClientWriteService → audit `cliente.merged` → delete do loser).
- Survivor sempre de escolha humana explícita; sem auto-merge, sem IA, sem merge cross-store/em massa; snapshots históricos (clienteNome, payloads, snapshots fiscais) intactos; sem schema/migration.

### Cadastros — ClientWriteService canônico (CAD-R2-008)

- Boundary única server-only para criar/editar Cliente: normalização, validação, ownership, identidade/dedupe (`client-identity`), persistência e auditoria atômicas.
- Writers ativos (Actions, REST, PDV quick, OS V3 via Action, importadores, Smart Genius, inativação em lote) passaram a adapters finos — sem motor paralelo de dedupe por nome/telefone/documento.
- Revisão humana é contrato explícito; `force=true` não atravessa. Hard delete e merge ficam fora. Sem schema/migration.

### Cadastros — Identidade e dedupe canônicos de Cliente (CAD-R2-018-A)

- Fundação pura em `lib/cadastros/client-identity`: normalização determinística de documento/telefone/email/nome e classificação store-scoped (`NO_MATCH` / `EXACT_DOCUMENT_MATCH` / `POSSIBLE_CONTACT_MATCH` / `AMBIGUOUS` / `IDENTITY_CONFLICT`).
- Sem auto-merge, sem ClientWriteService, sem schema/migration. Lookup server-side não atravessa unidades e não vaza PII cross-store.
- Inventário dos writers atuais de Cliente fica documentado para o CAD-R2-008.

### Cadastros — Voz no Cadastro Inteligente de Produto (CAD-R2-017)

- Em **Descrever produto**, o operador pode ditar a descrição (Chrome/Edge, HTTPS ou localhost) ou continuar só com texto.
- A transcrição fica editável e segue o interpretador de texto livre já existente; aplicar só preenche o formulário.
- Áudio e transcrição não são gravados no produto. Disponibilidade do microfone é detectada de forma honesta.

## 2026-08-29

### PDV — Venda em espera

- Restaurado o acesso visível `Em espera` em Assistência, Clássico e Supermercado.
- Reutilizada a persistência local existente de `lib/pdv-hold`, com atualização da UI, múltiplos holds e isolamento por loja/terminal/tipo de PDV.
- Resume preserva itens, quantidades, preços, descontos, cliente, acessórios e metadados de linha suportados por cada PDV.
- Retomar com carrinho ocupado exige confirmação e guarda o carrinho atual; descartar confirma que apenas o hold local será removido.
- Hold continua sem criar venda, baixar estoque ou movimentar Financeiro, Caixa ou Fiscal.
