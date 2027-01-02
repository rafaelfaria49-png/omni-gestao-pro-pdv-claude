/** Ficha de um cliente: quanto deve, o que já comprou, os aparelhos e os dados, numa tela só. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, CreditCard, Loader2, MessageCircle, Pencil, Plus, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { lerFichaCliente, type ClienteDTO, type FichaClienteResultado } from "@/app/actions/cadastros";
import { useEnterprisePermissions } from "@/lib/auth/use-enterprise-permissions";
import { useStoreBusiness } from "@/lib/use-store-business";
import { dataCurta, filtrarHistorico, type FichaHistorico, type FiltroHistorico } from "@/lib/cadastros/cliente-ficha-modelo";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { formatCpfCnpjFromDigits } from "@/lib/import-normalize";
import { formatPhoneBrDisplay } from "@/lib/phone-br";
import { cn } from "@/lib/utils";
import { CartaoFicha } from "./ficha-comum";
import { abrirWhatsapp, Avatar, corTexto, fmtBRL, ListaCarregando, ListaErro, Selo, semTraco } from "./listas";
import { botao, TituloSecao, useCelular } from "./produto-ficha/estrutura";

type Ficha = Extract<FichaClienteResultado, { ok: true }>;
const NOME = ["cliente", "a ficha do cliente"] as const;
const PASSO = 30;
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const hrefOS = (id: string) => `/dashboard/operacoes-v3?os=${encodeURIComponent(id)}`;

/** Situação da linha: dinheiro a receber chama mais atenção que o andamento. */
function situacao(h: FichaHistorico): { texto: string; tom: "ambar" | "verde" | "neutro" } {
  if (h.anulada) return { texto: h.situacao, tom: "neutro" };
  if (h.falta > 0) return { texto: `Falta receber ${fmtBRL(h.falta)}`, tom: "ambar" };
  return { texto: h.situacao, tom: h.tipo === "compra" || h.situacao.startsWith("Entregue") ? "verde" : "neutro" };
}

export function ClienteFicha({ storeId, clienteId, versao, onVoltar, onEditar, onMudou }: {
  storeId: string; clienteId: string;
  /** Muda quando o cadastro é salvo: a ficha relê. */
  versao: number;
  onVoltar: () => void; onEditar: (cliente: ClienteDTO) => void; onMudou: () => void;
}) {
  const celular = useCelular();
  const permissoes = useEnterprisePermissions();
  const loja = useStoreBusiness();
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [lendo, setLendo] = useState(true);
  const [filtro, setFiltro] = useState<FiltroHistorico>("tudo");
  const [mostrar, setMostrar] = useState(PASSO);
  const [mudando, setMudando] = useState(false);
  const pedido = useRef(0);

  const ler = useCallback(async () => {
    const meu = ++pedido.current;
    setLendo(true);
    setErro(null);
    try {
      const r = await lerFichaCliente(storeId, clienteId);
      if (meu !== pedido.current) return;
      if (r.ok) setFicha(r);
      else { setFicha(null); setErro(r.message); }
    } catch (e) {
      if (meu !== pedido.current) return;
      setFicha(null);
      setErro(mensagemErroCadastro(e, "Não foi possível abrir o cliente. Tente novamente."));
    } finally {
      if (meu === pedido.current) setLendo(false);
    }
  }, [storeId, clienteId]);
  useEffect(() => { void ler(); }, [ler, versao]);

  const voltar = (
    <button type="button" onClick={onVoltar} className={cn(botao.leve, "-ml-3 h-11 gap-2 self-start px-3 font-medium text-muted-foreground")}>
      <ArrowLeft className="h-[18px] w-[18px]" aria-hidden />Clientes
    </button>
  );
  if (!ficha) {
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {voltar}
        {erro ? <ListaErro onTentar={() => void ler()} ocupado={lendo}>{erro}</ListaErro> : <ListaCarregando nome={NOME} />}
      </div>
    );
  }

  const { cliente, extras, clienteDesde } = ficha;
  const { dinheiro: d, titulos, historico, aparelhos, historicoCortado } = ficha.ficha;
  const empresa = cliente.tipo === "PJ";
  const ativo = cliente.status === "Ativo";
  const telefone = semTraco(cliente.telefone) && (formatPhoneBrDisplay(cliente.telefone) || cliente.telefone);
  const whatsapp = extras.whatsapp || telefone;
  const veOS = permissoes?.hubs.operacoes === true && loja.resource("service.technical").operational;
  const veVendas = permissoes?.hubs.vendas === true;
  const veFinanceiro = permissoes?.hubs.financeiro === true;
  const id = encodeURIComponent(cliente.id);

  const mudarSituacao = async () => {
    if (ativo && !window.confirm(`Inativar ${cliente.nome}? O histórico continua guardado e dá para reativar em Editar dados.`)) return;
    if (!ativo) { onEditar(cliente); return; }
    setMudando(true);
    try {
      const res = await fetch("/api/clientes/bulk-action", {
        method: "POST", headers: { "Content-Type": "application/json", "x-assistec-loja-id": storeId },
        body: JSON.stringify({ ids: [cliente.id], action: "inactivate" }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Não foi possível inativar o cliente.");
      toast.success("Cliente inativado.");
      onMudou();
    } catch (e) {
      toast.error(mensagemErroCadastro(e, "Não foi possível inativar o cliente. Tente de novo."));
    } finally {
      setMudando(false);
    }
  };

  const linhas = filtrarHistorico(historico, filtro);
  const abas: { id: FiltroHistorico; label: string }[] = [{ id: "tudo", label: "Tudo" }, { id: "os", label: "O.S." }, { id: "compra", label: "Compras" }, { id: "falta", label: "Falta pagar" }];
  const venceTexto = d.deve <= 0 ? (d.naEntrega > 0 ? `${fmtBRL(d.naEntrega)} na entrega da O.S.` : "Nada em aberto") : d.proximoVencimento ? `${d.vencido ? "Venceu" : "Vence"} em ${dataCurta(d.proximoVencimento)}` : "Sem data marcada";
  const cartoes: { rotulo: string; valor: string; apoio: string; alerta?: boolean }[] = [
    { rotulo: "Deve agora", valor: fmtBRL(d.deve), apoio: venceTexto, alerta: d.deve > 0 },
    { rotulo: "Já gastou na loja", valor: fmtBRL(cliente.totalGasto), apoio: `${d.ordens} O.S. e ${plural(d.compras, "compra", "compras")}` },
    { rotulo: "Crédito na loja", valor: fmtBRL(d.credito), apoio: "De trocas e devoluções" },
    ...(d.clube ? [{ rotulo: d.clube.nome, valor: d.clube.participa ? fmtBRL(d.clube.disponivel) : "Não participa", apoio: d.clube.aLiberar > 0 ? `Mais ${fmtBRL(d.clube.aLiberar)} a liberar` : d.clube.participa ? "De cashback guardado" : "" }] : []),
  ];
  const titulosReceber = titulos.length > 0 && veFinanceiro ? `/dashboard/financeiro-v2?receber=${id}&titulo=${encodeURIComponent(titulos[0].chave)}` : null;
  const acao = celular ? "h-[62px] flex-1 flex-col gap-1.5 rounded-xl px-1 text-[13px]" : "h-11 px-4";
  const receber = (classe: string) => titulosReceber && <Link href={titulosReceber} className={cn(botao.escuro, classe)}><CreditCard className="h-[18px] w-[18px]" aria-hidden />Receber</Link>;

  return (
    <div aria-busy={lendo} className="flex min-w-0 flex-col gap-4">
      {voltar}
      <section aria-label="Resumo do cliente" className="min-w-0 rounded-2xl border border-border bg-card text-card-foreground max-sm:contents">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-4 sm:px-[22px] sm:py-5">
          <Avatar nome={cliente.nome} empresa={empresa} ficha />
          <div className="min-w-0 flex-1 basis-52">
            <h1 className="font-display break-words text-[26px]! font-semibold leading-8! tracking-tight text-foreground max-sm:text-[22px]! max-sm:leading-7!">{cliente.nome}</h1>
            <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
              <span>{[telefone, semTraco(cliente.cidade), clienteDesde && `cliente desde ${clienteDesde}`].filter(Boolean).join(", ")}</span>
              {!ativo && <Selo tom="rubro">Inativo</Selo>}
              {cliente.tags.map((t) => <Selo key={t} tom={t.toLowerCase() === "inadimplente" ? "rubro" : "neutro"}>{t}</Selo>)}
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap gap-2 max-sm:w-full">
            {whatsapp && <button type="button" onClick={() => abrirWhatsapp(whatsapp)} className={cn(botao.contorno, acao, corTexto("verde"))}><MessageCircle className="h-[18px] w-[18px]" aria-hidden />WhatsApp</button>}
            <button type="button" onClick={() => onEditar(cliente)} className={cn(botao.contorno, acao)}><Pencil className="h-[18px] w-[18px]" aria-hidden />{celular ? "Editar" : "Editar dados"}</button>
            {veVendas && <Link href={`/dashboard/vendas?cliente=${id}`} className={cn(botao.contorno, acao)}><ShoppingCart className="h-[18px] w-[18px]" aria-hidden />Vender</Link>}
            {veOS && <Link href={`/dashboard/operacoes-v3?novaOs=1&cliente=${id}`} className={cn(celular ? botao.contorno : botao.primario, acao)}><Plus className="h-[18px] w-[18px]" aria-hidden />Nova O.S.</Link>}
          </div>
        </div>
        <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-4 border-border max-sm:rounded-2xl max-sm:border max-sm:bg-card max-sm:p-4 sm:grid-cols-[repeat(auto-fit,minmax(170px,1fr))] sm:border-t sm:px-[22px] sm:py-4">
          {cartoes.map((c) => (
            <div key={c.rotulo} className="min-w-0">
              <dt className="truncate text-[13px] leading-[18px] text-muted-foreground">{c.rotulo}</dt>
              <dd className={cn("font-display mt-0.5 text-2xl font-semibold leading-8 tabular-nums max-sm:text-xl", c.alerta ? corTexto("rubro") : "text-foreground")}>{c.valor}</dd>
              {c.apoio && <dd className="text-[13px] leading-[18px] text-muted-foreground">{c.apoio}</dd>}
            </div>
          ))}
        </dl>
      </section>

      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_350px]">
        <section aria-label="Histórico" className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card text-card-foreground max-lg:order-2">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-5 py-3.5 max-sm:px-4">
            <TituloSecao>Histórico</TituloSecao>
            <div role="group" aria-label="Mostrar no histórico" className="flex min-w-0 max-w-full overflow-x-auto rounded-xl bg-foreground/[0.06] p-0.5 max-sm:w-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {abas.map((a) => (
                <button key={a.id} type="button" aria-pressed={filtro === a.id} onClick={() => { setFiltro(a.id); setMostrar(PASSO); }}
                  className={cn("h-11 shrink-0 rounded-[10px] px-3 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground/70 max-sm:flex-1 max-sm:px-2", filtro === a.id ? "border border-foreground/40 bg-card font-semibold text-foreground" : "font-medium text-muted-foreground hover:text-foreground")}>
                  {a.label} {filtrarHistorico(historico, a.id).length}
                </button>
              ))}
            </div>
          </div>
          {linhas.length === 0 ? (
            <p className="border-t border-border px-5 py-10 text-center text-sm text-muted-foreground">{filtro === "falta" ? "Nada em aberto no histórico." : historico.length === 0 ? "Este cliente ainda não comprou nem deixou aparelho na loja." : "Nada aqui."}</p>
          ) : (
            <>
            <div aria-hidden="true" className="flex min-h-10 min-w-0 items-center gap-4 border-t border-border px-5 text-[13px] text-muted-foreground max-sm:hidden">
              <span className="w-20 shrink-0">Data</span><span className="min-w-0 flex-1">O que foi</span><span className="w-[188px] shrink-0">Situação</span><span className="w-[92px] shrink-0 text-right">Valor</span>
            </div>
            <ul className="min-w-0 border-t border-border">
              {linhas.slice(0, mostrar).map((h) => {
                const s = situacao(h);
                const conteudo = (
                  <>
                    <span className="w-20 shrink-0 text-sm tabular-nums text-foreground max-sm:hidden">{dataCurta(h.data)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-foreground max-sm:text-[15px]">{h.titulo}</span>
                      <span className="block truncate text-[13px] leading-[18px] text-muted-foreground max-sm:hidden">{h.codigo}</span>
                      <span className={cn("block text-[13px] leading-[18px] sm:hidden", s.tom === "ambar" ? corTexto("ambar") : "text-muted-foreground")}>{dataCurta(h.data)}{s.texto && `, ${s.texto[0].toLowerCase()}${s.texto.slice(1)}`}</span>
                    </span>
                    <span className="w-[188px] shrink-0 max-sm:hidden">{s.texto && <Selo tom={s.tom}>{s.texto}</Selo>}</span>
                    <span className={cn("w-[92px] shrink-0 text-right text-sm tabular-nums", h.anulada ? "text-muted-foreground line-through" : "text-foreground")}>{fmtBRL(h.valor)}</span>
                  </>
                );
                const classe = "flex min-h-[62px] min-w-0 items-center gap-4 px-5 py-2 max-sm:gap-3 max-sm:px-4";
                return (
                  <li key={`${h.tipo}-${h.id}`} className="min-w-0 border-b border-border last:border-b-0">
                    {h.tipo === "os" && veOS
                      ? <Link href={hrefOS(h.id)} aria-label={`Abrir ${h.codigo}, ${h.titulo}`} className={cn(classe, "hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground/70")}>{conteudo}</Link>
                      : <div className={classe}>{conteudo}</div>}
                  </li>
                );
              })}
            </ul>
            </>
          )}
          {(linhas.length > mostrar || historicoCortado) && (
            <div className="border-t border-border px-5 py-2.5 text-center text-[13px] text-muted-foreground">
              {linhas.length > mostrar
                ? <button type="button" onClick={() => setMostrar((n) => n + PASSO)} className={cn(botao.leve, "h-11 px-4")}>Mostrar mais {Math.min(PASSO, linhas.length - mostrar)}</button>
                : "Só os registros mais novos aparecem aqui."}
            </div>
          )}
        </section>

        <div className="flex min-w-0 flex-col gap-4 max-lg:contents">
          <Cartao titulo="Falta pagar" className="max-lg:order-1">
            {titulos.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Nada em aberto.</p> : (
              <>
                <ul className="mt-3 flex min-w-0 flex-col gap-3">
                  {titulos.slice(0, 6).map((t) => (
                    <li key={t.id} className="flex min-w-0 items-start justify-between gap-3 text-sm">
                      <span className="min-w-0">
                        <span className="block break-words text-foreground">{t.descricao}</span>
                        <span className={cn("block text-[13px]", t.vencido ? corTexto("rubro") : "text-muted-foreground")}>{t.parcelas > 1 && `${t.parcelas} parcelas, ${t.vencido ? "venceu" : "próxima"} em ${dataCurta(t.vencimento)}`}{t.parcelas <= 1 && (t.vencimento ? `${t.vencido ? "Venceu" : "Vence"} em ${dataCurta(t.vencimento)}` : "Sem data marcada")}</span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-foreground">{fmtBRL(t.saldo)}</span>
                    </li>
                  ))}
                </ul>
                {titulos.length > 6 && <p className="mt-2 text-[13px] text-muted-foreground">E mais {plural(titulos.length - 6, "conta", "contas")}.</p>}
                {receber("mt-4 h-11 w-full px-4")}
              </>
            )}
            {d.naEntrega > 0 && <p className="mt-3 text-[13px] leading-[18px] text-muted-foreground">Mais {fmtBRL(d.naEntrega)} para pagar na entrega de O.S. em andamento.</p>}
            {d.semLigacao.quantas > 0 && (
              <p className="mt-3 border-t border-border pt-3 text-[13px] leading-[18px] text-muted-foreground">
                Há {plural(d.semLigacao.quantas, "conta antiga", "contas antigas")} de {fmtBRL(d.semLigacao.total)} com este mesmo nome, sem ligação com o cadastro. {d.semLigacao.quantas === 1 ? "Ela não entra" : "Elas não entram"} na soma: podem ser de outra pessoa.
              </p>
            )}
          </Cartao>
          {aparelhos.length > 0 && (
            <Cartao titulo="Aparelhos" className="max-lg:order-3">
              <ul className="mt-3 flex min-w-0 flex-col gap-3 text-sm">
                {aparelhos.slice(0, 8).map((a) => (
                  <li key={a.nome} className="min-w-0"><span className="block break-words text-foreground">{a.nome}</span><span className="block text-[13px] text-muted-foreground">{a.ordens} O.S., a última em {dataCurta(a.ultima)}</span></li>
                ))}
              </ul>
            </Cartao>
          )}
          <Cartao titulo="Dados" className="max-lg:order-4">
            <dl className="mt-3 grid min-w-0 grid-cols-2 gap-x-4 gap-y-3.5 text-sm">
              <Dado rotulo={empresa ? "CNPJ" : "CPF"}>{formatCpfCnpjFromDigits(semTraco(cliente.documento).replace(/\D/g, "")) || semTraco(cliente.documento)}</Dado>
              <Dado rotulo="E-mail">{semTraco(cliente.email)}</Dado>
              <Dado rotulo="Endereço">{[cliente.endereco, extras.complemento, semTraco(cliente.cidade)].map((x) => x?.trim()).filter(Boolean).join(", ")}</Dado>
              <Dado rotulo="Compra fiado">{extras.permiteFiado ? (extras.limiteCredito > 0 ? `Sim, até ${fmtBRL(extras.limiteCredito)}` : "Sim") : "Não"}</Dado>
              {extras.rgIe && <Dado rotulo={empresa ? "Inscrição estadual" : "RG"}>{extras.rgIe}</Dado>}
              {extras.nascimento && <Dado rotulo="Nascimento">{dataCurta(extras.nascimento)}</Dado>}
              {extras.genero && <Dado rotulo="Gênero">{extras.genero}</Dado>}
              {extras.whatsapp && extras.whatsapp !== telefone && <Dado rotulo="WhatsApp">{extras.whatsapp}</Dado>}
              {extras.telefoneSecundario && <Dado rotulo="Segundo telefone">{extras.telefoneSecundario}</Dado>}
              {extras.referencia && <Dado rotulo="Ponto de referência">{extras.referencia}</Dado>}
              {extras.origem && <Dado rotulo="De onde veio">{extras.origem}</Dado>}
              {extras.tecnicoResponsavel && <Dado rotulo="Técnico responsável">{extras.tecnicoResponsavel}</Dado>}
            </dl>
            {(cliente.observacoes || extras.obsFinanceiras) && (
              <div className="mt-4 flex min-w-0 flex-col gap-2 border-t border-border pt-3.5 text-sm text-muted-foreground">
                {cliente.observacoes && <p className="whitespace-pre-wrap break-words">{cliente.observacoes}</p>}
                {extras.obsFinanceiras && <p className="whitespace-pre-wrap break-words">Financeiro: {extras.obsFinanceiras}</p>}
              </div>
            )}
            <button type="button" disabled={mudando} onClick={() => void mudarSituacao()} className={cn(botao.leve, "-mx-3 mt-3 h-11 gap-2 px-3 font-medium text-muted-foreground")}>
              {mudando && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}{ativo ? "Inativar cliente" : "Reativar em Editar dados"}
            </button>
          </Cartao>
        </div>
      </div>
    </div>
  );
}

const Cartao = ({ titulo, className, children }: { titulo: string; className?: string; children: ReactNode }) => (
  <CartaoFicha titulo={titulo} className={cn("bg-card text-card-foreground max-sm:px-4", className)}>{children}</CartaoFicha>
);
const Dado = ({ rotulo, children }: { rotulo: string; children?: ReactNode }) => (
  <div className="min-w-0"><dt className="text-[13px] leading-[18px] text-muted-foreground">{rotulo}</dt><dd className="break-words text-foreground">{children || "Não informado"}</dd></div>
);
