import { beforeEach, describe, expect, it, vi } from "vitest";

// Regressão REAL envolvendo `lib/whatsapp/whatsapp-service.ts` (SEM mockar o serviço!):
// Exercita `sendCloudApiTextAndRecord`, `createOrUpdateContact`, `findOrCreateOpenConversation`
// e `WhatsAppPostSendPersistError` reais; somente a fronteira HTTP da Meta (`sendTextMessage`)
// e os delegates do Prisma são simulados (zero disparo externo real).

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  requireEnterpriseWith: vi.fn(),
  getOrdem: vi.fn(),
  enviarOrcamentoPorCanalV3: vi.fn(),
  atualizarStatusComercialV3: vi.fn(),
  lerEmpresaTermoGarantiaV3: vi.fn(),
  resolveStoreWhatsAppCredentials: vi.fn(),
  sendTextMessage: vi.fn(),
  prisma: {
    whatsAppContact: { findFirst: vi.fn(), findUnique: vi.fn(), upsert: vi.fn(), create: vi.fn(), update: vi.fn() },
    whatsAppConversation: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    whatsAppMessage: { findFirst: vi.fn(), create: vi.fn() },
    cliente: { findFirst: vi.fn() },
    ordemServico: { findFirst: vi.fn(), updateMany: vi.fn() },
    logsAuditoria: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ auth: h.auth }));
vi.mock("@/lib/auth/guard-enterprise", () => ({ requireEnterpriseWith: h.requireEnterpriseWith }));
vi.mock("@/lib/operacoes/assert-active-store", () => ({ assertActiveStoreId: vi.fn() }));
vi.mock("@/app/actions/ordens", () => ({ getOrdem: h.getOrdem }));
vi.mock("./orcamento-envio-actions", () => ({ enviarOrcamentoPorCanalV3: h.enviarOrcamentoPorCanalV3 }));
vi.mock("./comercial-pre-os-actions", () => ({
  marcarOrcamentoPreOsV3: vi.fn(),
  atualizarStatusComercialV3: h.atualizarStatusComercialV3,
}));
vi.mock("./garantia-empresa-server", () => ({ lerEmpresaTermoGarantiaV3: h.lerEmpresaTermoGarantiaV3 }));
vi.mock("@/lib/whatsapp/store-credentials", () => ({ resolveStoreWhatsAppCredentials: h.resolveStoreWhatsAppCredentials }));
vi.mock("@/lib/prisma", () => ({ prisma: h.prisma }));

// Mock APENAS da fronteira HTTP da Meta (`sendTextMessage`), preservando helpers e erros reais.
vi.mock("@/lib/whatsapp", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/whatsapp")>();
  return {
    ...real,
    sendTextMessage: (...args: unknown[]) => h.sendTextMessage(...args),
  };
});

import { WhatsAppCloudApiError } from "@/lib/whatsapp";
import { sendCloudApiTextAndRecord, WhatsAppPostSendPersistError } from "@/lib/whatsapp/whatsapp-service";
import { enviarOrcamentoWhatsAppIntegradoV3 } from "./orcamento-direto-actions";

const OS_MOCK = {
  id: "os-1",
  codigo: "OS-001",
  storeId: "loja-a",
  cliente: { id: "c1", nome: "Maria", telefone: "(11) 98888-7777" },
  equipamento: { marca: "Apple", modelo: "iPhone 13", defeitoRelatado: "Tela" },
  orcamento: {
    id: "orc-1",
    status: "rascunho",
    total: 450,
    desconto: 0,
    criadoEm: "2026-12-28T12:00:00.000Z",
    servicos: [{ id: "s1", descricao: "Troca de tela", valor: 450, garantiaDiasV3: 90, garantiaModeloId: "tela" }],
    pecas: [],
  },
  comercialV4: { tipo: "orcamento_pre_os", statusComercial: "rascunho" },
};

const CREDS = { phoneNumberId: "123456", accessToken: "fake-token" };

beforeEach(() => {
  vi.clearAllMocks();
  h.auth.mockResolvedValue({ user: { id: "u1", name: "Atendente" } });
  h.requireEnterpriseWith.mockResolvedValue({ ok: true, permissions: { hubs: { operacoes: true }, operacoes: { verCustos: false } } });
  h.getOrdem.mockResolvedValue(OS_MOCK);
  h.lerEmpresaTermoGarantiaV3.mockResolvedValue({ nome: "Loja Teste", cnpj: "não informado", telefone: "não informado", email: "não informado" });
  h.resolveStoreWhatsAppCredentials.mockResolvedValue(CREDS);
  h.prisma.ordemServico.findFirst.mockResolvedValue(null);
  h.prisma.ordemServico.updateMany.mockResolvedValue({ count: 1 });
  // O cliente escreveu agora há pouco: dentro das 24 horas em que a Meta entrega mensagem comum.
  h.prisma.whatsAppMessage.findFirst.mockImplementation(async ({ where }: { where: { direction?: string } }) =>
    where.direction === "inbound" ? { createdAt: new Date() } : null);
  h.prisma.cliente.findFirst.mockResolvedValue(null);
  h.prisma.whatsAppContact.upsert.mockResolvedValue({ id: "ct-1", phoneDigits: "5511988887777", displayName: "Maria" });
  h.prisma.whatsAppConversation.findFirst.mockResolvedValue({
    id: "cv-1",
    storeId: "loja-a",
    contactId: "ct-1",
    clienteId: null,
    status: "open",
    contact: { id: "ct-1", phoneDigits: "5511988887777", displayName: "Maria" },
  });
  h.prisma.$transaction.mockImplementation(async (fn: (tx: typeof h.prisma) => Promise<unknown>) => fn(h.prisma));
});

describe("orcamento + whatsapp-service real (regressão pós-cloudSendText)", () => {
  it("compatibilidade direta: sendCloudApiTextAndRecord retorna { message, wamid } no caminho feliz", async () => {
    h.sendTextMessage.mockResolvedValue({ messages: [{ id: "wamid.OK_DIRECT" }] });
    h.prisma.whatsAppMessage.create.mockResolvedValue({ id: "msg-1", body: "Olá", externalMessageId: "wamid.OK_DIRECT" });
    h.prisma.whatsAppConversation.update.mockResolvedValue({ id: "cv-1" });

    const out = await sendCloudApiTextAndRecord("loja-a", "cv-1", "Olá");
    expect(out.wamid).toBe("wamid.OK_DIRECT");
    expect(out.message.id).toBe("msg-1");
  });

  it("compatibilidade direta: se addMessage falha após Meta confirmar, lança WhatsAppPostSendPersistError preservando wamid", async () => {
    h.sendTextMessage.mockResolvedValue({ messages: [{ id: "wamid.DIRECT_ERR" }] });
    h.prisma.whatsAppMessage.create.mockRejectedValue(new Error("DB offline"));

    await expect(sendCloudApiTextAndRecord("loja-a", "cv-1", "Olá")).rejects.toMatchObject({
      name: "WhatsAppPostSendPersistError",
      wamid: "wamid.DIRECT_ERR",
      conversationId: "cv-1",
    });
  });

  it("orçamento: cloudSendText confirma wamid, addMessage falha, mas status do orçamento sincroniza com avisoRegistro=true (sem reenvio)", async () => {
    h.sendTextMessage.mockResolvedValue({ messages: [{ id: "wamid.REAL_PERSIST_FAIL" }] });
    h.prisma.whatsAppMessage.create.mockRejectedValue(new Error("connection terminated"));
    h.enviarOrcamentoPorCanalV3.mockResolvedValue({
      ok: true,
      reenvio: false,
      avisoRegistro: false,
      os: { ...OS_MOCK, orcamento: { ...OS_MOCK.orcamento, status: "enviado" } },
    });
    h.atualizarStatusComercialV3.mockResolvedValue(OS_MOCK);

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.estado).toBe("enviado");
      expect(res.wamid).toBe("wamid.REAL_PERSIST_FAIL");
      expect(res.avisoRegistro).toBe(true);
    }
    expect(h.sendTextMessage).toHaveBeenCalledTimes(1);
    expect(h.enviarOrcamentoPorCanalV3).toHaveBeenCalledWith("loja-a", "os-1", "whatsapp");
  });

  it("orçamento: cloudSendText confirma wamid, addMessage E persistência do orçamento falham -> enviado_registro_pendente com wamid sem incentivar reenvio/wa.me", async () => {
    h.sendTextMessage.mockResolvedValue({ messages: [{ id: "wamid.REAL_BOTH_FAIL" }] });
    h.prisma.whatsAppMessage.create.mockRejectedValue(new Error("connection terminated"));
    h.enviarOrcamentoPorCanalV3.mockRejectedValue(new Error("postgres unavailable"));

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.estado).toBe("enviado_registro_pendente");
      expect(res.wamid).toBe("wamid.REAL_BOTH_FAIL");
      expect(res.avisoRegistro).toBe(true);
      if (res.estado === "enviado_registro_pendente") {
        expect(res.mensagem).toContain("wamid.REAL_BOTH_FAIL");
        expect(res.mensagem).toMatch(/Não reenvie/i);
        expect(res.mensagem).not.toMatch(/wa\.me/i);
      }
    }
    expect(h.sendTextMessage).toHaveBeenCalledTimes(1);
  });

  it("orçamento: falha HTTP 502 na Meta -> resultado_indeterminado com fallbackManual=false (não incentiva reenvio)", async () => {
    h.sendTextMessage.mockRejectedValue(new WhatsAppCloudApiError("Bad Gateway", { status: 502 }));

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.codigo).toBe("resultado_indeterminado");
      expect(res.fallbackManual).toBe(false);
      expect(res.error).not.toMatch(/wa\.me/i);
    }
    expect(h.enviarOrcamentoPorCanalV3).not.toHaveBeenCalled();
  });

  it("orçamento: timeout/queda de rede (fetch failed) -> resultado_indeterminado com fallbackManual=false", async () => {
    h.sendTextMessage.mockRejectedValue(new TypeError("fetch failed"));

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.codigo).toBe("resultado_indeterminado");
      expect(res.fallbackManual).toBe(false);
    }
    expect(h.enviarOrcamentoPorCanalV3).not.toHaveBeenCalled();
  });

  it("orçamento: erro determinístico HTTP 400 na Meta -> erro_envio com fallbackManual=true", async () => {
    h.sendTextMessage.mockRejectedValue(new WhatsAppCloudApiError("Invalid parameter", { status: 400, metaCode: 100 }));

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.codigo).toBe("erro_envio");
      expect(res.fallbackManual).toBe(true);
    }
    expect(h.enviarOrcamentoPorCanalV3).not.toHaveBeenCalled();
  });

  it.each([["nunca escreveu", null], ["escreveu há mais de 24 horas", { createdAt: new Date(Date.now() - 25 * 3_600_000) }]])(
    "orçamento: cliente que %s -> nada sai, e a loja pode mandar pelo celular",
    async (_, ultima) => {
      h.prisma.whatsAppMessage.findFirst.mockResolvedValue(ultima);
      const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
      expect(res).toMatchObject({ ok: false, codigo: "erro_envio", fallbackManual: true });
      expect(h.sendTextMessage).not.toHaveBeenCalled();
      expect(h.enviarOrcamentoPorCanalV3).not.toHaveBeenCalled();
    },
  );

  it("exporta WhatsAppPostSendPersistError como Error", () => {
    const err = new WhatsAppPostSendPersistError("msg", { wamid: "w1", conversationId: "c1", causeError: null });
    expect(err).toBeInstanceOf(Error);
    expect(err.wamid).toBe("w1");
  });
});
