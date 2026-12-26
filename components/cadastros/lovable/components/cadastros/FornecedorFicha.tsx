import { useEffect, useId, useRef, useState } from "react";
import { Building2, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { buscarEmpresaPorCnpj } from "@/app/actions/cadastro-consultas";
import { upsertFornecedor, type FornecedorDTO } from "@/app/actions/cadastros";
import { mascararCnpj } from "@/lib/cadastros/consulta-publica";
import { chaveNomeCadastro, digitosCadastro, mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { isValidCnpj } from "@/lib/fiscal/fiscal-validators";
import { AvisoExistente, CampoGrande, CartaoFicha, Conferencia, Escolhas, FaixaCaptura, FichaColunas, RodapeFicha, type ItemConferencia } from "./ficha-comum";
import { Avatar, Selo, semTraco } from "./listas";
import { AreaTexto, botao, Campo, Entrada, FichaJanela, Linha, TituloSecao, useCelular, useFocoPreso } from "./produto-ficha/estrutura";

type Valores = {
  cnpj: string; nome: string; razaoSocial: string; endereco: string; contato: string; whatsapp: string; email: string;
  produtos: string; prazo: string; pagamento: string; observacoes: string; ativo: boolean;
};
type CampoEmpresa = "nome" | "razaoSocial" | "endereco" | "email";
const CAMPOS_EMPRESA: readonly CampoEmpresa[] = ["nome", "razaoSocial", "endereco", "email"];

const SO_DIAS = /^(\d{1,3})\s*dias?$/i;
const valoresDe = (f: FornecedorDTO | null): Valores => ({
  cnpj: semTraco(f?.cnpj), nome: f?.nome ?? "", razaoSocial: semTraco(f?.razaoSocial), endereco: semTraco(f?.endereco),
  contato: semTraco(f?.contato), whatsapp: semTraco(f?.whatsapp), email: semTraco(f?.email), produtos: semTraco(f?.produtos),
  prazo: semTraco(f?.prazo).replace(SO_DIAS, "$1"), pagamento: semTraco(f?.pagamento), observacoes: semTraco(f?.observacoes),
  ativo: f ? f.status === "Ativo" : true,
});

/** "5" vira "5 dias"; texto livre ("imediato") fica como foi escrito. */
const prazoParaGravar = (v: string) => (/^\d{1,3}$/.test(v) ? `${Number(v)} ${Number(v) === 1 ? "dia" : "dias"}` : v);

/** CPF de fornecedor autônomo também cabe no campo; só o CNPJ é buscado na Receita. */
const mascararCpf = (v: string) => digitosCadastro(v).replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");

export function FornecedorFicha({ storeId, editing, fornecedores, onAbrirExistente, onClose, onSaved }: {
  storeId: string; editing: FornecedorDTO | null; fornecedores: readonly FornecedorDTO[];
  onAbrirExistente: (f: FornecedorDTO) => void; onClose: () => void; onSaved: () => void | Promise<void>;
}) {
  const celular = useCelular();
  const id = useId();
  const [v, setV] = useState(() => valoresDe(editing));
  const [azuis, setAzuis] = useState<Partial<Record<CampoEmpresa, string>>>({});
  const [antes, setAntes] = useState<Partial<Record<CampoEmpresa, string>>>({});
  const [resultado, setResultado] = useState<{ tom: "achou" | "falhou"; texto: string } | null>(null);
  const [situacaoReceita, setSituacaoReceita] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erroNome, setErroNome] = useState("");
  const janelaRef = useRef<HTMLDivElement | null>(null);
  const nomeRef = useRef<HTMLInputElement | null>(null);
  const cnpjRef = useRef<HTMLInputElement | null>(null);
  const pedidoRef = useRef(0);
  const salvandoRef = useRef(false);
  useFocoPreso(janelaRef);
  useEffect(() => {
    if (!editing && !celular) cnpjRef.current?.focus();
    return () => { pedidoRef.current += 1; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const doc = digitosCadastro(v.cnpj);
  const valido = isValidCnpj(doc);
  const docMudou = doc !== digitosCadastro(editing?.cnpj);
  const mesmoDoc = doc.length >= 11 && docMudou ? fornecedores.find((f) => f.id !== editing?.id && digitosCadastro(f.cnpj) === doc) : undefined;

  const mudar = (campo: keyof Valores, valor: string) => setV((atual) => ({ ...atual, [campo]: valor }));
  /** Azul some quando a pessoa mexe no campo: a partir daí o texto é dela. */
  const mudarEmpresa = (campo: CampoEmpresa, valor: string) => {
    mudar(campo, valor);
    setAzuis(({ [campo]: _, ...resto }) => resto);
  };
  const mudarCnpj = (valor: string) => {
    pedidoRef.current += 1;
    setBuscando(false);
    setResultado(null);
    setSituacaoReceita("");
    mudar("cnpj", mascararCnpj(valor));
  };

  const buscarEmpresa = async () => {
    if (!valido) {
      setResultado({ tom: "falhou", texto: doc ? "Esse CNPJ não é válido. Confira os 14 números." : "Digite o CNPJ para buscar a empresa." });
      cnpjRef.current?.focus();
      return;
    }
    const pedido = ++pedidoRef.current;
    setBuscando(true);
    setResultado(null);
    try {
      const r = await buscarEmpresaPorCnpj(storeId, doc);
      if (pedido !== pedidoRef.current) return;
      if (!r.ok) { setResultado({ tom: "falhou", texto: r.message }); return; }
      const { empresa } = r;
      const achados: Record<CampoEmpresa, string> = {
        nome: empresa.nomeFantasia || empresa.razaoSocial, razaoSocial: empresa.razaoSocial, endereco: empresa.endereco, email: empresa.email,
      };
      // Só campo vazio, ou que a própria busca tinha preenchido, recebe o dado da Receita.
      const novos: Partial<Record<CampoEmpresa, string>> = {};
      const anteriores: Partial<Record<CampoEmpresa, string>> = {};
      for (const campo of CAMPOS_EMPRESA) {
        const livre = !v[campo].trim() || azuis[campo] === v[campo];
        if (!achados[campo] || !livre) continue;
        novos[campo] = achados[campo];
        anteriores[campo] = campo in azuis ? antes[campo] ?? "" : v[campo];
      }
      const quantos = Object.keys(novos).length;
      setV((atual) => ({ ...atual, ...novos }));
      setAzuis(novos);
      setAntes(anteriores);
      setErroNome("");
      setSituacaoReceita(empresa.situacao);
      setResultado({ tom: "achou", texto: quantos === 0 ? "Achei a empresa. O que você já escreveu foi mantido." : `Achei a empresa e preenchi ${quantos} ${quantos === 1 ? "campo" : "campos"}.` });
    } catch {
      if (pedido === pedidoRef.current) setResultado({ tom: "falhou", texto: "A busca de empresa não respondeu. Preencha os dados à mão ou tente de novo." });
    } finally {
      if (pedido === pedidoRef.current) setBuscando(false);
    }
  };
  const desfazer = () => {
    setV((atual) => {
      const volta = { ...atual };
      for (const campo of CAMPOS_EMPRESA) if (campo in azuis && atual[campo] === azuis[campo]) volta[campo] = antes[campo] ?? "";
      return volta;
    });
    setAzuis({});
    setResultado(null);
    setSituacaoReceita("");
  };

  const salvar = async () => {
    if (salvandoRef.current) return;
    const nome = v.nome.trim();
    if (!nome) {
      setErroNome("Informe o nome fantasia do fornecedor.");
      toast.error("Informe o nome fantasia do fornecedor.");
      nomeRef.current?.focus();
      return;
    }
    // Mesmo critério do servidor: mesmo CNPJ, ou mesmo nome sem CNPJs divergentes.
    const mudou = !editing || chaveNomeCadastro(editing.nome) !== chaveNomeCadastro(nome) || docMudou;
    const conflito = mudou
      ? fornecedores.find((f) => {
          if (f.id === editing?.id) return false;
          const outro = digitosCadastro(f.cnpj);
          if (doc.length >= 11 && outro === doc) return true;
          const divergem = doc.length >= 11 && outro.length >= 11 && outro !== doc;
          return !divergem && chaveNomeCadastro(f.nome) === chaveNomeCadastro(nome);
        })
      : undefined;
    if (conflito) {
      toast.error(`Já existe o fornecedor “${conflito.nome}” nesta loja. Abra o cadastro existente para editar.`);
      nomeRef.current?.focus();
      return;
    }
    salvandoRef.current = true;
    setSalvando(true);
    try {
      await upsertFornecedor(storeId, {
        id: editing?.id, nome, razaoSocial: v.razaoSocial.trim(), cnpj: v.cnpj.trim(), contato: v.contato.trim(), whatsapp: v.whatsapp.trim(),
        email: v.email.trim(), endereco: v.endereco.trim(), produtos: v.produtos.trim(), prazo: prazoParaGravar(v.prazo.trim()),
        pagamento: v.pagamento.trim(), observacoes: v.observacoes.trim(), active: v.ativo,
      });
      toast.success(editing ? "Fornecedor atualizado." : "Fornecedor cadastrado.");
      await onSaved();
    } catch (e) {
      toast.error(mensagemErroCadastro(e, "Não foi possível salvar o fornecedor. Confira se ele já está cadastrado e tente de novo."));
    } finally {
      salvandoRef.current = false;
      setSalvando(false);
    }
  };

  const prazoEmDias = /^\d*$/.test(v.prazo.trim());
  const itens: ItemConferencia[] = [
    mesmoDoc ? { texto: "CNPJ já cadastrado", pronto: false }
      : !doc ? { texto: "CNPJ não informado", pronto: false }
      : !valido && doc.length !== 11 ? { texto: "CNPJ incompleto ou errado", pronto: false }
      : { texto: docMudou ? "CNPJ ainda não cadastrado" : "CNPJ informado", pronto: true },
    { texto: "O que fornece", pronto: v.produtos.trim() !== "" },
    { texto: "WhatsApp do contato", pronto: digitosCadastro(v.whatsapp).length >= 10 },
    { texto: "Forma de pagamento", pronto: v.pagamento.trim() !== "" },
  ];

  const captura = (
    <FaixaCaptura rotulo="Buscar pelo CNPJ" celular={celular}>
      <div className={cn("flex min-w-0 gap-2", celular && "flex-col gap-3")}>
        <CampoGrande
          ref={cnpjRef} celular={celular} rotulo="CNPJ" icone={<Building2 strokeWidth={1.8} />} value={v.cnpj} disabled={salvando}
          inputMode="numeric" enterKeyHint="search" placeholder={celular ? "00.000.000/0000-00" : "Digite o CNPJ"} selo={valido && !mesmoDoc ? "CNPJ válido" : undefined}
          onChange={(e) => mudarCnpj(e.target.value)}
          onBlur={() => { if (doc.length === 11) mudar("cnpj", mascararCpf(doc)); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void buscarEmpresa(); } }}
        />
        <button type="button" onClick={() => void buscarEmpresa()} disabled={buscando || salvando} className={cn(celular ? botao.escuro : botao.primario, "shrink-0 rounded-xl", celular ? "h-[50px] text-base" : "h-[60px] px-[22px]")}>
          {buscando ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden /> : <Search className="h-5 w-5" aria-hidden />}
          {buscando ? "Buscando…" : "Buscar empresa"}
        </button>
      </div>
      {mesmoDoc ? (
        <AvisoExistente
          celular={celular} titulo={`Este CNPJ já é de ${mesmoDoc.nome}`} detalhe={semTraco(mesmoDoc.produtos) || "Fornecedor já cadastrado nesta loja"} abrir="Abrir cadastro" onAbrir={() => onAbrirExistente(mesmoDoc)}
          figura={<Avatar nome={mesmoDoc.nome} empresa />}
        />
      ) : (
        <div role="status" className={cn("flex min-h-11 min-w-0 items-center gap-2 pt-2 text-sm", !celular && "pl-[18px] pr-2.5")}>
          {!resultado && <p className="min-w-0 text-muted-foreground">O CNPJ traz nome, razão social, endereço e e-mail. Sem CNPJ? Preencha direto abaixo.</p>}
          {resultado?.tom === "falhou" && <p className="min-w-0 font-medium text-foreground">{resultado.texto}</p>}
          {resultado?.tom === "achou" && (
            <>
              <p className="min-w-0 flex-1"><strong className="font-semibold text-foreground">{resultado.texto}</strong>{Object.keys(azuis).length > 0 && <span className="text-muted-foreground"> Confira os azuis antes de salvar.</span>}</p>
              {Object.keys(azuis).length > 0 && <button type="button" onClick={desfazer} className={cn(botao.leve, "h-11 shrink-0 px-3")}>Desfazer</button>}
            </>
          )}
        </div>
      )}
    </FaixaCaptura>
  );

  const lateral = (
    <>
      <CartaoFicha>
        <div className="flex min-w-0 items-center gap-3.5">
          <Avatar nome={v.nome} empresa ficha />
          <div className="min-w-0">
            <p className={cn("font-display break-words text-lg font-semibold leading-6", !v.nome.trim() && "text-muted-foreground")}>{v.nome.trim() || "Nome do fornecedor"}</p>
            {v.produtos.trim() && <p className="mt-0.5 break-words text-sm text-muted-foreground">{v.produtos}</p>}
          </div>
        </div>
        {situacaoReceita && (
          <p className="mt-4 flex min-w-0 items-center justify-between gap-3 text-sm">Situação na Receita<Selo tom={situacaoReceita === "Ativa" ? "verde" : "ambar"}>{situacaoReceita}</Selo></p>
        )}
        {editing && semTraco(editing.alteradoEm) && <p className="mt-4 text-[13px] text-muted-foreground">Última alteração em {editing.alteradoEm}</p>}
      </CartaoFicha>
      <Conferencia itens={itens} />
    </>
  );

  const texto = (campo: "contato" | "whatsapp" | "produtos" | "pagamento", rotulo: string, extra: { placeholder?: string; inputMode?: "tel" } = {}) => (
    <Campo rotulo={rotulo} htmlFor={`${id}-${campo}`}>
      <Entrada id={`${id}-${campo}`} value={v[campo]} disabled={salvando} onChange={(e) => mudar(campo, e.target.value)} {...extra} />
    </Campo>
  );
  const daEmpresa = (campo: Exclude<CampoEmpresa, "nome">, rotulo: string) => (
    <Campo rotulo={rotulo} htmlFor={`${id}-${campo}`}>
      <Entrada id={`${id}-${campo}`} value={v[campo]} azul={campo in azuis} disabled={salvando} type={campo === "email" ? "email" : "text"} onChange={(e) => mudarEmpresa(campo, e.target.value)} />
    </Campo>
  );

  return (
    <FichaJanela
      titulo={editing ? "Editar fornecedor" : "Novo fornecedor"} janelaRef={janelaRef} onClose={() => { if (!salvando) onClose(); }}
      rodape={<RodapeFicha celular={celular} aviso={celular ? null : editing ? "As mudanças só valem depois de salvar." : "Nada foi salvo ainda."} salvar="Salvar fornecedor" salvando={salvando} onCancelar={onClose} onSalvar={() => void salvar()} />}
    >
      <div className="mb-[26px] min-w-0 max-sm:mb-5">{captura}</div>
      <FichaColunas lateral={lateral}>
        <div className="grid min-w-0 gap-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <Campo rotulo="Nome fantasia" htmlFor={`${id}-nome`}>
            <Entrada
              id={`${id}-nome`} ref={nomeRef} aria-required value={v.nome} azul={"nome" in azuis} erro={erroNome !== ""} disabled={salvando} aria-describedby={erroNome ? `${id}-erro` : undefined}
              onChange={(e) => { setErroNome(""); mudarEmpresa("nome", e.target.value); }}
            />
            {erroNome && <p id={`${id}-erro`} className="mt-1.5 text-[13px] text-destructive">{erroNome}</p>}
          </Campo>
          {daEmpresa("razaoSocial", "Razão social")}
        </div>
        {daEmpresa("endereco", "Endereço")}
        <TituloSecao className="mt-2.5">Quem atende você</TituloSecao>
        <div className="grid min-w-0 grid-cols-2 gap-3.5 sm:grid-cols-3">
          {texto("contato", "Contato", { placeholder: celular ? "Vendedor" : "Nome do vendedor" })}
          {texto("whatsapp", "WhatsApp", { placeholder: "(00) 00000-0000", inputMode: "tel" })}
          <div className="col-span-2 min-w-0 sm:col-span-1">{daEmpresa("email", "E-mail")}</div>
        </div>
        <TituloSecao className="mt-2.5">Compra</TituloSecao>
        <div className="grid min-w-0 grid-cols-2 gap-3.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <div className="col-span-2 min-w-0 sm:col-span-1">{texto("produtos", "O que fornece", { placeholder: "Carregadores, cabos, fones" })}</div>
          <Campo rotulo="Entrega em" htmlFor={`${id}-prazo`}>
            <div className="relative min-w-0">
              <Entrada id={`${id}-prazo`} value={v.prazo} disabled={salvando} placeholder="5" onChange={(e) => mudar("prazo", e.target.value)} className={prazoEmDias ? "pr-14" : ""} />
              {prazoEmDias && <span aria-hidden className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">dias</span>}
            </div>
          </Campo>
          {texto("pagamento", "Pagamento", { placeholder: "30/60" })}
        </div>
        <div className="min-w-0">
          <Linha titulo="Situação" resumo={v.ativo ? "Ativo" : "Inativo"}>
            <Escolhas rotulo="Situação do fornecedor" valor={v.ativo ? "Ativo" : "Inativo"} onMudar={(x) => setV((a) => ({ ...a, ativo: x === "Ativo" }))} desabilitado={salvando} opcoes={[{ value: "Ativo", label: "Ativo" }, { value: "Inativo", label: "Inativo" }]} />
          </Linha>
          <Linha titulo="Observações" resumo={v.observacoes.trim() || "Nenhuma"}>
            <AreaTexto aria-label="Observações" rows={3} value={v.observacoes} disabled={salvando} onChange={(e) => mudar("observacoes", e.target.value)} />
          </Linha>
        </div>
      </FichaColunas>
    </FichaJanela>
  );
}
