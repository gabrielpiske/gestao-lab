// js/cabinets.js
import { requireAuth } from "./auth-guard.js";
import { renderLayout } from "./nav.js";
import {
  listCabinets,
  createCabinet,
  updateCabinet,
  deleteCabinet,
  listComponents,
  registerMovement,
  listTools,
  createLoan,
  returnLoan,
} from "./data.js";
import {
  escapeHtml,
  debounce,
  getQueryParam,
  normalizeSearch,
  showSuccess,
  showError,
  formatDate,
  STOCK_MOVEMENT_REASONS,
  TOOL_STATUS_LABELS,
  getToolCategoryLabel,
  normalizeCabinetKey,
  parseSlotToken,
  buildCabinetInventoryMap,
  formatComponentDisplayName,
} from "./utils.js";

const user = await requireAuth();
renderLayout(user, "cabinets");

const isFaculty = ["ADMIN", "DOCENTE"].includes(user.role);
const canOperate = ["ADMIN", "DOCENTE", "ALUNO"].includes(user.role);
const isVisitor = user.role === "VISITANTE";

// Elementos da página
const newCabinetBtn = document.getElementById("new-cabinet-btn");
const searchInput = document.getElementById("cabinet-search-input");
const clearSearchBtn = document.getElementById("clear-cabinet-search-btn");
const shelfGrid = document.getElementById("cabinets-shelf-grid");
const stageSection = document.getElementById("open-cabinet-stage");
const openCabinetTitle = document.getElementById("open-cabinet-title");
const openCabinetSubtitle = document.getElementById("open-cabinet-subtitle");
const openCabinetStats = document.getElementById("open-cabinet-stats");
const editOpenCabinetBtn = document.getElementById("edit-open-cabinet-btn");
const slotsGrid = document.getElementById("open-cabinet-slots-grid");
const unassignedSection = document.getElementById("unassigned-section");
const unassignedCount = document.getElementById("unassigned-count");
const unassignedBody = document.getElementById("unassigned-body");

// Offcanvas da gaveta/divisória aberta
const inspectorEl = document.getElementById("slot-inspector-offcanvas");
const inspectorCabinetName = document.getElementById("inspector-cabinet-name");
const inspectorSlotTitle = document.getElementById("inspector-slot-title");
const inspectorPrevBtn = document.getElementById("inspector-prev-btn");
const inspectorNextBtn = document.getElementById("inspector-next-btn");
const inspectorBody = document.getElementById("inspector-body");
const inspectorFacultyFooter = document.getElementById("inspector-faculty-footer");
const inspectorAddComponentLink = document.getElementById("inspector-add-component-link");
const inspectorAddToolLink = document.getElementById("inspector-add-tool-link");

// Modal de baixa rápida de componente
const qmModalEl = document.getElementById("cab-quick-movement-modal");
const qmForm = document.getElementById("cab-qm-form");
const qmComponentId = document.getElementById("cab-qm-component-id");
const qmComponentTitle = document.getElementById("cab-qm-component-title");
const qmCurrentStock = document.getElementById("cab-qm-current-stock");
const qmLocation = document.getElementById("cab-qm-location");
const qmType = document.getElementById("cab-qm-type");
const qmQuantity = document.getElementById("cab-qm-quantity");
const qmReason = document.getElementById("cab-qm-reason");
const qmNotes = document.getElementById("cab-qm-notes");
const qmError = document.getElementById("cab-qm-error");
const qmSubmitBtn = document.getElementById("cab-qm-submit-btn");

// Modal de empréstimo rápido de ferramenta
const loanModalEl = document.getElementById("cab-tool-loan-modal");
const loanForm = document.getElementById("cab-loan-form");
const loanToolId = document.getElementById("cab-loan-tool-id");
const loanToolName = document.getElementById("cab-loan-tool-name");
const loanExpectedReturn = document.getElementById("cab-loan-expected-return");
const loanNotes = document.getElementById("cab-loan-notes");
const loanError = document.getElementById("cab-loan-error");
const loanSubmitBtn = document.getElementById("cab-loan-submit-btn");

// Modal de criação/configuração de móvel
const cfgModalEl = document.getElementById("cabinet-config-modal");
const cfgForm = document.getElementById("cabinet-config-form");
const cfgTitle = document.getElementById("cabinet-config-title");
const cfgId = document.getElementById("cab-cfg-id");
const cfgName = document.getElementById("cab-cfg-name");
const cfgKind = document.getElementById("cab-cfg-kind");
const cfgSlotPrefix = document.getElementById("cab-cfg-slot-prefix");
const cfgStartNumber = document.getElementById("cab-cfg-start-number");
const cfgTotalSlots = document.getElementById("cab-cfg-total-slots");
const cfgColumns = document.getElementById("cab-cfg-columns");
const cfgDescription = document.getElementById("cab-cfg-description");
const cfgIsDefault = document.getElementById("cab-cfg-is-default");
const cfgError = document.getElementById("cab-cfg-error");
const cfgDeleteBtn = document.getElementById("cab-cfg-delete-btn");
const cfgSubmitBtn = document.getElementById("cab-cfg-submit-btn");

if (isFaculty) {
  newCabinetBtn.classList.remove("d-none");
  editOpenCabinetBtn.classList.remove("d-none");
  inspectorFacultyFooter.classList.remove("d-none");
}

qmReason.innerHTML = STOCK_MOVEMENT_REASONS.map(
  (r) => `<option value="${r.value}" ${r.value === "AULA_PRATICA" ? "selected" : ""}>${r.label}</option>`
).join("");

let inventoryMap = { cabinets: [], unassignedComponents: [], unassignedTools: [] };
let rawComponents = [];
let rawTools = [];
let selectedCabinetKey = null;
let selectedSlotToken = null;
let activeSlotFilter = "ALL";
let searchQuery = "";

// Inicialização com suporte a deep-link (?cabinet=...&slot=...)
const initialCabinetParam = getQueryParam("cabinet");
const initialSlotParam = getQueryParam("slot");

await reloadAllData({ applyInitialDeepLink: true });

// Eventos de busca e filtros
searchInput.addEventListener(
  "input",
  debounce(() => {
    searchQuery = searchInput.value.trim();
    clearSearchBtn.classList.toggle("d-none", !searchQuery);
    autoFocusCabinetOnSearch();
    renderAll();
  }, 160)
);

clearSearchBtn.addEventListener("click", () => {
  searchInput.value = "";
  searchQuery = "";
  clearSearchBtn.classList.add("d-none");
  renderAll();
});

document.querySelectorAll('input[name="slot-filter"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    if (radio.checked) {
      activeSlotFilter = radio.value;
      renderOpenCabinetStage();
    }
  });
});

// Navegação anterior/próxima dentro da gaveta aberta
inspectorPrevBtn.addEventListener("click", () => stepInspectorSlot(-1));
inspectorNextBtn.addEventListener("click", () => stepInspectorSlot(1));

inspectorEl.addEventListener("hidden.bs.offcanvas", () => {
  selectedSlotToken = null;
  slotsGrid.querySelectorAll(".lt-slot-tile.is-selected").forEach((el) => el.classList.remove("is-selected"));
});

// Configuração de móveis
newCabinetBtn.addEventListener("click", () => openCabinetConfigModal(null));
editOpenCabinetBtn.addEventListener("click", () => {
  const currentCab = getSelectedCabinet();
  if (currentCab) openCabinetConfigModal(currentCab);
});

cfgKind.addEventListener("change", () => {
  if (!cfgId.value) {
    if (cfgKind.value === "GAVETEIRO") {
      cfgSlotPrefix.value = "GAVETA";
      cfgTotalSlots.value = 72;
      cfgColumns.value = 8;
    } else {
      cfgSlotPrefix.value = "PRATELEIRA";
      cfgTotalSlots.value = 6;
      cfgColumns.value = 3;
    }
  }
});

cfgForm.addEventListener("submit", onSaveCabinetConfig);
cfgDeleteBtn.addEventListener("click", onDeleteCabinetConfig);
qmForm.addEventListener("submit", onSubmitQuickMovement);
loanForm.addEventListener("submit", onSubmitToolLoan);

/* ============================== CARREGAMENTO E BUSCA ============================== */

async function reloadAllData({ applyInitialDeepLink = false } = {}) {
  try {
    const [cabinets, components, tools] = await Promise.all([
      listCabinets(),
      listComponents(),
      listTools(),
    ]);
    rawComponents = components;
    rawTools = tools;
    inventoryMap = buildCabinetInventoryMap({ cabinets, components, tools });

    if (applyInitialDeepLink && inventoryMap.cabinets.length > 0) {
      let targetCab = null;
      if (initialCabinetParam) {
        const normParam = normalizeCabinetKey(initialCabinetParam);
        targetCab =
          inventoryMap.cabinets.find(
            (c) => c.key === initialCabinetParam || normalizeCabinetKey(c.name) === normParam
          ) || null;
      } else if (initialSlotParam) {
        targetCab = inventoryMap.cabinets.find((c) => c.isDefaultDrawerUnit) || inventoryMap.cabinets[0];
      }

      selectedCabinetKey = targetCab ? targetCab.key : inventoryMap.cabinets[0].key;

      if (initialSlotParam) {
        const cleanSlot = parseSlotToken(initialSlotParam) || initialSlotParam.trim().toUpperCase();
        const activeCab = getSelectedCabinet();
        const foundSlot = activeCab?.slots.find(
          (s) => s.token.toUpperCase() === cleanSlot.toUpperCase()
        );
        if (foundSlot) {
          selectedSlotToken = foundSlot.token;
          renderAll();
          openSlotInspector(activeCab, foundSlot);
          return;
        }
      }
    } else if (
      !selectedCabinetKey ||
      !inventoryMap.cabinets.some((c) => c.key === selectedCabinetKey)
    ) {
      selectedCabinetKey = inventoryMap.cabinets[0]?.key || null;
    }

    renderAll();

    // Se uma gaveta já estava aberta no painel lateral, atualizar seu conteúdo ao vivo
    if (selectedSlotToken) {
      const activeCab = getSelectedCabinet();
      const updatedSlot = activeCab?.slots.find((s) => s.token === selectedSlotToken);
      if (activeCab && updatedSlot) {
        populateSlotInspector(activeCab, updatedSlot);
      }
    }
  } catch (err) {
    console.error("Erro ao carregar mapa de armários:", err);
    shelfGrid.innerHTML = `<div class="lt-card p-3 small text-danger">Erro ao carregar armários: ${escapeHtml(err.message)}</div>`;
  }
}

function getSelectedCabinet() {
  return inventoryMap.cabinets.find((c) => c.key === selectedCabinetKey) || null;
}

function slotMatchesQuery(cab, slot, rawQuery) {
  if (!rawQuery) return false;
  const words = normalizeSearch(rawQuery).split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;

  const slotHaystackParts = [
    cab.name,
    slot.label,
    `n ${slot.token}`,
    `numero ${slot.token}`,
    slot.token,
  ];

  for (const c of slot.components) {
    slotHaystackParts.push(
      c.componentTypeName,
      c.name,
      c.markingCode,
      c.searchTokens,
      c.internalCode,
      c.manufacturer,
      c.notes
    );
  }

  for (const t of slot.tools) {
    slotHaystackParts.push(
      t.name,
      t.category,
      getToolCategoryLabel(t.category),
      t.manufacturer,
      t.model,
      t.patrimonio,
      t.serialNumber,
      t.notes
    );
  }

  const haystack = normalizeSearch(slotHaystackParts.filter(Boolean).join(" "));
  return words.every((w) => haystack.includes(w));
}

function autoFocusCabinetOnSearch() {
  if (!searchQuery) return;
  const currentCab = getSelectedCabinet();
  if (currentCab && currentCab.slots.some((s) => slotMatchesQuery(currentCab, s, searchQuery))) {
    return;
  }
  const firstCabWithHit = inventoryMap.cabinets.find((cab) =>
    cab.slots.some((s) => slotMatchesQuery(cab, s, searchQuery))
  );
  if (firstCabWithHit) {
    selectedCabinetKey = firstCabWithHit.key;
  }
}

/* ============================== RENDERIZAÇÃO VISUAL ============================== */

function renderAll() {
  renderCabinetsShelf();
  renderOpenCabinetStage();
  renderUnassignedSection();
}

function renderCabinetFacadeHtml(cab, hitSlotTokens) {
  if (cab.kind === "GAVETEIRO") {
    const sampleCount = 18;
    const total = Math.max(1, cab.slots.length);
    const cells = [];
    for (let i = 0; i < sampleCount; i++) {
      const startIdx = Math.floor((i * total) / sampleCount);
      const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) * total) / sampleCount));
      const slice = cab.slots.slice(startIdx, endIdx);
      const hasHit = slice.some((s) => hitSlotTokens.has(s.token));
      const hasAlert = slice.some((s) => s.hasAlert);
      const hasItems = slice.some((s) => !s.isEmpty);
      const cls = hasHit
        ? "is-hit"
        : hasAlert
        ? "is-alert"
        : hasItems
        ? "is-filled"
        : "";
      cells.push(`<span class="lt-mini-drawer ${cls}"></span>`);
    }
    return `
      <div class="lt-cabinet-facade" aria-hidden="true">
        <div class="lt-cabinet-mini-matrix">${cells.join("")}</div>
      </div>`;
  }

  return `
    <div class="lt-cabinet-facade" aria-hidden="true">
      <div class="lt-cabinet-doors">
        <span class="lt-cabinet-door lt-cabinet-door--left"></span>
        <span class="lt-cabinet-door lt-cabinet-door--right"></span>
      </div>
    </div>`;
}

function renderCabinetsShelf() {
  if (inventoryMap.cabinets.length === 0) {
    shelfGrid.innerHTML = `
      <div class="lt-card p-4 small text-body-secondary">
        Nenhum armário ou gaveteiro encontrado.
      </div>`;
    return;
  }

  shelfGrid.innerHTML = inventoryMap.cabinets
    .map((cab) => {
      const isOpen = cab.key === selectedCabinetKey;
      const hitSlots = new Set(
        searchQuery
          ? cab.slots.filter((s) => slotMatchesQuery(cab, s, searchQuery)).map((s) => s.token)
          : []
      );
      const hitCount = hitSlots.size;
      const occupancyPct = cab.totalSlots > 0 ? Math.round((cab.occupiedSlotsCount / cab.totalSlots) * 100) : 0;

      const rangeEnd = cab.startNumber + cab.configuredTotalSlots - 1;
      const unitWord =
        cab.slotPrefix === "PRATELEIRA"
          ? "Prateleiras"
          : cab.slotPrefix === "DIVISORIA"
          ? "Divisórias"
          : "Gavetas";
      const rangeLabel = `${unitWord} ${cab.startNumber} a ${Math.max(rangeEnd, cab.startNumber)}`;

      const summaryParts = [];
      if (cab.componentCount > 0) summaryParts.push(`${cab.componentCount} comp.`);
      if (cab.toolCount > 0) summaryParts.push(`${cab.toolCount} equip.`);
      if (summaryParts.length === 0) summaryParts.push("Vazio");

      const statusLine = hitCount > 0
        ? `<span class="text-primary fw-semibold"><i class="bi bi-geo-alt-fill me-1"></i>${hitCount} espaço(s) encontrado(s)</span>`
        : cab.criticalCount > 0
        ? `<span class="text-danger fw-medium"><i class="bi bi-exclamation-triangle-fill me-1"></i>${cab.criticalCount} crítico(s)</span>`
        : `<span class="text-body-secondary">${isOpen ? "Aberto abaixo" : "Clique para abrir"}</span>`;

      return `
        <button
          type="button"
          class="lt-cabinet-card ${isOpen ? "is-open" : ""} ${hitCount > 0 ? "has-search-hits" : ""}"
          data-cabinet-key="${escapeHtml(cab.key)}"
          aria-expanded="${isOpen ? "true" : "false"}"
        >
          ${renderCabinetFacadeHtml(cab, hitSlots)}

          <div>
            <div class="d-flex justify-content-between align-items-start gap-2">
              <h2 class="h6 fw-bold mb-0">${escapeHtml(cab.name)}</h2>
              <i class="bi ${isOpen ? "bi-folder2-open text-primary" : "bi-door-closed text-body-secondary"}"></i>
            </div>
            <div class="small text-body-secondary">${escapeHtml(rangeLabel)}</div>
          </div>

          <div class="w-100 mt-auto">
            <div class="d-flex justify-content-between small mb-1 lt-tabular">
              <span class="text-body-secondary">${cab.occupiedSlotsCount} de ${cab.totalSlots} ocup.</span>
              <span class="fw-medium">${escapeHtml(summaryParts.join(" · "))}</span>
            </div>
            <div class="lt-occupancy-rail mb-2">
              <div class="lt-occupancy-fill" style="width: ${occupancyPct}%;"></div>
            </div>
            <div class="small d-flex justify-content-between align-items-center">
              ${statusLine}
            </div>
          </div>
        </button>`;
    })
    .join("");

  shelfGrid.querySelectorAll(".lt-cabinet-card").forEach((card) => {
    card.addEventListener("click", () => {
      const nextKey = card.dataset.cabinetKey;
      if (selectedCabinetKey !== nextKey) {
        selectedCabinetKey = nextKey;
        selectedSlotToken = null;
        renderAll();
      }
      stageSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  });
}

function renderOpenCabinetStage() {
  const cab = getSelectedCabinet();
  if (!cab) {
    stageSection.classList.add("d-none");
    return;
  }

  stageSection.classList.remove("d-none");
  const iconClass = cab.kind === "GAVETEIRO" ? "bi-grid-3x3-gap-fill" : "bi-archive-fill";
  openCabinetTitle.innerHTML = `<i class="bi ${iconClass} text-primary"></i> ${escapeHtml(cab.name)}`;

  const subtitleParts = [];
  if (cab.description) subtitleParts.push(cab.description);
  subtitleParts.push(
    `Clique em qualquer número para abrir e ver os itens ou cadastrar direto no espaço livre.`
  );
  openCabinetSubtitle.textContent = subtitleParts.join(" · ");
  openCabinetStats.textContent = `${cab.occupiedSlotsCount} ocupados · ${cab.emptySlotsCount} livres`;

  slotsGrid.style.setProperty("--lt-cols", String(cab.columns || (cab.kind === "GAVETEIRO" ? 8 : 3)));
  slotsGrid.classList.toggle("lt-slot-grid--cabinet", cab.kind === "ARMARIO");

  const visibleSlots = cab.slots.filter((slot) => {
    if (activeSlotFilter === "OCCUPIED") return !slot.isEmpty;
    if (activeSlotFilter === "EMPTY") return slot.isEmpty;
    if (activeSlotFilter === "ALERT") return slot.hasAlert;
    return true;
  });

  if (visibleSlots.length === 0) {
    slotsGrid.style.setProperty("--lt-cols", "1");
    slotsGrid.innerHTML = `
      <div class="p-4 text-center text-body-secondary small border rounded bg-body">
        Nenhum espaço deste móvel corresponde ao filtro selecionado.
      </div>`;
    return;
  }

  const hasActiveSearch = Boolean(searchQuery);
  const matchingTokens = new Set(
    hasActiveSearch
      ? visibleSlots.filter((s) => slotMatchesQuery(cab, s, searchQuery)).map((s) => s.token)
      : []
  );

  slotsGrid.innerHTML = visibleSlots
    .map((slot) => {
      const isHit = matchingTokens.has(slot.token);
      const isDimmed = hasActiveSearch && !isHit;
      const isSelected = selectedSlotToken === slot.token;

      const stateClass = slot.isEmpty
        ? "is-empty"
        : slot.hasAlert
        ? "is-alert"
        : "is-occupied";

      const icons = [];
      if (slot.hasAlert) {
        icons.push(`<i class="bi bi-exclamation-circle-fill text-danger" title="Alerta de estoque ou manutenção"></i>`);
      } else if (slot.borrowedToolsCount > 0) {
        icons.push(`<i class="bi bi-person-fill text-primary" title="Equipamento emprestado"></i>`);
      }
      if (slot.components.length > 0) {
        icons.push(`<i class="bi bi-cpu" title="${slot.components.length} componente(s)"></i>`);
      }
      if (slot.tools.length > 0) {
        icons.push(`<i class="bi bi-tools" title="${slot.tools.length} equipamento(s)"></i>`);
      }

      const displayNum =
        cab.kind === "ARMARIO" && /^\d+[A-Z]?$/i.test(slot.token)
          ? slot.label
          : slot.shortNumber;

      return `
        <button
          type="button"
          class="lt-slot-tile ${stateClass} ${isHit ? "is-search-hit" : ""} ${isDimmed ? "is-dimmed" : ""} ${isSelected ? "is-selected" : ""}"
          data-slot-token="${escapeHtml(slot.token)}"
          title="${escapeHtml(slot.label)} · ${escapeHtml(slot.previewText)}"
        >
          ${cab.kind === "GAVETEIRO" ? `<span class="lt-slot-handle" aria-hidden="true"></span>` : ""}
          <div class="lt-slot-top">
            <span class="lt-slot-number">${escapeHtml(displayNum)}</span>
            <span class="lt-slot-icons">${icons.join("")}</span>
          </div>
          <div class="lt-slot-preview">${escapeHtml(slot.previewText)}</div>
        </button>`;
    })
    .join("");

  slotsGrid.querySelectorAll(".lt-slot-tile").forEach((tile) => {
    tile.addEventListener("click", () => {
      const token = tile.dataset.slotToken;
      const slot = cab.slots.find((s) => s.token === token);
      if (!slot) return;
      selectedSlotToken = slot.token;
      slotsGrid.querySelectorAll(".lt-slot-tile").forEach((el) =>
        el.classList.toggle("is-selected", el.dataset.slotToken === token)
      );
      openSlotInspector(cab, slot);
    });
  });
}

function renderUnassignedSection() {
  const comps = inventoryMap.unassignedComponents;
  const tools = inventoryMap.unassignedTools;
  const total = comps.length + tools.length;

  if (total === 0) {
    unassignedSection.classList.add("d-none");
    return;
  }

  unassignedSection.classList.remove("d-none");
  unassignedCount.textContent = String(total);

  const compRows = comps.map(
    (c) => `
      <div class="d-flex justify-content-between align-items-center py-1 border-bottom">
        <span><i class="bi bi-cpu text-primary me-1"></i> ${escapeHtml(formatComponentDisplayName(c))} <span class="text-body-secondary">(${c.quantity} un.)</span></span>
        <a href="component-form.html?id=${encodeURIComponent(c.id)}" class="btn btn-sm btn-outline-secondary py-0 px-2">Definir local</a>
      </div>`
  );

  const toolRows = tools.map(
    (t) => `
      <div class="d-flex justify-content-between align-items-center py-1 border-bottom">
        <span><i class="bi bi-tools text-primary me-1"></i> ${escapeHtml(t.name)}</span>
        <a href="tools.html" class="btn btn-sm btn-outline-secondary py-0 px-2">Abrir em Ferramentas</a>
      </div>`
  );

  unassignedBody.innerHTML = [...compRows, ...toolRows].join("");
}

/* ============================== PAINEL DA GAVETA / DIVISÓRIA ABERTA ============================== */

function openSlotInspector(cab, slot) {
  populateSlotInspector(cab, slot);
  bootstrap.Offcanvas.getOrCreateInstance(inspectorEl).show();
}

function stepInspectorSlot(direction) {
  const cab = getSelectedCabinet();
  if (!cab || !selectedSlotToken) return;
  const idx = cab.slots.findIndex((s) => s.token === selectedSlotToken);
  if (idx === -1) return;
  const nextIdx = idx + direction;
  if (nextIdx < 0 || nextIdx >= cab.slots.length) return;

  const nextSlot = cab.slots[nextIdx];
  selectedSlotToken = nextSlot.token;
  slotsGrid.querySelectorAll(".lt-slot-tile").forEach((el) =>
    el.classList.toggle("is-selected", el.dataset.slotToken === nextSlot.token)
  );
  populateSlotInspector(cab, nextSlot);
}

function populateSlotInspector(cab, slot) {
  inspectorCabinetName.textContent = cab.name;
  inspectorSlotTitle.textContent = slot.label;

  const idx = cab.slots.findIndex((s) => s.token === slot.token);
  inspectorPrevBtn.disabled = idx <= 0;
  inspectorNextBtn.disabled = idx === -1 || idx >= cab.slots.length - 1;

  // Links pré-preenchidos para cadastrar item direto neste espaço
  if (isFaculty) {
    const compParams = new URLSearchParams();
    if (!cab.isDefaultDrawerUnit) {
      compParams.set("cabinet", cab.name);
    }
    if (slot.token !== "GERAL") {
      compParams.set("drawer", slot.token);
    }
    inspectorAddComponentLink.href = `component-form.html?${compParams.toString()}`;

    const toolParams = new URLSearchParams({ new: "1", cabinet: cab.name });
    if (slot.token !== "GERAL") {
      toolParams.set("shelf", slot.label);
    }
    inspectorAddToolLink.href = `tools.html?${toolParams.toString()}`;
  }

  if (slot.isEmpty) {
    inspectorBody.innerHTML = `
      <div class="text-center py-5 px-3">
        <i class="bi bi-inbox fs-2 text-body-secondary d-block mb-2"></i>
        <p class="fw-semibold mb-1">Espaço livre no laboratório</p>
        <p class="small text-body-secondary mb-0">
          Nenhum componente ou equipamento está alocado em <strong>${escapeHtml(slot.label)}</strong> de <strong>${escapeHtml(cab.name)}</strong>.
        </p>
      </div>`;
    return;
  }

  const sections = [];

  if (slot.components.length > 0) {
    const compItemsHtml = slot.components
      .map((c) => {
        const otherDrawers = (Array.isArray(c.drawers) ? c.drawers : []).filter(
          (d) => d !== slot.token
        );
        const sharedHint =
          otherDrawers.length > 0
            ? `<div class="small text-body-secondary">Também compartilhado na(s) gaveta(s): ${escapeHtml(otherDrawers.join(", "))}</div>`
            : "";

        const stockHtml = c.critical
          ? `<span class="text-danger fw-bold">${c.quantity} un.</span> <span class="small text-danger">(crítico · mín. ${c.minQuantity})</span>`
          : `<span class="fw-semibold">${c.quantity} un.</span> <span class="small text-body-secondary">(mín. ${c.minQuantity})</span>`;

        const moveBtn = canOperate
          ? `<button type="button" class="btn btn-sm btn-outline-primary cab-move-comp-btn" data-id="${escapeHtml(c.id)}">
               <i class="bi bi-box-arrow-up-right me-1"></i> Dar baixa
             </button>`
          : "";

        return `
          <div class="lt-drawer-item-row">
            <div class="d-flex justify-content-between align-items-start gap-2 mb-1">
              <div>
                <div class="fw-semibold text-body">${escapeHtml(formatComponentDisplayName(c))}</div>
                ${c.internalCode ? `<div class="small text-body-secondary">Cód: ${escapeHtml(c.internalCode)}</div>` : ""}
                ${sharedHint}
              </div>
              <div class="text-end text-nowrap lt-tabular">${stockHtml}</div>
            </div>
            <div class="d-flex justify-content-end gap-2 mt-2">
              ${moveBtn}
              <a href="component-form.html?id=${encodeURIComponent(c.id)}" class="btn btn-sm btn-outline-secondary" title="${isFaculty ? "Editar componente" : "Ver detalhes"}">
                <i class="bi ${isFaculty ? "bi-pencil" : "bi-eye"}"></i>
              </a>
            </div>
          </div>`;
      })
      .join("");

    sections.push(`
      <div class="mb-3">
        <h3 class="small fw-bold text-body-secondary mb-2">
          <i class="bi bi-cpu text-primary me-1"></i> Componentes (${slot.components.length})
        </h3>
        <div>${compItemsHtml}</div>
      </div>`);
  }

  if (slot.tools.length > 0) {
    const toolItemsHtml = slot.tools
      .map((t) => {
        const statusInfo = TOOL_STATUS_LABELS[t.status] || { label: t.status, badge: "secondary" };
        const catLabel = getToolCategoryLabel(t.category);
        const meta = [catLabel, t.manufacturer, t.model, t.patrimonio].filter(Boolean).join(" · ");

        let loanLine = "";
        if (t.currentLoan) {
          loanLine = isVisitor
            ? `<div class="small text-body-secondary mt-1"><i class="bi bi-person-fill text-primary me-1"></i>Em uso no laboratório</div>`
            : `<div class="small text-body-secondary mt-1"><i class="bi bi-person-fill text-primary me-1"></i>Com <strong>${escapeHtml(t.currentLoan.userName)}</strong> desde ${formatDate(t.currentLoan.borrowedAt)}</div>`;
        }

        let opBtn = "";
        if (canOperate) {
          if (t.status === "DISPONIVEL") {
            opBtn = `
              <button type="button" class="btn btn-sm btn-primary cab-borrow-tool-btn" data-id="${escapeHtml(t.id)}" data-name="${escapeHtml(t.name)}">
                <i class="bi bi-box-arrow-up-right me-1"></i> Emprestar
              </button>`;
          } else if (
            t.status === "EMPRESTADA" &&
            t.currentLoan &&
            (isFaculty || t.currentLoan.userId === user.uid)
          ) {
            opBtn = `
              <button type="button" class="btn btn-sm btn-outline-success cab-return-tool-btn" data-id="${escapeHtml(t.id)}" data-loan-id="${escapeHtml(t.currentLoan.loanId)}">
                <i class="bi bi-check2-circle me-1"></i> Devolver
              </button>`;
          }
        }

        return `
          <div class="lt-drawer-item-row">
            <div class="d-flex justify-content-between align-items-start gap-2">
              <div>
                <div class="fw-semibold text-body">${escapeHtml(t.name)}</div>
                ${meta ? `<div class="small text-body-secondary">${escapeHtml(meta)}</div>` : ""}
                ${loanLine}
              </div>
              <span class="badge text-bg-${statusInfo.badge}">${escapeHtml(statusInfo.label)}</span>
            </div>
            <div class="d-flex justify-content-end gap-2 mt-2">
              ${opBtn}
              <a href="tools.html" class="btn btn-sm btn-outline-secondary" title="Abrir em Equipamentos e Ferramentas">
                <i class="bi bi-arrow-up-right"></i>
              </a>
            </div>
          </div>`;
      })
      .join("");

    sections.push(`
      <div>
        <h3 class="small fw-bold text-body-secondary mb-2">
          <i class="bi bi-tools text-primary me-1"></i> Equipamentos e ferramentas (${slot.tools.length})
        </h3>
        <div>${toolItemsHtml}</div>
      </div>`);
  }

  inspectorBody.innerHTML = sections.join("");

  inspectorBody.querySelectorAll(".cab-move-comp-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const comp = rawComponents.find((c) => c.id === btn.dataset.id);
      if (comp) openQuickMovementModal(comp, cab, slot);
    });
  });

  inspectorBody.querySelectorAll(".cab-borrow-tool-btn").forEach((btn) => {
    btn.addEventListener("click", () => openToolLoanModal(btn.dataset.id, btn.dataset.name));
  });

  inspectorBody.querySelectorAll(".cab-return-tool-btn").forEach((btn) => {
    btn.addEventListener("click", () => onReturnToolFromDrawer(btn));
  });
}

/* ============================== OPERAÇÕES RÁPIDAS (BAIXA E EMPRÉSTIMO) ============================== */

function openQuickMovementModal(comp, cab, slot) {
  qmComponentId.value = comp.id;
  qmComponentTitle.textContent = formatComponentDisplayName(comp);
  qmCurrentStock.textContent = `Estoque: ${comp.quantity} un.`;
  qmLocation.innerHTML = `<i class="bi bi-geo-alt-fill me-1"></i>${escapeHtml(cab.name)} · ${escapeHtml(slot.label)}`;
  qmType.value = "SAIDA";
  qmReason.value = "AULA_PRATICA";
  qmQuantity.value = 1;
  qmNotes.value = "";
  qmError.classList.add("d-none");

  bootstrap.Modal.getOrCreateInstance(qmModalEl).show();
  setTimeout(() => qmQuantity.select(), 180);
}

async function onSubmitQuickMovement(e) {
  e.preventDefault();
  qmError.classList.add("d-none");

  const componentId = qmComponentId.value;
  const type = qmType.value;
  const quantity = Number(qmQuantity.value);
  const reason = qmReason.value;
  const notes = qmNotes.value.trim();

  qmSubmitBtn.disabled = true;
  try {
    await registerMovement(componentId, { type, reason, quantity, notes }, user);
    bootstrap.Modal.getOrCreateInstance(qmModalEl).hide();
    showSuccess(
      type === "SAIDA"
        ? `Baixa de ${quantity} un. registrada com sucesso.`
        : `Reposição de ${quantity} un. registrada com sucesso.`
    );
    await reloadAllData();
  } catch (err) {
    qmError.textContent = err.message || "Não foi possível registrar a movimentação.";
    qmError.classList.remove("d-none");
  } finally {
    qmSubmitBtn.disabled = false;
  }
}

function openToolLoanModal(toolId, toolName) {
  loanToolId.value = toolId;
  loanToolName.textContent = toolName;
  loanExpectedReturn.value = "";
  loanNotes.value = "";
  loanError.classList.add("d-none");
  bootstrap.Modal.getOrCreateInstance(loanModalEl).show();
}

async function onSubmitToolLoan(e) {
  e.preventDefault();
  loanError.classList.add("d-none");
  loanSubmitBtn.disabled = true;

  try {
    await createLoan(
      loanToolId.value,
      {
        expectedReturnAt: loanExpectedReturn.value || null,
        notes: loanNotes.value.trim(),
      },
      user
    );
    bootstrap.Modal.getOrCreateInstance(loanModalEl).hide();
    showSuccess("Empréstimo registrado com sucesso.");
    await reloadAllData();
  } catch (err) {
    loanError.textContent = err.message || "Não foi possível registrar o empréstimo.";
    loanError.classList.remove("d-none");
  } finally {
    loanSubmitBtn.disabled = false;
  }
}

async function onReturnToolFromDrawer(btn) {
  const toolId = btn.dataset.id;
  const loanId = btn.dataset.loanId;
  btn.disabled = true;
  try {
    await returnLoan(toolId, loanId, user);
    showSuccess("Devolução registrada com sucesso.");
    await reloadAllData();
  } catch (err) {
    showError(err.message || "Erro ao registrar devolução.");
    btn.disabled = false;
  }
}

/* ============================== CONFIGURAÇÃO DE MÓVEIS (DOCENTE / ADMIN) ============================== */

function openCabinetConfigModal(cab = null) {
  if (!isFaculty) return;
  cfgError.classList.add("d-none");

  if (cab) {
    cfgTitle.textContent = cab.id ? `Configurar ${cab.name}` : `Salvar layout de ${cab.name}`;
    cfgId.value = cab.id || "";
    cfgName.value = cab.name;
    cfgKind.value = cab.kind;
    cfgSlotPrefix.value = cab.slotPrefix;
    cfgStartNumber.value = cab.startNumber;
    cfgTotalSlots.value = cab.configuredTotalSlots || cab.totalSlots;
    cfgColumns.value = cab.columns;
    cfgDescription.value = cab.description || "";
    cfgIsDefault.checked = Boolean(cab.isDefaultDrawerUnit);
    cfgDeleteBtn.classList.toggle("d-none", !cab.id);
  } else {
    cfgTitle.textContent = "Novo armário ou gaveteiro";
    cfgId.value = "";
    cfgName.value = "";
    cfgKind.value = "ARMARIO";
    cfgSlotPrefix.value = "PRATELEIRA";
    cfgStartNumber.value = 1;
    cfgTotalSlots.value = 6;
    cfgColumns.value = 3;
    cfgDescription.value = "";
    cfgIsDefault.checked = false;
    cfgDeleteBtn.classList.add("d-none");
  }

  bootstrap.Modal.getOrCreateInstance(cfgModalEl).show();
}

async function onSaveCabinetConfig(e) {
  e.preventDefault();
  if (!isFaculty) return;
  cfgError.classList.add("d-none");

  const payload = {
    name: cfgName.value.trim(),
    kind: cfgKind.value,
    slotPrefix: cfgSlotPrefix.value,
    startNumber: Number(cfgStartNumber.value),
    totalSlots: Number(cfgTotalSlots.value),
    columns: Number(cfgColumns.value),
    description: cfgDescription.value.trim(),
    isDefaultDrawerUnit: cfgIsDefault.checked,
  };

  cfgSubmitBtn.disabled = true;
  try {
    if (cfgId.value) {
      await updateCabinet(cfgId.value, payload, user);
      showSuccess("Configuração do móvel atualizada.");
    } else {
      await createCabinet(payload, user);
      showSuccess("Móvel salvo com sucesso.");
    }
    selectedCabinetKey = payload.isDefaultDrawerUnit
      ? "__default_drawer_unit__"
      : normalizeCabinetKey(payload.name);
    bootstrap.Modal.getOrCreateInstance(cfgModalEl).hide();
    await reloadAllData();
  } catch (err) {
    cfgError.textContent =
      err?.code === "permission-denied"
        ? "Permissão pendente no Firestore de produção: publique as novas firestore.rules para salvar móveis personalizados."
        : err.message || "Não foi possível salvar o móvel.";
    cfgError.classList.remove("d-none");
  } finally {
    cfgSubmitBtn.disabled = false;
  }
}

async function onDeleteCabinetConfig() {
  if (!isFaculty || !cfgId.value) return;
  const name = cfgName.value.trim() || "este móvel";
  if (!confirm(`Deseja realmente excluir o cadastro de "${name}"?`)) return;

  cfgDeleteBtn.disabled = true;
  cfgError.classList.add("d-none");
  try {
    await deleteCabinet(cfgId.value);
    bootstrap.Modal.getOrCreateInstance(cfgModalEl).hide();
    selectedCabinetKey = null;
    showSuccess("Móvel excluído com sucesso.");
    await reloadAllData();
  } catch (err) {
    cfgError.textContent = err.message || "Não foi possível excluir o móvel.";
    cfgError.classList.remove("d-none");
  } finally {
    cfgDeleteBtn.disabled = false;
  }
}
