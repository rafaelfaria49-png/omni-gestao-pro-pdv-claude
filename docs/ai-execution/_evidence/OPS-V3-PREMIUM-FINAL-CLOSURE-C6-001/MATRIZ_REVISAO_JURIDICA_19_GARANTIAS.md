# Matriz de revisão jurídica — 19 propostas de garantia (OPS-V3 C6)

> **Isto NÃO é aprovação jurídica.** É uma triagem técnica para orientar a revisão de um
> profissional habilitado (advogado). Nenhum texto desta matriz está liberado para emissão real.
> Fonte analisada: `lib/operacoes-v3/garantia-propostas-cdc.ts` (19 modelos, `pendenteRevisaoJuridica: true`).

## Situação de uso (verificada no código)
- As 19 propostas são importadas **somente** por `OrdensServicoSection.tsx` (Configurações › OS),
  em modo leitura, rotuladas "aguardando revisão jurídica". Termos e impressões usam a biblioteca
  vigente (`garantia-textos.ts` / `GARANTIA_CATALOGO_V3`), que não foi alterada.
- Teste de guarda: `lib/operacoes-v3/garantia-propostas-isolamento.test.ts` falha se qualquer outro
  módulo de produção importar as propostas (impede emissão real acidental).

## Três camadas que os textos devem separar
| Camada | Base | Como aparece nas propostas |
|---|---|---|
| Garantia **legal** | CDC art. 26, II (90 dias, produto/serviço durável); §1º início na entrega/término do serviço; §3º vício oculto | Seção "prazoLegalEContratual" e "inicioEVigencia" — corretas na forma |
| Garantia **contratual** | CDC art. 50 (complementar à legal; termo escrito com conteúdo mínimo) | Só quando `adicional > 0` — hoje **nenhum** dos 19 modelos usa adicional |
| Condições **específicas do serviço** | Dever de informação (arts. 6º III, 31), excludentes com nexo causal (art. 14 §3º) | Seções "oQueCobre", "naoCobertoComNexoCausal", "limitesEspecificos" |

## Pontos transversais (valem para os 19)
| # | Ponto | Base legal | Risco | Sugestão para o revisor |
|---|---|---|---|---|
| T1 | Procedimento não informa as **alternativas do consumidor** diante do vício do serviço (reexecução sem custo, restituição, abatimento) | CDC art. 20, I–III | Alto | Incluir as três opções, à escolha do consumidor |
| T2 | Termo não diz **lugar** de exercício nem **ônus** do consumidor | CDC art. 50, par. único | Médio | Incluir endereço/canal e declarar ausência de custo de avaliação em garantia |
| T3 | Qualidade da peça (original / compatível / recondicionada) não declarada | CDC art. 21 (peça nova e original salvo autorização) | Alto (tela, bateria, câmera) | Campo obrigatório de procedência da peça + autorização do cliente quando não original |
| T4 | "Avaliação técnica documentada" pode ser lida como ônus da prova ao consumidor | CDC arts. 6º VIII e 51 VI | Médio | Explicitar que a avaliação é do fornecedor, sem custo, e que o laudo é entregue ao cliente |
| T5 | Somatório legal + contratual | CDC art. 50; entendimento jurisprudencial de que o prazo legal corre após o contratual | Baixo (nenhum modelo usa adicional hoje) | Confirmar redação "complementar" antes de ativar adicional |
| T6 | Cláusula de preservação dos direitos (PRESERVACAO_CDC) | CDC arts. 25 e 51 I | Positivo | Manter |

## Matriz individual
Legenda de risco: **A** alto · **M** médio · **B** baixo (risco jurídico estimado, sujeito ao revisor).

| # | Modelo (`id`) | Legal / contratual | Cláusula a revisar | Base | Risco |
|---|---|---|---|---|---|
| 1 | `prop_troca_tela` | 90 d legal | Exclusões exigem nexo ("tecnicamente comprovada") — ok. Falta procedência da peça (T3) | arts. 21, 26 | M |
| 2 | `prop_troca_vidro` | 90 d legal | Exclusão de degradação pré-existente depende de registro no checklist de entrada assinado | arts. 6º III, 31 | M |
| 3 | `prop_bateria` | 90 d legal | "Carregadores fora de especificação" precisa de nexo explícito; não trata desgaste natural de capacidade (informar ciclo/percentual esperado); T3 | arts. 14 §3º, 21, 31 | A |
| 4 | `prop_conector_carga` | 90 d legal | "Pinos quebrados por esforço" — exige laudo; ok com T4 | art. 14 §3º | B |
| 5 | `prop_camera` | 90 d legal | "Trinca pré-existente não reparada" — exige registro na entrada | arts. 6º III, 31 | B |
| 6 | `prop_alto_falante` | 90 d legal | Ok com T1/T2 | art. 20 | B |
| 7 | `prop_microfone` | 90 d legal | "Perfuração por agulha de chip" — exige laudo | art. 14 §3º | B |
| 8 | `prop_placa_microsolda` | 90 d legal | Escopo "setor/CI descrito na OS" exige laudo de entrada detalhado; "histórico severo" é subjetivo | arts. 6º III, 51 IV | M |
| 9 | `prop_tampa_traseira` | 90 d legal | Aviso de perda de IP67/68 é dever de informação — deve ser **prévio** e assinado | arts. 6º III, 31 | M |
| 10 | `prop_faceid_biometria` | 90 d legal | "Restrições do fabricante informadas previamente" — precisa de prova do aviso | arts. 6º III, 46 | M |
| 11 | `prop_software` | 90 d legal | **"Perda de dados não respaldados em backup prévio"** pode configurar exoneração de responsabilidade por dano do próprio serviço | arts. 14, 25, 51 I | A |
| 12 | `prop_limpeza_oxidacao` | 90 d legal | "Evolução natural de corrosão latente" — só se informada antes do serviço com ciência do cliente; cobertura "serviço executado" é vaga | arts. 6º III, 31, 51 IV | A |
| 13 | `prop_botoes_flex` | 90 d legal | Ok com T1/T2 | art. 20 | B |
| 14 | `prop_antena_sinal` | 90 d legal | Exclusões (operadora/IMEI) são externas ao serviço — ok | art. 14 §3º | B |
| 15 | `prop_teclado_notebook` | 90 d legal | "Teclas arrancadas" — exige laudo | art. 14 §3º | B |
| 16 | `prop_carcaca_dobradica` | 90 d legal | Recomendação de uso não pode condicionar a cobertura | art. 51 IV | M |
| 17 | `prop_fonte_carregador` | 90 d legal | "Surto elétrico posterior" — exige nexo | art. 14 §3º | B |
| 18 | `prop_hdmi_console` | 90 d legal | "Inserção forçada" — exige laudo | art. 14 §3º | B |
| 19 | `prop_servico_geral` | 90 d legal | Genérico — depende de OS discriminar peças/serviços | arts. 6º III, 50 | M |

## Resumo
- 3 modelos de risco **alto** (bateria, software, desoxidação) e 6 transversais a decidir (T1–T6).
- Nenhum modelo reduz o prazo legal; nenhum usa garantia contratual adicional.
- `LEGAL_REVIEW_PENDING=SIM` — os 19 textos permanecem indisponíveis para emissão real até
  parecer de advogado e aprovação explícita do Founder.
