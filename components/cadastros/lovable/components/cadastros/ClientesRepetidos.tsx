/**
 * Juntar cadastros repetidos (CAD-R2-018-B): lista → lado a lado → quem fica → dados finais → conferência → confirmação.
 * O servidor decide quais pares podem ser juntados e exige a conferência feita; o sistema nunca escolhe quem fica.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers";
import type { ClientMergeReassignedCounts } from "@/lib/cadastros/client-merge-contract";
import { cn } from "@/lib/utils";
import { corTexto, ListaErro, Selo, semTraco } from "./listas";
import { botao, Campo, Entrada, FichaJanela, Seletor, TituloSecao } from "./produto-ficha/estrutura";

type Cadastro = { id: string; name: string; kind: string; document: string; phone: string | null; email: string | null; city: string; active: boolean };
type Par = { aId: string; bId: string; reviewable: boolean };
type Grupo = { key: string; kind: string; outcome: string; truncated: boolean; members: Cadastro[]; pairs: Par[] };
type Plano = { fingerprint: string; reassigned: ClientMergeReassignedCounts };
type Final = { nome: string; kind: string; documento: string; telefone: string; email: string; cidade: string; active: boolean };

const MOTIVO: Record<string, string> = {
  EXACT_DOCUMENT_MATCH: "Mesmo CPF ou CNPJ", POSSIBLE_CONTACT_MATCH: "Mesmo telefone ou e-mail",
  AMBIGUOUS: "Dados parecidos", IDENTITY_CONFLICT: "CPF ou CNPJ diferentes", NO_MATCH: "Sem ligação",
};
const PASSAM: readonly [keyof ClientMergeReassignedCounts, string, string][] = [
  ["ordensServico", "O.S.", "O.S."], ["vendas", "venda", "vendas"], ["clienteCreditos", "crédito", "créditos"],
  ["financialTransactions", "lançamento do financeiro", "lançamentos do financeiro"], ["whatsappConversations", "conversa do WhatsApp", "conversas do WhatsApp"], ["omniAgentMemories", "anotação do assistente", "anotações do assistente"],
];
const oQuePassa = (n: ClientMergeReassignedCounts | undefined) =>
  PASSAM.flatMap(([k, um, varios]) => { const v = n?.[k] ?? 0; return v > 0 ? [`${v} ${v === 1 ? um : varios}`] : []; }).join(", ") || "nenhuma movimentação";
const finalDe = (c: Cadastro): Final => ({ nome: c.name, kind: c.kind === "PJ" ? "PJ" : "PF", documento: c.document ?? "", telefone: c.phone ?? "", email: c.email ?? "", cidade: c.city ?? "", active: c.active });
const resolucao = (f: Final) => ({ ...f, telefone: f.telefone || null, email: f.email || null });

export function ClientesRepetidos({ storeId, onClose, onJuntou }: { storeId: string; onClose: () => void; onJuntou: () => void }) {
  const [grupos, setGrupos] = useState<Grupo[] | null>(null);
  const [parcial, setParcial] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState<string | null>(null);
  const [par, setPar] = useState<readonly [Cadastro, Cadastro] | null>(null);
  const [ficaId, setFicaId] = useState<string | null>(null);
  const [final, setFinal] = useState<Final | null>(null);
  const [plano, setPlano] = useState<Plano | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  const [ocupado, setOcupado] = useState<"conferindo" | "juntando" | null>(null);

  const pedir = useCallback(async <T,>(url: string, corpo?: unknown): Promise<T> => {
    const r = await fetch(url, {
      cache: "no-store", credentials: "include", headers: { [ASSISTEC_LOJA_HEADER]: storeId, ...(corpo ? { "Content-Type": "application/json" } : {}) },
      ...(corpo ? { method: "POST", body: JSON.stringify(corpo) } : {}),
    });
    const data = (await r.json().catch(() => ({}))) as T & { error?: string; code?: string };
    if (!r.ok) throw new Error(r.status === 410 || data.code === "STALE_PLAN" ? "Alguma coisa mudou nestes cadastros. Confira de novo antes de juntar." : r.status === 403 ? "Só quem administra a loja pode juntar cadastros." : data.error || "Não deu certo. Tente de novo.");
    return data;
  }, [storeId]);

  const carregar = useCallback(async () => {
    setGrupos(null);
    setErro(null);
    try {
      const d = await pedir<{ groups?: Grupo[]; truncated?: boolean }>("/api/clientes/duplicates?scan=1");
      setGrupos(Array.isArray(d.groups) ? d.groups : []);
      setParcial(d.truncated === true);
    } catch (e) {
      setGrupos([]);
      setErro(e instanceof Error ? e.message : "Não foi possível procurar os repetidos.");
    }
  }, [pedir]);
  useEffect(() => { void carregar(); }, [carregar]);

  const limpar = () => { setFicaId(null); setFinal(null); setPlano(null); setConfirmado(false); setErro(null); };
  const comparar = (g: Grupo, p: Par) => {
    const a = g.members.find((m) => m.id === p.aId);
    const b = g.members.find((m) => m.id === p.bId);
    if (!a || !b) return;
    limpar();
    setFeito(null);
    setPar([a, b]);
  };
  const escolher = (c: Cadastro) => { limpar(); setFicaId(c.id); setFinal(finalDe(c)); };
  const mudar = (p: Partial<Final>) => { setFinal((f) => f && { ...f, ...p }); setPlano(null); setConfirmado(false); };
  const fica = par?.find((c) => c.id === ficaId) ?? null;
  const sai = fica ? par?.find((c) => c.id !== ficaId) ?? null : null;

  const conferir = async () => {
    if (!fica || !sai || !final) return;
    setOcupado("conferindo");
    setErro(null);
    try {
      const d = await pedir<{ plan?: Plano }>("/api/clientes/merge/plan", { survivorId: fica.id, loserId: sai.id, resolution: resolucao(final) });
      if (!d.plan) throw new Error("Não deu para conferir. Tente de novo.");
      setPlano(d.plan);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não deu para conferir. Tente de novo.");
    } finally {
      setOcupado(null);
    }
  };
  const juntar = async () => {
    if (!fica || !sai || !final || !plano || !confirmado) return;
    setOcupado("juntando");
    setErro(null);
    try {
      const d = await pedir<{ merge?: { reassigned?: ClientMergeReassignedCounts } }>("/api/clientes/merge/execute", {
        survivorId: fica.id, loserId: sai.id, resolution: resolucao(final), fingerprint: plano.fingerprint, confirmation: { survivorId: fica.id, loserId: sai.id },
      });
      setFeito(`Cadastros juntados em ${final.nome}. Passaram para ele: ${oQuePassa(d.merge?.reassigned)}.`);
      setPar(null);
      limpar();
      onJuntou();
      void carregar();
    } catch (e) {
      setPlano(null);
      setConfirmado(false);
      setErro(e instanceof Error ? e.message : "Não deu para juntar. Nada foi mudado.");
    } finally {
      setOcupado(null);
    }
  };

  const texto = (campo: "nome" | "documento" | "telefone" | "email" | "cidade", rotulo: string) => final && (
    <Campo rotulo={rotulo} htmlFor={`juntar-${campo}`}><Entrada id={`juntar-${campo}`} value={final[campo]} disabled={ocupado !== null} onChange={(e) => mudar({ [campo]: e.target.value })} /></Campo>
  );

  return (
    <FichaJanela titulo="Juntar cadastros repetidos" onClose={() => { if (ocupado !== "juntando") onClose(); }}>
      <div className="flex min-w-0 flex-col gap-4 text-sm">
        {erro && <ListaErro>{erro}</ListaErro>}
        {feito && <p role="status" className={cn("rounded-xl bg-success/10 px-4 py-3 font-medium", corTexto("verde"))}>{feito}</p>}
        {!par ? (
          <>
            <p className="max-w-2xl text-muted-foreground">Clientes com o mesmo CPF, CNPJ, telefone ou e-mail. Nome igual sozinho não aparece aqui, porque pode ser outra pessoa.</p>
            {grupos === null ? <p role="status" className="flex items-center gap-2 py-8 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />Procurando repetidos</p>
              : grupos.length === 0 ? !erro && <p className="py-8 text-muted-foreground">Nenhum cadastro repetido nesta loja.</p>
              : <ul className="flex min-w-0 flex-col gap-3">{grupos.map((g) => {
                const pares = g.pairs.filter((p) => p.reviewable);
                return (
                  <li key={g.key} className="min-w-0 rounded-2xl border border-border px-4 py-3.5">
                    <Selo tom={pares.length === 0 ? "rubro" : "neutro"}>{MOTIVO[g.outcome] ?? "Parecidos"}</Selo>
                    {pares.length === 0
                      ? <p className="mt-2 text-muted-foreground">{g.members.map((m) => m.name).join(" e ")} não podem ser juntados: os documentos dizem que são pessoas diferentes.</p>
                      : <ul className="mt-1 min-w-0">{pares.slice(0, 5).map((p) => {
                        const nome = (id: string) => g.members.find((m) => m.id === id)?.name ?? "Cadastro";
                        return (
                          <li key={`${p.aId}-${p.bId}`} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-1">
                            <span className="min-w-0 break-words font-medium text-foreground">{nome(p.aId)} <span className="font-normal text-muted-foreground">e</span> {nome(p.bId)}</span>
                            <button type="button" onClick={() => comparar(g, p)} aria-label={`Comparar ${nome(p.aId)} e ${nome(p.bId)}`} className={cn(botao.contorno, "h-11 px-4")}>Comparar</button>
                          </li>
                        );
                      })}</ul>}
                  </li>
                );
              })}</ul>}
            {parcial && <p className="text-[13px] text-muted-foreground">A loja tem muitos clientes: junte estes e abra de novo para ver os próximos.</p>}
          </>
        ) : (
          <>
            <button type="button" disabled={ocupado !== null} onClick={() => { setPar(null); limpar(); }} className={cn(botao.leve, "-ml-3 h-11 gap-2 self-start px-3 font-medium text-muted-foreground")}><ArrowLeft className="h-[18px] w-[18px]" aria-hidden />Ver os outros</button>
            <fieldset disabled={ocupado !== null} className="min-w-0">
              <legend className="mb-2 font-medium text-foreground">Com qual cadastro você quer ficar?</legend>
              <div className="grid min-w-0 gap-3 md:grid-cols-2">
                {par.map((c) => (
                  <label key={c.id} className={cn("flex min-w-0 cursor-pointer items-start gap-3 rounded-2xl px-4 py-3.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-foreground/70", ficaId === c.id ? "border-2 border-foreground" : "border border-border hover:bg-accent")}>
                    <input type="radio" name="fica" checked={ficaId === c.id} onChange={() => escolher(c)} className="mt-0.5 h-5 w-5 shrink-0 accent-foreground" />
                    <span className="min-w-0">
                      <span className="block break-words font-semibold text-foreground">{c.name}</span>
                      <Dados>{[c.document, c.phone, c.email, c.city].map((x) => semTraco(x)).filter(Boolean).join(", ") || "Sem documento nem contato"}</Dados>
                      {!c.active && <Dados>Inativo</Dados>}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            {fica && sai && final && (
              <>
                <TituloSecao>Como o cadastro vai ficar</TituloSecao>
                <div className="grid min-w-0 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {texto("nome", "Nome")}
                  <Campo rotulo="Tipo" htmlFor="juntar-tipo"><Seletor id="juntar-tipo" value={final.kind} disabled={ocupado !== null} onChange={(e) => mudar({ kind: e.target.value })}><option value="PF">Pessoa</option><option value="PJ">Empresa</option></Seletor></Campo>
                  {texto("documento", final.kind === "PJ" ? "CNPJ" : "CPF")}
                  {texto("telefone", "Telefone")}
                  {texto("email", "E-mail")}
                  {texto("cidade", "Cidade")}
                </div>
                <p className="max-w-2xl text-muted-foreground">Endereço, RG, fiado, etiquetas e observações ficam os de {fica.name}. Se {sai.name} tem algum desses dados que você quer guardar, copie antes.</p>
                {!plano ? (
                  <button type="button" disabled={ocupado !== null || !final.nome.trim()} onClick={() => void conferir()} className={cn(botao.escuro, "h-11 self-start px-5")}>{ocupado === "conferindo" && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}{ocupado === "conferindo" ? "Conferindo" : "Conferir antes de juntar"}</button>
                ) : (
                  <div className="min-w-0 rounded-2xl bg-warning/20 px-4 py-3.5 text-foreground">
                    <p>Passam para {final.nome}: <strong>{oQuePassa(plano.reassigned)}</strong>.</p>
                    <label className="mt-2.5 flex min-h-11 cursor-pointer items-center gap-3">
                      <input type="checkbox" checked={confirmado} disabled={ocupado !== null} onChange={(e) => setConfirmado(e.target.checked)} className="h-5 w-5 shrink-0 accent-foreground" />
                      <span className="min-w-0">Entendo que o cadastro de <strong>{sai.name}</strong> será removido permanentemente e não dá para desfazer.</span>
                    </label>
                    <button type="button" disabled={!confirmado || ocupado !== null} onClick={() => void juntar()} className={cn(botao.primario, "mt-2.5 h-11 px-5")}>{ocupado === "juntando" && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}{ocupado === "juntando" ? "Juntando" : "Juntar cadastros"}</button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </FichaJanela>
  );
}
const Dados = ({ children }: { children: ReactNode }) => <span className="mt-0.5 block break-words text-[13px] leading-[18px] text-muted-foreground">{children}</span>;
