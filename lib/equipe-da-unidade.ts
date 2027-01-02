import { isPlatformAuthority } from "@/lib/auth/access-policy";

/** Conta como vem de `GET /api/admin/users`. */
export type ContaDaEquipe = {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  accessScope?: string | null;
};

export type MembroDaEquipe = {
  id: string;
  nome: string;
  email: string;
  papel: string;
  ativo: boolean;
  iniciais: string;
  /** Conta da plataforma: acessa todas as unidades, não é funcionário só desta. */
  todasAsUnidades: boolean;
};

const PAPEL: Record<string, string> = {
  SUPER_ADMIN: "Super administrador",
  ADMIN: "Administrador",
  GERENTE: "Gerente",
  OPERADOR: "Operador",
  CAIXA: "Caixa",
  TECNICO: "Técnico",
  VENDEDOR: "Vendedor",
};

function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return "?";
  if (partes.length === 1) return partes[0]!.slice(0, 2).toUpperCase();
  return `${partes[0]![0] ?? ""}${partes[partes.length - 1]![0] ?? ""}`.toUpperCase();
}

/** Senha temporária para `PATCH /api/admin/users/[id]` (mesmo alfabeto do servidor). */
export function gerarSenhaTemporaria(): string {
  const alfabeto = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => alfabeto[b % alfabeto.length]).join("");
}

export function paraMembroDaEquipe(c: ContaDaEquipe): MembroDaEquipe {
  const role = String(c.role || "").toUpperCase();
  const todasAsUnidades = isPlatformAuthority(c);
  return {
    id: c.id,
    nome: c.name,
    email: c.email,
    papel: todasAsUnidades ? "Responsável pelo sistema" : PAPEL[role] ?? role,
    ativo: c.active !== false,
    iniciais: iniciais(c.name),
    todasAsUnidades,
  };
}
