import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { UsersRound } from "lucide-react";
import { toast } from "sonner";
import { listClientesPaginado, type ClienteDTO } from "@/app/actions/cadastros";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { cn } from "@/lib/utils";
import { ClienteEditorDialog } from "./ClienteEditor";
import { ClienteFicha } from "./ClienteFicha";
import { ClientesRepetidos } from "./ClientesRepetidos";
import {
  Avatar, BarraLista, BarraSelecao, BotaoAbrir, botaoSelecao, BotaoWhatsapp, contagem, contarFiltrosAtivos, DuasLinhas, FILTRO_TODOS, fmtBRL,
  ItemCelular, LinhaLista, ListaCarregando, ListaCelular, ListaErro, ListaVazia, Marcador, RodapeLista, Selo, semTraco, Tabela, Td, Th, useBuscaComEspera, VAZIO,
  type FiltroLista, type NomeLista, type OpcaoOrdem, type Ordem,
} from "./listas";
import { botao, useCelular } from "./produto-ficha/estrutura";
import { useToggle } from "./ui-kit";

const PAGINA = 100;
const NOME: NomeLista = ["cliente", "clientes"];
const MAIOR_GASTO: Ordem = { field: "totalGasto", direction: "desc" };
const ORDENS: readonly OpcaoOrdem[] = [
  { label: "Maior gasto primeiro", ordem: MAIOR_GASTO },
  { label: "Compra mais recente", ordem: { field: "ultimaCompra", direction: "desc" } },
  { label: "Nome de A a Z", ordem: { field: "nome", direction: "asc" } },
];

export function ClientesPanel({ storeId, autoOpen, onAutoOpenConsumed }: { storeId: string; autoOpen?: boolean; onAutoOpenConsumed?: () => void }) {
  const ficha = useToggle();
  const repetidos = useToggle();
  const celular = useCelular();
  // `?cliente=<id>` abre a ficha: o "voltar" do navegador e do celular volta para a lista.
  const endereco = useSearchParams();
  const aberto = endereco?.get("cliente") || null;
  const [versao, setVersao] = useState(0);
  const [editing, setEditing] = useState<ClienteDTO | null>(null);
  const [rows, setRows] = useState<ClienteDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [etiquetas, setEtiquetas] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [tipo, setTipo] = useState(FILTRO_TODOS);
  const [etiqueta, setEtiqueta] = useState(FILTRO_TODOS);
  const [situacao, setSituacao] = useState(FILTRO_TODOS);
  const [ordemEscolhida, setOrdemEscolhida] = useState<Ordem | undefined>(undefined);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [inativando, setInativando] = useState(false);

  // Mudar o recorte volta para a primeira página e desfaz a seleção.
  const novoRecorte = () => { setPage(1); setMarcados(new Set()); };
  const { texto, setTexto, busca } = useBuscaComEspera(novoRecorte, endereco?.get("q") ?? "");
  // Numa busca sem ordem escolhida quem manda é o mais parecido com o que foi digitado.
  const ordem = ordemEscolhida ?? (busca ? undefined : MAIOR_GASTO);

  useEffect(() => {
    if (!autoOpen) return;
    setEditing(null);
    ficha.openIt();
    onAutoOpenConsumed?.();
  }, [autoOpen, onAutoOpenConsumed, ficha]);

  // Só a resposta do último pedido vale: quem digita rápido não vê resultado antigo.
  const pedidoRef = useRef(0);
  const refresh = useMemo(
    () => async () => {
      const pedido = ++pedidoRef.current;
      setLoading(true);
      setErr(null);
      try {
        const r = await listClientesPaginado(storeId, {
          q: busca || undefined,
          page,
          pageSize: PAGINA,
          filters: { tipo, status: situacao, etiqueta },
          orderBy: ordem,
        });
        if (pedido !== pedidoRef.current) return;
        setEtiquetas(r.etiquetas);
        if (r.erro) {
          setRows([]);
          setTotal(0);
          setErr(r.erro);
          return;
        }
        // A página pedida deixou de existir (ex.: inativou os últimos da lista filtrada).
        if (r.clientes.length === 0 && page > 1) {
          setPage(1);
          return;
        }
        setRows(r.clientes);
        setTotal(r.total);
      } catch (e) {
        if (pedido !== pedidoRef.current) return;
        setRows([]);
        setTotal(0);
        setErr(mensagemErroCadastro(e, "Não foi possível carregar os clientes. Tente novamente."));
      } finally {
        if (pedido === pedidoRef.current) setLoading(false);
      }
    },
    [storeId, busca, page, tipo, situacao, etiqueta, ordem?.field, ordem?.direction] // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => { void refresh(); }, [refresh]);

  const filtro = (mudar: (v: string) => void) => (v: string) => { mudar(v); novoRecorte(); };
  const filtros: FiltroLista[] = [
    { label: "Tipo", value: tipo, onChange: filtro(setTipo), opcoes: [{ value: "PF", label: "Pessoas" }, { value: "PJ", label: "Empresas" }] },
    { label: "Etiqueta", value: etiqueta, onChange: filtro(setEtiqueta), todos: "Todas", opcoes: etiquetas },
    { label: "Situação", value: situacao, onChange: filtro(setSituacao), todos: "Todas", opcoes: [{ value: "Ativo", label: "Ativos" }, { value: "Inativo", label: "Inativos" }] },
  ];
  const ordenar = (o?: Ordem) => { setOrdemEscolhida(o); novoRecorte(); };

  const editar = (c: ClienteDTO) => { setEditing(c); ficha.openIt(); };
  const fechar = () => { setEditing(null); ficha.close(); };

  /** Quem rola é o AppShell: guarda onde a lista estava e volta para lá ao fechar a ficha. */
  const raiz = useRef<HTMLDivElement | null>(null);
  const rolagem = useRef(0);
  const veioDaLista = useRef(false);
  const quemRola = () => { let el = raiz.current?.parentElement ?? null; while (el && el.scrollHeight <= el.clientHeight) el = el.parentElement; return el; };
  const irParaCliente = (id: string | null) => {
    const url = new URL(window.location.href);
    url.searchParams.set("aba", "clientes");
    if (id) url.searchParams.set("cliente", id); else url.searchParams.delete("cliente");
    window.history[id ? "pushState" : "replaceState"](null, "", url.toString());
  };
  const abrir = (c: Pick<ClienteDTO, "id">) => { rolagem.current = quemRola()?.scrollTop ?? 0; veioDaLista.current = true; irParaCliente(c.id); };
  const voltar = () => { if (veioDaLista.current) window.history.back(); else irParaCliente(null); };
  useLayoutEffect(() => {
    if (aberto) { quemRola()?.scrollTo?.({ top: 0 }); return; }
    if (!veioDaLista.current) return;
    veioDaLista.current = false;
    quemRola()?.scrollTo?.({ top: rolagem.current });
  }, [aberto]);

  const inativarMarcados = async () => {
    const quantos = marcados.size;
    if (quantos === 0 || !window.confirm(`Inativar ${contagem(quantos, NOME)}? O histórico continua guardado e dá para reativar depois.`)) return;
    setInativando(true);
    try {
      const res = await fetch("/api/clientes/bulk-action", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-assistec-loja-id": storeId },
        body: JSON.stringify({ ids: Array.from(marcados), action: "inactivate" }),
      });
      const data = (await res.json()) as { error?: string; inactivated?: number };
      if (!res.ok) throw new Error(data.error || "Não foi possível inativar os clientes.");
      toast.success(`${contagem(data.inactivated ?? quantos, NOME)} inativado${(data.inactivated ?? quantos) === 1 ? "" : "s"}.`);
      setMarcados(new Set());
      await refresh();
    } catch (e) {
      toast.error(mensagemErroCadastro(e, "Não foi possível inativar os clientes. Tente de novo."));
    } finally {
      setInativando(false);
    }
  };

  const irPara = (p: number) => { setPage(p); setMarcados(new Set()); };
  const rodape = <RodapeLista page={page} pageSize={PAGINA} total={total} nome={NOME} onPage={irPara} />;
  const inativo = (c: ClienteDTO) => c.status !== "Ativo";

  return (
    <div ref={raiz} className="min-w-0">
      {aberto && <ClienteFicha key={aberto} storeId={storeId} clienteId={aberto} versao={versao} onVoltar={voltar} onEditar={editar} onMudou={() => { setVersao((v) => v + 1); void refresh(); }} />}
      <div className={aberto ? "hidden" : "flex min-w-0 flex-col gap-4"}>
      <BarraLista
        busca={texto} onBusca={setTexto} placeholder={celular ? "Nome, telefone ou CPF" : "Nome, telefone, CPF, CNPJ ou cidade"}
        filtros={filtros} ordens={ORDENS} ordem={ordem} onOrdem={ordenar} total={total} nome={NOME}
        acao={<button type="button" onClick={repetidos.openIt} aria-label="Juntar cadastros repetidos" title="Juntar cadastros repetidos" className={cn(botao.contorno, celular ? "h-[46px] w-[46px] shrink-0" : "h-[46px] shrink-0 px-4")}><UsersRound className="h-[18px] w-[18px]" aria-hidden />{!celular && "Juntar repetidos"}</button>}
      />
      {err && <ListaErro onTentar={() => void refresh()} ocupado={loading}>{err}</ListaErro>}
      {loading && !err && rows.length === 0 && <ListaCarregando nome={NOME} />}
      {!loading && !err && rows.length === 0 && <ListaVazia nome={NOME} filtrando={busca !== "" || contarFiltrosAtivos(filtros) > 0} />}

      {!err && rows.length > 0 && (celular ? (
        <div className={loading ? "min-w-0 opacity-60" : "min-w-0"}>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            {contagem(total, NOME)}{ORDENS.filter((o) => o.ordem?.field === ordem?.field && o.ordem?.direction === ordem?.direction).map((o) => `, ${o.label[0].toLowerCase()}${o.label.slice(1)}`)}
          </p>
          <ListaCelular rodape={total > PAGINA ? rodape : null}>
            {rows.map((c) => (
              <ItemCelular
                key={c.id} titulo={c.nome} onAbrir={() => abrir(c)}
                figura={<Avatar nome={c.nome} empresa={c.tipo === "PJ"} grande />}
                apoio={[semTraco(c.cidade), inativo(c) ? "Inativo" : fmtBRL(c.totalGasto)].filter(Boolean).join(" · ")}
                direita={<>{c.tags[0] && <span className="max-w-[88px] shrink-0 truncate"><Selo>{c.tags[0]}</Selo></span>}<BotaoWhatsapp nome={c.nome} telefone={c.telefone} /></>}
              />
            ))}
          </ListaCelular>
        </div>
      ) : (
        <Tabela apagada={loading} rodape={rodape}>
          <thead>
            <tr>
              <Th largura="3%">
                <Marcador rotulo="Marcar todos desta página" marcado={rows.every((c) => marcados.has(c.id))} onMudar={(v) => setMarcados(v ? new Set(rows.map((c) => c.id)) : new Set())} />
              </Th>
              <Th largura="26%" campo="nome" ordem={ordem} onOrdem={ordenar}>Cliente</Th>
              <Th largura="14%">Telefone</Th>
              <Th largura="12%" campo="cidade" ordem={ordem} onOrdem={ordenar}>Cidade</Th>
              <Th largura="10%">Etiqueta</Th>
              <Th largura="12%" campo="ultimaCompra" primeira="desc" ordem={ordem} onOrdem={ordenar}>Última compra</Th>
              <Th largura="12%" direita campo="totalGasto" primeira="desc" ordem={ordem} onOrdem={ordenar}>Total gasto</Th>
              <Th largura="11%"><span className="sr-only">Ações</span></Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <LinhaLista key={c.id} onAbrir={() => abrir(c)} marcada={marcados.has(c.id)}>
                <Td>
                  <Marcador
                    rotulo={`Marcar ${c.nome}`} marcado={marcados.has(c.id)}
                    onMudar={(v) => setMarcados((atual) => { const n = new Set(atual); if (v) n.add(c.id); else n.delete(c.id); return n; })}
                  />
                </Td>
                <Td>
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar nome={c.nome} empresa={c.tipo === "PJ"} />
                    <DuasLinhas titulo={c.nome} apoio={inativo(c) ? "Inativo" : c.tipo === "PJ" ? semTraco(c.documento) : ""} />
                  </div>
                </Td>
                <Td className="whitespace-nowrap tabular-nums">{semTraco(c.telefone) || VAZIO}</Td>
                <Td>{semTraco(c.cidade) || VAZIO}</Td>
                <Td><div className="flex min-w-0 flex-wrap gap-1">{c.tags.map((t) => <Selo key={t}>{t}</Selo>)}</div></Td>
                <Td className="whitespace-nowrap tabular-nums">{semTraco(c.ultimaCompra) || VAZIO}</Td>
                <Td direita className="whitespace-nowrap font-semibold">{fmtBRL(c.totalGasto)}</Td>
                <Td><div className="flex items-center justify-end"><BotaoWhatsapp nome={c.nome} telefone={c.telefone} /><BotaoAbrir nome={c.nome} onClick={() => abrir(c)} /></div></Td>
              </LinhaLista>
            ))}
          </tbody>
        </Tabela>
      ))}

      <BarraSelecao quantos={marcados.size} onLimpar={() => setMarcados(new Set())}>
        <button type="button" disabled={inativando} onClick={() => void inativarMarcados()} className={botaoSelecao}>{inativando ? "Inativando…" : "Inativar"}</button>
      </BarraSelecao>
      </div>

      {repetidos.open && <ClientesRepetidos storeId={storeId} onClose={repetidos.close} onJuntou={() => void refresh()} />}
      <ClienteEditorDialog
        open={ficha.open}
        storeId={storeId}
        editing={editing}
        etiquetas={etiquetas}
        onOpenCliente={(c) => { fechar(); abrir(c); }}
        onClose={fechar}
        onSaved={async () => { await refresh(); setVersao((v) => v + 1); fechar(); toast.success("Cliente salvo"); }}
      />
    </div>
  );
}
