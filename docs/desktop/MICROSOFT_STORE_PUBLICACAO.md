# Microsoft Store — roteiro de publicação comercial (para o Founder)

GOAL `OMNI-DESKTOP-COMMERCIAL-DISTRIBUTION-FINAL-001` · 2026-12-13 · complementa `MICROSOFT_STORE_MSIX.md`

**Estado:** pacote MSIX gerado e instalado no CI (PR #392); `/baixar` pronta para o canal Store (PR #385),
**desligada** até `DESKTOP_MSSTORE_PRODUCT_ID` ser configurada. Nada foi cadastrado, aceito ou enviado.

## 1. Versão a distribuir

| Versão | Origem | Situação |
|---|---|---|
| 1.0.3 | release interna (rascunho GitHub, não assinada) | instalada na Rafa Brinquedos e RAFACELL; **não** é canal de cliente |
| **1.0.4** | `main` (`apps/desktop/package.json`) | runtime igual à 1.0.3 + endurecimento do pipeline de release (#375). **Candidata** — pacote Store vira `1.0.4.0` |

Nenhuma alteração de runtime desde a 1.0.3; impressão, login e isolamento por loja são os mesmos já usados
na loja. O que muda no MSIX é o perfil (pasta própria) e a atualização (só pela Store).

## 2. Requisitos oficiais conferidos (2026-12)

- **Conta de empresa gratuita** desde 2026-05-07, começando **somente** em `storedeveloper.microsoft.com`
  (outras entradas caem no fluxo antigo de US$ 99). Verificação por D-U-N-S **ou** documento oficial da
  empresa (CNPJ), com **email no domínio da empresa** (Gmail não é aceito). Conta Individual não vira Empresa.
- **Assinatura:** a Microsoft assina o MSIX na publicação — sem certificado pago.
- **Política 7.20 §10.8:** app não-jogo pode cobrar assinatura por provedor externo seguro (Stripe/Asaas);
  declarar o provedor no envio. Pagamento/cadastro exigido para usar deve acontecer no app (abrir o navegador
  é aceito depois de instalado). O OmniGestão não vende nada dentro do app hoje: login de conta existente.
- **`runFullTrust`** (capacidade restrita): exige justificativa no envio (texto na seção 5).
- **Política de privacidade:** URL pública obrigatória → `https://omni-gestao-pro.vercel.app/privacy`
  (revisar texto antes: dados coletados, multi-loja, contato).

## 3. Passo a passo do Founder (ações exclusivas dele)

1. Ter email no domínio da empresa (ex.: `contato@rafacellassistec.com.br`).
2. Abrir `https://storedeveloper.microsoft.com` → **Empresa** → dados do CNPJ → aceitar o contrato.
3. No Partner Center: **Apps e jogos → Novo produto → Aplicativo MSIX/PWA** → reservar o nome
   **OmniGestão Pro**.
4. **Gerenciamento do produto → Identidade do produto**: copiar `Package/Identity/Name`,
   `Package/Identity/Publisher` (`CN=…`) e `PublisherDisplayName`.
5. GitHub → *Settings → Variables*: `OMNI_MSIX_IDENTITY_NAME`, `OMNI_MSIX_PUBLISHER`,
   `OMNI_MSIX_PUBLISHER_DISPLAY_NAME`.
6. Autorizar o build `--store` (seção "Gerar o pacote" em `MICROSOFT_STORE_MSIX.md`).
7. Criar envio com **público privado** (lista de emails de teste) — nunca público antes da homologação.
8. Após homologação (seção 6): mudar para público; copiar o **ID da Store** (12 caracteres, começa com 9).
9. Vercel (Production): `DESKTOP_MSSTORE_PRODUCT_ID=<ID>` → redeploy → `/baixar` mostra
   "Obter na Microsoft Store".

## 4. Ficha da Store (texto pronto)

- **Categoria:** Negócios · **Classificação etária:** questionário IARC (sem conteúdo sensível → Livre).
- **Descrição curta:** Sistema de gestão para lojas: PDV com impressão térmica direta, estoque, ordens de
  serviço e financeiro.
- **Descrição:** O OmniGestão Pro é o programa do caixa para lojas que já usam o OmniGestão. Imprime o
  cupom direto na impressora térmica, sem janela de impressão, e avisa se a impressora não responder.
  Entre com o email e a senha da sua loja; cada usuário vê só as lojas liberadas para ele. Requer conta
  ativa do OmniGestão Pro e conexão com a internet (vendas do PDV ficam guardadas se a conexão cair).
- **Recursos:** PDV com impressão direta · Vendas offline com envio automático · Ordens de serviço ·
  Estoque · Financeiro · Várias lojas, com acesso por usuário.
- **Suporte:** URL `https://omni-gestao-pro.vercel.app/gestao-lojas` + email comercial da empresa.
- **Imagens:** capturas 1366×768 ou maior (mín. 1, ideal 4: login, PDV, cupom impresso/config. de
  impressão, OS) — **de loja de demonstração**, sem dados reais de clientes; logo da Store 300×300 (gerar
  do ícone oficial `apps/desktop/assets`). Logos do pacote já estão em `apps/desktop/assets/msix/`.
- **Notas para certificação:** fornecer conta de teste de loja demonstração (criada pelo Founder; nunca
  conta real) e dizer que o app é cliente de um SaaS já existente.

## 5. Declarações no envio

- `runFullTrust`: "Aplicativo Electron de desktop. Precisa de confiança total para imprimir direto na
  impressora térmica do caixa pelo spooler do Windows e verificar se a impressora USB está conectada."
- Compras: "O app não vende itens digitais. A assinatura do serviço é contratada fora do app com
  provedor de pagamento seguro (Política 10.8.x)."

## 6. Homologação física (bloqueia o passo 8)

Pacote instalado **pela Store em público privado**, em Windows 11 x64 e Windows 10 22H2 x64.
Rafa Brinquedos: hoje tem o Setup.exe 1.0.3 — **antes** de trocar para a Store, sincronizar vendas
pendentes (perfis são separados, sem migração) e anotar a impressora configurada.

| Item | Win 11 | Win 10 | Rafa Brinquedos |
|---|---|---|---|
| Instalação nova pela Store; atalho no Menu Iniciar; abre | | | |
| Login, logout, troca de loja; nada de outra loja aparece | | | |
| Impressão direta POS-80: teste, cupom automático, impressora desligada avisa | | | |
| Venda offline → conexão volta → envia | | | |
| Atualização pela Store (versão `1.0.5.0` de teste) com venda pendente preservada e sem fechar venda aberta | | | |
| Desinstalar (perfil do pacote é apagado — aviso ao operador) e reinstalar | | | |
| Setup.exe e Store no mesmo PC: perfis separados, sem confusão de atalhos | | | |
| `/baixar` no Chrome e Edge: botão PWA, PWA já instalado, atalho criado, instrução manual | | | |

## 7. O que NÃO fazer

- Não publicar o Setup.exe não assinado nem link para releases do GitHub (o código recusa origem GitHub).
- Não ligar `DESKTOP_PUBLIC_DOWNLOAD` sem certificado Authenticode + release R2 homologada.
- Não ligar `DESKTOP_MSSTORE_PRODUCT_ID` antes do app estar público e homologado.
