import { useEffect, useMemo, useState } from "react";
import { listFornecedores, type FornecedorDTO } from "@/app/actions/cadastros";
import { correspondeBuscaCadastro, digitosCadastro, mensagemErroCadastro, ordenarPorNome } from "@/lib/cadastros/nome-cadastro";
import { FornecedorFicha } from "./FornecedorFicha";
import {
  Avatar, BarraLista, BotaoAbrir, BotaoWhatsapp, contagem, DuasLinhas, FILTRO_TODOS, ItemCelular, LinhaLista, ListaCarregando, ListaCelular, ListaErro,
  ListaVazia, RodapeLista, semTraco, Tabela, Td, Th, VAZIO, type FiltroLista, type NomeLista,
} from "./listas";
import { useCelular } from "./produto-ficha/estrutura";

const NOME: NomeLista = ["fornecedor", "fornecedores"];

export function FornecedoresPanel({ storeId, autoOpen, onAutoOpenConsumed }: { storeId: string; autoOpen?: boolean; onAutoOpenConsumed?: () => void }) {
  const celular = useCelular();
  /** `null` = ficha fechada · `{ editing: null }` = novo fornecedor. */
  const [ficha, setFicha] = useState<{ editing: FornecedorDTO | null } | null>(null);
  const [rows, setRows] = useState<FornecedorDTO[]>([]);
  const [busca, setBusca] = useState("");
  const [situacao, setSituacao] = useState(FILTRO_TODOS);
  const [cnpj, setCnpj] = useState(FILTRO_TODOS);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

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
        setRows(await listFornecedores(storeId));
      } catch (e) {
        setErr(mensagemErroCadastro(e, "Não foi possível carregar os fornecedores. Tente novamente."));
      } finally {
        setLoading(false);
      }
    },
    [storeId]
  );
  useEffect(() => { void refresh(); }, [refresh]);

  const visiveis = useMemo(() => {
    const numeros = digitosCadastro(busca);
    return ordenarPorNome(rows, (f) => f.nome).filter(
      (f) =>
        (situacao === FILTRO_TODOS || f.status === situacao) &&
        (cnpj === FILTRO_TODOS || (f.cnpj !== "—") === (cnpj === "com")) &&
        (correspondeBuscaCadastro([f.nome, f.razaoSocial, f.cnpj, f.contato, f.whatsapp, f.email, f.produtos], busca) ||
          (numeros.length >= 3 && [f.cnpj, f.whatsapp].some((v) => digitosCadastro(v).includes(numeros))))
    );
  }, [rows, busca, situacao, cnpj]);

  const filtros: FiltroLista[] = [
    { label: "CNPJ", value: cnpj, onChange: setCnpj, opcoes: [{ value: "com", label: "Com CNPJ" }, { value: "sem", label: "Sem CNPJ" }] },
    { label: "Situação", value: situacao, onChange: setSituacao, todos: "Todas", opcoes: [{ value: "Ativo", label: "Ativos" }, { value: "Inativo", label: "Inativos" }] },
  ];
  const documento = (f: FornecedorDTO) => [semTraco(f.cnpj) || "Sem CNPJ", f.status === "Ativo" ? "" : "Inativo"].filter(Boolean).join(" · ");

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BarraLista busca={busca} onBusca={setBusca} placeholder="Nome, CNPJ ou o que fornece" filtros={filtros} total={visiveis.length} nome={NOME} />
      {err && <ListaErro onTentar={() => void refresh()} ocupado={loading}>{err}</ListaErro>}
      {loading && !err && rows.length === 0 && <ListaCarregando nome={NOME} />}
      {!loading && !err && visiveis.length === 0 && <ListaVazia nome={NOME} filtrando={rows.length > 0} />}

      {visiveis.length > 0 && (celular ? (
        <div className="min-w-0">
          <p className="text-[13px] leading-[18px] text-muted-foreground">{contagem(visiveis.length, NOME)}</p>
          <ListaCelular>
            {visiveis.map((f) => (
              <ItemCelular
                key={f.id} titulo={f.nome} onAbrir={() => setFicha({ editing: f })} figura={<Avatar nome={f.nome} empresa grande />}
                apoio={[semTraco(f.produtos), f.status === "Ativo" ? "" : "Inativo"].filter(Boolean).join(" · ") || documento(f)}
                direita={<BotaoWhatsapp nome={f.nome} telefone={f.whatsapp} />}
              />
            ))}
          </ListaCelular>
        </div>
      ) : (
        <Tabela rodape={<RodapeLista total={visiveis.length} nome={NOME} />}>
          <thead>
            <tr>
              <Th largura="28%">Fornecedor</Th><Th largura="15%">WhatsApp</Th><Th largura="22%">O que fornece</Th><Th largura="10%">Entrega</Th><Th largura="12%">Pagamento</Th>
              <Th largura="13%"><span className="sr-only">Ações</span></Th>
            </tr>
          </thead>
          <tbody>
            {visiveis.map((f) => (
              <LinhaLista key={f.id} onAbrir={() => setFicha({ editing: f })}>
                <Td><div className="flex min-w-0 items-center gap-3"><Avatar nome={f.nome} empresa /><DuasLinhas titulo={f.nome} apoio={documento(f)} /></div></Td>
                <Td className="whitespace-nowrap tabular-nums">{semTraco(f.whatsapp) || VAZIO}</Td>
                <Td><span className="line-clamp-2 break-words">{semTraco(f.produtos) || VAZIO}</span></Td>
                <Td>{semTraco(f.prazo) || VAZIO}</Td>
                <Td>{semTraco(f.pagamento) || VAZIO}</Td>
                <Td><div className="flex items-center justify-end"><BotaoWhatsapp nome={f.nome} telefone={f.whatsapp} /><BotaoAbrir nome={f.nome} onClick={() => setFicha({ editing: f })} /></div></Td>
              </LinhaLista>
            ))}
          </tbody>
        </Tabela>
      ))}

      {ficha && (
        <FornecedorFicha
          key={`${storeId}:${ficha.editing?.id ?? "novo"}`} storeId={storeId} editing={ficha.editing} fornecedores={rows}
          onAbrirExistente={(f) => setFicha({ editing: f })} onClose={() => setFicha(null)}
          onSaved={async () => { await refresh(); setFicha(null); }}
        />
      )}
    </div>
  );
}
