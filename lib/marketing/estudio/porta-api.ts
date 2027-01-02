/** Apoio das rotas do Marketing que trafegam arquivo. A permissão fica escrita em cada rota. SERVER-ONLY. */
import { NextResponse } from "next/server"

export const recusar = (error: string, status: number) => NextResponse.json({ error }, { status })

/** `null` = vazio ou maior que o limite. */
export async function lerCorpo(req: Request, max: number): Promise<Uint8Array | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null
  const bytes = new Uint8Array(await req.arrayBuffer())
  return bytes.length > 0 && bytes.length <= max ? bytes : null
}
