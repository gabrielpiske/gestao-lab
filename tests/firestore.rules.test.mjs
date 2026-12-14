// tests/firestore.rules.test.mjs
//
// Suíte automatizada de testes para firestore.rules (LabTrack).
// Cobre os 4 perfis RBAC (ADMIN, DOCENTE, ALUNO, VISITANTE), usuários não
// autenticados, auto-cadastro, privacidade/LGPD, transações de estoque/kits,
// devolução por terceiros e travas de exclusão.

import { describe, it, before, after, beforeEach } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  Timestamp,
} from "firebase/firestore";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rulesPath = path.resolve(__dirname, "..", "firestore.rules");

const PROJECT_ID = "demo-labtrack";

let testEnv;

function parseEmulatorHostPort() {
  const hostEnv = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
  const [host, portStr] = hostEnv.split(":");
  return { host, port: Number(portStr || 8080) };
}

async function seedBaseData() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Timestamp.now();

    // Perfis dos 4 papéis + conta inativa
    await setDoc(doc(db, "users", "admin-1"), {
      name: "Admin Lab",
      email: "admin@senai.br",
      role: "ADMIN",
      active: true,
      createdAt: now,
    });
    await setDoc(doc(db, "users", "docente-1"), {
      name: "Prof. Gabriel",
      email: "docente@senai.br",
      role: "DOCENTE",
      active: true,
      createdAt: now,
    });
    await setDoc(doc(db, "users", "aluno-1"), {
      name: "Aluno Um",
      email: "aluno1@senai.br",
      role: "ALUNO",
      active: true,
      createdAt: now,
    });
    await setDoc(doc(db, "users", "aluno-2"), {
      name: "Aluno Dois",
      email: "aluno2@senai.br",
      role: "ALUNO",
      active: true,
      createdAt: now,
    });
    await setDoc(doc(db, "users", "visitante-1"), {
      name: "Visitante Consulta",
      email: "visitante@senai.br",
      role: "VISITANTE",
      active: true,
      createdAt: now,
    });
    await setDoc(doc(db, "users", "inativo-1"), {
      name: "Conta Inativa",
      email: "inativo@senai.br",
      role: "ALUNO",
      active: false,
      createdAt: now,
    });

    // Acervo base
    await setDoc(doc(db, "componentTypes", "type-resistor"), {
      name: "Resistor",
      description: "Resistores de filme metálico",
      icon: "bi-cpu",
      attributes: [],
      createdBy: "admin-1",
      createdAt: now,
    });

    await setDoc(doc(db, "components", "comp-1"), {
      componentTypeId: "type-resistor",
      componentTypeName: "Resistor 220R",
      internalCode: "RES-220",
      location: "Gaveta A1",
      quantity: 50,
      minQuantity: 10,
      critical: false,
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, "tools", "tool-avail"), {
      name: "Multímetro Fluke",
      status: "DISPONIVEL",
      currentLoan: null,
      createdAt: now,
    });

    await setDoc(doc(db, "tools", "tool-borrowed-a1"), {
      name: "Osciloscópio Tektronix",
      status: "EMPRESTADA",
      currentLoan: {
        loanId: "tloan-1",
        userId: "aluno-1",
        userName: "Aluno Um",
        borrowedAt: now,
        expectedReturnAt: null,
      },
      createdAt: now,
    });

    await setDoc(doc(db, "toolLoans", "tloan-1"), {
      toolId: "tool-borrowed-a1",
      toolName: "Osciloscópio Tektronix",
      userId: "aluno-1",
      userName: "Aluno Um",
      borrowedAt: now,
      expectedReturnAt: null,
      returnedAt: null,
      notes: "",
    });

    await setDoc(doc(db, "microcontrollers", "micro-avail"), {
      name: "ESP32 DevKit",
      family: "ESP32_ESP8266",
      status: "DISPONIVEL",
      currentLoan: null,
      createdAt: now,
    });

    await setDoc(doc(db, "kits", "kit-1"), {
      name: "Aula 01 - LEDs e Resistores",
      targetClass: "Eletrônica I",
      description: "Kit básico",
      items: [{ componentId: "comp-1", componentTypeName: "Resistor 220R", quantity: 5 }],
      createdBy: "docente-1",
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, "kitLoans", "kloan-a1"), {
      kitId: "kit-1",
      kitName: "Aula 01 - LEDs e Resistores",
      targetClass: "Eletrônica I",
      userId: "aluno-1",
      userName: "Aluno Um",
      items: [{ componentId: "comp-1", componentTypeName: "Resistor 220R", quantity: 5 }],
      borrowedAt: now,
      expectedReturnAt: null,
      returnedAt: null,
      status: "ATIVO",
      notes: "",
    });

    await setDoc(doc(db, "stockMovements", "mov-1"), {
      componentId: "comp-1",
      componentTypeName: "Resistor 220R",
      type: "ENTRADA",
      reason: "COMPRA",
      quantity: 50,
      userId: "docente-1",
      userName: "Prof. Gabriel",
      occurredAt: now,
    });
  });
}

describe("LabTrack Firestore Security Rules", () => {
  before(async () => {
    const { host, port } = parseEmulatorHostPort();
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host,
        port,
        rules: fs.readFileSync(rulesPath, "utf8"),
      },
    });
  });

  after(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await seedBaseData();
  });

  it("bloqueia acesso não autenticado e usuários desativados", async () => {
    const unauthDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(unauthDb, "components", "comp-1")));
    await assertFails(getDoc(doc(unauthDb, "tools", "tool-avail")));

    const inactiveDb = testEnv.authenticatedContext("inativo-1").firestore();
    await assertFails(getDoc(doc(inactiveDb, "components", "comp-1")));
    await assertFails(getDoc(doc(inactiveDb, "kits", "kit-1")));
  });

  it("permite auto-cadastro apenas como VISITANTE ativo e impede auto-promoção", async () => {
    const newUserDb = testEnv.authenticatedContext("novo-uid").firestore();

    // Tentativa de auto-cadastro já como ADMIN deve falhar
    await assertFails(
      setDoc(doc(newUserDb, "users", "novo-uid"), {
        name: "Hacker",
        email: "hacker@teste.com",
        role: "ADMIN",
        active: true,
        createdAt: Timestamp.now(),
      })
    );

    // Auto-cadastro legítimo como VISITANTE deve passar
    await assertSucceeds(
      setDoc(doc(newUserDb, "users", "novo-uid"), {
        name: "Novo Estudante",
        email: "estudante@senai.br",
        role: "VISITANTE",
        active: true,
        createdAt: Timestamp.now(),
      })
    );

    // Usuário comum pode editar o próprio nome, mas nunca o próprio papel
    await assertSucceeds(updateDoc(doc(newUserDb, "users", "novo-uid"), { name: "Estudante Atualizado" }));
    await assertFails(updateDoc(doc(newUserDb, "users", "novo-uid"), { role: "ALUNO" }));
  });

  it("protege privacidade (LGPD): VISITANTE lê catálogo, mas não lê movimentações nem empréstimos de terceiros", async () => {
    const visitorDb = testEnv.authenticatedContext("visitante-1").firestore();

    // Leitura do catálogo permitida
    await assertSucceeds(getDoc(doc(visitorDb, "componentTypes", "type-resistor")));
    await assertSucceeds(getDoc(doc(visitorDb, "components", "comp-1")));
    await assertSucceeds(getDoc(doc(visitorDb, "tools", "tool-avail")));
    await assertSucceeds(getDoc(doc(visitorDb, "microcontrollers", "micro-avail")));
    await assertSucceeds(getDoc(doc(visitorDb, "kits", "kit-1")));

    // Leitura de trilhas de usuários bloqueada
    await assertFails(getDoc(doc(visitorDb, "stockMovements", "mov-1")));
    await assertFails(getDoc(doc(visitorDb, "toolLoans", "tloan-1")));
    await assertFails(getDoc(doc(visitorDb, "kitLoans", "kloan-a1")));
    await assertFails(getDoc(doc(visitorDb, "users", "aluno-1")));
  });

  it("restringe ALUNO: movimenta estoque e retira/devolve próprios empréstimos, sem editar/excluir catálogo ou Kits", async () => {
    const aluno1Db = testEnv.authenticatedContext("aluno-1").firestore();
    const aluno2Db = testEnv.authenticatedContext("aluno-2").firestore();
    const now = Timestamp.now();

    // ALUNO NÃO pode criar, editar metadados nem excluir componentes, ferramentas, placas ou kits
    await assertFails(
      setDoc(doc(aluno1Db, "components", "comp-hack"), {
        quantity: 10,
        minQuantity: 2,
        critical: false,
      })
    );
    await assertFails(updateDoc(doc(aluno1Db, "components", "comp-1"), { location: "Gaveta Hack" }));
    await assertFails(deleteDoc(doc(aluno1Db, "components", "comp-1")));
    await assertFails(deleteDoc(doc(aluno1Db, "tools", "tool-avail")));
    await assertFails(
      setDoc(doc(aluno1Db, "kits", "kit-hack"), {
        name: "Kit Falso",
        items: [{ componentId: "comp-1", quantity: 1 }],
      })
    );

    // ALUNO PODE atualizar saldo de componente (quantity, critical, updatedAt) e registrar própria movimentação
    await assertSucceeds(
      updateDoc(doc(aluno1Db, "components", "comp-1"), {
        quantity: 45,
        critical: false,
        updatedAt: now,
      })
    );
    // Forjar flag critical errada ou quantidade negativa deve falhar
    await assertFails(
      updateDoc(doc(aluno1Db, "components", "comp-1"), {
        quantity: 45,
        critical: true, // minQuantity é 10, logo 45 <= 10 é false!
        updatedAt: now,
      })
    );
    await assertFails(
      updateDoc(doc(aluno1Db, "components", "comp-1"), {
        quantity: -1,
        critical: true,
        updatedAt: now,
      })
    );

    await assertSucceeds(
      setDoc(doc(aluno1Db, "stockMovements", "mov-aluno-1"), {
        componentId: "comp-1",
        componentTypeName: "Resistor 220R",
        type: "SAIDA",
        reason: "AULA_PRATICA",
        quantity: 5,
        userId: "aluno-1",
        userName: "Aluno Um",
        occurredAt: now,
      })
    );
    // Movimentações são imutáveis
    await assertFails(updateDoc(doc(aluno1Db, "stockMovements", "mov-1"), { quantity: 999 }));

    // ALUNO 2 NÃO pode devolver empréstimo do ALUNO 1 nem colocar ferramenta em MANUTENCAO
    await assertFails(
      updateDoc(doc(aluno2Db, "tools", "tool-borrowed-a1"), {
        status: "DISPONIVEL",
        currentLoan: null,
      })
    );
    await assertFails(updateDoc(doc(aluno2Db, "toolLoans", "tloan-1"), { returnedAt: now }));
    await assertFails(
      updateDoc(doc(aluno2Db, "kitLoans", "kloan-a1"), {
        status: "DEVOLVIDO",
        returnedAt: now,
      })
    );
    await assertFails(updateDoc(doc(aluno1Db, "tools", "tool-avail"), { status: "MANUTENCAO" }));

    // ALUNO 1 PODE retirar ferramenta disponível e devolver o seu próprio empréstimo
    await assertSucceeds(
      updateDoc(doc(aluno1Db, "tools", "tool-avail"), {
        status: "EMPRESTADA",
        currentLoan: {
          loanId: "tloan-new",
          userId: "aluno-1",
          userName: "Aluno Um",
          borrowedAt: now,
          expectedReturnAt: null,
        },
      })
    );
    await assertSucceeds(
      updateDoc(doc(aluno1Db, "tools", "tool-borrowed-a1"), {
        status: "DISPONIVEL",
        currentLoan: null,
      })
    );
    await assertSucceeds(
      updateDoc(doc(aluno1Db, "toolLoans", "tloan-1"), {
        returnedAt: now,
        returnedByUid: "aluno-1",
        returnedByName: "Aluno Um",
      })
    );

    // ALUNO NÃO pode gravar userEmail em kitLoans (LGPD)
    await assertFails(
      setDoc(doc(aluno1Db, "kitLoans", "kloan-pii"), {
        kitId: "kit-1",
        kitName: "Aula 01",
        userId: "aluno-1",
        userName: "Aluno Um",
        userEmail: "aluno1@senai.br",
        items: [{ componentId: "comp-1", quantity: 1 }],
        borrowedAt: now,
        returnedAt: null,
        status: "ATIVO",
      })
    );
    // Sem userEmail, a retirada de kit pelo ALUNO é permitida
    await assertSucceeds(
      setDoc(doc(aluno1Db, "kitLoans", "kloan-ok"), {
        kitId: "kit-1",
        kitName: "Aula 01",
        userId: "aluno-1",
        userName: "Aluno Um",
        items: [{ componentId: "comp-1", quantity: 1 }],
        borrowedAt: now,
        returnedAt: null,
        status: "ATIVO",
      })
    );
  });

  it("garante autonomia de bancada ao DOCENTE (CRUD acervo, status MANUTENCAO e devolução de terceiros com baixa)", async () => {
    const docenteDb = testEnv.authenticatedContext("docente-1").firestore();
    const now = Timestamp.now();

    // DOCENTE pode colocar ferramenta disponível em MANUTENCAO e excluir ferramenta disponível
    await assertSucceeds(updateDoc(doc(docenteDb, "tools", "tool-avail"), { status: "MANUTENCAO" }));

    // DOCENTE (assim como ADMIN) NÃO pode excluir equipamento enquanto status == EMPRESTADA
    await assertFails(deleteDoc(doc(docenteDb, "tools", "tool-borrowed-a1")));

    // DOCENTE PODE registrar devolução de ferramenta e de Kit retirados pelo Aluno 1 (incluindo baixa/avaria)
    await assertSucceeds(
      updateDoc(doc(docenteDb, "tools", "tool-borrowed-a1"), {
        status: "DISPONIVEL",
        currentLoan: null,
      })
    );
    await assertSucceeds(
      updateDoc(doc(docenteDb, "toolLoans", "tloan-1"), {
        returnedAt: now,
        returnedByUid: "docente-1",
        returnedByName: "Prof. Gabriel",
      })
    );

    // Devolução do Kit do Aluno 1 pelo Docente com 2 baixas/avarias (3 de 5 retornados)
    await assertSucceeds(
      setDoc(doc(docenteDb, "stockMovements", "mov-return-kit"), {
        componentId: "comp-1",
        componentTypeName: "Resistor 220R",
        type: "ENTRADA",
        reason: "Devolução de Kit: Aula 01 - LEDs e Resistores",
        quantity: 3,
        notes: "Devolvido por Prof. Gabriel (retirado por Aluno Um) — retornados 3/5 (2 baixa/avaria)",
        userId: "docente-1",
        userName: "Prof. Gabriel",
        occurredAt: now,
      })
    );
    await assertSucceeds(
      updateDoc(doc(docenteDb, "kitLoans", "kloan-a1"), {
        status: "DEVOLVIDO",
        returnedAt: now,
        returnedByUid: "docente-1",
        returnedByName: "Prof. Gabriel",
        returnedItems: [
          { componentId: "comp-1", componentTypeName: "Resistor 220R", borrowedQty: 5, returnedQty: 3, lostQty: 2 },
        ],
        hasLoss: true,
        totalLostCount: 2,
        returnNotes: "2 resistores queimados na bancada",
      })
    );

    // DOCENTE NÃO pode alterar componentTypes nem gerenciar users (exclusivo ADMIN)
    await assertFails(
      setDoc(doc(docenteDb, "componentTypes", "type-novo"), {
        name: "Capacitor",
        attributes: [],
      })
    );
    await assertFails(updateDoc(doc(docenteDb, "users", "visitante-1"), { role: "ALUNO" }));
  });

  it("permite governança ao ADMIN (tipos e usuários) impedindo auto-rebaixamento ou auto-exclusão", async () => {
    const adminDb = testEnv.authenticatedContext("admin-1").firestore();

    await assertSucceeds(
      setDoc(doc(adminDb, "componentTypes", "type-cap"), {
        name: "Capacitor",
        description: "Eletrolíticos e cerâmicos",
        attributes: [],
      })
    );
    await assertSucceeds(updateDoc(doc(adminDb, "users", "visitante-1"), { role: "ALUNO" }));
    await assertSucceeds(updateDoc(doc(adminDb, "users", "aluno-2"), { active: false }));

    // Admin não pode se auto-rebaixar, se auto-desativar ou se auto-excluir
    await assertFails(updateDoc(doc(adminDb, "users", "admin-1"), { role: "DOCENTE" }));
    await assertFails(updateDoc(doc(adminDb, "users", "admin-1"), { active: false }));
    await assertFails(deleteDoc(doc(adminDb, "users", "admin-1")));
  });

  it("valida o esquema padronizado de gavetas, especificações, tipos preset e categorias de ferramentas", async () => {
    const adminDb = testEnv.authenticatedContext("admin-1").firestore();
    const docenteDb = testEnv.authenticatedContext("docente-1").firestore();
    const aluno1Db = testEnv.authenticatedContext("aluno-1").firestore();
    const now = Timestamp.now();

    // ADMIN pode criar Tipo Padronizado com presetKey
    await assertSucceeds(
      setDoc(doc(adminDb, "componentTypes", "type-cap-std"), {
        name: "Capacitor",
        description: "Capacitores padronizados",
        icon: "bi-battery-charging",
        presetKey: "CAPACITOR",
        attributes: [],
        createdBy: "admin-1",
        createdAt: now,
      })
    );

    // DOCENTE pode cadastrar componente com múltiplas gavetas, armário opcional e especificação gerada
    await assertSucceeds(
      setDoc(doc(docenteDb, "components", "comp-cap-100uf"), {
        componentTypeId: "type-cap-std",
        componentTypeName: "Capacitor",
        name: "Eletrolítico · 100 µF · 25V",
        markingCode: null,
        searchTokens: "capacitor eletrolitico 100 uf 25v gaveta 11 gaveta 12",
        cabinet: null,
        drawers: ["11", "12"],
        primaryDrawer: 11,
        location: "Gavetas 11, 12",
        quantity: 40,
        minQuantity: 5,
        critical: false,
        attributes: { dielectric: "opt_eletrolitico", capacitance: "100", unit: "opt_uf", voltage: "opt_25v" },
        createdAt: now,
        updatedAt: now,
      })
    );

    // DOCENTE pode cadastrar ferramenta com categoria e localização estruturada (cabinet + shelfOrDrawer)
    await assertSucceeds(
      setDoc(doc(docenteDb, "tools", "tool-std-1"), {
        name: "Multímetro Digital True RMS",
        category: "INSTRUMENTACAO",
        cabinet: "Armário 1",
        shelfOrDrawer: "Prateleira 2",
        location: "Armário 1 · Prateleira 2",
        patrimonio: "PAT-201",
        condition: "NOVO",
        status: "DISPONIVEL",
        currentLoan: null,
        createdAt: now,
      })
    );

    // ALUNO pode dar baixa no componente padronizado e gravar componentName + componentLocation na movimentação
    await assertSucceeds(
      updateDoc(doc(aluno1Db, "components", "comp-cap-100uf"), {
        quantity: 38,
        critical: false,
        updatedAt: now,
      })
    );
    await assertSucceeds(
      setDoc(doc(aluno1Db, "stockMovements", "mov-std-1"), {
        componentId: "comp-cap-100uf",
        componentTypeName: "Capacitor",
        componentName: "Eletrolítico · 100 µF · 25V",
        componentLocation: "Gavetas 11, 12",
        type: "SAIDA",
        reason: "AULA_PRATICA",
        quantity: 2,
        userId: "aluno-1",
        userName: "Aluno Um",
        occurredAt: now,
      })
    );

    // ALUNO NÃO pode alterar gavetas, especificação nem categoria de ferramenta
    await assertFails(
      updateDoc(doc(aluno1Db, "components", "comp-cap-100uf"), {
        drawers: ["99"],
      })
    );
    await assertFails(
      updateDoc(doc(aluno1Db, "components", "comp-cap-100uf"), {
        name: "Capacitor adulterado",
      })
    );
    await assertFails(
      updateDoc(doc(aluno1Db, "tools", "tool-std-1"), {
        category: "SOLDAGEM",
      })
    );
  });

  it("protege a coleção cabinets com leitura para ativos, escrita restrita a Docente/Admin e validação de esquema", async () => {
    const adminDb = testEnv.authenticatedContext("admin-1").firestore();
    const docenteDb = testEnv.authenticatedContext("docente-1").firestore();
    const alunoDb = testEnv.authenticatedContext("aluno-1").firestore();
    const visitanteDb = testEnv.authenticatedContext("visitante-1").firestore();
    const inativoDb = testEnv.authenticatedContext("inativo-1").firestore();
    const unauthDb = testEnv.unauthenticatedContext().firestore();
    const now = Timestamp.now();

    const validCabinet = {
      name: "Armário 1",
      kind: "ARMARIO",
      slotPrefix: "PRATELEIRA",
      startNumber: 1,
      totalSlots: 6,
      columns: 3,
      sortOrder: 10,
      isDefaultDrawerUnit: false,
      description: "Armário de instrumentação",
      createdBy: "docente-1",
      createdByName: "Prof. Gabriel",
      createdAt: now,
      updatedAt: now,
    };

    // DOCENTE e ADMIN podem criar móvel válido
    await assertSucceeds(setDoc(doc(docenteDb, "cabinets", "cab-1"), validCabinet));
    await assertSucceeds(
      setDoc(doc(adminDb, "cabinets", "cab-default"), {
        ...validCabinet,
        name: "Gaveteiro Principal",
        kind: "GAVETEIRO",
        slotPrefix: "GAVETA",
        totalSlots: 72,
        columns: 8,
        isDefaultDrawerUnit: true,
        createdBy: "admin-1",
      })
    );

    // Todos os perfis ativos (inclusive ALUNO e VISITANTE) podem consultar os armários
    await assertSucceeds(getDoc(doc(alunoDb, "cabinets", "cab-1")));
    await assertSucceeds(getDoc(doc(visitanteDb, "cabinets", "cab-1")));

    // Não autenticado e conta inativa são bloqueados
    await assertFails(getDoc(doc(unauthDb, "cabinets", "cab-1")));
    await assertFails(getDoc(doc(inativoDb, "cabinets", "cab-1")));

    // ALUNO e VISITANTE NÃO podem criar, editar nem excluir armários
    await assertFails(setDoc(doc(alunoDb, "cabinets", "cab-hack"), validCabinet));
    await assertFails(setDoc(doc(visitanteDb, "cabinets", "cab-hack2"), validCabinet));
    await assertFails(updateDoc(doc(alunoDb, "cabinets", "cab-1"), { totalSlots: 12 }));
    await assertFails(deleteDoc(doc(alunoDb, "cabinets", "cab-1")));

    // Validação de esquema: rejeita totalSlots fora do limite (1..300) ou tipo inválido
    await assertFails(
      setDoc(doc(docenteDb, "cabinets", "cab-invalid-slots"), {
        ...validCabinet,
        totalSlots: 999,
      })
    );
    await assertFails(
      setDoc(doc(docenteDb, "cabinets", "cab-invalid-kind"), {
        ...validCabinet,
        kind: "ESTANTE_SOLTA",
      })
    );

    // Imutabilidade de createdBy / createdAt em update, mas atualização legítima permitida para DOCENTE
    await assertFails(
      updateDoc(doc(docenteDb, "cabinets", "cab-1"), {
        createdBy: "outro-uid",
      })
    );
    await assertSucceeds(
      updateDoc(doc(docenteDb, "cabinets", "cab-1"), {
        totalSlots: 8,
        updatedAt: Timestamp.now(),
      })
    );
    await assertSucceeds(deleteDoc(doc(docenteDb, "cabinets", "cab-1")));
  });
});
