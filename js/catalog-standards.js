// js/catalog-standards.js
//
// Regras puras de padronização de componentes eletrônicos, decodificação de códigos
// comerciais (EIA / notação 1k5 / capacitores de poliéster), estruturação de
// localização por Armário + Gavetas e catálogo de Tipos Padronizados do LabTrack.
// Sem dependências de DOM ou Firestore (testável diretamente em Node.js).

export const TOOL_CATEGORIES = [
  { value: "INSTRUMENTACAO", label: "Instrumentação e Medição" },
  { value: "SOLDAGEM", label: "Soldagem e Retrabalho" },
  { value: "FONTE_BANCADA", label: "Fontes e Alimentação" },
  { value: "FERRAMENTA_MANUAL", label: "Ferramentas Manuais" },
  { value: "ELETRICA_MECANICA", label: "Elétrica, Furação e Corte" },
  { value: "PROTOBOARD_CABOS", label: "Protoboards, Cabos e Pontas" },
  { value: "OUTROS", label: "Outros Equipamentos" },
];

export function getToolCategoryLabel(categoryValue) {
  if (!categoryValue) return "";
  return TOOL_CATEGORIES.find((c) => c.value === categoryValue)?.label || categoryValue;
}

/** Normaliza texto para comparação sem acentos e em minúsculas. */
export function normalizeText(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/* ============================== LOCALIZAÇÃO: ARMÁRIO + GAVETAS ============================== */

/**
 * Extrai lista ordenada e sem duplicatas de gavetas a partir de texto ou array.
 * Exemplos aceitos: "20, 30", "64 e 72", "Gaveta 12", "5 / 6", ["20", "30"].
 */
export function parseDrawersInput(raw) {
  let tokens = [];
  if (Array.isArray(raw)) {
    tokens = raw.map((item) => String(item ?? ""));
  } else if (raw !== null && raw !== undefined) {
    const cleaned = String(raw)
      .replace(/\b(gavetas?|gav\.?|n[º°.]?)\b/gi, " ")
      .replace(/#/g, " ")
      .replace(/\s+e\s+/gi, ",");
    tokens = cleaned.split(/[,;/|\s]+/);
  }

  const seen = new Set();
  const drawers = [];

  for (const rawToken of tokens) {
    let token = rawToken.trim().toUpperCase();
    if (!token) continue;
    // Remove zeros à esquerda de números puros ("05" -> "5") mantendo sufixos ("05A" -> "5A")
    const numMatch = token.match(/^0*(\d+)([A-Z]*)$/);
    if (numMatch) {
      token = `${Number(numMatch[1])}${numMatch[2]}`;
    }
    token = token.slice(0, 20);
    if (!seen.has(token)) {
      seen.add(token);
      drawers.push(token);
    }
    if (drawers.length >= 30) break;
  }

  drawers.sort((a, b) => {
    const numA = /^\d+/.test(a) ? parseInt(a, 10) : Number.POSITIVE_INFINITY;
    const numB = /^\d+/.test(b) ? parseInt(b, 10) : Number.POSITIVE_INFINITY;
    if (numA !== numB) return numA - numB;
    return a.localeCompare(b, "pt-BR");
  });

  let primaryDrawer = null;
  if (drawers.length > 0 && /^\d+/.test(drawers[0])) {
    const parsed = parseInt(drawers[0], 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100000) {
      primaryDrawer = parsed;
    }
  }

  return { drawers, primaryDrawer };
}

/** Formata a lista de gavetas de forma padronizada ("Gaveta 12" ou "Gavetas 64, 72"). */
export function formatDrawersLabel(drawers) {
  const { drawers: list } = parseDrawersInput(drawers);
  if (list.length === 0) return "";
  if (list.length === 1) {
    const single = list[0];
    return /^\d+[A-Z]?$/.test(single) ? `Gaveta ${single}` : single;
  }
  return `Gavetas ${list.join(", ")}`;
}

/** Monta a string final de localização de um componente combinando Armário opcional + Gaveta(s). */
export function formatComponentLocation({ cabinet, drawers, fallbackLocation } = {}) {
  const cleanCabinet = String(cabinet || "").trim();
  const drawerLabel = formatDrawersLabel(drawers);

  let result = "";
  if (cleanCabinet && drawerLabel) {
    result = `${cleanCabinet} · ${drawerLabel}`;
  } else if (drawerLabel) {
    result = drawerLabel;
  } else if (cleanCabinet) {
    result = cleanCabinet;
  } else {
    result = String(fallbackLocation || "").trim();
  }

  return result.slice(0, 150);
}

/** Monta a localização padronizada de uma ferramenta/equipamento. */
export function formatToolLocation({ cabinet, shelfOrDrawer, fallbackLocation } = {}) {
  const cleanCabinet = String(cabinet || "").trim();
  const cleanShelf = String(shelfOrDrawer || "").trim();

  let formattedShelf = cleanShelf;
  if (cleanShelf && /^\d+[A-Z]?$/i.test(cleanShelf)) {
    formattedShelf = `Gaveta ${cleanShelf.toUpperCase()}`;
  }

  let result = "";
  if (cleanCabinet && formattedShelf) {
    result = `${cleanCabinet} · ${formattedShelf}`;
  } else if (cleanCabinet || formattedShelf) {
    result = cleanCabinet || formattedShelf;
  } else {
    result = String(fallbackLocation || "").trim();
  }

  return result.slice(0, 150);
}

/* ============================== MAPA ESPACIAL DE ARMÁRIOS E GAVETEIROS ============================== */

export const DEFAULT_DRAWER_CABINET_KEY = "__default_drawer_unit__";

export const DEFAULT_DRAWER_CABINET = Object.freeze({
  key: DEFAULT_DRAWER_CABINET_KEY,
  name: "Gaveteiro Principal",
  kind: "GAVETEIRO",
  slotPrefix: "GAVETA",
  startNumber: 1,
  totalSlots: 72,
  columns: 8,
  sortOrder: 0,
  isDefaultDrawerUnit: true,
  description: "Gavetas numeradas de componentes eletrônicos da bancada.",
});

/**
 * Normaliza o nome de um armário para chave única sem acentos e sem zeros à esquerda
 * em números isolados ("Armário 01" e "armario 1" -> "armario 1").
 */
export function normalizeCabinetKey(rawName) {
  const base = normalizeText(rawName).replace(/\s+/g, " ");
  if (!base) return "";
  return base.replace(/\b0+(\d+[a-z]*)\b/g, "$1");
}

/**
 * Extrai o identificador curto de gaveta, prateleira ou divisória a partir de texto livre.
 * Exemplos: "Prateleira 02" -> "2", "Gaveta 04A" -> "4A", "12" -> "12", "Porta Direita" -> "Porta Direita".
 */
export function parseSlotToken(rawShelfOrDrawer) {
  const raw = String(rawShelfOrDrawer || "").trim();
  if (!raw) return "";

  const prefixedMatch = raw.match(
    /^(?:gavetas?|gav\.?|prateleiras?|prat\.?|divis[oó]rias?|div\.?|nichos?|espac[oç]s?|n[º°.]?|#)\s*0*(\d+[a-zA-Z]?)$/i
  );
  if (prefixedMatch) {
    return prefixedMatch[1].toUpperCase();
  }

  const pureAlphaNum = raw.match(/^0*(\d+)([a-zA-Z]*)$/);
  if (pureAlphaNum) {
    return `${Number(pureAlphaNum[1])}${pureAlphaNum[2].toUpperCase()}`.slice(0, 24);
  }

  return raw.replace(/\s+/g, " ").slice(0, 30);
}

/** Formata o rótulo completo de um espaço numerado ou nomeado dentro de um armário. */
export function formatCabinetSlotLabel(slotPrefix, token) {
  if (!token || token === "GERAL") return "Espaço geral";
  if (/^\d+[A-Z]?$/i.test(token)) {
    const clean = token.toUpperCase();
    if (slotPrefix === "PRATELEIRA") return `Prateleira ${clean}`;
    if (slotPrefix === "DIVISORIA") return `Divisória ${clean}`;
    return `Gaveta ${clean}`;
  }
  return String(token);
}

function summarizeSlotPreview(components, tools) {
  const total = components.length + tools.length;
  if (total === 0) return "Livre";

  if (components.length > 0 && tools.length === 0) {
    const uniqueTypes = Array.from(
      new Set(components.map((c) => c.componentTypeName || "Componente").filter(Boolean))
    );
    if (components.length === 1) {
      const single = components[0];
      return single.name || single.componentTypeName || "1 componente";
    }
    if (uniqueTypes.length === 1) {
      return `${uniqueTypes[0]} (${components.length})`;
    }
    return `${components.length} componentes`;
  }

  if (tools.length > 0 && components.length === 0) {
    if (tools.length === 1) return tools[0].name || "1 equipamento";
    return `${tools.length} equipamentos`;
  }

  return `${components.length} comp. · ${tools.length} equip.`;
}

/**
 * Constrói o mapa unificado de Armários e Gaveteiros do laboratório combinando:
 * - Móveis configurados na coleção `cabinets`
 * - Gaveteiro Principal padrão (1..72) e armários autodescobertos em `components` e `tools`
 * - Sequência numerada completa (incluindo espaços vazios/livres) para cada móvel.
 */
export function buildCabinetInventoryMap({ cabinets = [], components = [], tools = [] } = {}) {
  const cabinetMap = new Map();
  let defaultUnitKey = null;

  const registerCabinetEntry = (cfg, { isConfigured = false } = {}) => {
    const cleanName = String(cfg.name || "").trim();
    if (!cleanName) return null;

    const isDefault = Boolean(cfg.isDefaultDrawerUnit);
    const key = isDefault
      ? DEFAULT_DRAWER_CABINET_KEY
      : normalizeCabinetKey(cleanName) || DEFAULT_DRAWER_CABINET_KEY;

    const kind = cfg.kind === "GAVETEIRO" ? "GAVETEIRO" : "ARMARIO";
    const slotPrefix = ["GAVETA", "PRATELEIRA", "DIVISORIA"].includes(cfg.slotPrefix)
      ? cfg.slotPrefix
      : kind === "GAVETEIRO"
      ? "GAVETA"
      : "DIVISORIA";
    const startNumber =
      Number.isFinite(Number(cfg.startNumber)) && Number(cfg.startNumber) >= 1
        ? Math.floor(Number(cfg.startNumber))
        : 1;
    const totalSlots =
      Number.isFinite(Number(cfg.totalSlots)) && Number(cfg.totalSlots) >= 1
        ? Math.min(300, Math.floor(Number(cfg.totalSlots)))
        : kind === "GAVETEIRO"
        ? 72
        : 6;
    const defaultCols = kind === "GAVETEIRO" ? 8 : 3;
    const columns =
      Number.isFinite(Number(cfg.columns)) && Number(cfg.columns) >= 1
        ? Math.min(16, Math.floor(Number(cfg.columns)))
        : defaultCols;

    const existing = cabinetMap.get(key);
    const entry = {
      key,
      id: isConfigured ? cfg.id || existing?.id || null : existing?.id || null,
      isConfigured: isConfigured || Boolean(existing?.isConfigured),
      isDefaultDrawerUnit: isDefault || Boolean(existing?.isDefaultDrawerUnit),
      name: cleanName,
      nameKey: normalizeCabinetKey(cleanName),
      kind,
      slotPrefix,
      startNumber,
      totalSlots,
      columns,
      sortOrder: Number.isFinite(Number(cfg.sortOrder)) ? Number(cfg.sortOrder) : existing?.sortOrder ?? 100,
      description: String(cfg.description || existing?.description || "").trim(),
      slotBuckets: existing?.slotBuckets || new Map(),
      uniqueComponentIds: existing?.uniqueComponentIds || new Set(),
      uniqueToolIds: existing?.uniqueToolIds || new Set(),
    };

    cabinetMap.set(key, entry);
    if (entry.isDefaultDrawerUnit) {
      defaultUnitKey = key;
    }
    return entry;
  };

  // 1. Registrar móveis configurados no Firestore
  const sortedConfigured = [...(cabinets || [])].sort(
    (a, b) => (Number(a.sortOrder ?? 100) - Number(b.sortOrder ?? 100)) || String(a.name || "").localeCompare(String(b.name || ""), "pt-BR", { numeric: true })
  );
  for (const cab of sortedConfigured) {
    registerCabinetEntry(cab, { isConfigured: true });
  }

  // Se nenhum móvel configurado assumiu o papel de Gaveteiro Principal, garantir o padrão 1..72
  if (!defaultUnitKey) {
    const byDefaultName = Array.from(cabinetMap.values()).find(
      (c) => c.nameKey === normalizeCabinetKey(DEFAULT_DRAWER_CABINET.name)
    );
    if (byDefaultName) {
      byDefaultName.isDefaultDrawerUnit = true;
      defaultUnitKey = byDefaultName.key;
    } else {
      registerCabinetEntry(DEFAULT_DRAWER_CABINET, { isConfigured: false });
    }
  }

  const findOrDiscoverCabinet = (rawCabinetName, hint = {}) => {
    const cleanName = String(rawCabinetName || "").trim();
    const norm = normalizeCabinetKey(cleanName);
    if (!norm) return cabinetMap.get(defaultUnitKey);

    // Verifica correspondência direta pela chave ou pelo nome normalizado do gaveteiro padrão
    if (cabinetMap.has(norm)) return cabinetMap.get(norm);
    for (const entry of cabinetMap.values()) {
      if (entry.nameKey === norm) return entry;
    }

    const isDrawerStyle = Boolean(hint.preferDrawerUnit) || /^gaveteiro/i.test(cleanName);
    const inferredPrefix =
      hint.slotPrefix ||
      (isDrawerStyle ? "GAVETA" : /prat/i.test(hint.rawSlot || "") ? "PRATELEIRA" : "DIVISORIA");

    return registerCabinetEntry(
      {
        name: cleanName,
        kind: isDrawerStyle ? "GAVETEIRO" : "ARMARIO",
        slotPrefix: inferredPrefix,
        startNumber: 1,
        totalSlots: isDrawerStyle ? 24 : 6,
        columns: isDrawerStyle ? 6 : 3,
        sortOrder: 500 + cabinetMap.size,
      },
      { isConfigured: false }
    );
  };

  const addSlotItem = (cabEntry, slotToken, kind, item) => {
    const token = slotToken || "GERAL";
    if (!cabEntry.slotBuckets.has(token)) {
      cabEntry.slotBuckets.set(token, { components: [], tools: [] });
    }
    const bucket = cabEntry.slotBuckets.get(token);
    if (kind === "COMPONENT") {
      bucket.components.push(item);
      if (item.id) cabEntry.uniqueComponentIds.add(item.id);
    } else {
      bucket.tools.push(item);
      if (item.id) cabEntry.uniqueToolIds.add(item.id);
    }
  };

  const unassignedComponents = [];
  const unassignedTools = [];

  // 2. Alocar Componentes
  for (const comp of components || []) {
    let drawers =
      Array.isArray(comp.drawers) && comp.drawers.length > 0
        ? comp.drawers
        : /gav/i.test(comp.location || "")
        ? parseDrawersInput(comp.location || "").drawers
        : [];

    let cabinetName = String(comp.cabinet || "").trim();
    if (!cabinetName && comp.location) {
      if (comp.location.includes("·")) {
        cabinetName = comp.location.split("·")[0].trim();
      } else if (drawers.length === 0) {
        cabinetName = comp.location.trim();
      }
    }

    if (!cabinetName && drawers.length === 0) {
      unassignedComponents.push(comp);
      continue;
    }

    const targetCab = cabinetName
      ? findOrDiscoverCabinet(cabinetName, { preferDrawerUnit: drawers.length > 0 })
      : cabinetMap.get(defaultUnitKey);

    if (drawers.length > 0) {
      for (const d of drawers) {
        addSlotItem(targetCab, String(d).trim().toUpperCase(), "COMPONENT", comp);
      }
    } else {
      addSlotItem(targetCab, "GERAL", "COMPONENT", comp);
    }
  }

  // 3. Alocar Ferramentas / Equipamentos
  for (const tool of tools || []) {
    let cabinetName = String(tool.cabinet || "").trim();
    let rawShelf = String(tool.shelfOrDrawer || "").trim();

    if (!cabinetName && !rawShelf && tool.location) {
      if (tool.location.includes("·")) {
        const parts = tool.location.split("·");
        cabinetName = parts[0].trim();
        rawShelf = parts.slice(1).join("·").trim();
      } else if (/^gaveta\b/i.test(tool.location.trim())) {
        rawShelf = tool.location.trim();
      } else {
        cabinetName = tool.location.trim();
      }
    }

    if (!cabinetName && !rawShelf) {
      unassignedTools.push(tool);
      continue;
    }

    const targetCab = cabinetName
      ? findOrDiscoverCabinet(cabinetName, { rawSlot: rawShelf })
      : /^gav/i.test(rawShelf)
      ? cabinetMap.get(defaultUnitKey)
      : findOrDiscoverCabinet("Bancada / Uso Geral", { rawSlot: rawShelf });

    const token = parseSlotToken(rawShelf) || "GERAL";
    addSlotItem(targetCab, token, "TOOL", tool);
  }

  // 4. Construir sequência completa numerada e métricas de cada armário
  const resultCabinets = Array.from(cabinetMap.values())
    .sort(
      (a, b) =>
        (a.isDefaultDrawerUnit === b.isDefaultDrawerUnit ? 0 : a.isDefaultDrawerUnit ? -1 : 1) ||
        a.sortOrder - b.sortOrder ||
        a.name.localeCompare(b.name, "pt-BR", { numeric: true })
    )
    .map((cab) => {
      const start = cab.startNumber;
      const baseEnd = start + cab.totalSlots - 1;
      const maxAutoExpand = start + 299;

      let highestInRange = baseEnd;
      const extraTokens = [];
      const generatedNumericTokens = new Set();

      for (const token of cab.slotBuckets.keys()) {
        if (/^\d+$/.test(token)) {
          const num = parseInt(token, 10);
          if (num >= start && num <= maxAutoExpand) {
            if (num > highestInRange) highestInRange = num;
          } else {
            extraTokens.push(token);
          }
        } else {
          extraTokens.push(token);
        }
      }

      const orderedTokens = [];
      for (let n = start; n <= highestInRange; n++) {
        const tok = String(n);
        generatedNumericTokens.add(tok);
        orderedTokens.push(tok);
      }

      // Inserir tokens alfanuméricos (ex.: "12A") logo após seu número base ou ao final, e "GERAL" por último
      extraTokens.sort((a, b) => {
        if (a === "GERAL") return 1;
        if (b === "GERAL") return -1;
        return a.localeCompare(b, "pt-BR", { numeric: true });
      });

      for (const ext of extraTokens) {
        const baseNumMatch = ext.match(/^(\d+)[A-Z]+$/);
        if (baseNumMatch && generatedNumericTokens.has(baseNumMatch[1])) {
          const idx = orderedTokens.lastIndexOf(baseNumMatch[1]);
          orderedTokens.splice(idx + 1, 0, ext);
        } else {
          orderedTokens.push(ext);
        }
      }

      let occupiedSlotsCount = 0;
      let emptySlotsCount = 0;
      const criticalComponentIds = new Set();
      const borrowedToolIds = new Set();
      const maintenanceToolIds = new Set();

      const slots = orderedTokens.map((token) => {
        const bucket = cab.slotBuckets.get(token) || { components: [], tools: [] };
        const slotComponents = [...bucket.components].sort((a, b) =>
          formatComponentDisplayName(a).localeCompare(formatComponentDisplayName(b), "pt-BR", {
            numeric: true,
          })
        );
        const slotTools = [...bucket.tools].sort((a, b) =>
          String(a.name || "").localeCompare(String(b.name || ""), "pt-BR", { numeric: true })
        );

        const totalItems = slotComponents.length + slotTools.length;
        const isEmpty = totalItems === 0;
        if (isEmpty) emptySlotsCount += 1;
        else occupiedSlotsCount += 1;

        let criticalComponentsCount = 0;
        let outOfStockCount = 0;
        for (const c of slotComponents) {
          if (c.critical || Number(c.quantity) <= Number(c.minQuantity ?? 0)) {
            criticalComponentsCount += 1;
            if (c.id) criticalComponentIds.add(c.id);
          }
          if (Number(c.quantity) === 0) outOfStockCount += 1;
        }

        let borrowedToolsCount = 0;
        let maintenanceToolsCount = 0;
        for (const t of slotTools) {
          if (t.status === "EMPRESTADA") {
            borrowedToolsCount += 1;
            if (t.id) borrowedToolIds.add(t.id);
          } else if (t.status === "MANUTENCAO" || t.status === "INDISPONIVEL") {
            maintenanceToolsCount += 1;
            if (t.id) maintenanceToolIds.add(t.id);
          }
        }

        const hasAlert = criticalComponentsCount > 0 || maintenanceToolsCount > 0;
        const state = isEmpty ? "EMPTY" : hasAlert ? "ALERT" : "OCCUPIED";

        return {
          token,
          shortNumber: token === "GERAL" ? "Geral" : token,
          label: formatCabinetSlotLabel(cab.slotPrefix, token),
          isEmpty,
          state,
          hasAlert,
          totalItems,
          components: slotComponents,
          tools: slotTools,
          criticalComponentsCount,
          outOfStockCount,
          borrowedToolsCount,
          maintenanceToolsCount,
          previewText: summarizeSlotPreview(slotComponents, slotTools),
        };
      });

      return {
        key: cab.key,
        id: cab.id,
        isConfigured: cab.isConfigured,
        isDefaultDrawerUnit: cab.isDefaultDrawerUnit,
        name: cab.name,
        kind: cab.kind,
        slotPrefix: cab.slotPrefix,
        startNumber: cab.startNumber,
        totalSlots: slots.length,
        configuredTotalSlots: cab.totalSlots,
        columns: cab.columns,
        sortOrder: cab.sortOrder,
        description: cab.description,
        occupiedSlotsCount,
        emptySlotsCount,
        componentCount: cab.uniqueComponentIds.size,
        toolCount: cab.uniqueToolIds.size,
        totalUniqueItems: cab.uniqueComponentIds.size + cab.uniqueToolIds.size,
        criticalCount: criticalComponentIds.size,
        borrowedCount: borrowedToolIds.size,
        maintenanceCount: maintenanceToolIds.size,
        slots,
      };
    });

  return {
    cabinets: resultCabinets,
    unassignedComponents,
    unassignedTools,
  };
}

/* ============================== NORMALIZAÇÃO DE VALORES E CÓDIGOS ============================== */

/** Formata número decimal com vírgula brasileira sem zeros supérfluos ("4.70" -> "4,7"). */
export function formatDecimalBr(numOrStr) {
  if (typeof numOrStr === "number") {
    if (!Number.isFinite(numOrStr)) return "";
    const fixed = Number(numOrStr.toPrecision(6));
    return String(fixed).replace(".", ",");
  }
  const str = String(numOrStr || "").trim().replace(",", ".");
  const num = Number(str);
  if (!Number.isFinite(num)) return String(numOrStr || "").trim();
  const clean = Number(num.toPrecision(6));
  return String(clean).replace(".", ",");
}

const UNIT_MAP = {
  r: "Ω",
  ohm: "Ω",
  ohms: "Ω",
  "ω": "Ω",
  "Ω": "Ω",
  k: "kΩ",
  kr: "kΩ",
  kohm: "kΩ",
  "kω": "kΩ",
  "kΩ": "kΩ",
  m: "MΩ",
  mohm: "MΩ",
  "mω": "MΩ",
  "MΩ": "MΩ",
  pf: "pF",
  p: "pF",
  nf: "nF",
  n: "nF",
  uf: "µF",
  u: "µF",
  "µf": "µF",
  "μf": "µF",
  "µ": "µF",
  "μ": "µF",
  mf: "mF",
};

/**
 * Interpreta entradas de valores eletrônicos como "1k5", "4.7", "4,7uF", "100uF/25V", "220R".
 * Retorna { value: "1,5", unitHint: "kΩ", voltageHint: "25V" }.
 */
export function parseEngineeringValue(rawInput) {
  let raw = String(rawInput || "").trim();
  if (!raw) return { value: "", unitHint: null, voltageHint: null };

  let voltageHint = null;
  // Detecta tensão digitada junto por hábito antigo (ex.: "100uF 25V", "100uF/25V", "100uF-63V", "0,1uF 1kV")
  const voltageMatch = raw.match(/(?:[\s/\-|]+)(\d+(?:[.,]\d+)?)\s*(kv|v)\b/i);
  if (voltageMatch) {
    const vNum = formatDecimalBr(voltageMatch[1]);
    const vUnit = voltageMatch[2].toLowerCase() === "kv" ? "kV" : "V";
    voltageHint = `${vNum}${vUnit}`;
    raw = raw.slice(0, voltageMatch.index).trim();
  }

  // Caso 1: Notação com letra multiplicadora no meio ("1k5", "4K7", "2M2", "4R7", "3p9", "4n7", "4u7")
  const midMatch = raw.match(/^(\d+)\s*([rRkKmMpPnNuUµμΩ])\s*(\d+)\s*(?:[Ωω]|ohm|f|F)?$/);
  if (midMatch) {
    const intPart = midMatch[1];
    const letter = midMatch[2];
    const fracPart = midMatch[3];
    const unitKey = letter === "M" ? "MΩ" : letter.toLowerCase();
    const unitHint = UNIT_MAP[unitKey] || null;
    const value = formatDecimalBr(`${intPart}.${fracPart}`);
    return { value, unitHint, voltageHint };
  }

  // Caso 2: Número seguido de unidade opcional ("100uF", "4,7 kΩ", "220R", "4.7")
  const stdMatch = raw.match(/^(\d+(?:[.,]\d+)?)\s*([a-zA-ZµμΩω]+)?$/);
  if (stdMatch) {
    const value = formatDecimalBr(stdMatch[1]);
    const rawUnit = stdMatch[2] || "";
    let unitHint = null;
    if (rawUnit) {
      if (rawUnit === "M" || rawUnit === "MΩ") {
        unitHint = "MΩ";
      } else {
        unitHint = UNIT_MAP[rawUnit.toLowerCase()] || UNIT_MAP[rawUnit] || null;
      }
    }
    return { value, unitHint, voltageHint };
  }

  return { value: raw.replace(/\s+/g, " "), unitHint: null, voltageHint };
}

const EIA_VOLTAGE_PREFIXES = {
  "0J": "6,3V",
  "1A": "10V",
  "1C": "16V",
  "1E": "25V",
  "1V": "35V",
  "1H": "50V",
  "1J": "63V",
  "2A": "100V",
  "2C": "160V",
  "2D": "200V",
  "2E": "250V",
  "2G": "400V",
  "2W": "450V",
  "2J": "630V",
  "3A": "1kV",
};

function convertPicofaradsToBestUnit(pf) {
  if (!Number.isFinite(pf) || pf <= 0) return null;
  if (pf >= 1_000_000) {
    return { value: formatDecimalBr(pf / 1_000_000), unit: "µF" };
  }
  if (pf >= 1_000) {
    return { value: formatDecimalBr(pf / 1_000), unit: "nF" };
  }
  return { value: formatDecimalBr(pf), unit: "pF" };
}

/**
 * Decodifica marcações de capacitores cerâmicos/poliéster das gavetas (ex.: "2A104K",
 * "473K250V", "2G224K", "µ22K63", "10nK63", "100nJ400", "104K", "0,01K400").
 */
export function decodeCapacitorMarking(rawMarking) {
  const clean = String(rawMarking || "")
    .trim()
    .toUpperCase()
    .replace(/[µμΜ]/g, "µ");
  if (!clean) return { code: "", value: null, unit: null, voltage: null };

  let working = clean;
  let voltage = null;

  // 1. Prefixo EIA de tensão (ex.: 2A104K, 2G224K, 2E104K)
  const prefixCandidate = working.slice(0, 2);
  if (EIA_VOLTAGE_PREFIXES[prefixCandidate] && /^\d{3}/.test(working.slice(2))) {
    voltage = EIA_VOLTAGE_PREFIXES[prefixCandidate];
    working = working.slice(2).trim();
  }

  // 2. Tensão explícita no final (ex.: 473K250V, 104K 400V, µ22K63, 100NJ400)
  const trailingVoltMatch = working.match(/(?:[\s/\-]|[KJFMG])(\d{2,4})\s*(V|KV)?$/i);
  if (trailingVoltMatch) {
    const vNum = trailingVoltMatch[1];
    const isKv = (trailingVoltMatch[2] || "").toUpperCase() === "KV" || vNum === "1000";
    if (!voltage) {
      voltage = isKv ? "1kV" : `${vNum}V`;
    }
  } else {
    const explicitV = working.match(/(\d{2,4})\s*(KV|V)$/i);
    if (explicitV && !voltage) {
      const isKv = explicitV[2].toUpperCase() === "KV" || explicitV[1] === "1000";
      voltage = isKv ? "1kV" : `${explicitV[1]}V`;
    }
  }

  // 3. Notação europeia de poliéster: "µ22K63", "U33K63", "1µK63", "10NK63", "100NJ400"
  const euroMicroLead = working.match(/^[µU](\d{1,3})(?:[KJFMG]\d*|\b)/);
  if (euroMicroLead) {
    const frac = Number(`0.${euroMicroLead[1]}`);
    const converted = convertPicofaradsToBestUnit(frac * 1_000_000);
    if (converted) return { code: clean, ...converted, voltage };
  }

  const euroInline = working.match(/^(\d+(?:[.,]\d+)?)\s*([µUNP])(?:[KJFMG]\d*|\b)/);
  if (euroInline) {
    const baseVal = Number(euroInline[1].replace(",", "."));
    const letter = euroInline[2];
    const mult = letter === "P" ? 1 : letter === "N" ? 1_000 : 1_000_000;
    const converted = convertPicofaradsToBestUnit(baseVal * mult);
    if (converted) return { code: clean, ...converted, voltage };
  }

  // 4. Notação decimal em µF (ex.: "0,01K400", "0.22K63")
  const decMicro = working.match(/^(0[.,]\d+)(?:[KJFMG]\d*|\b)/);
  if (decMicro) {
    const valUf = Number(decMicro[1].replace(",", "."));
    const converted = convertPicofaradsToBestUnit(valUf * 1_000_000);
    if (converted) return { code: clean, ...converted, voltage };
  }

  // 5. Código EIA de 3 dígitos (ex.: "104", "104K", "473K250V", "221")
  const eiaMatch = working.match(/^(\d{2})(\d)(?:[A-Z\s\-].*|$)/);
  if (eiaMatch) {
    const sig = Number(eiaMatch[1]);
    const multExp = Number(eiaMatch[2]);
    if (sig >= 10 && multExp <= 7) {
      const pf = sig * Math.pow(10, multExp);
      const converted = convertPicofaradsToBestUnit(pf);
      if (converted) return { code: clean, ...converted, voltage };
    }
  }

  return { code: clean, value: null, unit: null, voltage };
}

/** Normaliza Part Number de CI (maiúsculas, sem espaços e sem hífens soltos: "ht12-e" -> "HT12E"). */
export function normalizeIcPartNumber(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[\s\-_/]+/g, "");
}

/** Normaliza códigos de semicondutores/módulos mantendo hífen legítimo ("bta12 - 600b" -> "BTA12-600B"). */
export function normalizeDeviceCode(raw) {
  let clean = String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, " ");
  // Junta espaço acidental entre letras e números em códigos curtos ("BC 337" -> "BC337", "1N 4007" -> "1N4007")
  if (/^[0-9A-Z]{1,4}\s+\d{2,5}[A-Z]{0,3}$/.test(clean)) {
    clean = clean.replace(/\s+/g, "");
  }
  return clean;
}

/* ============================== CATÁLOGO DE TIPOS PADRONIZADOS ============================== */

function makeOptions(items) {
  return items.map((item, idx) => {
    const value = typeof item === "string" ? item : item.value;
    const label = typeof item === "string" ? item : item.label;
    const id =
      typeof item === "object" && item.id
        ? item.id
        : "opt_" +
          normalizeText(value)
            .replace(/\+/g, "pos_")
            .replace(/-/g, "neg_")
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_|_$/g, "");
    return { id, value, label, sortOrder: idx };
  });
}

export const STANDARD_COMPONENT_TYPES = [
  {
    presetKey: "RESISTOR",
    name: "Resistor",
    description: "Resistores fixos de filme de carbono, filme metálico e fio (Gavetas 19 a 39).",
    icon: "bi-sliders",
    attributes: [
      {
        id: "resistance",
        key: "resistance",
        name: "Resistência",
        dataType: "TEXT",
        unit: null,
        required: true,
        sticky: false,
        placeholder: "Ex.: 220, 4,7 ou 1k5",
        sortOrder: 0,
        options: [],
      },
      {
        id: "unit",
        key: "unit",
        name: "Unidade",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 1,
        options: makeOptions([
          { id: "opt_ohm", value: "Ω", label: "Ω" },
          { id: "opt_kohm", value: "kΩ", label: "kΩ" },
          { id: "opt_mohm", value: "MΩ", label: "MΩ" },
        ]),
      },
      {
        id: "power",
        key: "power",
        name: "Potência",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 2,
        options: makeOptions(["1/8W", "1/4W", "1/2W", "1W", "2W", "3W", "5W", "10W"]),
      },
      {
        id: "tolerance",
        key: "tolerance",
        name: "Tolerância",
        dataType: "SELECT",
        unit: null,
        required: false,
        sticky: true,
        sortOrder: 3,
        options: makeOptions(["5%", "1%", "2%", "10%"]),
      },
    ],
  },
  {
    presetKey: "CAPACITOR",
    name: "Capacitor",
    description: "Capacitores eletrolíticos, cerâmicos, poliéster, tântalo e supressores (Gavetas 11 a 16 e 40 a 46).",
    icon: "bi-battery-charging",
    attributes: [
      {
        id: "dielectric",
        key: "dielectric",
        name: "Dielétrico / Subtipo",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 0,
        options: makeOptions([
          "Eletrolítico",
          "Cerâmico",
          "Poliéster",
          "Tântalo",
          "Supressor / Papel Metalizado",
          "SMD",
        ]),
      },
      {
        id: "capacitance",
        key: "capacitance",
        name: "Capacitância",
        dataType: "TEXT",
        unit: null,
        required: true,
        sticky: false,
        placeholder: "Ex.: 100, 4,7 ou 22",
        sortOrder: 1,
        options: [],
      },
      {
        id: "unit",
        key: "unit",
        name: "Unidade",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 2,
        options: makeOptions([
          { id: "opt_pf", value: "pF", label: "pF" },
          { id: "opt_nf", value: "nF", label: "nF" },
          { id: "opt_uf", value: "µF", label: "µF" },
          { id: "opt_mf", value: "mF", label: "mF" },
        ]),
      },
      {
        id: "voltage",
        key: "voltage",
        name: "Tensão Máxima",
        dataType: "SELECT",
        unit: null,
        required: false,
        sticky: false,
        sortOrder: 3,
        options: makeOptions([
          "6,3V",
          "10V",
          "16V",
          "25V",
          "35V",
          "50V",
          "63V",
          "100V",
          "160V",
          "200V",
          "250V",
          "400V",
          "450V",
          "630V",
          "1kV",
          "2kV",
        ]),
      },
      {
        id: "marking",
        key: "marking",
        name: "Código impresso no corpo (opcional)",
        dataType: "TEXT",
        unit: null,
        required: false,
        sticky: false,
        placeholder: "Ex.: 104K, 2A104J, 473K250V, µ22K63",
        sortOrder: 4,
        options: [],
      },
    ],
  },
  {
    presetKey: "POTENTIOMETER",
    name: "Potenciômetro / Trimpot",
    description: "Potenciômetros rotativos, deslizantes e trimpots de ajuste (Gavetas 47, 50 e 51).",
    icon: "bi-speedometer",
    attributes: [
      {
        id: "subtype",
        key: "subtype",
        name: "Subtipo",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 0,
        options: makeOptions([
          "Potenciômetro Linear",
          "Potenciômetro Logarítmico",
          "Potenciômetro Deslizante",
          "Trimpot Horizontal",
          "Trimpot Vertical",
          "Trimpot Multivoltas",
        ]),
      },
      {
        id: "resistance",
        key: "resistance",
        name: "Resistência",
        dataType: "TEXT",
        unit: null,
        required: true,
        sticky: false,
        placeholder: "Ex.: 10, 50, 500",
        sortOrder: 1,
        options: [],
      },
      {
        id: "unit",
        key: "unit",
        name: "Unidade",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 2,
        options: makeOptions([
          { id: "opt_ohm", value: "Ω", label: "Ω" },
          { id: "opt_kohm", value: "kΩ", label: "kΩ" },
          { id: "opt_mohm", value: "MΩ", label: "MΩ" },
        ]),
      },
      {
        id: "marking",
        key: "marking",
        name: "Código impresso (opcional)",
        dataType: "TEXT",
        unit: null,
        required: false,
        sticky: false,
        placeholder: "Ex.: B10K, F103, F502",
        sortOrder: 3,
        options: [],
      },
    ],
  },
  {
    presetKey: "IC",
    name: "Circuito Integrado",
    description: "Portas lógicas, AmpOps, timers, contadores, drivers e optoacopladores (Gavetas 64 a 72).",
    icon: "bi-cpu",
    attributes: [
      {
        id: "partNumber",
        key: "partNumber",
        name: "Código do CI (Part Number)",
        dataType: "TEXT",
        unit: null,
        required: true,
        sticky: false,
        uppercase: true,
        placeholder: "Ex.: LM358N, NE555, 74LS00, CD4017, 4N25",
        sortOrder: 0,
        options: [],
      },
      {
        id: "functionGroup",
        key: "functionGroup",
        name: "Função / Família",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 1,
        options: makeOptions([
          "Porta Lógica",
          "AmpOp / Comparador",
          "Timer / Oscilador",
          "Contador / Registrador",
          "Driver / Potência",
          "Optoacoplador",
          "Codificador / RF",
          "Áudio",
          "Conversor / Interface",
          "Microcontrolador DIP",
          "Outro",
        ]),
      },
      {
        id: "package",
        key: "package",
        name: "Encapsulamento",
        dataType: "SELECT",
        unit: null,
        required: false,
        sticky: true,
        sortOrder: 2,
        options: makeOptions([
          "DIP-4",
          "DIP-6",
          "DIP-8",
          "DIP-14",
          "DIP-16",
          "DIP-18",
          "DIP-20",
          "DIP-24",
          "DIP-28",
          "DIP-40",
          "TO-220",
          "SOIC / SMD",
          "Outro",
        ]),
      },
      {
        id: "detail",
        key: "detail",
        name: "Detalhe curto (opcional)",
        dataType: "TEXT",
        unit: null,
        required: false,
        sticky: false,
        placeholder: "Ex.: Quad NAND, Duplo AmpOp",
        sortOrder: 3,
        options: [],
      },
    ],
  },
  {
    presetKey: "TRANSISTOR",
    name: "Transistor / Tiristor",
    description: "Transistores BJT (NPN/PNP), Darlington, MOSFETs, TRIACs e SCRs (Gavetas 58 a 63).",
    icon: "bi-diagram-3",
    attributes: [
      {
        id: "partNumber",
        key: "partNumber",
        name: "Código / Modelo",
        dataType: "TEXT",
        unit: null,
        required: true,
        sticky: false,
        uppercase: true,
        placeholder: "Ex.: BC337, TIP41C, IRF630N, BTA12-600B",
        sortOrder: 0,
        options: [],
      },
      {
        id: "polarityType",
        key: "polarityType",
        name: "Categoria",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 1,
        options: makeOptions([
          "BJT NPN",
          "BJT PNP",
          "Darlington NPN",
          "Darlington PNP",
          "MOSFET Canal N",
          "MOSFET Canal P",
          "TRIAC",
          "SCR",
          "IGBT",
        ]),
      },
      {
        id: "package",
        key: "package",
        name: "Encapsulamento",
        dataType: "SELECT",
        unit: null,
        required: false,
        sticky: true,
        sortOrder: 2,
        options: makeOptions(["TO-92", "TO-126", "TO-220", "TO-247", "TO-3", "SOT-23 / SMD", "Outro"]),
      },
      {
        id: "rating",
        key: "rating",
        name: "Tensão / Corrente (opcional)",
        dataType: "TEXT",
        unit: null,
        required: false,
        sticky: false,
        placeholder: "Ex.: 45V / 800mA, 100V / 6A",
        sortOrder: 3,
        options: [],
      },
    ],
  },
  {
    presetKey: "VOLTAGE_REGULATOR",
    name: "Regulador de Tensão",
    description: "Reguladores lineares fixos (78xx/79xx), ajustáveis (LM317) e conversores (Gaveta 57).",
    icon: "bi-lightning-charge",
    attributes: [
      {
        id: "partNumber",
        key: "partNumber",
        name: "Código / Modelo",
        dataType: "TEXT",
        unit: null,
        required: true,
        sticky: false,
        uppercase: true,
        placeholder: "Ex.: 7805CV, 7912CV, LM317T",
        sortOrder: 0,
        options: [],
      },
      {
        id: "outputType",
        key: "outputType",
        name: "Tensão / Tipo de Saída",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: false,
        sortOrder: 1,
        options: makeOptions([
          "Fixo +3,3V",
          "Fixo +5V",
          "Fixo +6V",
          "Fixo +9V",
          "Fixo +12V",
          "Fixo +15V",
          "Fixo +24V",
          "Fixo -5V",
          "Fixo -6V",
          "Fixo -12V",
          "Fixo -15V",
          "Ajustável Positivo",
          "Ajustável Negativo",
        ]),
      },
      {
        id: "package",
        key: "package",
        name: "Encapsulamento",
        dataType: "SELECT",
        unit: null,
        required: false,
        sticky: true,
        sortOrder: 2,
        options: makeOptions(["TO-220", "TO-92", "TO-3", "SOT-223 / SMD", "Outro"]),
      },
    ],
  },
  {
    presetKey: "DIODE",
    name: "Diodo / Retificador",
    description: "Diodos retificadores, Zener, sinal, Schottky, DIACs e pontes retificadoras (Gavetas 45, 52 e 53).",
    icon: "bi-arrow-right-circle",
    attributes: [
      {
        id: "subtype",
        key: "subtype",
        name: "Subtipo",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 0,
        options: makeOptions([
          "Retificador",
          "Zener",
          "Sinal / Rápido",
          "Schottky",
          "DIAC",
          "Ponte Retificadora",
          "TVS / Supressor",
        ]),
      },
      {
        id: "partNumber",
        key: "partNumber",
        name: "Código ou Tensão Zener",
        dataType: "TEXT",
        unit: null,
        required: true,
        sticky: false,
        uppercase: true,
        placeholder: "Ex.: 1N4007, 1N5408, DB3, 5V1",
        sortOrder: 1,
        options: [],
      },
      {
        id: "rating",
        key: "rating",
        name: "Corrente / Potência (opcional)",
        dataType: "TEXT",
        unit: null,
        required: false,
        sticky: false,
        placeholder: "Ex.: 1A / 1000V, 3A, 1W",
        sortOrder: 2,
        options: [],
      },
    ],
  },
  {
    presetKey: "LED_DISPLAY",
    name: "LED / Display",
    description: "LEDs difusos, alto brilho, RGB e displays de 7 segmentos, LCD ou OLED (Gavetas 1, 2 e 10).",
    icon: "bi-lightbulb",
    attributes: [
      {
        id: "subtype",
        key: "subtype",
        name: "Subtipo",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 0,
        options: makeOptions([
          "LED 5mm Difuso",
          "LED 5mm Alto Brilho",
          "LED 3mm",
          "LED RGB 5mm",
          "Módulo LED RGB",
          "Display 7 Segmentos (1 dígito)",
          "Display 7 Segmentos (4 dígitos)",
          "Display LCD 16x2",
          "Display LCD 20x4",
          "Display OLED",
          "Matriz de LED",
        ]),
      },
      {
        id: "colorOrPinout",
        key: "colorOrPinout",
        name: "Cor / Configuração",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: false,
        sortOrder: 1,
        options: makeOptions([
          "Vermelho",
          "Amarelo",
          "Verde",
          "Azul",
          "Branco",
          "Laranja",
          "Infravermelho (IR)",
          "RGB Catodo Comum",
          "RGB Anodo Comum",
          "7-Seg Catodo Comum",
          "7-Seg Anodo Comum",
          "I2C / Serial",
          "Paralelo",
        ]),
      },
      {
        id: "detail",
        key: "detail",
        name: "Modelo / Detalhe (opcional)",
        dataType: "TEXT",
        unit: null,
        required: false,
        sticky: false,
        placeholder: "Ex.: 0,56 pol, Backlight Azul",
        sortOrder: 2,
        options: [],
      },
    ],
  },
  {
    presetKey: "SENSOR_MODULE",
    name: "Sensor / Módulo / Atuador",
    description: "Sensores, módulos relé, micro servos, motores e buzzers (Gavetas 2 e 5 a 9).",
    icon: "bi-broadcast",
    attributes: [
      {
        id: "category",
        key: "category",
        name: "Categoria",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 0,
        options: makeOptions([
          "Sensor",
          "Módulo Relé / Potência",
          "Servo / Motor",
          "Buzzer / Áudio",
          "Módulo Comunicação / RF",
          "Outro Módulo",
        ]),
      },
      {
        id: "model",
        key: "model",
        name: "Modelo / Código",
        dataType: "TEXT",
        unit: null,
        required: true,
        sticky: false,
        placeholder: "Ex.: HC-SR04, DHT11, HC-SR501, Micro Servo SG90, Módulo Relé 5V",
        sortOrder: 1,
        options: [],
      },
      {
        id: "detail",
        key: "detail",
        name: "Função / Detalhe (opcional)",
        dataType: "TEXT",
        unit: null,
        required: false,
        sticky: false,
        placeholder: "Ex.: Ultrassônico, Umidade e Temperatura, 1 Canal",
        sortOrder: 2,
        options: [],
      },
    ],
  },
  {
    presetKey: "ELECTROMECH",
    name: "Chave / Conector / Passivo Diverso",
    description: "Push buttons, DIP switches, chaves fim de curso, cristais, fusíveis, soquetes e dissipadores (Gavetas 3, 4, 17, 18, 48, 49, 54 a 56).",
    icon: "bi-plug",
    attributes: [
      {
        id: "subtype",
        key: "subtype",
        name: "Subtipo",
        dataType: "SELECT",
        unit: null,
        required: true,
        sticky: true,
        sortOrder: 0,
        options: makeOptions([
          "Push Button / Chave Táctil",
          "DIP Switch",
          "Chave Fim de Curso",
          "Chave Gangorra / Alavanca",
          "Oscilador de Cristal",
          "Fusível",
          "Soquete para CI",
          "Soquete para Relé",
          "Relé Eletromecânico",
          "Dissipador de Calor",
          "Conector / Borne / Adaptador",
          "Lâmina / Acessório",
          "Indutor / Bobina",
          "Outro",
        ]),
      },
      {
        id: "spec",
        key: "spec",
        name: "Especificação / Valor",
        dataType: "TEXT",
        unit: null,
        required: true,
        sticky: false,
        placeholder: "Ex.: 6x6x5mm, 10 chaves, KW12-3, 20 MHz, Vidro 5A, DIP-8",
        sortOrder: 1,
        options: [],
      },
    ],
  },
];

/* ============================== GERAÇÃO DE ESPECIFICAÇÃO E TOKENS DE BUSCA ============================== */

function resolveAttributeOptionLabel(attr, rawVal) {
  if (rawVal === undefined || rawVal === null || rawVal === "") return "";
  if (attr.dataType === "BOOLEAN") {
    return rawVal === true || rawVal === "true" ? "Sim" : "Não";
  }
  if (attr.dataType === "SELECT" && Array.isArray(attr.options)) {
    const found = attr.options.find(
      (o) => o.id === rawVal || o.value === rawVal || o.label === rawVal
    );
    return found ? found.label : String(rawVal);
  }
  return String(rawVal).trim();
}

function findAttrByKeyOrName(type, key, fallbackNameSubstring) {
  const attrs = type?.attributes || [];
  return (
    attrs.find((a) => a.key === key || a.id === key) ||
    (fallbackNameSubstring
      ? attrs.find((a) => normalizeText(a.name).includes(normalizeText(fallbackNameSubstring)))
      : null)
  );
}

function buildResistanceAliases(numStr, unitLabel) {
  const num = Number(String(numStr || "").replace(",", "."));
  if (!Number.isFinite(num) || num <= 0) return [];
  const aliases = new Set();
  const dot = String(num);
  const comma = dot.replace(".", ",");

  if (unitLabel === "Ω") {
    aliases.add(`${comma}r`);
    aliases.add(`${dot}r`);
    aliases.add(`${comma}ohm`);
    if (String(dot).includes(".")) {
      aliases.add(dot.replace(".", "r"));
    }
  } else if (unitLabel === "kΩ") {
    aliases.add(`${comma}k`);
    aliases.add(`${dot}k`);
    if (String(dot).includes(".")) {
      aliases.add(dot.replace(".", "k"));
    }
    aliases.add(`${Math.round(num * 1000)}r`);
  } else if (unitLabel === "MΩ") {
    aliases.add(`${comma}m`);
    aliases.add(`${dot}m`);
    if (String(dot).includes(".")) {
      aliases.add(dot.replace(".", "m"));
    }
  }
  return Array.from(aliases);
}

function buildCapacitanceAliases(numStr, unitLabel, voltageLabel) {
  const num = Number(String(numStr || "").replace(",", "."));
  if (!Number.isFinite(num) || num <= 0) return [];
  const aliases = new Set();
  const dot = String(num);
  const comma = dot.replace(".", ",");
  const cleanUnit = unitLabel === "µF" ? "uf" : unitLabel.toLowerCase();

  aliases.add(`${comma}${cleanUnit}`);
  aliases.add(`${dot}${cleanUnit}`);
  if (voltageLabel) {
    const v = voltageLabel.toLowerCase();
    aliases.add(`${comma}${cleanUnit}/${v}`);
    aliases.add(`${comma}${cleanUnit}-${v}`);
    aliases.add(`${dot}${cleanUnit}/${v}`);
    aliases.add(`${dot}${cleanUnit} ${v}`);
  }

  // Equivalência útil nF <-> µF (ex.: 100 nF == 0,1 µF == 104)
  let pf = null;
  if (unitLabel === "pF") pf = num;
  if (unitLabel === "nF") pf = num * 1_000;
  if (unitLabel === "µF") pf = num * 1_000_000;

  if (pf && pf >= 10 && pf <= 10_000_000) {
    if (unitLabel === "nF" && num >= 10) {
      const uf = Number((num / 1000).toPrecision(4));
      aliases.add(`${uf}uf`);
      aliases.add(`${String(uf).replace(".", ",")}uf`);
    }
    if (unitLabel === "µF" && num < 1) {
      const nf = Math.round(num * 1000);
      aliases.add(`${nf}nf`);
    }
    // Gera código EIA de 3 dígitos (ex.: 100 nF = 100000 pF -> 104)
    const exp = Math.floor(Math.log10(pf)) - 1;
    if (exp >= 0 && exp <= 6) {
      const sig = Math.round(pf / Math.pow(10, exp));
      if (sig >= 10 && sig <= 99) {
        aliases.add(`${sig}${exp}`);
      }
    }
  }

  return Array.from(aliases);
}

/**
 * Normaliza atributos, gera o nome/especificação padronizado (`name`), `markingCode`,
 * `searchTokens` e assinatura de duplicidade (`duplicateSignature`) de um componente.
 */
export function buildComponentStandardization({
  type,
  rawAttributes = {},
  cabinet = "",
  drawers = [],
  fallbackLocation = "",
  internalCode = "",
} = {}) {
  const normalizedAttributes = { ...rawAttributes };
  const presetKey = type?.presetKey || inferPresetKeyByName(type?.name);
  const extraAliases = [];
  let markingCode = null;

  const getVal = (attr) => (attr ? resolveAttributeOptionLabel(attr, normalizedAttributes[attr.id]) : "");

  // Normalizações específicas por categoria antes de montar o rótulo
  if (presetKey === "RESISTOR" || presetKey === "POTENTIOMETER") {
    const resAttr = findAttrByKeyOrName(type, "resistance", "resistencia");
    const unitAttr = findAttrByKeyOrName(type, "unit", "unidade");
    const markAttr = findAttrByKeyOrName(type, "marking", "codigo");

    if (resAttr && normalizedAttributes[resAttr.id]) {
      const parsed = parseEngineeringValue(normalizedAttributes[resAttr.id]);
      if (parsed.value) normalizedAttributes[resAttr.id] = parsed.value;
      if (parsed.unitHint && unitAttr) {
        const matchOpt = (unitAttr.options || []).find(
          (o) => o.label === parsed.unitHint || o.value === parsed.unitHint
        );
        if (matchOpt) normalizedAttributes[unitAttr.id] = matchOpt.id;
      }
    }
    if (markAttr && normalizedAttributes[markAttr.id]) {
      normalizedAttributes[markAttr.id] = normalizeDeviceCode(normalizedAttributes[markAttr.id]);
      markingCode = normalizedAttributes[markAttr.id] || null;
    }
  } else if (presetKey === "CAPACITOR") {
    const capAttr = findAttrByKeyOrName(type, "capacitance", "capacitancia");
    const unitAttr = findAttrByKeyOrName(type, "unit", "unidade");
    const voltAttr = findAttrByKeyOrName(type, "voltage", "tensao");
    const markAttr = findAttrByKeyOrName(type, "marking", "codigo");

    if (markAttr && normalizedAttributes[markAttr.id]) {
      const decoded = decodeCapacitorMarking(normalizedAttributes[markAttr.id]);
      normalizedAttributes[markAttr.id] = decoded.code;
      markingCode = decoded.code || null;

      if (capAttr && !normalizedAttributes[capAttr.id] && decoded.value) {
        normalizedAttributes[capAttr.id] = decoded.value;
      }
      if (unitAttr && !normalizedAttributes[unitAttr.id] && decoded.unit) {
        const matchOpt = (unitAttr.options || []).find((o) => o.label === decoded.unit);
        if (matchOpt) normalizedAttributes[unitAttr.id] = matchOpt.id;
      }
      if (voltAttr && !normalizedAttributes[voltAttr.id] && decoded.voltage) {
        const matchV = (voltAttr.options || []).find(
          (o) => o.label.toUpperCase() === decoded.voltage.toUpperCase()
        );
        if (matchV) normalizedAttributes[voltAttr.id] = matchV.id;
      }
    }

    if (capAttr && normalizedAttributes[capAttr.id]) {
      const parsed = parseEngineeringValue(normalizedAttributes[capAttr.id]);
      if (parsed.value) normalizedAttributes[capAttr.id] = parsed.value;
      if (parsed.unitHint && unitAttr) {
        const matchOpt = (unitAttr.options || []).find(
          (o) => o.label === parsed.unitHint || o.value === parsed.unitHint
        );
        if (matchOpt) normalizedAttributes[unitAttr.id] = matchOpt.id;
      }
      if (parsed.voltageHint && voltAttr && !normalizedAttributes[voltAttr.id]) {
        const matchV = (voltAttr.options || []).find(
          (o) => o.label.toUpperCase() === parsed.voltageHint.toUpperCase()
        );
        if (matchV) normalizedAttributes[voltAttr.id] = matchV.id;
      }
    }
  } else if (presetKey === "IC") {
    const pnAttr = findAttrByKeyOrName(type, "partNumber", "codigo");
    if (pnAttr && normalizedAttributes[pnAttr.id]) {
      normalizedAttributes[pnAttr.id] = normalizeIcPartNumber(normalizedAttributes[pnAttr.id]);
      const pn = normalizedAttributes[pnAttr.id];
      if (pn.includes("555")) extraAliases.push("ne555 ci555 lm555 555");
    }
  } else if (
    presetKey === "TRANSISTOR" ||
    presetKey === "VOLTAGE_REGULATOR" ||
    presetKey === "DIODE"
  ) {
    const pnAttr = findAttrByKeyOrName(type, "partNumber", "codigo");
    if (pnAttr && normalizedAttributes[pnAttr.id]) {
      normalizedAttributes[pnAttr.id] = normalizeDeviceCode(normalizedAttributes[pnAttr.id]);
    }
  }

  // Montar nome/especificação padronizada
  let specParts = [];
  let coreSignatureParts = [];

  if (presetKey === "RESISTOR") {
    const val = getVal(findAttrByKeyOrName(type, "resistance", "resistencia"));
    const unit = getVal(findAttrByKeyOrName(type, "unit", "unidade"));
    const power = getVal(findAttrByKeyOrName(type, "power", "potencia"));
    const tol = getVal(findAttrByKeyOrName(type, "tolerance", "tolerancia"));
    const mainVal = [val, unit].filter(Boolean).join(" ");
    specParts = [mainVal, power, tol].filter(Boolean);
    coreSignatureParts = [mainVal, power, tol].filter(Boolean);
    extraAliases.push(...buildResistanceAliases(val, unit));
  } else if (presetKey === "CAPACITOR") {
    const diel = getVal(findAttrByKeyOrName(type, "dielectric", "dieletrico"));
    const val = getVal(findAttrByKeyOrName(type, "capacitance", "capacitancia"));
    const unit = getVal(findAttrByKeyOrName(type, "unit", "unidade"));
    const volt = getVal(findAttrByKeyOrName(type, "voltage", "tensao"));
    const mark = getVal(findAttrByKeyOrName(type, "marking", "codigo"));
    const mainVal = [val, unit].filter(Boolean).join(" ");
    specParts = [diel, mainVal, volt].filter(Boolean);
    coreSignatureParts = [diel, mainVal, volt].filter(Boolean);
    if (mark) specParts.push(`(${mark})`);
    extraAliases.push(...buildCapacitanceAliases(val, unit, volt));
  } else if (presetKey === "POTENTIOMETER") {
    const sub = getVal(findAttrByKeyOrName(type, "subtype", "subtipo"));
    const val = getVal(findAttrByKeyOrName(type, "resistance", "resistencia"));
    const unit = getVal(findAttrByKeyOrName(type, "unit", "unidade"));
    const mark = getVal(findAttrByKeyOrName(type, "marking", "codigo"));
    const mainVal = [val, unit].filter(Boolean).join(" ");
    specParts = [sub, mainVal].filter(Boolean);
    coreSignatureParts = [sub, mainVal].filter(Boolean);
    if (mark) specParts.push(`(${mark})`);
    extraAliases.push(...buildResistanceAliases(val, unit));
  } else if (presetKey === "IC") {
    const pn = getVal(findAttrByKeyOrName(type, "partNumber", "codigo"));
    const fn = getVal(findAttrByKeyOrName(type, "functionGroup", "funcao"));
    const pkg = getVal(findAttrByKeyOrName(type, "package", "encapsulamento"));
    const det = getVal(findAttrByKeyOrName(type, "detail", "detalhe"));
    specParts = [pn, fn, pkg].filter(Boolean);
    coreSignatureParts = [pn, pkg].filter(Boolean);
    if (det) specParts.push(`(${det})`);
  } else if (presetKey === "TRANSISTOR") {
    const pn = getVal(findAttrByKeyOrName(type, "partNumber", "codigo"));
    const cat = getVal(findAttrByKeyOrName(type, "polarityType", "categoria"));
    const pkg = getVal(findAttrByKeyOrName(type, "package", "encapsulamento"));
    const rat = getVal(findAttrByKeyOrName(type, "rating", "tensao"));
    specParts = [pn, cat, pkg].filter(Boolean);
    coreSignatureParts = [pn, pkg].filter(Boolean);
    if (rat) specParts.push(`(${rat})`);
  } else if (presetKey === "VOLTAGE_REGULATOR") {
    const pn = getVal(findAttrByKeyOrName(type, "partNumber", "codigo"));
    const out = getVal(findAttrByKeyOrName(type, "outputType", "saida"));
    const pkg = getVal(findAttrByKeyOrName(type, "package", "encapsulamento"));
    specParts = [pn, out, pkg].filter(Boolean);
    coreSignatureParts = [pn, pkg].filter(Boolean);
  } else if (presetKey === "DIODE") {
    const sub = getVal(findAttrByKeyOrName(type, "subtype", "subtipo"));
    const pn = getVal(findAttrByKeyOrName(type, "partNumber", "codigo"));
    const rat = getVal(findAttrByKeyOrName(type, "rating", "corrente"));
    specParts = [sub, pn].filter(Boolean);
    coreSignatureParts = [sub, pn].filter(Boolean);
    if (rat) specParts.push(`(${rat})`);
  } else if (presetKey === "LED_DISPLAY") {
    const sub = getVal(findAttrByKeyOrName(type, "subtype", "subtipo"));
    const col = getVal(findAttrByKeyOrName(type, "colorOrPinout", "cor"));
    const det = getVal(findAttrByKeyOrName(type, "detail", "detalhe"));
    specParts = [sub, col].filter(Boolean);
    coreSignatureParts = [sub, col, det].filter(Boolean);
    if (det) specParts.push(`(${det})`);
  } else if (presetKey === "SENSOR_MODULE") {
    const cat = getVal(findAttrByKeyOrName(type, "category", "categoria"));
    const mod = getVal(findAttrByKeyOrName(type, "model", "modelo"));
    const det = getVal(findAttrByKeyOrName(type, "detail", "funcao"));
    specParts = [cat, mod].filter(Boolean);
    coreSignatureParts = [cat, mod].filter(Boolean);
    if (det) specParts.push(`(${det})`);
  } else {
    // Fallback universal para ELECTROMECH e qualquer Tipo customizado criado pelo Admin
    const sorted = [...(type?.attributes || [])].sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
    );
    for (const attr of sorted) {
      const val = getVal(attr);
      if (!val) continue;
      const formatted = attr.unit ? `${val} ${attr.unit}` : val;
      specParts.push(formatted);
      coreSignatureParts.push(formatted);
    }
  }

  const name = specParts.join(" · ").replace(/\s+\(/g, " (").slice(0, 200);
  const { drawers: parsedDrawers, primaryDrawer } = parseDrawersInput(drawers);
  const location = formatComponentLocation({
    cabinet,
    drawers: parsedDrawers,
    fallbackLocation,
  });

  const drawerTokens = parsedDrawers.map((d) => `gaveta ${d} gav${d} g${d}`);
  const searchTokens = normalizeText(
    [
      type?.name || "",
      name,
      markingCode || "",
      internalCode || "",
      location,
      ...drawerTokens,
      ...extraAliases,
    ]
      .filter(Boolean)
      .join(" ")
  ).slice(0, 600);

  const duplicateSignature = `${type?.id || normalizeText(type?.name)}::${normalizeText(
    coreSignatureParts.join("|") || name
  )}`;

  return {
    name,
    markingCode,
    attributes: normalizedAttributes,
    cabinet: String(cabinet || "").trim() || null,
    drawers: parsedDrawers,
    primaryDrawer,
    location: location || null,
    searchTokens,
    duplicateSignature,
  };
}

export function inferPresetKeyByName(typeName) {
  const n = normalizeText(typeName);
  if (!n) return null;
  if (n.includes("potenciometro") || n.includes("trimpot")) return "POTENTIOMETER";
  if (n.includes("resistor")) return "RESISTOR";
  if (n.includes("capacitor")) return "CAPACITOR";
  if (n.includes("circuito integrado") || n === "ci" || n.includes("porta logica")) return "IC";
  if (n.includes("transistor") || n.includes("tiristor") || n.includes("mosfet") || n.includes("triac")) {
    return "TRANSISTOR";
  }
  if (n.includes("regulador")) return "VOLTAGE_REGULATOR";
  if (n.includes("diodo") || n.includes("retificador")) return "DIODE";
  if (n.includes("led") || n.includes("display")) return "LED_DISPLAY";
  if (n.includes("sensor") || n.includes("modulo") || n.includes("servo") || n.includes("atuador")) {
    return "SENSOR_MODULE";
  }
  if (n.includes("chave") || n.includes("conector") || n.includes("cristal") || n.includes("fusivel")) {
    return "ELECTROMECH";
  }
  return null;
}

/** Formata o título completo de exibição de um componente ("Capacitor — Eletrolítico · 100 µF · 25V"). */
export function formatComponentDisplayName(comp) {
  if (!comp) return "Componente";
  const typeName = comp.componentTypeName || "Componente";
  const spec = comp.name || "";
  if (spec && normalizeText(spec) !== normalizeText(typeName)) {
    return `${typeName} — ${spec}`;
  }
  return typeName;
}
