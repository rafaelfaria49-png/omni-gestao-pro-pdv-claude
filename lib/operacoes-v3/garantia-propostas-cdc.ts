// ============================================================================
// Operações V3 — C4 · Propostas de 19 Modelos Profissionais de Garantia (CDC)
// ----------------------------------------------------------------------------
// IMPORTANTE (Gate Jurídico — GOAL C1-C5 §9):
//   • Estes 19 modelos estruturados em 10 seções (CDC arts. 20, 24, 26 e 50)
//     são PROPOSTAS preparadas para revisão jurídica e configuração centralizada
//     em Configurações › Ordens de Serviço.
//   • NÃO substituem automaticamente os textos jurídicos produtivos vigentes
//     (`garantia-catalogo.ts`) até aprovação jurídica explícita do Founder.
//   • Separam rigorosamente garantia legal (90 dias · CDC art. 26 II) de
//     eventual garantia contratual adicional (CDC art. 50) e exigem nexo causal
//     técnico em qualquer exclusão (sem renúncia a direitos legais do consumidor).
// ============================================================================

export interface GarantiaPropostaCdcV3 {
  id: string;
  titulo: string;
  categoriaServico: string;
  prazoLegalDias: 90 | 30;
  prazoContratualAdicionalDias: number;
  pendenteRevisaoJuridica: true;
  secoes: {
    escopoPecaEServico: string;
    prazoLegalEContratual: string;
    inicioEVigencia: string;
    oQueCobre: string[];
    naoCobertoComNexoCausal: string[];
    limitesEspecificos: string;
    procedimentoAtendimento: string;
    preservacaoDireitosCdc: string;
  };
}

const PROC_PADRAO =
  "Em caso de defeito relacionado ao serviço executado, apresente o aparelho acompanhado do número da OS ou comprovante. O aparelho passará por avaliação técnica documentada para verificação do nexo causal, nos termos dos arts. 20 e 26 do CDC.";

const PRESERVACAO_CDC =
  "Nenhuma cláusula deste termo exclui ou limita a garantia legal prevista no Código de Defesa do Consumidor (Lei nº 8.078/1990, arts. 20, 24, 26 e 50) nem a responsabilidade por eventuais danos decorrentes do próprio reparo. Eventual exclusão depende de comprovação técnica do nexo causal.";

function buildProposta(
  id: string,
  titulo: string,
  categoriaServico: string,
  escopo: string,
  cobre: string[],
  naoCobre: string[],
  limites: string,
  opts?: { prazoLegalDias?: 90 | 30; adicional?: number },
): GarantiaPropostaCdcV3 {
  const legal = opts?.prazoLegalDias ?? 90;
  const adicional = opts?.adicional ?? 0;
  return {
    id,
    titulo,
    categoriaServico,
    prazoLegalDias: legal,
    prazoContratualAdicionalDias: adicional,
    pendenteRevisaoJuridica: true,
    secoes: {
      escopoPecaEServico: escopo,
      prazoLegalEContratual:
        adicional > 0
          ? `Garantia legal de ${legal} dias (CDC art. 26) acrescida de ${adicional} dias de garantia contratual complementar (CDC art. 50), totalizando ${legal + adicional} dias.`
          : `Garantia legal de ${legal} dias prevista no art. 26 do CDC para serviços e peças duráveis, sem redução contratual.`,
      inicioEVigencia:
        "A vigência inicia-se na data efetiva da entrega do equipamento ao cliente (ou, em caso de vício oculto, a partir do momento em que ficar evidenciado, conforme art. 26, §3º do CDC).",
      oQueCobre: cobre,
      naoCobertoComNexoCausal: naoCobre,
      limitesEspecificos: limites,
      procedimentoAtendimento: PROC_PADRAO,
      preservacaoDireitosCdc: PRESERVACAO_CDC,
    },
  };
}

export const GARANTIA_PROPOSTAS_CDC_19_V3: readonly GarantiaPropostaCdcV3[] = [
  buildProposta(
    "prop_troca_tela",
    "Troca de Tela / Display Completo",
    "Display",
    "Abrange exclusivamente o conjunto frontal (display/touch) instalado e a mão de obra da substituição.",
    ["Falha de toque (touch fantasma ou sem resposta) sem dano físico", "Defeito de imagem (linhas, manchas ou tela apagada) por defeito da peça", "Descolamento decorrente da aplicação técnica"],
    ["Quebra, trinca, risco profundo ou pressão mecânica posterior tecnicamente comprovada", "Contato com líquidos ou oxidação posterior com nexo causal", "Intervenção de terceiros na peça substituída"],
    "Defeitos independentes em câmera, bateria, alto-falante, placa ou conector não integram a cobertura da troca de tela e são avaliados separadamente.",
  ),
  buildProposta(
    "prop_troca_vidro",
    "Troca Exclusiva de Vidro (Recondicionamento)",
    "Display",
    "Abrange a laminação do vidro externo preservando o display OLED/LCD original do cliente.",
    ["Descolamento de cola OCA ou bolhas decorrentes da laminação", "Falha de vedação frontal decorrente do procedimento"],
    ["Novo trincado, impacto ou pressão mecânica posterior", "Degradação pré-existente do display original documentada na entrada"],
    "Não substitui o display interno original; manchas ou pixels mortos pré-existentes registrados no checklist de entrada permanecem excluídos.",
  ),
  buildProposta(
    "prop_bateria",
    "Substituição de Bateria",
    "Energia",
    "Abrange exclusivamente a bateria substituta instalada e o serviço de troca.",
    ["Perda anormal de autonomia por célula defeituosa", "Desligamento súbito causado pela bateria instalada", "Estufamento precoce por defeito de fabricação"],
    ["Uso de carregadores fora de especificação que causem sobrecarga comprovada", "Perfuração, impacto ou contato com líquidos posterior"],
    "A garantia da bateria não abrange consumo excessivo causado por curto em placa-mãe, aplicativos ou conector de carga defeituoso.",
  ),
  buildProposta(
    "prop_conector_carga",
    "Troca / Reparo de Conector de Carga",
    "Energia",
    "Abrange o conector de carga (ou subplaca/flex substituído) e a soldagem executada.",
    ["Interrupção de carregamento ou transferência de dados no conector instalado", "Soltura de solda decorrente da execução técnica"],
    ["Quebra física interna dos pinos por esforço mecânico ou cabo danificado", "Oxidação posterior por umidade ou líquidos"],
    "Não cobre danos em bateria, CI de carga (Tristar/U2/PMIC) ou carregador do cliente.",
  ),
  buildProposta(
    "prop_camera",
    "Troca de Câmera (Traseira ou Frontal)",
    "Óptica",
    "Abrange o módulo de câmera substituído e a instalação.",
    ["Falha de foco, imagem preta ou erro de módulo decorrente da peça instalada"],
    ["Quebra de lente externa ou impacto posterior", "Entrada de poeira/umidade por trinca pré-existente não reparada"],
    "Cobertura restrita ao módulo de câmera substituído; demais câmeras e componentes permanecem independentes.",
  ),
  buildProposta(
    "prop_alto_falante",
    "Troca de Alto-Falante / Auricular",
    "Áudio",
    "Abrange o alto-falante ou cápsula auricular substituída.",
    ["Ausência de som, chiado ou distorção por defeito da peça instalada"],
    ["Obstrução posterior por líquidos, poeira metálica ou impacto"],
    "Não cobre falhas em CI de áudio na placa-mãe quando não objeto do reparo.",
  ),
  buildProposta(
    "prop_microfone",
    "Troca / Reparo de Microfone",
    "Áudio",
    "Abrange o microfone ou flex substituído e a vedação acústica do ponto reparado.",
    ["Falha de captação de voz em chamadas ou gravações por defeito da peça"],
    ["Perfuração por objetos pontiagudos (ex.: agulha de chip) ou oxidação posterior"],
    "Restrito ao microfone reparado; não abrange falhas de software ou CI de áudio.",
  ),
  buildProposta(
    "prop_placa_microsolda",
    "Reparo em Placa-Mãe / Microsolda",
    "Placa",
    "Abrange exclusivamente o circuito, trilha ou componente (CI) efetivamente reparado na OS.",
    ["Reincidência do mesmo defeito no circuito especificado no laudo técnico"],
    ["Queda, impacto, sobrecarga elétrica ou contato com líquidos posterior", "Falhas em circuitos distintos da placa não relacionados ao reparo"],
    "A cobertura refere-se ao setor/CI descrito na OS; aparelhos com histórico severo de queda ou oxidação exigem avaliação de nexo causal.",
  ),
  buildProposta(
    "prop_tampa_traseira",
    "Troca de Tampa Traseira / Vidro Traseiro",
    "Estrutura",
    "Abrange a tampa traseira instalada e a vedação adesiva aplicada.",
    ["Descolamento espontâneo da tampa instalada"],
    ["Quebra, trinca ou impacto posterior"],
    "A substituição estética da tampa não restabelece certificação de fábrica contra imersão (IP67/IP68).",
  ),
  buildProposta(
    "prop_faceid_biometria",
    "Reparo de Face ID / Biometria",
    "Biometria",
    "Abrange o flex/sensor biométrico reparado e sua calibração.",
    ["Reincidência da falha biométrica no conjunto reparado sem dano físico posterior"],
    ["Contato com líquidos, impacto ou violação posterior do conjunto óptico"],
    "Sensores pareados de fábrica possuem restrições do fabricante que são informadas previamente ao cliente.",
  ),
  buildProposta(
    "prop_software",
    "Serviço de Software / Sistema Operacional",
    "Software",
    "Abrange a instalação, restauração ou atualização de sistema realizada nesta OS.",
    ["Erro de inicialização decorrente diretamente do procedimento de software executado"],
    ["Vírus, aplicativos instalados posteriormente, atualizações interrompidas pelo usuário ou bloqueio de conta pessoal (iCloud/Google)"],
    "Não cobre falhas de hardware (memória NAND/eMMC) nem perda de dados não respaldados em backup prévio.",
  ),
  buildProposta(
    "prop_limpeza_oxidacao",
    "Desoxidação / Limpeza Técnica (Líquidos)",
    "Químico",
    "Abrange a descontaminação química e os componentes efetivamente substituídos nesta OS.",
    ["Serviço de limpeza técnica executado e eventuais peças novas faturadas separadamente"],
    ["Evolução natural de corrosão latente em componentes não substituídos causada pela exposição prévia a líquidos"],
    "Equipamentos expostos a líquidos apresentam risco progressivo de oxidação; qualquer nova falha será avaliada tecnicamente quanto ao nexo causal, preservando a garantia legal sobre peças novas instaladas.",
  ),
  buildProposta(
    "prop_botoes_flex",
    "Troca de Botões / Flex Power e Volume",
    "Controles",
    "Abrange o cabo flex ou microchave substituída.",
    ["Falha de acionamento ou travamento da peça instalada"],
    ["Impacto, amassado na carcaça ou líquidos posteriores"],
    "Restrito ao conjunto de botões substituído.",
  ),
  buildProposta(
    "prop_antena_sinal",
    "Reparo de Antena / Wi-Fi / Sinal",
    "Conectividade",
    "Abrange o módulo/cabo coaxial ou antena substituída.",
    ["Perda de sinal atribuível à peça ou conexão instalada"],
    ["Indisponibilidade de operadora, bloqueio de IMEI ou impacto posterior"],
    "Não cobre limitações de cobertura de operadora ou roteador.",
  ),
  buildProposta(
    "prop_teclado_notebook",
    "Troca de Teclado / Touchpad (Notebook)",
    "Notebook",
    "Abrange o teclado ou touchpad instalado no notebook.",
    ["Teclas inoperantes ou acionamento espontâneo por defeito da peça"],
    ["Derramamento de líquidos, teclas arrancadas ou impacto posterior"],
    "Restrito ao periférico interno substituído.",
  ),
  buildProposta(
    "prop_carcaca_dobradica",
    "Reparo de Carcaça / Dobradiça",
    "Estrutura",
    "Abrange a reconstrução estrutural ou peça de carcaça/dobradiça instalada.",
    ["Soltura da fixação executada em uso normal"],
    ["Queda, torção excessiva ou abertura forçada posterior"],
    "Recomenda-se abrir a tela sempre pelo centro superior para evitar esforço assimétrico.",
  ),
  buildProposta(
    "prop_fonte_carregador",
    "Reparo de Circuito de Alimentação / Jack DC",
    "Energia",
    "Abrange o conector DC Jack ou reparo de entrada de energia especificado na OS.",
    ["Falha de contato ou interrupção de alimentação no conector instalado"],
    ["Curto causado por fonte externa defeituosa ou surto elétrico posterior"],
    "Não cobre a fonte externa do cliente salvo quando fornecida nesta OS.",
  ),
  buildProposta(
    "prop_hdmi_console",
    "Troca de Porta HDMI / Retimer (Console)",
    "Console",
    "Abrange a porta HDMI e/ou CI retimer efetivamente substituído no console.",
    ["Ausência de sinal de vídeo atribuível à solda ou componente instalado"],
    ["Quebra física dos pinos HDMI por inserção forçada ou queda do console"],
    "Não cobre defeitos em cabo HDMI ou televisor do cliente.",
  ),
  buildProposta(
    "prop_servico_geral",
    "Serviço Técnico Especializado (Geral)",
    "Geral",
    "Abrange exclusivamente as peças e serviços discriminados nesta Ordem de Serviço.",
    ["Defeitos de fabricação das peças fornecidas e vícios na execução do serviço prestado"],
    ["Queda, impacto, umidade/oxidação, mau uso ou intervenção de terceiros com nexo causal tecnicamente verificado"],
    "Cobertura individualizada por serviço executado, sem prejuízo dos direitos legais do consumidor.",
  ),
] as const;
