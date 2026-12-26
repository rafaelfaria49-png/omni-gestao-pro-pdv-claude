/** A pergunta "em que grupo do Clube esta categoria entra?", igual em todo lugar que cria ou renomeia categoria. */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { carregarClubeDasCategorias } from "@/app/actions/cadastro-clube";
import { grupoDoNome, type ClubeDasCategorias, type GrupoDoClube } from "@/lib/loyalty/category-groups";
import { Campo, Seletor } from "./produto-ficha/estrutura";

export const SEM_CASHBACK = "sem";
export const ESCOLHA_O_GRUPO = "Escolha o grupo do Clube ou “Sem cashback nem pontos”.";
export const CLUBE_SEM_RESPOSTA = "Não foi possível conferir o Clube agora. Se salvar assim, confira depois o grupo em Categorias e marcas.";
export const doGrupo = (g: GrupoDoClube) => `${g.label} (${g.cashback})`;

/** Falta escolher o grupo? Só quando a loja usa o Clube, a pessoa pode mudar e o nome ainda não está lá. */
export function precisaDeGrupo(clube: ClubeDasCategorias | null | undefined, nome: string): clube is ClubeDasCategorias {
  return Boolean(clube?.podeLigar && nome.trim() && !grupoDoNome(clube, nome));
}

export type EstadoClube = ClubeDasCategorias | null | "carregando" | "falhou";
/** Lê o Clube quando `ligado`. `esperar` devolve a resposta em curso, para quem salvar antes dela. */
export function useClubeDasCategorias(storeId: string, ligado: boolean) {
  const [clube, setClube] = useState<EstadoClube>(ligado ? "carregando" : null);
  const emCurso = useRef<Promise<Exclude<EstadoClube, "carregando">>>(Promise.resolve(null));
  useEffect(() => {
    if (!ligado) { setClube(null); return; }
    let vale = true;
    setClube("carregando");
    emCurso.current = carregarClubeDasCategorias(storeId).then((c) => c ?? null, () => "falhou" as const);
    void emCurso.current.then((c) => { if (vale) setClube(c); });
    return () => { vale = false; };
  }, [storeId, ligado]);
  const esperar = useCallback(() => emCurso.current, []);
  return { clube, esperar };
}

export const GRUPO_NO_CLUBE = "Grupo no Clube (cashback e pontos)";
export function OpcoesDoClube({ clube }: { clube: ClubeDasCategorias }) {
  return (
    <>
      <option value="" disabled>Escolha o grupo</option>
      {clube.grupos.map((g) => <option key={g.code} value={g.code}>{doGrupo(g)}</option>)}
      <option value={SEM_CASHBACK}>Sem cashback nem pontos</option>
    </>
  );
}

const NOTA = "min-w-0 break-words text-[13px] leading-[18px] text-muted-foreground";

export function PerguntaClube({ clube, nome, valor, onMudar, rotulo = GRUPO_NO_CLUBE, desabilitado = false, erro = false }: {
  clube: ClubeDasCategorias; nome: string; valor: string; onMudar: (grupo: string) => void; rotulo?: string; desabilitado?: boolean; erro?: boolean;
}) {
  const id = useId();
  const atual = grupoDoNome(clube, nome);
  if (atual) return <p className={NOTA}>No Clube, <strong className="font-semibold text-foreground">{nome.trim()}</strong> está em {doGrupo(atual)}.</p>;
  if (!clube.podeLigar) return <p className={NOTA}>Esta categoria ainda não está no Clube: os produtos dela ficam sem cashback nem pontos. Quem cuida do Clube escolhe o grupo em Categorias e marcas.</p>;
  return (
    <Campo rotulo={rotulo} htmlFor={id}>
      <Seletor id={id} value={valor} disabled={desabilitado} aria-invalid={erro || undefined} className={erro ? "border-destructive" : undefined} onChange={(e) => onMudar(e.target.value)}>
        <OpcoesDoClube clube={clube} />
      </Seletor>
    </Campo>
  );
}
