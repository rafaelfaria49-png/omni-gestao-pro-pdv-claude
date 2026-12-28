import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  requireEnterpriseWith: vi.fn(),
  resolverCliente: vi.fn(),
  criarOSPreOrcamento: vi.fn(),
  gerarOrcamentoDaOS: vi.fn(),
  salvarOrcamentoV3: vi.fn(),
  aprovarOrcamentoV3: vi.fn(),
  recusarOrcamentoV3: vi.fn(),
  marcarOrcamentoPreOsV3: vi.fn(),
  atualizarStatusComercialV3: vi.fn(),
  enviarOrcamentoPorCanalV3: vi.fn(),
  aplicarTransicaoStatusV3: vi.fn(),
  compensarOSIncompletaV3: vi.fn(),
  getOrdem: vi.fn(),
  resolveStoreWhatsAppCredentials: vi.fn(),
  createOrUpdateContact: vi.fn(),
  findOrCreateOpenConversation: vi.fn(),
  sendCloudApiTextAndRecord: vi.fn(),
  lerEmpresaTermoGarantiaV3: vi.fn(),
  prismaOsFindFirst: vi.fn(),
  prismaOsUpdateMany: vi.fn(),
  prismaMsgFindFirst: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/auth/guard-enterprise", () => ({ requireEnterpriseWith: mocks.requireEnterpriseWith }));
vi.mock("@/lib/operacoes/assert-active-store", () => ({ assertActiveStoreId: vi.fn() }));
vi.mock("./cliente-resolver", () => ({ resolverClienteOperacoesV3: mocks.resolverCliente }));
vi.mock("./nova-os-actions", () => ({ criarOSPreOrcamentoV3: mocks.criarOSPreOrcamento }));
vi.mock("./orcamento-actions", () => ({
  gerarOrcamentoDaOS: mocks.gerarOrcamentoDaOS,
  salvarOrcamentoV3: mocks.salvarOrcamentoV3,
  aprovarOrcamentoV3: mocks.aprovarOrcamentoV3,
  recusarOrcamentoV3: mocks.recusarOrcamentoV3,
}));
vi.mock("./comercial-pre-os-actions", () => ({
  marcarOrcamentoPreOsV3: mocks.marcarOrcamentoPreOsV3,
  atualizarStatusComercialV3: mocks.atualizarStatusComercialV3,
}));
vi.mock("./orcamento-envio-actions", () => ({ enviarOrcamentoPorCanalV3: mocks.enviarOrcamentoPorCanalV3 }));
vi.mock("./status-actions", () => ({ aplicarTransicaoStatusV3: mocks.aplicarTransicaoStatusV3 }));
vi.mock("./compensacao-os", () => ({ compensarOSIncompletaV3: mocks.compensarOSIncompletaV3 }));
vi.mock("@/app/actions/ordens", () => ({ getOrdem: mocks.getOrdem }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    ordemServico: {
      findFirst: (...args: unknown[]) => mocks.prismaOsFindFirst(...args),
      updateMany: (...args: unknown[]) => mocks.prismaOsUpdateMany(...args),
    },
    whatsAppMessage: {
      findFirst: (...args: unknown[]) => mocks.prismaMsgFindFirst(...args),
    },
  },
}));
vi.mock("./garantia-empresa-server", () => ({ lerEmpresaTermoGarantiaV3: mocks.lerEmpresaTermoGarantiaV3 }));
vi.mock("@/lib/whatsapp/store-credentials", () => ({ resolveStoreWhatsAppCredentials: mocks.resolveStoreWhatsAppCredentials }));
vi.mock("@/lib/whatsapp/whatsapp-service", () => ({
  createOrUpdateContact: mocks.createOrUpdateContact,
  findOrCreateOpenConversation: mocks.findOrCreateOpenConversation,
  sendCloudApiTextAndRecord: mocks.sendCloudApiTextAndRecord,
  WhatsAppPostSendPersistError: class WhatsAppPostSendPersistError extends Error {
    readonly wamid: string;
    readonly conversationId: string;
    readonly causeError: unknown;
    constructor(message: string, opts: { wamid: string; conversationId: string; causeError: unknown }) {
      super(message);
      this.name = "WhatsAppPostSendPersistError";
      this.wamid = opts.wamid;
      this.conversationId = opts.conversationId;
      this.causeError = opts.causeError;
    }
  },
}));

import {
  aprovarOrcamentoComercialV3,
  confirmarEnvioManualOrcamentoV3,
  criarOrcamentoDiretoV3,
  enviarOrcamentoWhatsAppIntegradoV3,
  verificarWhatsAppOrcamentoV3,
} from "./orcamento-direto-actions";
import { novoServicoItemDiretoV3 } from "./orcamento-direto-model";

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
    servicos: [{ id: "s1", descricao: "Troca de tela", valor: 450, custoV3: 200, garantiaDiasV3: 90, garantiaModeloId: "tela" }],
    pecas: [],
  },
  comercialV4: { tipo: "orcamento_pre_os", statusComercial: "rascunho" },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "u1", name: "Atendente" } });
  mocks.requireEnterpriseWith.mockResolvedValue({ ok: true, permissions: { operacoes: { verCustos: false } } });
  mocks.lerEmpresaTermoGarantiaV3.mockResolvedValue({ nome: "Loja 1 - RafaCell", cnpj: "não informado", telefone: "não informado", email: "não informado" });
  mocks.prismaOsFindFirst.mockResolvedValue(null);
  mocks.prismaOsUpdateMany.mockResolvedValue({ count: 1 });
  mocks.prismaMsgFindFirst.mockResolvedValue(null);
});

describe("orcamento-direto-actions", () => {
  it("cria pré-OS materializada em rascunho e redige custos quando verCustos=false", async () => {
    mocks.resolverCliente.mockResolvedValue({ id: "c1", nome: "Maria", telefone: "11988887777" });
    mocks.criarOSPreOrcamento.mockResolvedValue({ os: { id: "os-1", codigo: "OS-001" } });
    mocks.gerarOrcamentoDaOS.mockResolvedValue(OS_MOCK);
    mocks.salvarOrcamentoV3.mockResolvedValue(OS_MOCK);
    mocks.marcarOrcamentoPreOsV3.mockResolvedValue(OS_MOCK);

    const res = await criarOrcamentoDiretoV3("loja-a", {
      cliente: { modo: "novo", nome: "Maria", telefone: "11988887777" },
      origemAtendimento: "whatsapp",
      aparelho: { marca: "Apple", modelo: "iPhone 13" },
      defeitoRelatado: "",
      servicos: [
        novoServicoItemDiretoV3({
          descricao: "Troca de tela",
          valor: 450,
          custoV3: 200,
          garantiaModeloId: "tela",
          garantiaNaturezaV3: "duravel",
          garantiaDiasV3: 90,
          prazoTextoV3: "2h",
        }),
      ],
      pecas: [],
      grupos: [],
      desconto: 0,
      validadeDias: 7,
      dataPropostaDia: "2026-12-28",
    });

    expect(res.osId).toBe("os-1");
    // Sem custo enviado ao salvar quando !podeVerCustos
    const salvarArgs = mocks.salvarOrcamentoV3.mock.calls[0]![2];
    expect(salvarArgs.servicos[0].custoV3).toBeUndefined();
    // Sem custo devolvido na resposta quando !podeVerCustos
    expect((res.os.orcamento?.servicos[0] as unknown as Record<string, unknown>)?.custoV3).toBeUndefined();
  });

  it("compensa (cancela OS) quando salvarOrcamentoV3 falha após criar a pré-OS", async () => {
    mocks.resolverCliente.mockResolvedValue({ id: "c1", nome: "Maria" });
    mocks.criarOSPreOrcamento.mockResolvedValue({ os: { id: "os-99", codigo: "OS-099" } });
    mocks.gerarOrcamentoDaOS.mockResolvedValue(OS_MOCK);
    mocks.salvarOrcamentoV3.mockRejectedValue(new Error("Falha sintética"));
    mocks.aplicarTransicaoStatusV3.mockResolvedValue({});

    await expect(
      criarOrcamentoDiretoV3("loja-a", {
        cliente: { modo: "existente", clienteId: "c1", nome: "Maria" },
        origemAtendimento: "whatsapp",
        aparelho: { marca: "Apple", modelo: "iPhone 13" },
        defeitoRelatado: "Tela",
        servicos: [novoServicoItemDiretoV3({ descricao: "Troca de tela", valor: 450, garantiaModeloId: "tela", garantiaDiasV3: 90 })],
        pecas: [],
        grupos: [],
        desconto: 0,
        validadeDias: 7,
      }),
    ).rejects.toThrow("Falha sintética");

    expect(mocks.aplicarTransicaoStatusV3).toHaveBeenCalledWith("loja-a", "os-99", "cancelada", expect.anything());
  });

  it("WhatsApp integrado retorna fallbackManual=true e NÃO altera status quando não há credenciais", async () => {
    mocks.resolveStoreWhatsAppCredentials.mockResolvedValue(null);
    const check = await verificarWhatsAppOrcamentoV3("loja-a");
    expect(check.disponivel).toBe(false);

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.fallbackManual).toBe(true);
    expect(mocks.enviarOrcamentoPorCanalV3).not.toHaveBeenCalled();
  });

  it("WhatsApp integrado NÃO altera status se Meta não retornar wamid", async () => {
    mocks.resolveStoreWhatsAppCredentials.mockResolvedValue({ phoneNumberId: "123", accessToken: "tok" });
    mocks.getOrdem.mockResolvedValue(OS_MOCK);
    mocks.createOrUpdateContact.mockResolvedValue({ id: "ct-1" });
    mocks.findOrCreateOpenConversation.mockResolvedValue({ id: "cv-1" });
    mocks.sendCloudApiTextAndRecord.mockResolvedValue({ message: { id: "m1" }, wamid: "" });

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(false);
    expect(mocks.enviarOrcamentoPorCanalV3).not.toHaveBeenCalled();
  });

  it("WhatsApp integrado confirma envio somente com wamid", async () => {
    mocks.resolveStoreWhatsAppCredentials.mockResolvedValue({ phoneNumberId: "123", accessToken: "tok" });
    mocks.getOrdem.mockResolvedValue(OS_MOCK);
    mocks.createOrUpdateContact.mockResolvedValue({ id: "ct-1" });
    mocks.findOrCreateOpenConversation.mockResolvedValue({ id: "cv-1" });
    mocks.sendCloudApiTextAndRecord.mockResolvedValue({ message: { id: "m1" }, wamid: "wamid.HBgM123" });
    mocks.enviarOrcamentoPorCanalV3.mockResolvedValue({ ok: true, reenvio: false, avisoRegistro: false, os: OS_MOCK });
    mocks.atualizarStatusComercialV3.mockResolvedValue(OS_MOCK);

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.estado).toBe("enviado");
      expect(res.wamid).toBe("wamid.HBgM123");
    }
    expect(mocks.enviarOrcamentoPorCanalV3).toHaveBeenCalledWith("loja-a", "os-1", "whatsapp");
  });

  it("WhatsApp integrado: se Meta confirma wamid mas registro no banco falha, retorna enviado_registro_pendente sem incentivar reenvio", async () => {
    mocks.resolveStoreWhatsAppCredentials.mockResolvedValue({ phoneNumberId: "123", accessToken: "tok" });
    mocks.getOrdem.mockResolvedValue(OS_MOCK);
    mocks.createOrUpdateContact.mockResolvedValue({ id: "ct-1" });
    mocks.findOrCreateOpenConversation.mockResolvedValue({ id: "cv-1" });
    mocks.sendCloudApiTextAndRecord.mockResolvedValue({ message: { id: "m1" }, wamid: "wamid.HBgM999" });
    mocks.enviarOrcamentoPorCanalV3.mockRejectedValue(new Error("Falha transitória no Postgres"));

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.estado).toBe("enviado_registro_pendente");
      expect(res.wamid).toBe("wamid.HBgM999");
      expect(res.avisoRegistro).toBe(true);
      if (res.estado === "enviado_registro_pendente") {
        expect(res.mensagem).toContain("wamid.HBgM999");
        expect(res.mensagem).toMatch(/Não reenvie/i);
        expect(res.mensagem).not.toMatch(/wa\.me/i);
        expect(res.mensagem).not.toMatch(/status do orçamento não foi alterado/i);
      }
    }
  });

  it("WhatsApp integrado: chamadas concorrentes no mesmo processo disparam apenas 1 envio à Meta", async () => {
    mocks.resolveStoreWhatsAppCredentials.mockResolvedValue({ phoneNumberId: "123", accessToken: "tok" });
    mocks.getOrdem.mockResolvedValue(OS_MOCK);
    mocks.createOrUpdateContact.mockResolvedValue({ id: "ct-1" });
    mocks.findOrCreateOpenConversation.mockResolvedValue({ id: "cv-1" });

    let liberarMeta!: (v: unknown) => void;
    mocks.sendCloudApiTextAndRecord.mockReturnValue(
      new Promise((resolve) => {
        liberarMeta = resolve;
      }),
    );
    mocks.enviarOrcamentoPorCanalV3.mockResolvedValue({ ok: true, reenvio: false, avisoRegistro: false, os: OS_MOCK });
    mocks.atualizarStatusComercialV3.mockResolvedValue(OS_MOCK);

    const p1 = enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    const p2 = enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");

    const r2 = await p2;
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.codigo).toBe("concorrencia");
      expect(r2.fallbackManual).toBe(false);
    }

    liberarMeta({ message: { id: "m1" }, wamid: "wamid.CONC1" });
    const r1 = await p1;
    expect(r1.ok).toBe(true);
    expect(mocks.sendCloudApiTextAndRecord).toHaveBeenCalledTimes(1);
  });

  it("WhatsApp integrado: lease distribuído CAS ativo bloqueia envio concorrente entre abas/sessões", async () => {
    mocks.resolveStoreWhatsAppCredentials.mockResolvedValue({ phoneNumberId: "123", accessToken: "tok" });
    mocks.getOrdem.mockResolvedValue(OS_MOCK);
    mocks.prismaOsFindFirst.mockResolvedValue({
      updatedAt: new Date("2026-12-28T12:00:00.000Z"),
      payload: {
        envioWaLockV3: {
          token: "outro-processo",
          expiraEm: new Date(Date.now() + 30_000).toISOString(),
        },
      },
    });

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.codigo).toBe("concorrencia");
      expect(res.fallbackManual).toBe(false);
    }
    expect(mocks.sendCloudApiTextAndRecord).not.toHaveBeenCalled();
  });

  it("WhatsApp integrado: tentativa repetida com wamid recente reconcilia rascunho sem reenviar na Meta", async () => {
    mocks.resolveStoreWhatsAppCredentials.mockResolvedValue({ phoneNumberId: "123", accessToken: "tok" });
    mocks.getOrdem.mockResolvedValue(OS_MOCK);
    mocks.createOrUpdateContact.mockResolvedValue({ id: "ct-1" });
    mocks.findOrCreateOpenConversation.mockResolvedValue({ id: "cv-1" });
    mocks.prismaMsgFindFirst.mockResolvedValue({ externalMessageId: "wamid.RECENTE1" });
    mocks.enviarOrcamentoPorCanalV3.mockResolvedValue({ ok: true, reenvio: false, avisoRegistro: false, os: OS_MOCK });
    mocks.atualizarStatusComercialV3.mockResolvedValue(OS_MOCK);

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.estado).toBe("enviado");
      expect(res.wamid).toBe("wamid.RECENTE1");
      if (res.estado === "enviado") expect(res.reconciliado).toBe(true);
    }
    expect(mocks.sendCloudApiTextAndRecord).not.toHaveBeenCalled();
    expect(mocks.enviarOrcamentoPorCanalV3).toHaveBeenCalledWith("loja-a", "os-1", "whatsapp");
  });

  it("WhatsApp integrado: tentativa repetida com orçamento já enviado e wamid recente bloqueia duplicidade", async () => {
    mocks.resolveStoreWhatsAppCredentials.mockResolvedValue({ phoneNumberId: "123", accessToken: "tok" });
    mocks.getOrdem.mockResolvedValue({
      ...OS_MOCK,
      orcamento: { ...OS_MOCK.orcamento, status: "enviado" },
    });
    mocks.createOrUpdateContact.mockResolvedValue({ id: "ct-1" });
    mocks.findOrCreateOpenConversation.mockResolvedValue({ id: "cv-1" });
    mocks.prismaMsgFindFirst.mockResolvedValue({ externalMessageId: "wamid.RECENTE2" });

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.codigo).toBe("duplicado_recente");
      expect(res.fallbackManual).toBe(false);
      expect(res.wamidExistente).toBe("wamid.RECENTE2");
    }
    expect(mocks.sendCloudApiTextAndRecord).not.toHaveBeenCalled();
    expect(mocks.enviarOrcamentoPorCanalV3).not.toHaveBeenCalled();
  });

  it("WhatsApp integrado: se updateMany CAS perde corrida (count=0), não chama Meta", async () => {
    mocks.resolveStoreWhatsAppCredentials.mockResolvedValue({ phoneNumberId: "123", accessToken: "tok" });
    mocks.getOrdem.mockResolvedValue(OS_MOCK);
    mocks.prismaOsFindFirst.mockResolvedValue({
      updatedAt: new Date("2026-12-28T12:00:00.000Z"),
      payload: {},
    });
    mocks.prismaOsUpdateMany.mockResolvedValue({ count: 0 });

    const res = await enviarOrcamentoWhatsAppIntegradoV3("loja-a", "os-1");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.codigo).toBe("concorrencia");
      expect(res.fallbackManual).toBe(false);
    }
    expect(mocks.sendCloudApiTextAndRecord).not.toHaveBeenCalled();
  });

  it("confirmação manual explicitamente marca enviado", async () => {
    mocks.enviarOrcamentoPorCanalV3.mockResolvedValue({ ok: true, reenvio: false, avisoRegistro: false, os: OS_MOCK });
    mocks.atualizarStatusComercialV3.mockResolvedValue(OS_MOCK);
    mocks.getOrdem.mockResolvedValue(OS_MOCK);

    const res = await confirmarEnvioManualOrcamentoV3("loja-a", "os-1", "whatsapp");
    expect(res.ok).toBe(true);
    expect(mocks.enviarOrcamentoPorCanalV3).toHaveBeenCalledWith("loja-a", "os-1", "whatsapp");
    expect(mocks.atualizarStatusComercialV3).toHaveBeenCalledWith("loja-a", "os-1", "enviado");
  });

  it("aprovação comercial sincroniza pré-OS sem converter automaticamente em OS", async () => {
    const aprovada = {
      ...OS_MOCK,
      orcamento: { ...OS_MOCK.orcamento, status: "aprovado" },
    };
    mocks.aprovarOrcamentoV3.mockResolvedValue(aprovada);
    mocks.atualizarStatusComercialV3.mockResolvedValue({ ...aprovada, comercialV4: { tipo: "orcamento_pre_os", statusComercial: "aprovado" } });
    mocks.getOrdem.mockResolvedValue({ ...aprovada, comercialV4: { tipo: "orcamento_pre_os", statusComercial: "aprovado" } });

    const res = await aprovarOrcamentoComercialV3("loja-a", "os-1");
    expect(res.os.orcamento?.status).toBe("aprovado");
    expect(mocks.atualizarStatusComercialV3).toHaveBeenCalledWith("loja-a", "os-1", "aprovado", {});
  });
});
