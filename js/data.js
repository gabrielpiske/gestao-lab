// js/data.js
//
// Camada única de acesso ao Firestore. Mantém as páginas HTML/JS simples,
// concentrando aqui as regras de como os dados são lidos e gravados.

import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  setDoc,
  query,
  where,
  orderBy,
  limit as fsLimit,
  serverTimestamp,
  runTransaction,
  getCountFromServer,
  Timestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  STANDARD_COMPONENT_TYPES,
  getToolCategoryLabel,
  parseDrawersInput,
  formatComponentDisplayName,
  normalizeCabinetKey,
} from "./catalog-standards.js";

function uid() {
  return crypto.randomUUID();
}

const VALID_OPERATIONAL_STATUSES = ["DISPONIVEL", "MANUTENCAO", "INDISPONIVEL"];

/* ============================== TIPOS DE COMPONENTE ============================== */
// Cada tipo guarda seus atributos e as opções de cada atributo embutidos no
// próprio documento (array). Para um laboratório didático isso é bem mais
// simples de operar do que sub-coleções, e o documento nunca chega perto do
// limite de 1MB do Firestore.

const componentTypesCol = collection(db, "componentTypes");
const componentsCol = collection(db, "components");
const movementsCol = collection(db, "stockMovements");
const toolsCol = collection(db, "tools");
const toolLoansCol = collection(db, "toolLoans");
const microcontrollersCol = collection(db, "microcontrollers");
const microcontrollerLoansCol = collection(db, "microcontrollerLoans");
const kitsCol = collection(db, "kits");
const kitLoansCol = collection(db, "kitLoans");
const cabinetsCol = collection(db, "cabinets");
const usersCol = collection(db, "users");

export async function listComponentTypes() {
  const snap = await getDocs(query(componentTypesCol, orderBy("name")));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function getComponentType(id) {
  const snap = await getDoc(doc(db, "componentTypes", id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function createComponentType({ name, description, icon, presetKey, attributes }, user) {
  const payload = {
    name,
    description: description || "",
    icon: icon || "bi-box-seam",
    attributes: Array.isArray(attributes) ? attributes : [],
    createdBy: user.uid,
    createdByName: user.name,
    createdAt: serverTimestamp(),
  };
  if (presetKey) payload.presetKey = presetKey;
  return addDoc(componentTypesCol, payload);
}

/**
 * Semeia os 10 Tipos de Componente padronizados do laboratório de forma idempotente
 * (não duplica tipos já existentes com mesmo presetKey ou nome normalizado).
 */
export async function seedStandardComponentTypes(user) {
  const existing = await listComponentTypes();
  const existingKeys = new Set(existing.map((t) => t.presetKey).filter(Boolean));
  const existingNames = new Set(existing.map((t) => normalize(t.name)));

  let createdCount = 0;
  let skippedCount = 0;

  for (const preset of STANDARD_COMPONENT_TYPES) {
    if (existingKeys.has(preset.presetKey) || existingNames.has(normalize(preset.name))) {
      skippedCount += 1;
      continue;
    }
    await createComponentType(
      {
        name: preset.name,
        description: preset.description,
        icon: preset.icon,
        presetKey: preset.presetKey,
        attributes: preset.attributes,
      },
      user
    );
    createdCount += 1;
  }

  return { createdCount, skippedCount, totalPresets: STANDARD_COMPONENT_TYPES.length };
}

export async function updateComponentType(id, patch) {
  await updateDoc(doc(db, "componentTypes", id), patch);
}

export async function deleteComponentType(id) {
  const usedCountSnap = await getCountFromServer(
    query(componentsCol, where("componentTypeId", "==", id))
  );
  const usedCount = usedCountSnap.data().count;
  if (usedCount > 0) {
    throw new Error(
      `Não é possível excluir este tipo pois existem ${usedCount} componente(s) cadastrado(s) utilizando-o.`
    );
  }
  await deleteDoc(doc(db, "componentTypes", id));
}

export async function addAttribute(typeId, { name, dataType, unit, required }) {
  const type = await getComponentType(typeId);
  const attribute = {
    id: uid(),
    name,
    dataType,
    unit: unit || null,
    required: !!required,
    sortOrder: type.attributes.length,
    options: [],
  };
  const attributes = [...type.attributes, attribute];
  await updateDoc(doc(db, "componentTypes", typeId), { attributes });
  return attribute;
}

export async function updateAttribute(typeId, attributeId, patch) {
  const type = await getComponentType(typeId);
  const attributes = type.attributes.map((a) => (a.id === attributeId ? { ...a, ...patch } : a));
  await updateDoc(doc(db, "componentTypes", typeId), { attributes });
}

export async function deleteAttribute(typeId, attributeId) {
  const type = await getComponentType(typeId);
  const attributes = type.attributes.filter((a) => a.id !== attributeId);
  await updateDoc(doc(db, "componentTypes", typeId), { attributes });
}

export async function addOption(typeId, attributeId, { value, label }) {
  const type = await getComponentType(typeId);
  const attributes = type.attributes.map((a) => {
    if (a.id !== attributeId) return a;
    const option = { id: uid(), value, label, sortOrder: a.options.length };
    return { ...a, options: [...a.options, option] };
  });
  await updateDoc(doc(db, "componentTypes", typeId), { attributes });
}

export async function deleteOption(typeId, attributeId, optionId) {
  const type = await getComponentType(typeId);
  const attributes = type.attributes.map((a) => {
    if (a.id !== attributeId) return a;
    return { ...a, options: a.options.filter((o) => o.id !== optionId) };
  });
  await updateDoc(doc(db, "componentTypes", typeId), { attributes });
}

/* ============================== COMPONENTES ============================== */

/** O Firestore não filtra texto livre nativamente; para o volume típico de um
 *  laboratório (algumas centenas/milhares de itens), carregamos e filtramos
 *  no cliente — simples e rápido o suficiente para este caso de uso. */
export async function listComponents({ typeId, availability, drawer, sortBy = "TYPE_ASC", q } = {}) {
  let constraints = [orderBy("componentTypeName")];
  if (typeId) constraints = [where("componentTypeId", "==", typeId), ...constraints];
  const snap = await getDocs(query(componentsCol, ...constraints));
  let items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  if (availability === "CRITICAL") items = items.filter((c) => c.critical);
  if (availability === "OUT_OF_STOCK") items = items.filter((c) => c.quantity === 0);
  if (availability === "IN_STOCK") items = items.filter((c) => c.quantity > 0);

  if (drawer) {
    const cleanDrawer = String(drawer).trim().toUpperCase().replace(/^0+(\d)/, "$1");
    items = items.filter((c) => {
      const compDrawers = Array.isArray(c.drawers) && c.drawers.length > 0
        ? c.drawers
        : parseDrawersInput(c.location || "").drawers;
      return compDrawers.includes(cleanDrawer);
    });
  }

  if (q) {
    const words = normalize(q).split(/\s+/).filter(Boolean);
    items = items.filter((c) => {
      const haystack = normalize(
        [
          c.componentTypeName,
          c.name,
          c.markingCode,
          c.searchTokens,
          c.internalCode,
          c.location,
          c.cabinet,
          ...(Array.isArray(c.drawers) ? c.drawers.map((d) => `gaveta ${d}`) : []),
          c.manufacturer,
          c.supplier,
          c.notes,
        ]
          .filter(Boolean)
          .join(" ")
      );
      return words.every((w) => haystack.includes(w));
    });
  }

  items.sort((a, b) => {
    if (sortBy === "DRAWER_ASC") {
      const dA = typeof a.primaryDrawer === "number" ? a.primaryDrawer : parseDrawersInput(a.location || "").primaryDrawer ?? Number.POSITIVE_INFINITY;
      const dB = typeof b.primaryDrawer === "number" ? b.primaryDrawer : parseDrawersInput(b.location || "").primaryDrawer ?? Number.POSITIVE_INFINITY;
      if (dA !== dB) return dA - dB;
    } else if (sortBy === "QTY_ASC") {
      if (a.quantity !== b.quantity) return a.quantity - b.quantity;
    }
    const typeCmp = String(a.componentTypeName || "").localeCompare(String(b.componentTypeName || ""), "pt-BR");
    if (typeCmp !== 0) return typeCmp;
    return String(a.name || a.internalCode || "").localeCompare(
      String(b.name || b.internalCode || ""),
      "pt-BR",
      { numeric: true }
    );
  });

  return items;
}

/**
 * Busca componentes já cadastrados do mesmo tipo com mesma especificação padronizada,
 * para alertar sobre duplicidade antes de criar um novo registro.
 */
export async function findDuplicateComponents({ componentTypeId, name, excludeId = null }) {
  if (!componentTypeId || !name) return [];
  const sameType = await listComponents({ typeId: componentTypeId });
  const stripParen = (s) => normalize(String(s || "").replace(/\([^)]*\)/g, "").trim());
  const targetCore = stripParen(name);
  const targetFull = normalize(name);

  return sameType.filter((c) => {
    if (excludeId && c.id === excludeId) return false;
    if (!c.name) return false;
    return normalize(c.name) === targetFull || (targetCore && stripParen(c.name) === targetCore);
  });
}

export async function getComponent(id) {
  const snap = await getDoc(doc(db, "components", id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function createComponent(data) {
  const quantity = Number(data.quantity ?? 0);
  const minQuantity = Number(data.minQuantity ?? 0);
  if (quantity < 0 || minQuantity < 0) {
    throw new Error("Quantidade e estoque mínimo não podem ser negativos.");
  }
  const critical = quantity <= minQuantity;
  return addDoc(componentsCol, {
    ...data,
    quantity,
    minQuantity,
    critical,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function updateComponent(id, patch) {
  const current = await getComponent(id);
  if (!current) throw new Error("Componente não encontrado.");
  const quantity = Number(patch.quantity ?? current.quantity);
  const minQuantity = Number(patch.minQuantity ?? current.minQuantity);
  if (quantity < 0 || minQuantity < 0) {
    throw new Error("Quantidade e estoque mínimo não podem ser negativos.");
  }
  await updateDoc(doc(db, "components", id), {
    ...patch,
    quantity,
    minQuantity,
    critical: quantity <= minQuantity,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteComponent(id) {
  const [kits, activeKitLoans] = await Promise.all([listKits(), listActiveKitLoans()]);

  const linkedActiveLoans = activeKitLoans.filter((l) =>
    (l.items || []).some((i) => i.componentId === id)
  );
  if (linkedActiveLoans.length > 0) {
    const names = linkedActiveLoans.map((l) => l.kitName).join(", ");
    throw new Error(
      `Não é possível excluir este componente pois há empréstimo(s) de kit ativo(s) vinculado(s): ${names}.`
    );
  }

  const linkedKits = kits.filter((k) => (k.items || []).some((i) => i.componentId === id));
  if (linkedKits.length > 0) {
    const names = linkedKits.map((k) => k.name).join(", ");
    throw new Error(
      `Não é possível excluir este componente pois ele faz parte do(s) kit(s): ${names}. Remova-o do kit primeiro.`
    );
  }

  await deleteDoc(doc(db, "components", id));
}

/* ============================== ESTOQUE (MOVIMENTAÇÕES) ============================== */

export async function listMovementsByComponent(componentId, max = 30) {
  const snap = await getDocs(
    query(movementsCol, where("componentId", "==", componentId), orderBy("occurredAt", "desc"), fsLimit(max))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function listRecentMovements(max = 30) {
  const snap = await getDocs(query(movementsCol, orderBy("occurredAt", "desc"), fsLimit(max)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/** Registra a movimentação e atualiza a quantidade do componente de forma
 *  atômica usando uma transação — evita corrida entre dois usuários dando
 *  baixa no mesmo componente ao mesmo tempo. */
export async function registerMovement(componentId, { type, reason, quantity, notes }, user) {
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error("A quantidade movimentada deve ser maior que zero.");
  }

  const componentRef = doc(db, "components", componentId);
  const movementRef = doc(movementsCol);

  await runTransaction(db, async (tx) => {
    const componentSnap = await tx.get(componentRef);
    if (!componentSnap.exists()) throw new Error("Componente não encontrado.");
    const component = componentSnap.data();

    const delta = type === "ENTRADA" ? qty : -qty;
    const newQuantity = component.quantity + delta;

    if (newQuantity < 0) {
      throw new Error(`Quantidade em estoque (${component.quantity}) insuficiente para esta saída.`);
    }

    tx.update(componentRef, {
      quantity: newQuantity,
      critical: newQuantity <= component.minQuantity,
      updatedAt: serverTimestamp(),
    });

    tx.set(movementRef, {
      componentId,
      componentTypeName: component.componentTypeName,
      componentName: component.name || null,
      componentLocation: component.location || null,
      componentInternalCode: component.internalCode || null,
      type,
      reason,
      quantity: qty,
      notes: notes || "",
      userId: user.uid,
      userName: user.name,
      occurredAt: serverTimestamp(),
    });
  });
}

/* ============================== FERRAMENTAS ============================== */

export async function listTools({ status, category, q } = {}) {
  let constraints = [orderBy("name")];
  if (status) constraints = [where("status", "==", status), ...constraints];
  const snap = await getDocs(query(toolsCol, ...constraints));
  let items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  if (category) {
    items = items.filter((t) => t.category === category);
  }

  if (q) {
    const words = normalize(q).split(/\s+/).filter(Boolean);
    items = items.filter((t) => {
      const haystack = normalize(
        [
          t.name,
          t.category,
          getToolCategoryLabel(t.category),
          t.manufacturer,
          t.model,
          t.patrimonio,
          t.location,
          t.cabinet,
          t.shelfOrDrawer,
          t.serialNumber,
        ]
          .filter(Boolean)
          .join(" ")
      );
      return words.every((w) => haystack.includes(w));
    });
  }

  return items;
}

export async function getTool(id) {
  const snap = await getDoc(doc(db, "tools", id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function createTool(data) {
  const initialStatus = VALID_OPERATIONAL_STATUSES.includes(data.status)
    ? data.status
    : "DISPONIVEL";
  return addDoc(toolsCol, {
    ...data,
    status: initialStatus,
    currentLoan: null,
    createdAt: serverTimestamp(),
  });
}

export async function updateTool(id, patch) {
  const current = await getTool(id);
  if (!current) throw new Error("Ferramenta não encontrada.");

  const nextPatch = { ...patch };
  if (current.status === "EMPRESTADA") {
    if (nextPatch.status && nextPatch.status !== "EMPRESTADA") {
      throw new Error(
        "Não é possível alterar o status operacional enquanto a ferramenta está emprestada. Registre a devolução primeiro."
      );
    }
    delete nextPatch.status;
    delete nextPatch.currentLoan;
  } else if (nextPatch.status) {
    if (!VALID_OPERATIONAL_STATUSES.includes(nextPatch.status)) {
      throw new Error("Status operacional inválido.");
    }
    nextPatch.currentLoan = null;
  }

  await updateDoc(doc(db, "tools", id), nextPatch);
}

export async function deleteTool(id) {
  const current = await getTool(id);
  if (!current) throw new Error("Ferramenta não encontrada.");
  if (current.status === "EMPRESTADA") {
    throw new Error(
      "Não é possível excluir uma ferramenta atualmente emprestada. Registre a devolução primeiro."
    );
  }
  await deleteDoc(doc(db, "tools", id));
}

export async function listLoanHistory(toolId, max = 20) {
  const snap = await getDocs(
    query(toolLoansCol, where("toolId", "==", toolId), orderBy("borrowedAt", "desc"), fsLimit(max))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function createLoan(toolId, { expectedReturnAt, notes }, user) {
  const toolRef = doc(db, "tools", toolId);
  const loanRef = doc(toolLoansCol);

  await runTransaction(db, async (tx) => {
    const toolSnap = await tx.get(toolRef);
    if (!toolSnap.exists()) throw new Error("Ferramenta não encontrada.");
    const tool = toolSnap.data();

    if (tool.status !== "DISPONIVEL") {
      throw new Error(`Ferramenta não está disponível (status atual: ${tool.status}).`);
    }

    const parsedDate = parseDateInput(expectedReturnAt);
    const expectedReturnTimestamp = parsedDate ? Timestamp.fromDate(parsedDate) : null;

    const loanData = {
      toolId,
      toolName: tool.name,
      userId: user.uid,
      userName: user.name,
      borrowedAt: serverTimestamp(),
      expectedReturnAt: expectedReturnTimestamp,
      returnedAt: null,
      notes: notes || "",
    };

    tx.set(loanRef, loanData);
    tx.update(toolRef, {
      status: "EMPRESTADA",
      currentLoan: {
        loanId: loanRef.id,
        userId: user.uid,
        userName: user.name,
        borrowedAt: Timestamp.now(),
        expectedReturnAt: expectedReturnTimestamp,
      },
    });
  });
}

export async function returnLoan(toolId, loanId, actorUser = null) {
  const toolRef = doc(db, "tools", toolId);
  const loanRef = doc(db, "toolLoans", loanId);

  await runTransaction(db, async (tx) => {
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) throw new Error("Empréstimo não encontrado.");
    if (loanSnap.data().returnedAt) throw new Error("Este empréstimo já foi devolvido.");

    const loanPatch = { returnedAt: serverTimestamp() };
    if (actorUser?.uid) {
      loanPatch.returnedByUid = actorUser.uid;
      loanPatch.returnedByName = actorUser.name || "";
    }

    tx.update(loanRef, loanPatch);
    tx.update(toolRef, { status: "DISPONIVEL", currentLoan: null });
  });
}

/* ============================== MICROCONTROLADORES ============================== */

export async function listMicrocontrollers({ status, family, q } = {}) {
  let constraints = [orderBy("name")];
  if (status) constraints = [where("status", "==", status), ...constraints];
  if (family) constraints = [where("family", "==", family), ...constraints];
  const snap = await getDocs(query(microcontrollersCol, ...constraints));
  let items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  if (q) {
    const needle = normalize(q);
    items = items.filter((m) =>
      [m.name, m.family, m.connectivity, m.patrimonio, m.model, m.manufacturer, m.location]
        .filter(Boolean)
        .some((f) => normalize(f).includes(needle))
    );
  }

  return items;
}

export async function getMicrocontroller(id) {
  const snap = await getDoc(doc(db, "microcontrollers", id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function createMicrocontroller(data) {
  const initialStatus = VALID_OPERATIONAL_STATUSES.includes(data.status)
    ? data.status
    : "DISPONIVEL";
  return addDoc(microcontrollersCol, {
    ...data,
    status: initialStatus,
    currentLoan: null,
    createdAt: serverTimestamp(),
  });
}

export async function updateMicrocontroller(id, patch) {
  const current = await getMicrocontroller(id);
  if (!current) throw new Error("Microcontrolador não encontrado.");

  const nextPatch = { ...patch };
  if (current.status === "EMPRESTADA") {
    if (nextPatch.status && nextPatch.status !== "EMPRESTADA") {
      throw new Error(
        "Não é possível alterar o status operacional enquanto o microcontrolador está emprestado. Registre a devolução primeiro."
      );
    }
    delete nextPatch.status;
    delete nextPatch.currentLoan;
  } else if (nextPatch.status) {
    if (!VALID_OPERATIONAL_STATUSES.includes(nextPatch.status)) {
      throw new Error("Status operacional inválido.");
    }
    nextPatch.currentLoan = null;
  }

  await updateDoc(doc(db, "microcontrollers", id), nextPatch);
}

export async function deleteMicrocontroller(id) {
  const current = await getMicrocontroller(id);
  if (!current) throw new Error("Microcontrolador não encontrado.");
  if (current.status === "EMPRESTADA") {
    throw new Error(
      "Não é possível excluir um microcontrolador atualmente emprestado. Registre a devolução primeiro."
    );
  }
  await deleteDoc(doc(db, "microcontrollers", id));
}

export async function listMicrocontrollerLoanHistory(microcontrollerId, max = 20) {
  const snap = await getDocs(
    query(
      microcontrollerLoansCol,
      where("microcontrollerId", "==", microcontrollerId),
      orderBy("borrowedAt", "desc"),
      fsLimit(max)
    )
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function createMicrocontrollerLoan(microcontrollerId, { expectedReturnAt, notes }, user) {
  const microcontrollerRef = doc(db, "microcontrollers", microcontrollerId);
  const loanRef = doc(microcontrollerLoansCol);

  await runTransaction(db, async (tx) => {
    const microSnap = await tx.get(microcontrollerRef);
    if (!microSnap.exists()) throw new Error("Microcontrolador não encontrado.");
    const micro = microSnap.data();

    if (micro.status !== "DISPONIVEL") {
      throw new Error(`Microcontrolador não está disponível (status atual: ${micro.status}).`);
    }

    const parsedDate = parseDateInput(expectedReturnAt);
    const expectedReturnTimestamp = parsedDate ? Timestamp.fromDate(parsedDate) : null;

    const loanData = {
      microcontrollerId,
      microcontrollerName: micro.name,
      userId: user.uid,
      userName: user.name,
      borrowedAt: serverTimestamp(),
      expectedReturnAt: expectedReturnTimestamp,
      returnedAt: null,
      notes: notes || "",
    };

    tx.set(loanRef, loanData);
    tx.update(microcontrollerRef, {
      status: "EMPRESTADA",
      currentLoan: {
        loanId: loanRef.id,
        userId: user.uid,
        userName: user.name,
        borrowedAt: Timestamp.now(),
        expectedReturnAt: expectedReturnTimestamp,
      },
    });
  });
}

export async function returnMicrocontrollerLoan(microcontrollerId, loanId, actorUser = null) {
  const microcontrollerRef = doc(db, "microcontrollers", microcontrollerId);
  const loanRef = doc(db, "microcontrollerLoans", loanId);

  await runTransaction(db, async (tx) => {
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) throw new Error("Empréstimo não encontrado.");
    if (loanSnap.data().returnedAt) throw new Error("Este empréstimo já foi devolvido.");

    const loanPatch = { returnedAt: serverTimestamp() };
    if (actorUser?.uid) {
      loanPatch.returnedByUid = actorUser.uid;
      loanPatch.returnedByName = actorUser.name || "";
    }

    tx.update(loanRef, loanPatch);
    tx.update(microcontrollerRef, { status: "DISPONIVEL", currentLoan: null });
  });
}

/* ============================== KITS DE AULAS PRÁTICAS ============================== */

export async function listKits({ q } = {}) {
  const snap = await getDocs(query(kitsCol, orderBy("name")));
  let items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  if (q) {
    const needle = normalize(q);
    items = items.filter((k) =>
      [k.name, k.description, k.targetClass]
        .filter(Boolean)
        .some((f) => normalize(f).includes(needle))
    );
  }

  return items;
}

export async function getKit(id) {
  const snap = await getDoc(doc(db, "kits", id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function getKitLoan(loanId) {
  const snap = await getDoc(doc(db, "kitLoans", loanId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function createKit({ name, description, targetClass, items }, user) {
  return addDoc(kitsCol, {
    name,
    description: description || "",
    targetClass: targetClass || "",
    items: items || [],
    createdBy: user.uid,
    createdByName: user.name,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function updateKit(id, patch) {
  await updateDoc(doc(db, "kits", id), {
    ...patch,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteKit(id) {
  const activeSnap = await getDocs(
    query(kitLoansCol, where("kitId", "==", id), where("status", "==", "ATIVO"), fsLimit(1))
  );
  if (!activeSnap.empty) {
    throw new Error(
      "Não é possível excluir um kit que possui retiradas em aberto. Registre a devolução antes de excluir."
    );
  }
  await deleteDoc(doc(db, "kits", id));
}

/**
 * Retira/reserva um kit com 1-Clique.
 * Executa uma transação no Firestore para garantir baixas no estoque de forma atômica.
 * Não armazena e-mail do usuário no documento de empréstimo (proteção de privacidade/LGPD).
 */
export async function borrowKit(kitId, { expectedReturnAt, notes }, user) {
  const kitRef = doc(db, "kits", kitId);
  const loanRef = doc(kitLoansCol);

  await runTransaction(db, async (tx) => {
    const kitSnap = await tx.get(kitRef);
    if (!kitSnap.exists()) throw new Error("Kit de aula não encontrado.");
    const kit = kitSnap.data();

    if (!kit.items || kit.items.length === 0) {
      throw new Error("Este kit não possui componentes vinculados.");
    }

    // 1. Ler todos os componentes vinculados de forma sequencial
    const componentSnaps = [];
    for (const item of kit.items) {
      const snap = await tx.get(doc(db, "components", item.componentId));
      componentSnaps.push(snap);
    }

    const stockUpdates = [];
    const movementRecords = [];

    for (let i = 0; i < kit.items.length; i++) {
      const item = kit.items[i];
      const compSnap = componentSnaps[i];

      if (!compSnap.exists()) {
        throw new Error(`Componente (ID: ${item.componentId}) do kit não foi encontrado no estoque.`);
      }

      const comp = compSnap.data();
      const needed = Number(item.quantity || 1);

      if (comp.quantity < needed) {
        const displayTitle = formatComponentDisplayName({
          componentTypeName: comp.componentTypeName || item.componentTypeName,
          name: comp.name || item.componentName,
        });
        throw new Error(
          `Estoque insuficiente para "${displayTitle}". Disponível: ${comp.quantity}, necessário: ${needed}.`
        );
      }

      const newQty = comp.quantity - needed;
      const critical = newQty <= comp.minQuantity;

      stockUpdates.push({
        ref: compSnap.ref,
        patch: {
          quantity: newQty,
          critical,
          updatedAt: serverTimestamp(),
        },
      });

      const movementRef = doc(movementsCol);
      movementRecords.push({
        ref: movementRef,
        data: {
          componentId: item.componentId,
          componentTypeName: comp.componentTypeName || item.componentTypeName || "Componente",
          componentName: comp.name || item.componentName || null,
          componentLocation: comp.location || item.location || null,
          componentInternalCode: comp.internalCode || item.internalCode || null,
          type: "SAIDA",
          reason: `Retirada de Kit: ${kit.name}`,
          quantity: needed,
          notes: notes || `Retirada via Kit (${user.name})`,
          userId: user.uid,
          userName: user.name,
          occurredAt: serverTimestamp(),
        },
      });
    }

    // 2. Atualizar componentes e criar movimentações de estoque
    for (const update of stockUpdates) {
      tx.update(update.ref, update.patch);
    }

    for (const mov of movementRecords) {
      tx.set(mov.ref, mov.data);
    }

    const parsedDate = parseDateInput(expectedReturnAt);
    const expectedReturnTimestamp = parsedDate ? Timestamp.fromDate(parsedDate) : null;

    // 3. Criar empréstimo do kit (sem userEmail por privacidade/LGPD)
    const kitLoanData = {
      kitId,
      kitName: kit.name,
      targetClass: kit.targetClass || "",
      userId: user.uid,
      userName: user.name,
      items: kit.items,
      borrowedAt: serverTimestamp(),
      expectedReturnAt: expectedReturnTimestamp,
      returnedAt: null,
      status: "ATIVO",
      notes: notes || "",
    };

    tx.set(loanRef, kitLoanData);
  });

  return loanRef.id;
}

/**
 * Devolve um kit (100% em 1-Clique ou com baixa parcial por avaria/consumo).
 * Registra as entradas no estoque em nome de quem efetivou a devolução (`actorUser`),
 * respeitando `request.resource.data.userId == request.auth.uid` nas firestore.rules.
 *
 * @param {string} loanId ID do empréstimo em `kitLoans`
 * @param {{ uid: string, name: string }} actorUser Usuário autenticado que está registrando a devolução
 * @param {{ returnedQuantities?: Record<string, number> | null, returnNotes?: string }} options
 */
export async function returnKitLoan(loanId, actorUser, options = {}) {
  if (!actorUser || !actorUser.uid) {
    throw new Error("Sessão de usuário inválida para registrar devolução do kit.");
  }

  const { returnedQuantities = null, returnNotes = "" } = options;
  const cleanReturnNotes = String(returnNotes || "").trim();
  const loanRef = doc(db, "kitLoans", loanId);

  await runTransaction(db, async (tx) => {
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) throw new Error("Empréstimo de kit não encontrado.");

    const loan = loanSnap.data();
    if (loan.status === "DEVOLVIDO" || loan.returnedAt) {
      throw new Error("Este empréstimo de kit já foi devolvido anteriormente.");
    }

    if (!loan.items || loan.items.length === 0) {
      throw new Error("Empréstimo sem itens registrados para devolução.");
    }

    // 1. Ler todos os componentes sequencialmente
    const componentSnaps = [];
    for (const item of loan.items) {
      const snap = await tx.get(doc(db, "components", item.componentId));
      componentSnaps.push(snap);
    }

    const stockUpdates = [];
    const movementRecords = [];
    const returnedItems = [];
    let totalLostCount = 0;
    const isThirdPartyReturn = actorUser.uid !== loan.userId;

    for (let i = 0; i < loan.items.length; i++) {
      const item = loan.items[i];
      const compSnap = componentSnaps[i];
      const borrowedQty = Number(item.quantity || 1);

      let returnQty = borrowedQty;
      if (returnedQuantities && Object.prototype.hasOwnProperty.call(returnedQuantities, item.componentId)) {
        returnQty = Number(returnedQuantities[item.componentId]);
      }

      if (!Number.isInteger(returnQty) || returnQty < 0 || returnQty > borrowedQty) {
        throw new Error(
          `Quantidade devolvida inválida para "${item.componentTypeName || "Componente"}" (deve ser entre 0 e ${borrowedQty}).`
        );
      }

      const lostQty = borrowedQty - returnQty;
      totalLostCount += lostQty;

      returnedItems.push({
        componentId: item.componentId,
        componentTypeName: item.componentTypeName || "Componente",
        componentName: item.componentName || null,
        location: item.location || null,
        internalCode: item.internalCode || null,
        borrowedQty,
        returnedQty: returnQty,
        lostQty,
      });

      if (compSnap.exists() && returnQty > 0) {
        const comp = compSnap.data();
        const newQty = comp.quantity + returnQty;
        const critical = newQty <= comp.minQuantity;

        stockUpdates.push({
          ref: compSnap.ref,
          patch: {
            quantity: newQty,
            critical,
            updatedAt: serverTimestamp(),
          },
        });

        const noteParts = [];
        if (isThirdPartyReturn) {
          noteParts.push(`Devolvido por ${actorUser.name} (retirado por ${loan.userName})`);
        } else {
          noteParts.push(`Devolução via Kit (${loan.userName})`);
        }
        if (lostQty > 0) {
          noteParts.push(`retornados ${returnQty}/${borrowedQty} (${lostQty} baixa/avaria)`);
        }
        if (cleanReturnNotes) {
          noteParts.push(cleanReturnNotes);
        }

        const movementRef = doc(movementsCol);
        movementRecords.push({
          ref: movementRef,
          data: {
            componentId: item.componentId,
            componentTypeName: comp.componentTypeName || item.componentTypeName || "Componente",
            componentName: comp.name || item.componentName || null,
            componentLocation: comp.location || item.location || null,
            componentInternalCode: comp.internalCode || item.internalCode || null,
            type: "ENTRADA",
            reason: `Devolução de Kit: ${loan.kitName}`,
            quantity: returnQty,
            notes: noteParts.join(" — "),
            userId: actorUser.uid,
            userName: actorUser.name,
            occurredAt: serverTimestamp(),
          },
        });
      }
    }

    // 2. Executar atualizações no Firestore
    for (const update of stockUpdates) {
      tx.update(update.ref, update.patch);
    }

    for (const mov of movementRecords) {
      tx.set(mov.ref, mov.data);
    }

    // 3. Atualizar status do empréstimo do kit para DEVOLVIDO com resumo de perdas/avarias
    tx.update(loanRef, {
      status: "DEVOLVIDO",
      returnedAt: serverTimestamp(),
      returnedByUid: actorUser.uid,
      returnedByName: actorUser.name,
      returnedItems,
      hasLoss: totalLostCount > 0,
      totalLostCount,
      returnNotes: cleanReturnNotes,
    });
  });
}

export async function listActiveKitLoans() {
  const snap = await getDocs(query(kitLoansCol, where("status", "==", "ATIVO")));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function listAllKitLoans(max = 100) {
  const snap = await getDocs(query(kitLoansCol, orderBy("borrowedAt", "desc"), fsLimit(max)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function getMyActiveKitLoans(userId) {
  if (!userId) return [];
  const snap = await getDocs(
    query(kitLoansCol, where("userId", "==", userId), where("status", "==", "ATIVO"))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/* ============================== USUÁRIOS ============================== */

export async function getUserProfile(userId) {
  const snap = await getDoc(doc(db, "users", userId));
  return snap.exists() ? snap.data() : null;
}

export async function createUserProfile(userId, { name, email, role = "VISITANTE", active = true }) {
  const profile = {
    name: String(name || "").trim(),
    email: String(email || "").trim(),
    role,
    active: !!active,
    createdAt: serverTimestamp(),
  };
  await setDoc(doc(db, "users", userId), profile);
  return profile;
}

export async function listUsers() {
  const snap = await getDocs(query(usersCol, orderBy("name")));
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
}

export async function updateUser(uidToUpdate, patch) {
  await updateDoc(doc(db, "users", uidToUpdate), patch);
}

/* ============================== HISTÓRICO & AUDITORIA (ADMIN) ============================== */

export async function listAllToolLoans(max = 100) {
  const snap = await getDocs(
    query(toolLoansCol, orderBy("borrowedAt", "desc"), fsLimit(max))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function listAllMicrocontrollerLoans(max = 100) {
  const snap = await getDocs(
    query(microcontrollerLoansCol, orderBy("borrowedAt", "desc"), fsLimit(max))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * Retorna contagens agregadas diretamente do Firestore para os KPIs de auditoria,
 * sem baixar documentos inteiros (economia de rede e leituras).
 */
export async function adminAuditSummary() {
  const [
    totalMovements,
    totalToolLoans,
    activeTools,
    totalMicroLoans,
    activeMicros,
    totalKitLoans,
    activeKits,
    totalUsers,
  ] = await Promise.all([
    getCountFromServer(movementsCol),
    getCountFromServer(toolLoansCol),
    getCountFromServer(query(toolsCol, where("status", "==", "EMPRESTADA"))),
    getCountFromServer(microcontrollerLoansCol),
    getCountFromServer(query(microcontrollersCol, where("status", "==", "EMPRESTADA"))),
    getCountFromServer(kitLoansCol),
    getCountFromServer(query(kitLoansCol, where("status", "==", "ATIVO"))),
    getCountFromServer(usersCol),
  ]);

  const activeToolCount = activeTools.data().count;
  const activeMicroCount = activeMicros.data().count;
  const activeKitCount = activeKits.data().count;
  const toolCount = totalToolLoans.data().count;
  const microCount = totalMicroLoans.data().count;
  const kitCount = totalKitLoans.data().count;

  return {
    totalMovementsCount: totalMovements.data().count,
    totalToolLoansCount: toolCount,
    activeToolLoansCount: activeToolCount,
    totalMicroLoansCount: microCount,
    activeMicroLoansCount: activeMicroCount,
    totalKitLoansCount: kitCount,
    activeKitLoansCount: activeKitCount,
    totalLoansCount: toolCount + microCount + kitCount,
    activeLoansCount: activeToolCount + activeMicroCount + activeKitCount,
    totalUsersCount: totalUsers.data().count,
  };
}

/**
 * Carrega a trilha unificada de auditoria (movimentações, empréstimos de ferramentas,
 * microcontroladores e kits de aulas práticas) e compila as estatísticas por usuário.
 */
export async function loadUnifiedAuditData(limitPerType = 150) {
  const [movements, toolLoans, microLoans, kitLoans, users, tools, microcontrollers] =
    await Promise.all([
      listRecentMovements(limitPerType),
      listAllToolLoans(limitPerType),
      listAllMicrocontrollerLoans(limitPerType),
      listAllKitLoans(limitPerType),
      listUsers(),
      listTools(),
      listMicrocontrollers(),
    ]);

  const toolsMap = new Map(tools.map((t) => [t.id, t]));
  const microsMap = new Map(microcontrollers.map((m) => [m.id, m]));

  const unifiedList = [];
  const now = new Date();

  // 1. Processar movimentações de estoque
  for (const m of movements) {
    const occurredDate = toDateOrNull(m.occurredAt);
    const subtitleParts = [
      m.componentLocation ? m.componentLocation : "",
      m.componentInternalCode ? `Cód: ${m.componentInternalCode}` : "",
    ].filter(Boolean);

    unifiedList.push({
      id: m.id,
      sourceType: "MOVEMENT",
      sourceLabel: "Movimentação de Estoque",
      icon: "bi-box-seam",
      badgeClass: m.type === "ENTRADA" ? "success" : "danger",
      itemTitle: formatComponentDisplayName({
        componentTypeName: m.componentTypeName || "Componente",
        name: m.componentName,
      }),
      itemSubtitle: subtitleParts.join(" · "),
      userId: m.userId,
      userName: m.userName || "Usuário não identificado",
      eventDate: occurredDate,
      actionLabel: m.type === "ENTRADA" ? "Entrada" : "Saída",
      actionType: m.type,
      status: m.type,
      statusLabel: m.type === "ENTRADA" ? "Entrada" : "Saída",
      statusBadge: m.type === "ENTRADA" ? "success" : "danger",
      quantity: m.quantity || 0,
      reason: m.reason || "",
      notes: m.notes || "",
      expectedReturnAt: null,
      returnedAt: null,
      isOverdue: false,
      raw: m,
    });
  }

  // 2. Processar empréstimos de ferramentas
  for (const tl of toolLoans) {
    const borrowedDate = toDateOrNull(tl.borrowedAt);
    const expectedReturnDate = toDateOrNull(tl.expectedReturnAt);
    const returnedDate = toDateOrNull(tl.returnedAt);

    const correspondingTool = toolsMap.get(tl.toolId);
    const isActuallyActive =
      !returnedDate &&
      correspondingTool?.status === "EMPRESTADA" &&
      correspondingTool?.currentLoan?.loanId === tl.id;
    const isReturned = !!returnedDate || !isActuallyActive;
    const isOverdue = !!(isActuallyActive && expectedReturnDate && expectedReturnDate < now);

    let statusLabel = "Em aberto";
    let statusBadge = "primary";
    let statusKey = "EM_ABERTO";

    if (isReturned) {
      statusLabel = "Devolvido";
      statusBadge = "secondary";
      statusKey = "DEVOLVIDO";
    } else if (isOverdue) {
      statusLabel = "Em atraso";
      statusBadge = "danger";
      statusKey = "ATRASADO";
    }

    unifiedList.push({
      id: tl.id,
      sourceType: "TOOL_LOAN",
      sourceLabel: "Ferramenta / Equipamento",
      icon: "bi-tools",
      badgeClass: "info",
      itemTitle: tl.toolName || correspondingTool?.name || "Ferramenta",
      itemSubtitle: "Empréstimo de equipamento",
      userId: tl.userId,
      userName: tl.userName || "Usuário não identificado",
      eventDate: borrowedDate,
      actionLabel: isReturned ? "Devolução realizada" : "Empréstimo ativo",
      actionType: "EMPRESTIMO",
      status: statusKey,
      statusLabel,
      statusBadge,
      quantity: 1,
      reason: "Empréstimo",
      notes: tl.notes || "",
      expectedReturnAt: expectedReturnDate,
      returnedAt: returnedDate || (isReturned ? expectedReturnDate || borrowedDate : null),
      returnedByName: tl.returnedByName || null,
      isOverdue,
      raw: tl,
    });
  }

  // 3. Processar empréstimos de microcontroladores
  for (const ml of microLoans) {
    const borrowedDate = toDateOrNull(ml.borrowedAt);
    const expectedReturnDate = toDateOrNull(ml.expectedReturnAt);
    const returnedDate = toDateOrNull(ml.returnedAt);

    const correspondingMicro = microsMap.get(ml.microcontrollerId);
    const isActuallyActive =
      !returnedDate &&
      correspondingMicro?.status === "EMPRESTADA" &&
      correspondingMicro?.currentLoan?.loanId === ml.id;
    const isReturned = !!returnedDate || !isActuallyActive;
    const isOverdue = !!(isActuallyActive && expectedReturnDate && expectedReturnDate < now);

    let statusLabel = "Em aberto";
    let statusBadge = "primary";
    let statusKey = "EM_ABERTO";

    if (isReturned) {
      statusLabel = "Devolvido";
      statusBadge = "secondary";
      statusKey = "DEVOLVIDO";
    } else if (isOverdue) {
      statusLabel = "Em atraso";
      statusBadge = "danger";
      statusKey = "ATRASADO";
    }

    unifiedList.push({
      id: ml.id,
      sourceType: "MICRO_LOAN",
      sourceLabel: "Microcontrolador / Placa",
      icon: "bi-motherboard",
      badgeClass: "warning",
      itemTitle: ml.microcontrollerName || correspondingMicro?.name || "Microcontrolador",
      itemSubtitle: "Empréstimo de placa/kit",
      userId: ml.userId,
      userName: ml.userName || "Usuário não identificado",
      eventDate: borrowedDate,
      actionLabel: isReturned ? "Devolução realizada" : "Empréstimo ativo",
      actionType: "EMPRESTIMO",
      status: statusKey,
      statusLabel,
      statusBadge,
      quantity: 1,
      reason: "Empréstimo",
      notes: ml.notes || "",
      expectedReturnAt: expectedReturnDate,
      returnedAt: returnedDate || (isReturned ? expectedReturnDate || borrowedDate : null),
      returnedByName: ml.returnedByName || null,
      isOverdue,
      raw: ml,
    });
  }

  // 4. Processar empréstimos de Kits de Aulas Práticas
  for (const kl of kitLoans) {
    const borrowedDate = toDateOrNull(kl.borrowedAt);
    const expectedReturnDate = toDateOrNull(kl.expectedReturnAt);
    const returnedDate = toDateOrNull(kl.returnedAt);

    const isReturned = kl.status === "DEVOLVIDO" || !!returnedDate;
    const isActuallyActive = !isReturned;
    const isOverdue = !!(isActuallyActive && expectedReturnDate && expectedReturnDate < now);

    let statusLabel = "Em aberto";
    let statusBadge = "primary";
    let statusKey = "EM_ABERTO";

    if (isReturned) {
      statusLabel = kl.hasLoss ? `Devolvido (${kl.totalLostCount} baixa)` : "Devolvido";
      statusBadge = kl.hasLoss ? "warning" : "secondary";
      statusKey = "DEVOLVIDO";
    } else if (isOverdue) {
      statusLabel = "Em atraso";
      statusBadge = "danger";
      statusKey = "ATRASADO";
    }

    const totalUnits = Array.isArray(kl.items)
      ? kl.items.reduce((acc, i) => acc + Number(i.quantity || 1), 0)
      : 1;

    const combinedNotes = [kl.notes, kl.returnNotes ? `Devolução: ${kl.returnNotes}` : ""]
      .filter(Boolean)
      .join(" | ");

    unifiedList.push({
      id: kl.id,
      sourceType: "KIT_LOAN",
      sourceLabel: "Kit de Aula Prática",
      icon: "bi-box-seam-fill",
      badgeClass: "primary",
      itemTitle: kl.kitName || "Kit de Aula",
      itemSubtitle: kl.targetClass ? `Turma/Aula: ${kl.targetClass}` : `${totalUnits} componente(s)`,
      userId: kl.userId,
      userName: kl.userName || "Usuário não identificado",
      eventDate: borrowedDate,
      actionLabel: isReturned ? "Devolução de Kit" : "Kit em posse",
      actionType: "EMPRESTIMO",
      status: statusKey,
      statusLabel,
      statusBadge,
      quantity: totalUnits,
      reason: "Kit de Aula Prática",
      notes: combinedNotes,
      expectedReturnAt: expectedReturnDate,
      returnedAt: returnedDate,
      returnedByName: kl.returnedByName || null,
      hasLoss: !!kl.hasLoss,
      totalLostCount: kl.totalLostCount || 0,
      isOverdue,
      raw: kl,
    });
  }

  // Ordenar tudo por data decrescente (mais recente primeiro)
  unifiedList.sort((a, b) => {
    const timeA = a.eventDate ? a.eventDate.getTime() : 0;
    const timeB = b.eventDate ? b.eventDate.getTime() : 0;
    return timeB - timeA;
  });

  // 5. Compilar estatísticas consolidadas por usuário (Hub)
  const userMap = new Map();

  for (const u of users) {
    userMap.set(u.uid, {
      uid: u.uid,
      name: u.name || "Sem nome",
      email: u.email || "",
      role: u.role || "VISITANTE",
      active: u.active !== false,
      toolLoansCount: 0,
      microLoansCount: 0,
      kitLoansCount: 0,
      totalLoansCount: 0,
      activeLoansCount: 0,
      returnedLoansCount: 0,
      overdueLoansCount: 0,
      movementsCount: 0,
      lastActivityAt: null,
    });
  }

  for (const item of unifiedList) {
    if (!item.userId) continue;

    let userStat = userMap.get(item.userId);
    if (!userStat) {
      userStat = {
        uid: item.userId,
        name: item.userName || "Usuário removido",
        email: "",
        role: "VISITANTE",
        active: true,
        toolLoansCount: 0,
        microLoansCount: 0,
        kitLoansCount: 0,
        totalLoansCount: 0,
        activeLoansCount: 0,
        returnedLoansCount: 0,
        overdueLoansCount: 0,
        movementsCount: 0,
        lastActivityAt: null,
      };
      userMap.set(item.userId, userStat);
    }

    if (!userStat.lastActivityAt && item.eventDate) {
      userStat.lastActivityAt = item.eventDate;
    }

    if (item.sourceType === "MOVEMENT") {
      userStat.movementsCount += 1;
    } else {
      if (item.sourceType === "TOOL_LOAN") userStat.toolLoansCount += 1;
      if (item.sourceType === "MICRO_LOAN") userStat.microLoansCount += 1;
      if (item.sourceType === "KIT_LOAN") userStat.kitLoansCount += 1;

      userStat.totalLoansCount += 1;
      if (item.status === "DEVOLVIDO") {
        userStat.returnedLoansCount += 1;
      } else if (item.status === "ATRASADO") {
        userStat.activeLoansCount += 1;
        userStat.overdueLoansCount += 1;
      } else {
        userStat.activeLoansCount += 1;
      }
    }
  }

  const userStatsList = Array.from(userMap.values());
  userStatsList.sort((a, b) => {
    if (b.totalLoansCount !== a.totalLoansCount) return b.totalLoansCount - a.totalLoansCount;
    if (b.movementsCount !== a.movementsCount) return b.movementsCount - a.movementsCount;
    return a.name.localeCompare(b.name);
  });

  return {
    history: unifiedList,
    userStats: userStatsList,
    users,
  };
}

/* ============================== DASHBOARD ============================== */

export async function dashboardSummary(userRole = "VISITANTE") {
  const isVisitor = userRole === "VISITANTE";
  const [
    criticalCount,
    outOfStockCount,
    totalComponents,
    totalTools,
    borrowedTools,
    totalMicrocontrollers,
    borrowedMicrocontrollers,
    movements7d,
  ] = await Promise.all([
    getCountFromServer(query(componentsCol, where("critical", "==", true))),
    getCountFromServer(query(componentsCol, where("quantity", "==", 0))),
    getCountFromServer(componentsCol),
    getCountFromServer(toolsCol),
    getCountFromServer(query(toolsCol, where("status", "==", "EMPRESTADA"))),
    getCountFromServer(microcontrollersCol),
    getCountFromServer(query(microcontrollersCol, where("status", "==", "EMPRESTADA"))),
    isVisitor
      ? Promise.resolve(null)
      : getCountFromServer(query(movementsCol, where("occurredAt", ">=", sevenDaysAgoTimestamp()))),
  ]);

  return {
    componentsCriticalCount: criticalCount.data().count,
    componentsOutOfStockCount: outOfStockCount.data().count,
    componentsTotalCount: totalComponents.data().count,
    toolsTotalCount: totalTools.data().count,
    toolsBorrowedCount: borrowedTools.data().count,
    microcontrollersTotalCount: totalMicrocontrollers.data().count,
    microcontrollersBorrowedCount: borrowedMicrocontrollers.data().count,
    movementsLast7Days: movements7d ? movements7d.data().count : null,
  };
}

export async function listCriticalComponents(max = 8) {
  const snap = await getDocs(query(componentsCol, where("critical", "==", true), fsLimit(max)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * Retorna todos os empréstimos ativos (kits, ferramentas e microcontroladores)
 * atualmente sob responsabilidade de um determinado usuário.
 */
export async function getMyActiveLoans(userId, userRole = "ALUNO") {
  if (!userId || userRole === "VISITANTE") return [];
  const [tools, microcontrollers, kitLoans] = await Promise.all([
    listTools({ status: "EMPRESTADA" }),
    listMicrocontrollers({ status: "EMPRESTADA" }),
    getMyActiveKitLoans(userId),
  ]);

  const now = new Date();
  const myItems = [];

  for (const k of kitLoans) {
    const expDate = toDateOrNull(k.expectedReturnAt);
    const isOverdue = !!(expDate && expDate < now);
    const componentCount = k.items ? k.items.reduce((acc, i) => acc + Number(i.quantity || 1), 0) : 0;
    myItems.push({
      id: k.kitId || k.id,
      loanId: k.id,
      type: "KIT",
      typeLabel: "Kit de Aula",
      name: k.kitName,
      details: `${componentCount} componente(s) ${k.targetClass ? `(${k.targetClass})` : ""}`,
      icon: "bi-box-seam-fill",
      borrowedAt: k.borrowedAt,
      expectedReturnAt: expDate,
      isOverdue,
    });
  }

  for (const t of tools) {
    if (t.currentLoan && t.currentLoan.userId === userId) {
      const expDate = toDateOrNull(t.currentLoan.expectedReturnAt);
      const isOverdue = !!(expDate && expDate < now);
      myItems.push({
        id: t.id,
        loanId: t.currentLoan.loanId,
        type: "TOOL",
        typeLabel: "Ferramenta",
        name: t.name,
        details: [t.manufacturer, t.model].filter(Boolean).join(" "),
        icon: "bi-tools",
        borrowedAt: t.currentLoan.borrowedAt,
        expectedReturnAt: expDate,
        isOverdue,
      });
    }
  }

  for (const m of microcontrollers) {
    if (m.currentLoan && m.currentLoan.userId === userId) {
      const expDate = toDateOrNull(m.currentLoan.expectedReturnAt);
      const isOverdue = !!(expDate && expDate < now);
      myItems.push({
        id: m.id,
        loanId: m.currentLoan.loanId,
        type: "MICROCONTROLLER",
        typeLabel: "Microcontrolador",
        name: m.name,
        details: [m.family, m.model].filter(Boolean).join(" "),
        icon: "bi-motherboard",
        borrowedAt: m.currentLoan.borrowedAt,
        expectedReturnAt: expDate,
        isOverdue,
      });
    }
  }

  return myItems;
}

/**
 * Retorna todos os empréstimos atualmente ativos no laboratório (ferramentas,
 * microcontroladores e kits de aula), identificando quantos e quais estão em atraso.
 * Para VISITANTE, oculta nomes de terceiros e não consulta `kitLoans`.
 */
export async function listActiveAndOverdueLoans(userRole = "ALUNO") {
  const isVisitor = userRole === "VISITANTE";
  const [tools, microcontrollers, activeKitLoans] = await Promise.all([
    listTools({ status: "EMPRESTADA" }),
    listMicrocontrollers({ status: "EMPRESTADA" }),
    isVisitor ? Promise.resolve([]) : listActiveKitLoans(),
  ]);

  const now = new Date();
  const activeList = [];

  for (const t of tools) {
    if (t.currentLoan) {
      const expDate = toDateOrNull(t.currentLoan.expectedReturnAt);
      const isOverdue = !!(expDate && expDate < now);
      activeList.push({
        itemId: t.id,
        loanId: t.currentLoan.loanId,
        itemType: "TOOL",
        itemTypeName: "Ferramenta",
        name: t.name,
        icon: "bi-tools",
        userId: isVisitor ? null : t.currentLoan.userId,
        userName: isVisitor ? "Em uso no laboratório" : t.currentLoan.userName,
        borrowedAt: t.currentLoan.borrowedAt,
        expectedReturnAt: expDate,
        isOverdue,
      });
    }
  }

  for (const m of microcontrollers) {
    if (m.currentLoan) {
      const expDate = toDateOrNull(m.currentLoan.expectedReturnAt);
      const isOverdue = !!(expDate && expDate < now);
      activeList.push({
        itemId: m.id,
        loanId: m.currentLoan.loanId,
        itemType: "MICROCONTROLLER",
        itemTypeName: "Microcontrolador",
        name: m.name,
        icon: "bi-motherboard",
        userId: isVisitor ? null : m.currentLoan.userId,
        userName: isVisitor ? "Em uso no laboratório" : m.currentLoan.userName,
        borrowedAt: m.currentLoan.borrowedAt,
        expectedReturnAt: expDate,
        isOverdue,
      });
    }
  }

  for (const k of activeKitLoans) {
    const expDate = toDateOrNull(k.expectedReturnAt);
    const isOverdue = !!(expDate && expDate < now);
    activeList.push({
      itemId: k.kitId,
      loanId: k.id,
      itemType: "KIT",
      itemTypeName: "Kit de Aula",
      name: k.kitName,
      icon: "bi-box-seam-fill",
      userId: k.userId,
      userName: k.userName,
      borrowedAt: k.borrowedAt,
      expectedReturnAt: expDate,
      isOverdue,
    });
  }

  // Ordenar atrasados primeiro, depois por data prevista mais antiga
  activeList.sort((a, b) => {
    if (a.isOverdue && !b.isOverdue) return -1;
    if (!a.isOverdue && b.isOverdue) return 1;
    const timeA = a.expectedReturnAt ? a.expectedReturnAt.getTime() : Number.MAX_SAFE_INTEGER;
    const timeB = b.expectedReturnAt ? b.expectedReturnAt.getTime() : Number.MAX_SAFE_INTEGER;
    return timeA - timeB;
  });

  return activeList;
}

/* ============================== ARMÁRIOS E GAVETEIROS ============================== */

function sanitizeCabinetPayload(data = {}) {
  const name = String(data.name || "").trim();
  if (!name || name.length > 100) {
    throw new Error("Informe um nome válido para o armário ou gaveteiro (até 100 caracteres).");
  }

  const kind = data.kind === "GAVETEIRO" ? "GAVETEIRO" : "ARMARIO";
  const slotPrefix = ["GAVETA", "PRATELEIRA", "DIVISORIA"].includes(data.slotPrefix)
    ? data.slotPrefix
    : kind === "GAVETEIRO"
    ? "GAVETA"
    : "DIVISORIA";

  const startNumber = Math.floor(Number(data.startNumber ?? 1));
  if (!Number.isFinite(startNumber) || startNumber < 1 || startNumber > 10000) {
    throw new Error("A numeração inicial deve estar entre 1 e 10.000.");
  }

  const totalSlots = Math.floor(Number(data.totalSlots ?? (kind === "GAVETEIRO" ? 72 : 6)));
  if (!Number.isFinite(totalSlots) || totalSlots < 1 || totalSlots > 300) {
    throw new Error("A quantidade total de espaços/gavetas deve estar entre 1 e 300.");
  }

  const defaultCols = kind === "GAVETEIRO" ? 8 : 3;
  const columns = Math.floor(Number(data.columns ?? defaultCols));
  if (!Number.isFinite(columns) || columns < 1 || columns > 16) {
    throw new Error("O número de colunas da grade visual deve estar entre 1 e 16.");
  }

  const sortOrder = Number.isFinite(Number(data.sortOrder))
    ? Math.max(0, Math.min(10000, Math.floor(Number(data.sortOrder))))
    : 50;

  const description = String(data.description || "").trim().slice(0, 300);

  return {
    name,
    kind,
    slotPrefix,
    startNumber,
    totalSlots,
    columns,
    sortOrder,
    isDefaultDrawerUnit: Boolean(data.isDefaultDrawerUnit),
    description: description || null,
  };
}

/**
 * Lista os armários e gaveteiros personalizados cadastrados no Firestore.
 * Se a coleção ainda não estiver liberada nas regras de produção, retorna [] sem interromper a autodescoberta.
 */
export async function listCabinets() {
  try {
    const snap = await getDocs(query(cabinetsCol, orderBy("name")));
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    items.sort(
      (a, b) =>
        (Number(a.sortOrder ?? 100) - Number(b.sortOrder ?? 100)) ||
        String(a.name || "").localeCompare(String(b.name || ""), "pt-BR", { numeric: true })
    );
    return items;
  } catch (err) {
    if (err?.code === "permission-denied") {
      console.warn("Coleção cabinets ainda sem permissão publicada; operando em modo de autodescoberta.");
      return [];
    }
    throw err;
  }
}

export async function getCabinet(id) {
  const snap = await getDoc(doc(db, "cabinets", id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function createCabinet(data, user) {
  const clean = sanitizeCabinetPayload(data);
  const existing = await listCabinets();
  const targetKey = normalizeCabinetKey(clean.name);

  if (existing.some((c) => normalizeCabinetKey(c.name) === targetKey)) {
    throw new Error(`Já existe um móvel cadastrado com o nome "${clean.name}".`);
  }

  // Se este móvel for marcado como Gaveteiro Padrão, desmarca eventual anterior
  if (clean.isDefaultDrawerUnit) {
    for (const prev of existing) {
      if (prev.isDefaultDrawerUnit) {
        await updateDoc(doc(db, "cabinets", prev.id), {
          isDefaultDrawerUnit: false,
          updatedAt: serverTimestamp(),
          updatedBy: user?.uid || null,
          updatedByName: user?.name || null,
        });
      }
    }
  }

  return addDoc(cabinetsCol, {
    ...clean,
    createdBy: user?.uid || null,
    createdByName: user?.name || null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function updateCabinet(id, patch, user) {
  const current = await getCabinet(id);
  if (!current) throw new Error("Armário não encontrado.");

  const clean = sanitizeCabinetPayload({ ...current, ...patch });
  const existing = await listCabinets();
  const targetKey = normalizeCabinetKey(clean.name);

  if (existing.some((c) => c.id !== id && normalizeCabinetKey(c.name) === targetKey)) {
    throw new Error(`Já existe outro móvel cadastrado com o nome "${clean.name}".`);
  }

  if (clean.isDefaultDrawerUnit) {
    for (const prev of existing) {
      if (prev.id !== id && prev.isDefaultDrawerUnit) {
        await updateDoc(doc(db, "cabinets", prev.id), {
          isDefaultDrawerUnit: false,
          updatedAt: serverTimestamp(),
          updatedBy: user?.uid || null,
          updatedByName: user?.name || null,
        });
      }
    }
  }

  await updateDoc(doc(db, "cabinets", id), {
    ...clean,
    updatedBy: user?.uid || null,
    updatedByName: user?.name || null,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteCabinet(id) {
  const current = await getCabinet(id);
  if (!current) throw new Error("Armário não encontrado.");

  const targetKey = normalizeCabinetKey(current.name);
  const [components, tools] = await Promise.all([listComponents(), listTools()]);

  const linkedComponents = components.filter((c) => {
    if (c.cabinet && normalizeCabinetKey(c.cabinet) === targetKey) return true;
    if (
      current.isDefaultDrawerUnit &&
      !c.cabinet &&
      Array.isArray(c.drawers) &&
      c.drawers.length > 0
    ) {
      return true;
    }
    return false;
  });

  const linkedTools = tools.filter(
    (t) => t.cabinet && normalizeCabinetKey(t.cabinet) === targetKey
  );

  const totalLinked = linkedComponents.length + linkedTools.length;
  if (totalLinked > 0) {
    throw new Error(
      `Não é possível excluir "${current.name}" pois existem ${totalLinked} item(ns) alocado(s) nele. Realoque os itens antes de excluir.`
    );
  }

  await deleteDoc(doc(db, "cabinets", id));
}

function toDateOrNull(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (value instanceof Date) return value;
  const parsed = new Date(value);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function sevenDaysAgoTimestamp() {
  const date = new Date();
  date.setDate(date.getDate() - 7);
  return Timestamp.fromDate(date);
}

function parseDateInput(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === "string") {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      const [, y, m, d] = match;
      return new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0);
    }
  }
  const date = new Date(value);
  return isNaN(date.getTime()) ? null : date;
}

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}
