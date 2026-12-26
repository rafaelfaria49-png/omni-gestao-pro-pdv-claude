# Gestor Money: homologação no Galaxy S22 (SM-S901E, Android 16), 22/12/2026
Ambiente: staging 009f48c0ffc0 · APK staging 1.0.0 (SHA-256 66ad69a5…df3a10b) · conta de teste · avisos gerados pelo app "Banco Teste (sintetico)". Execução por adb, com a permissão de notificações dada pelo Founder. Nenhum banco real, Pix ou compra real.

| # | Resultado | Observação |
|---|---|---|
| H1 Login | OK | painel abriu no app |
| H2 QR | PARCIAL | QR da tela decodificado e link abriu/pareou no app; leitura com a câmera do S22 não foi feita |
| H3 Código | OK | novo código digitado; vínculo anterior aparece desconectado |
| H4 Consentimento | OK | permissão dada pelo Founder; captura ligada em 1 app |
| H5 Pix recebido | OK (sintético) | R$ 1,00 pendente, com instituição e contraparte |
| H6 Compra | OK (sintético) | R$ 12,34 pendente |
| H7 Confirmação | OK | lançamento criado, saldo R$ 1,00, captura saiu da lista |
| H8 Offline | OK | 2 na fila em modo avião; no painel menos de 30 s após a rede voltar |
| H9 Duplicidade | OK | marcados "possível duplicata"; nada lançado sozinho |
| H10 Código/OTP | OK (sintético) | aviso com código e R$ 5,00 não chegou ao painel |
| H11 Revogação | OK | app voltou ao pareamento; aviso posterior não chegou |
| H12 Reinstalação | OK | antigo ficou "app reinstalado neste celular" |

## Defeitos encontrados
- **D1 (corrigido nesta PR, falta repetir no staging):** no 1º clique em "Gerar código"/"Conectar outro celular", código e QR ficam ~20 ms na tela e somem; no 2º clique permanecem. Causa: `ConnectionsView.tsx:211` limpa o código enquanto `conexoes.pareamentoPendente` ainda é o valor antigo.
- **D2 (usabilidade):** no app, o teclado cobre "Conectar este celular".
- **D3 (menor):** na tela Captura, o contador da fila não se atualiza após sincronizar.

## Não coberto
Avisos reais de bancos; leitura do QR pela câmera; uso prolongado (48 h). Durante o preparo, o app 365Scores ficou marcado por engano da automação por alguns minutos e foi desmarcado; nada dele chegou ao painel.
