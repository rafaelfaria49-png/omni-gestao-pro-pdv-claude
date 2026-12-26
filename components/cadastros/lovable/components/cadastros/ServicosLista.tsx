import { useEffect, useMemo, useState } from "react";
import { listCategorias, listServicos, type CategoriaCadastroDTO, type ServicoDTO } from "@/app/actions/cadastros";
import { chaveNomeCadastro, correspondeBuscaCadastro, mensagemErroCadastro, ordenarPorNome, unirNomesCadastro } from "@/lib/cadastros/nome-cadastro";
import { baixarPlanilha, COLUNAS_SERVICOS } from "@/lib/cadastros/planilha-cadastros";
import { categoriasAtivasDeServico } from "@/lib/cadastros/servico-categorias";
import {
  BarraLista, BotaoAbrir, contagem, DuasLinhas, FILTRO_TODOS, fmtBRL, fmtPorcento, ItemCelular, LinhaLista, ListaCarregando, ListaCelular, ListaErro,
  ListaVazia, RodapeLista, semTraco, Tabela, Td, Th, VAZIO, type FiltroLista, type NomeLista,
} from "./listas";
import { useCelular } from "./produto-ficha/estrutura";
import { ServicoFicha } from "./ServicoFicha";

const NOME: NomeLista = ["serviço", "serviços"];
const garantia = (dias: number) => (dias <= 0 ? "" : dias === 365 ? "1 ano" : `${dias} dias`);

export function ServicosPanel({ storeId, autoOpen, onAutoOpenConsumed }: { storeId: string; autoOpen?: boolean; onAutoOpenConsumed?: () => void }) {
  const celular = useCelular();
  /** `null` = ficha fechada · `{ editing: null }` = novo serviço. */
  const [ficha, setFicha] = useState<{ editing: ServicoDTO | null } | null>(null);
  const [rows, setRows] = useState<ServicoDTO[]>([]);
  const [categorias, setCategorias] = useState<CategoriaCadastroDTO[]>([]);
  const [busca, setBusca] = useState("");
  const [situacao, setSituacao] = useState(FILTRO_TODOS);
  const [categoria, setCategoria] = useState(FILTRO_TODOS);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    listCategorias(storeId).then((cats) => setCategorias(ordenarPorNome(categoriasAtivasDeServico(cats), (c) => c.name))).catch(() => {});
  }, [storeId]);

  useEffect(() => {
    if (!autoOpen) return;
    setFicha({ editing: null });
    onAutoOpenConsumed?.();
  }, [autoOpen, onAutoOpenConsumed]);

  const refresh = useMemo(
    () => async () => {
      setLoading(true);
      setErr(null);
      try {
        setRows(await listServicos(storeId));
      } catch (e) {
        setErr(mensagemErroCadastro(e, "Não foi possível carregar os serviços. Tente novamente."));
      } finally {
        setLoading(false);
      }
    },
    [storeId]
  );
  useEffect(() => { void refresh(); }, [refresh]);

  const visiveis = useMemo(
    () =>
      ordenarPorNome(rows, (s) => s.nome).filter(
        (s) =>
          (situacao === FILTRO_TODOS || s.status === situacao) &&
          (categoria === FILTRO_TODOS || chaveNomeCadastro(s.categoria) === chaveNomeCadastro(categoria)) &&
          correspondeBuscaCadastro([s.nome, s.categoria], busca)
      ),
    [rows, busca, situacao, categoria]
  );

  const filtros: FiltroLista[] = [
    { label: "Categoria", value: categoria, onChange: setCategoria, todos: "Todas", opcoes: unirNomesCadastro(rows.map((s) => s.categoria).filter((c) => c !== "—")) },
    { label: "Situação", value: situacao, onChange: setSituacao, todos: "Todas", opcoes: [{ value: "Ativo", label: "Ativos" }, { value: "Inativo", label: "Inativos" }, { value: "Incompleto", label: "Incompletos" }] },
  ];
  const situacaoDe = (s: ServicoDTO) => (s.status === "Ativo" ? "" : s.status);
  const margemDe = (s: ServicoDTO) => (s.preco > 0 ? `margem ${fmtPorcento(s.margem)}` : "");

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BarraLista
        busca={busca} onBusca={setBusca} placeholder="Nome ou categoria" filtros={filtros} total={visiveis.length} nome={NOME}
        onExport={() => baixarPlanilha("servicos", "Serviços", COLUNAS_SERVICOS, visiveis)}
      />
      {err && <ListaErro onTentar={() => void refresh()} ocupado={loading}>{err}</ListaErro>}
      {loading && !err && rows.length === 0 && <ListaCarregando nome={NOME} />}
      {!loading && !err && visiveis.length === 0 && <ListaVazia nome={NOME} filtrando={rows.length > 0} />}

      {visiveis.length > 0 && (celular ? (
        <div className="min-w-0">
          <p className="text-[13px] leading-[18px] text-muted-foreground">{contagem(visiveis.length, NOME)}</p>
          <ListaCelular>
            {visiveis.map((s) => (
              <ItemCelular
                key={s.id} titulo={s.nome} onAbrir={() => setFicha({ editing: s })}
                apoio={[semTraco(s.categoria), semTraco(s.tempo), situacaoDe(s)].filter(Boolean).join(" · ")}
                direita={<span className="shrink-0 text-right tabular-nums"><span className="font-display block text-base font-semibold leading-[22px]">{s.preco > 0 ? fmtBRL(s.preco) : "Sem preço"}</span><span className="block text-[13px] leading-[18px] text-muted-foreground">{margemDe(s)}</span></span>}
              />
            ))}
          </ListaCelular>
        </div>
      ) : (
        <Tabela rodape={<RodapeLista total={visiveis.length} nome={NOME} />}>
          <thead>
            <tr>
              <Th largura="32%">Serviço</Th><Th largura="14%">Categoria</Th><Th largura="10%">Tempo</Th><Th largura="11%">Garantia</Th>
              <Th largura="11%" direita>Custo</Th><Th largura="13%" direita>Preço</Th><Th largura="9%"><span className="sr-only">Ações</span></Th>
            </tr>
          </thead>
          <tbody>
            {visiveis.map((s) => (
              <LinhaLista key={s.id} onAbrir={() => setFicha({ editing: s })}>
                <Td><DuasLinhas titulo={s.nome} apoio={situacaoDe(s)} /></Td>
                <Td>{semTraco(s.categoria) || VAZIO}</Td>
                <Td>{semTraco(s.tempo) || VAZIO}</Td>
                <Td>{garantia(s.garantia) || VAZIO}</Td>
                <Td direita className="whitespace-nowrap text-muted-foreground">{fmtBRL(s.custo)}</Td>
                <Td direita className="whitespace-nowrap">{s.preco > 0 ? <DuasLinhas titulo={fmtBRL(s.preco)} apoio={margemDe(s)} /> : VAZIO}</Td>
                <Td><div className="flex justify-end"><BotaoAbrir nome={s.nome} onClick={() => setFicha({ editing: s })} /></div></Td>
              </LinhaLista>
            ))}
          </tbody>
        </Tabela>
      ))}

      {ficha && (
        <ServicoFicha
          key={`${storeId}:${ficha.editing?.id ?? "novo"}`} storeId={storeId} editing={ficha.editing} servicos={rows}
          categorias={categorias} onCategorias={setCategorias} onClose={() => setFicha(null)} onSaved={async () => { await refresh(); setFicha(null); }}
        />
      )}
    </div>
  );
}
