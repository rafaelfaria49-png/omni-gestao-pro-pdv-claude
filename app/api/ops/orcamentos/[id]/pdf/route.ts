import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { requireModuleApi } from "@/lib/auth/module-access";
import { canAccessStore } from "@/lib/auth/enterprise-permissions";
import { apiGuardOperacoesHubOrLegacy } from "@/lib/auth/api-enterprise-guard";
import { storeIdFromAssistecRequestForRead } from "@/lib/store-id-from-request";
import { prisma } from "@/lib/prisma";
import { lerEmpresaTermoGarantiaV3 } from "@/lib/operacoes-v3/garantia-empresa-server";
import { limparNomeLojaClienteV3 } from "@/lib/operacoes-v3/orcamento-direto-model";
import { gerarPdfOrcamentoV3 } from "@/lib/operacoes-v3/orcamento-pdf";
import { montarOrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";
import type { EmpresaPrintInputV3 } from "@/lib/operacoes-v3/print-model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

function nomeArquivoSeguro(codigo: string | undefined, id: string): string {
  const base = (codigo || id || "orcamento")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `orcamento-${base || "cliente"}.pdf`;
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const moduleDenied = await requireModuleApi(req, "service");
  if (moduleDenied) return moduleDenied;

  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }

  const storeId = storeIdFromAssistecRequestForRead(req);
  if (!storeId) {
    return NextResponse.json({ error: "storeId obrigatório" }, { status: 400 });
  }
  if (!canAccessStore(session, storeId)) {
    return NextResponse.json({ error: "Sem acesso à loja" }, { status: 403 });
  }
  const denied = await apiGuardOperacoesHubOrLegacy(storeId);
  if (denied) return denied;

  const { id } = await ctx.params;
  const osId = (id ?? "").trim();
  if (!osId) {
    return NextResponse.json({ error: "ID do orçamento inválido" }, { status: 400 });
  }

  try {
    const row = await prisma.ordemServico.findFirst({
      where: { id: osId, storeId },
      include: { cliente: true, garantiasOperacionais: true },
    });
    if (!row) {
      return NextResponse.json({ error: "Orçamento não encontrado nesta loja" }, { status: 404 });
    }

    const { hydrateOSRows } = await import("@/lib/operacoes/services/hydration-service");
    const [os] = hydrateOSRows([
      {
        ...row,
        clienteId: row.clienteId ?? null,
        numero: row.numero ?? "",
      } as Parameters<typeof hydrateOSRows>[0][number],
    ]);
    if (!os) {
      return NextResponse.json({ error: "Não foi possível carregar o orçamento" }, { status: 500 });
    }

    const empresaSnap = await lerEmpresaTermoGarantiaV3(prisma, storeId);
    const empresaInput: EmpresaPrintInputV3 = {
      nomeFantasia: limparNomeLojaClienteV3(empresaSnap.nome !== "não informado" ? empresaSnap.nome : undefined),
      cnpj: empresaSnap.cnpj !== "não informado" ? empresaSnap.cnpj : undefined,
      contato: {
        telefone: empresaSnap.telefone !== "não informado" ? empresaSnap.telefone : undefined,
        email: empresaSnap.email !== "não informado" ? empresaSnap.email : undefined,
      },
    };

    // Projeção estritamente client-safe: zero custos, zero margens, zero senha/PIN, zero notas internas.
    const view = montarOrcamentoClienteViewV4(os, empresaInput);
    if (!view) {
      return NextResponse.json({ error: "Esta OS ainda não possui orçamento materializado" }, { status: 400 });
    }

    const pdfBytes = await gerarPdfOrcamentoV3(view);
    const url = new URL(req.url);
    const download = url.searchParams.get("download") === "1";
    const filename = nomeArquivoSeguro(os.codigo, os.id);

    return new Response(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    console.error("[api/ops/orcamentos/pdf] erro ao gerar PDF", e);
    return NextResponse.json({ error: "Não foi possível gerar o PDF do orçamento" }, { status: 500 });
  }
}
