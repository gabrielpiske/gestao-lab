// js/component-form.js
import { requireAuth } from "./auth-guard.js";
import { renderLayout } from "./nav.js";
import {
  listCabinets,
  listComponentTypes,
  getComponentType,
  listComponents,
  getComponent,
  findDuplicateComponents,
  createComponent,
  updateComponent,
  deleteComponent,
  listMovementsByComponent,
  registerMovement,
} from "./data.js";
import {
  escapeHtml,
  getQueryParam,
  showSuccess,
  showError,
  timeAgo,
  debounce,
  STOCK_MOVEMENT_REASONS,
  parseDrawersInput,
  parseEngineeringValue,
  decodeCapacitorMarking,
  buildComponentStandardization,
  formatComponentDisplayName,
} from "./utils.js";

const componentId = getQueryParam("id");
const prefillDrawer = getQueryParam("drawer");
const prefillCabinet = getQueryParam("cabinet");
const isEditing = !!componentId;

// Criar novo componente exige perfil Docente ou Admin; abrir componente existente permite leitura (inclusive Visitante/Aluno)
const user = await requireAuth(isEditing ? {} : { requireFaculty: true });
renderLayout(user, "components");

const isFaculty = ["ADMIN", "DOCENTE"].includes(user.role);
const canMoveStock = ["ADMIN", "DOCENTE", "ALUNO"].includes(user.role);

const typeSelect = document.getElementById("component-type-select");
const noTypesHint = document.getElementById("no-types-hint");
const attributesContainer = document.getElementById("attributes-container");
const markingDecodeHint = document.getElementById("marking-decode-hint");
const specPreviewText = document.getElementById("spec-preview-text");
const specPreviewLocation = document.getElementById("spec-preview-location");
const drawersInput = document.getElementById("drawers-input");
const cabinetInput = document.getElementById("cabinet-input");
const nextDrawerBtn = document.getElementById("next-drawer-btn");
const form = document.getElementById("component-form");
const formError = document.getElementById("form-error");
const duplicateWarning = document.getElementById("duplicate-warning");
const submitBtn = document.getElementById("submit-btn");
const saveExitBtn = document.getElementById("save-exit-btn");
const cancelBtn = document.getElementById("cancel-btn");
const deleteBtn = document.getElementById("delete-component-btn");
const currentDrawerPanel = document.getElementById("current-drawer-panel");
const currentDrawerTitle = document.getElementById("current-drawer-title");
const currentDrawerCount = document.getElementById("current-drawer-count");
const currentDrawerItems = document.getElementById("current-drawer-items");

let componentTypes = [];
let selectedType = null;
let existingComponent = null;
let saveMode = isEditing ? "EXIT" : "NEXT";
let bypassDuplicateSignature = null;

await init();

async function init() {
  const [loadedTypes, loadedCabinets] = await Promise.all([listComponentTypes(), listCabinets()]);
  componentTypes = loadedTypes;
  typeSelect.innerHTML =
    `<option value="">Selecione o tipo...</option>` +
    componentTypes.map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join("");

  const datalistEl = document.getElementById("cabinet-datalist");
  if (datalistEl && loadedCabinets.length > 0) {
    const existingOpts = new Set(
      Array.from(datalistEl.querySelectorAll("option")).map((o) => o.value.trim().toLowerCase())
    );
    for (const cab of loadedCabinets) {
      if (cab.name && !existingOpts.has(cab.name.trim().toLowerCase())) {
        datalistEl.insertAdjacentHTML("beforeend", `<option value="${escapeHtml(cab.name)}"></option>`);
      }
    }
  }

  if (componentTypes.length === 0 && isFaculty) {
    noTypesHint?.classList.remove("d-none");
  }

  if (isEditing) {
    await loadExistingComponent();
    if (!existingComponent) return;

    if (isFaculty) {
      document.getElementById("page-title").textContent = "Editar componente";
      submitBtn.innerHTML = `<i class="bi bi-check2 me-1"></i> Salvar alterações`;
      deleteBtn?.classList.remove("d-none");
      deleteBtn?.addEventListener("click", onDeleteComponent);
    } else {
      document.getElementById("page-title").innerHTML =
        `Detalhes do componente <span class="badge bg-secondary-subtle text-body border ms-2 fw-normal" style="font-size: 0.75rem;">Somente leitura</span>`;
      applyReadOnlyForm();
    }

    if (canMoveStock) {
      document.getElementById("stock-section").classList.remove("d-none");
      renderStockLocationCallout(existingComponent);
      setupMovementReasonOptions();
      await loadMovements();
      document.getElementById("movement-form").addEventListener("submit", onRegisterMovement);
    }
  } else if (isFaculty) {
    document.getElementById("inventory-mode-hint")?.classList.remove("d-none");
    nextDrawerBtn?.classList.remove("d-none");
    saveExitBtn?.classList.remove("d-none");

    if (prefillCabinet) {
      cabinetInput.value = prefillCabinet;
    }
    if (prefillDrawer) {
      drawersInput.value = prefillDrawer;
      await refreshCurrentDrawerSummary();
    }
  }

  if (isFaculty) {
    typeSelect.addEventListener("change", onTypeChange);
    drawersInput.addEventListener("input", () => {
      bypassDuplicateSignature = null;
      updateSpecPreview();
      debouncedRefreshDrawerSummary();
    });
    cabinetInput.addEventListener("input", updateSpecPreview);
    nextDrawerBtn?.addEventListener("click", onAdvanceNextDrawer);

    saveExitBtn?.addEventListener("click", () => {
      saveMode = "EXIT";
      form.requestSubmit();
    });
    submitBtn?.addEventListener("click", () => {
      saveMode = isEditing ? "EXIT" : "NEXT";
    });
    form.addEventListener("submit", onSubmit);
  }

  updateSpecPreview();
}

const debouncedRefreshDrawerSummary = debounce(refreshCurrentDrawerSummary, 350);

function applyReadOnlyForm() {
  form.querySelectorAll("input, select, textarea").forEach((el) => {
    el.disabled = true;
  });
  submitBtn?.classList.add("d-none");
  saveExitBtn?.classList.add("d-none");
  nextDrawerBtn?.classList.add("d-none");
  if (cancelBtn) cancelBtn.textContent = "Voltar";
}

async function loadExistingComponent() {
  existingComponent = await getComponent(componentId);
  if (!existingComponent) {
    showError("Componente não encontrado.");
    window.location.href = "components.html";
    return;
  }

  typeSelect.value = existingComponent.componentTypeId || "";
  typeSelect.disabled = true;
  await onTypeChange({ applyDefaults: false });

  // Preencher localização estruturada (com fallback inteligente para registros legados)
  if (Array.isArray(existingComponent.drawers) && existingComponent.drawers.length > 0) {
    drawersInput.value = existingComponent.drawers.join(", ");
    cabinetInput.value = existingComponent.cabinet || "";
  } else if (existingComponent.location) {
    const parsed = parseDrawersInput(existingComponent.location);
    if (parsed.drawers.length > 0 && /gav/i.test(existingComponent.location)) {
      drawersInput.value = parsed.drawers.join(", ");
      const parts = existingComponent.location.split("·");
      cabinetInput.value = parts.length > 1 ? parts[0].trim() : existingComponent.cabinet || "";
    } else {
      cabinetInput.value = existingComponent.cabinet || existingComponent.location;
    }
  }

  document.getElementById("internal-code").value = existingComponent.internalCode || "";
  document.getElementById("quantity").value = existingComponent.quantity;
  document.getElementById("quantity").disabled = true;
  document.getElementById("min-quantity").value = existingComponent.minQuantity;
  document.getElementById("supplier").value = existingComponent.supplier || "";
  document.getElementById("manufacturer").value = existingComponent.manufacturer || "";
  document.getElementById("acquisition-date").value = existingComponent.acquisitionDate || "";
  document.getElementById("price").value = existingComponent.price ?? "";
  document.getElementById("notes").value = existingComponent.notes || "";

  // Abrir seção de detalhes opcionais se houver algum dado administrativo preenchido
  if (
    existingComponent.internalCode ||
    existingComponent.supplier ||
    existingComponent.manufacturer ||
    existingComponent.acquisitionDate ||
    existingComponent.price !== null && existingComponent.price !== undefined ||
    existingComponent.notes
  ) {
    const collapseEl = document.getElementById("optional-admin-fields");
    if (collapseEl) collapseEl.classList.add("show");
  }

  for (const [attrId, value] of Object.entries(existingComponent.attributes || {})) {
    const field = document.getElementById(`attr-${attrId}`);
    if (!field) continue;
    field.value = String(value);
    // Compatibilidade caso o valor salvo seja o texto do option em vez do id
    if (field.tagName === "SELECT" && !field.value && value) {
      const opt = Array.from(field.options).find(
        (o) => o.textContent.trim().toLowerCase() === String(value).trim().toLowerCase()
      );
      if (opt) field.value = opt.value;
    }
  }

  updateSpecPreview();
}

async function onTypeChange({ applyDefaults = true } = {}) {
  const typeId = typeSelect.value;
  selectedType = typeId ? await getComponentType(typeId) : null;
  bypassDuplicateSignature = null;
  duplicateWarning.classList.add("d-none");
  markingDecodeHint.classList.add("d-none");
  renderAttributeFields();
  if (applyDefaults && !isEditing && selectedType) {
    applySmartTypeDefaults(selectedType);
  }
  updateSpecPreview();
}

function applySmartTypeDefaults(type) {
  const presetKey = type.presetKey || "";
  const selectDefaultByLabel = (attrKey, preferredLabel) => {
    const attr = (type.attributes || []).find((a) => a.key === attrKey || a.id === attrKey);
    if (!attr || attr.dataType !== "SELECT") return;
    const el = document.getElementById(`attr-${attr.id}`);
    if (!el || el.value) return;
    const opt = (attr.options || []).find((o) => o.label === preferredLabel || o.value === preferredLabel);
    if (opt) el.value = opt.id;
  };

  if (presetKey === "RESISTOR") {
    selectDefaultByLabel("unit", "Ω");
    selectDefaultByLabel("power", "1/4W");
    selectDefaultByLabel("tolerance", "5%");
  } else if (presetKey === "CAPACITOR") {
    selectDefaultByLabel("dielectric", "Eletrolítico");
    selectDefaultByLabel("unit", "µF");
  } else if (presetKey === "POTENTIOMETER") {
    selectDefaultByLabel("subtype", "Potenciômetro Linear");
    selectDefaultByLabel("unit", "kΩ");
  } else if (presetKey === "IC") {
    selectDefaultByLabel("package", "DIP-8");
  } else if (presetKey === "TRANSISTOR") {
    selectDefaultByLabel("polarityType", "BJT NPN");
    selectDefaultByLabel("package", "TO-92");
  } else if (presetKey === "VOLTAGE_REGULATOR") {
    selectDefaultByLabel("package", "TO-220");
  } else if (presetKey === "DIODE") {
    selectDefaultByLabel("subtype", "Retificador");
  } else if (presetKey === "LED_DISPLAY") {
    selectDefaultByLabel("subtype", "LED 5mm Difuso");
  }
}

function renderAttributeFields() {
  if (!selectedType || !Array.isArray(selectedType.attributes) || selectedType.attributes.length === 0) {
    attributesContainer.innerHTML = "";
    return;
  }

  const sorted = [...selectedType.attributes].sort((a, b) => a.sortOrder - b.sortOrder);

  attributesContainer.innerHTML = sorted
    .map((attr) => {
      const requiredMark = attr.required ? '<span class="text-danger">*</span>' : "";
      const stickyBadge =
        !isEditing && attr.sticky
          ? `<span class="text-primary ms-1" title="Mantido automaticamente ao salvar e cadastrar o próximo" style="font-size: 0.7rem;"><i class="bi bi-pin-angle-fill"></i> fixo</span>`
          : "";
      const label = `${escapeHtml(attr.name)}${attr.unit ? ` (${escapeHtml(attr.unit)})` : ""} ${requiredMark}${stickyBadge}`;

      if (attr.dataType === "SELECT") {
        const options = [...(attr.options || [])]
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((o) => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.label)}</option>`)
          .join("");
        return `
          <div class="col-12 col-sm-6 col-md-4">
            <label class="form-label small text-body-secondary">${label}</label>
            <select id="attr-${escapeHtml(attr.id)}" data-attr-key="${escapeHtml(attr.key || attr.id)}" class="form-select" ${attr.required ? "required" : ""}>
              <option value="">Selecione...</option>
              ${options}
            </select>
          </div>`;
      }

      if (attr.dataType === "BOOLEAN") {
        return `
          <div class="col-12 col-sm-6 col-md-4">
            <label class="form-label small text-body-secondary">${label}</label>
            <select id="attr-${escapeHtml(attr.id)}" data-attr-key="${escapeHtml(attr.key || attr.id)}" class="form-select" ${attr.required ? "required" : ""}>
              <option value="">Selecione...</option>
              <option value="true">Sim</option>
              <option value="false">Não</option>
            </select>
          </div>`;
      }

      const placeholder = attr.placeholder ? `placeholder="${escapeHtml(attr.placeholder)}"` : "";
      return `
        <div class="col-12 col-sm-6 col-md-4">
          <label class="form-label small text-body-secondary">${label}</label>
          <input
            id="attr-${escapeHtml(attr.id)}"
            data-attr-key="${escapeHtml(attr.key || attr.id)}"
            type="${attr.dataType === "NUMBER" ? "number" : "text"}"
            step="any"
            class="form-control"
            ${placeholder}
            ${attr.required ? "required" : ""}
          >
        </div>`;
    })
    .join("");

  wireSmartAttributeInputs();
}

function wireSmartAttributeInputs() {
  attributesContainer.querySelectorAll("input, select").forEach((el) => {
    el.addEventListener("input", () => {
      bypassDuplicateSignature = null;
      duplicateWarning.classList.add("d-none");
      if (el.dataset.attrKey === "marking") {
        handleMarkingLiveHint(el.value, false);
      }
      updateSpecPreview();
    });

    el.addEventListener("change", () => {
      bypassDuplicateSignature = null;
      duplicateWarning.classList.add("d-none");
      updateSpecPreview();
    });

    if (el.tagName === "INPUT") {
      el.addEventListener("blur", () => {
        const key = el.dataset.attrKey;
        if (key === "resistance" || key === "capacitance") {
          applyEngineeringShorthandToFields(el);
        } else if (key === "marking") {
          handleMarkingLiveHint(el.value, true);
        }
        updateSpecPreview();
      });
    }
  });
}

function applyEngineeringShorthandToFields(inputEl) {
  if (!selectedType || !inputEl.value.trim()) return;
  const parsed = parseEngineeringValue(inputEl.value);
  if (parsed.value) {
    inputEl.value = parsed.value;
  }
  if (parsed.unitHint) {
    const unitAttr = (selectedType.attributes || []).find((a) => a.key === "unit" || a.id === "unit");
    if (unitAttr) {
      const unitSelect = document.getElementById(`attr-${unitAttr.id}`);
      const match = (unitAttr.options || []).find((o) => o.label === parsed.unitHint);
      if (unitSelect && match) unitSelect.value = match.id;
    }
  }
  if (parsed.voltageHint) {
    const voltAttr = (selectedType.attributes || []).find((a) => a.key === "voltage" || a.id === "voltage");
    if (voltAttr) {
      const voltSelect = document.getElementById(`attr-${voltAttr.id}`);
      const match = (voltAttr.options || []).find(
        (o) => o.label.toUpperCase() === parsed.voltageHint.toUpperCase()
      );
      if (voltSelect && match && !voltSelect.value) voltSelect.value = match.id;
    }
  }
}

function handleMarkingLiveHint(rawVal, autoFillEmptyFields) {
  if (!selectedType || selectedType.presetKey !== "CAPACITOR") {
    markingDecodeHint.classList.add("d-none");
    return;
  }
  const decoded = decodeCapacitorMarking(rawVal);
  if (!decoded.value && !decoded.voltage) {
    markingDecodeHint.classList.add("d-none");
    return;
  }

  const parts = [];
  if (decoded.value && decoded.unit) parts.push(`${decoded.value} ${decoded.unit}`);
  if (decoded.voltage) parts.push(decoded.voltage);
  markingDecodeHint.innerHTML = `<i class="bi bi-magic me-1"></i> Código <strong>${escapeHtml(decoded.code)}</strong> reconhecido como: <strong>${escapeHtml(parts.join(" · "))}</strong>`;
  markingDecodeHint.classList.remove("d-none");

  if (autoFillEmptyFields) {
    const capEl = document.getElementById("attr-capacitance");
    const unitAttr = (selectedType.attributes || []).find((a) => a.id === "unit" || a.key === "unit");
    const voltAttr = (selectedType.attributes || []).find((a) => a.id === "voltage" || a.key === "voltage");

    if (capEl && !capEl.value.trim() && decoded.value) {
      capEl.value = decoded.value;
    }
    if (unitAttr && decoded.unit) {
      const unitEl = document.getElementById(`attr-${unitAttr.id}`);
      const match = (unitAttr.options || []).find((o) => o.label === decoded.unit);
      if (unitEl && match && (!capEl?.value || capEl.value === decoded.value)) {
        unitEl.value = match.id;
      }
    }
    if (voltAttr && decoded.voltage) {
      const voltEl = document.getElementById(`attr-${voltAttr.id}`);
      const match = (voltAttr.options || []).find(
        (o) => o.label.toUpperCase() === decoded.voltage.toUpperCase()
      );
      if (voltEl && match && !voltEl.value) {
        voltEl.value = match.id;
      }
    }
  }
}

function collectRawAttributes() {
  const raw = {};
  if (!selectedType) return raw;
  for (const attr of selectedType.attributes || []) {
    const field = document.getElementById(`attr-${attr.id}`);
    const value = field?.value?.trim?.() ?? field?.value ?? "";
    if (value !== "") {
      raw[attr.id] = attr.dataType === "BOOLEAN" ? value === "true" : value;
    }
  }
  return raw;
}

function computeCurrentStandardization() {
  const rawAttributes = collectRawAttributes();
  return buildComponentStandardization({
    type: selectedType,
    rawAttributes,
    cabinet: cabinetInput.value,
    drawers: drawersInput.value,
    internalCode: document.getElementById("internal-code").value,
  });
}

function updateSpecPreview() {
  const std = computeCurrentStandardization();
  if (!selectedType) {
    specPreviewText.textContent = "Selecione o tipo e preencha os campos acima";
  } else {
    const fullTitle = std.name
      ? `${selectedType.name} — ${std.name}`
      : `${selectedType.name} (preencha os atributos)`;
    specPreviewText.textContent = fullTitle;
  }

  const badges = [];
  if (std.cabinet) {
    badges.push(`<span class="lt-cabinet-badge"><i class="bi bi-archive"></i> ${escapeHtml(std.cabinet)}</span>`);
  }
  for (const d of std.drawers) {
    const label = /^\d+[A-Z]?$/.test(d) ? `Gaveta ${d}` : d;
    badges.push(`<span class="lt-drawer-badge"><i class="bi bi-inboxes-fill"></i> ${escapeHtml(label)}</span>`);
  }
  specPreviewLocation.innerHTML =
    badges.length > 0
      ? badges.join("")
      : `<span class="text-body-secondary small">Sem gaveta informada</span>`;
}

async function onAdvanceNextDrawer() {
  const { drawers } = parseDrawersInput(drawersInput.value);
  if (drawers.length === 0) {
    drawersInput.value = "1";
  } else {
    const last = drawers[drawers.length - 1];
    const num = parseInt(last, 10);
    drawersInput.value = Number.isFinite(num) ? String(num + 1) : last;
  }
  updateSpecPreview();
  await refreshCurrentDrawerSummary();
}

async function refreshCurrentDrawerSummary() {
  if (isEditing || !currentDrawerPanel) return;
  const { drawers } = parseDrawersInput(drawersInput.value);
  if (drawers.length === 0) {
    currentDrawerPanel.classList.add("d-none");
    return;
  }

  const targetDrawer = drawers[0];
  currentDrawerPanel.classList.remove("d-none");
  currentDrawerTitle.textContent = `Itens já cadastrados na Gaveta ${targetDrawer}`;

  try {
    const items = await listComponents({ drawer: targetDrawer });
    currentDrawerCount.textContent = `${items.length} item(ns)`;
    if (items.length === 0) {
      currentDrawerItems.innerHTML = `<span class="text-body-secondary">Nenhum componente salvo na Gaveta ${escapeHtml(targetDrawer)} ainda.</span>`;
      return;
    }
    currentDrawerItems.innerHTML = items
      .map(
        (c) => `
        <div class="d-flex justify-content-between align-items-center border-bottom py-1">
          <span>
            <strong>${escapeHtml(c.componentTypeName)}</strong>
            ${c.name ? `— ${escapeHtml(c.name)}` : ""}
          </span>
          <span class="d-flex align-items-center gap-2">
            <span class="badge bg-secondary-subtle text-body border">${c.quantity} un.</span>
            <a href="component-form.html?id=${encodeURIComponent(c.id)}" class="text-decoration-none small" title="Abrir componente">
              <i class="bi bi-box-arrow-up-right"></i>
            </a>
          </span>
        </div>`
      )
      .join("");
  } catch (err) {
    console.error("Erro ao consultar itens da gaveta:", err);
  }
}

async function onSubmit(e) {
  e.preventDefault();
  if (!isFaculty) return;
  formError.classList.add("d-none");

  const typeId = typeSelect.value;
  if (!typeId || !selectedType) {
    showFormError("Selecione um tipo de componente.");
    return;
  }

  // Aplicar normalizações pendentes nos campos antes de validar obrigatoriedade
  attributesContainer.querySelectorAll("input").forEach((inputEl) => {
    const key = inputEl.dataset.attrKey;
    if (key === "resistance" || key === "capacitance") {
      applyEngineeringShorthandToFields(inputEl);
    } else if (key === "marking") {
      handleMarkingLiveHint(inputEl.value, true);
    }
  });

  const std = computeCurrentStandardization();

  for (const attr of selectedType.attributes || []) {
    const val = std.attributes[attr.id];
    if (attr.required && (val === undefined || val === null || val === "")) {
      showFormError(`O atributo "${attr.name}" é obrigatório.`);
      return;
    }
  }

  // Verificação anti-duplicidade
  if (std.name && bypassDuplicateSignature !== std.duplicateSignature) {
    try {
      const duplicates = await findDuplicateComponents({
        componentTypeId: typeId,
        name: std.name,
        excludeId: isEditing ? componentId : null,
      });
      if (duplicates.length > 0) {
        const dup = duplicates[0];
        const dupLoc = dup.location || "sem gaveta informada";
        duplicateWarning.innerHTML = `
          <div class="d-flex flex-column gap-2">
            <div>
              <i class="bi bi-exclamation-triangle-fill me-1"></i>
              <strong>Possível duplicidade detectada:</strong> já existe
              <strong>${escapeHtml(formatComponentDisplayName(dup))}</strong> cadastrado em
              <strong>${escapeHtml(dupLoc)}</strong> (Estoque: ${dup.quantity} un.).
            </div>
            <div class="d-flex flex-wrap gap-2">
              <a href="component-form.html?id=${encodeURIComponent(dup.id)}" class="btn btn-sm btn-warning">
                <i class="bi bi-pencil-square me-1"></i> Abrir cadastro existente (ex.: incluir outra gaveta)
              </a>
              <button type="button" id="confirm-duplicate-btn" class="btn btn-sm btn-outline-secondary">
                Cadastrar novo registro mesmo assim
              </button>
            </div>
          </div>`;
        duplicateWarning.classList.remove("d-none");
        document.getElementById("confirm-duplicate-btn")?.addEventListener("click", () => {
          bypassDuplicateSignature = std.duplicateSignature;
          duplicateWarning.classList.add("d-none");
          form.requestSubmit();
        });
        return;
      }
    } catch (err) {
      console.warn("Não foi possível verificar duplicidade:", err);
    }
  }

  // Sincronizar campos normalizados de volta na UI
  for (const [attrId, normVal] of Object.entries(std.attributes)) {
    const el = document.getElementById(`attr-${attrId}`);
    if (el && typeof normVal === "string") el.value = normVal;
  }

  const payload = {
    componentTypeId: typeId,
    componentTypeName: selectedType.name || "",
    name: std.name || null,
    markingCode: std.markingCode || null,
    searchTokens: std.searchTokens || null,
    cabinet: std.cabinet,
    drawers: std.drawers,
    primaryDrawer: std.primaryDrawer,
    location: std.location,
    internalCode: document.getElementById("internal-code").value.trim() || null,
    quantity: Number(document.getElementById("quantity").value),
    minQuantity: Number(document.getElementById("min-quantity").value),
    supplier: document.getElementById("supplier").value.trim() || null,
    manufacturer: document.getElementById("manufacturer").value.trim() || null,
    acquisitionDate: document.getElementById("acquisition-date").value || null,
    price: document.getElementById("price").value ? Number(document.getElementById("price").value) : null,
    notes: document.getElementById("notes").value.trim() || null,
    attributes: std.attributes,
  };

  submitBtn.disabled = true;
  if (saveExitBtn) saveExitBtn.disabled = true;

  try {
    if (isEditing) {
      const { quantity, ...patchWithoutQuantity } = payload;
      await updateComponent(componentId, patchWithoutQuantity);
      showSuccess("Componente atualizado com sucesso.");
      window.location.href = "components.html";
      return;
    }

    await createComponent(payload);
    const savedLabel = std.name ? `${selectedType.name} — ${std.name}` : selectedType.name;
    showSuccess(`Salvo: ${savedLabel}${std.location ? ` (${std.location})` : ""}`);

    if (saveMode === "EXIT") {
      window.location.href = "components.html";
      return;
    }

    // Modo Inventário Contínuo: manter Tipo, atributos fixos (sticky), Gaveta, Armário e Estoque Mínimo
    resetFormForNextItem();
    await refreshCurrentDrawerSummary();
  } catch (err) {
    console.error(err);
    showFormError(err.message || "Não foi possível salvar o componente.");
  } finally {
    submitBtn.disabled = false;
    if (saveExitBtn) saveExitBtn.disabled = false;
  }
}

function resetFormForNextItem() {
  bypassDuplicateSignature = null;
  duplicateWarning.classList.add("d-none");
  markingDecodeHint.classList.add("d-none");

  let firstClearedField = null;
  if (selectedType) {
    const sorted = [...(selectedType.attributes || [])].sort((a, b) => a.sortOrder - b.sortOrder);
    for (const attr of sorted) {
      const el = document.getElementById(`attr-${attr.id}`);
      if (!el) continue;
      if (!attr.sticky) {
        el.value = "";
        if (!firstClearedField) firstClearedField = el;
      }
    }
  }

  document.getElementById("quantity").value = 0;
  document.getElementById("internal-code").value = "";
  document.getElementById("notes").value = "";
  updateSpecPreview();

  if (firstClearedField) {
    firstClearedField.focus();
  } else {
    document.getElementById("quantity").focus();
  }
}

async function onDeleteComponent() {
  if (!isFaculty || !isEditing) return;
  const label = formatComponentDisplayName(existingComponent);
  if (!confirm(`Tem certeza que deseja excluir permanentemente "${label}"?`)) return;

  deleteBtn.disabled = true;
  try {
    await deleteComponent(componentId);
    showSuccess("Componente excluído com sucesso.");
    window.location.href = "components.html";
  } catch (err) {
    console.error("Erro ao excluir componente:", err);
    showFormError(err.message || "Não foi possível excluir o componente.");
    deleteBtn.disabled = false;
  }
}

function showFormError(message) {
  formError.textContent = message;
  formError.classList.remove("d-none");
}

/* ---------------- Movimentação de estoque (ao abrir componente existente) ---------------- */

function renderStockLocationCallout(comp) {
  const box = document.getElementById("stock-location-callout");
  if (!box) return;
  const drawers = Array.isArray(comp.drawers) && comp.drawers.length > 0
    ? comp.drawers
    : parseDrawersInput(comp.location || "").drawers;

  const badges = [];
  if (comp.cabinet) {
    badges.push(`<span class="lt-cabinet-badge"><i class="bi bi-archive"></i> ${escapeHtml(comp.cabinet)}</span>`);
  }
  if (drawers.length > 0) {
    for (const d of drawers) {
      const lbl = /^\d+[A-Z]?$/.test(d) ? `Gaveta ${d}` : d;
      badges.push(`<span class="lt-drawer-badge"><i class="bi bi-inboxes-fill"></i> ${escapeHtml(lbl)}</span>`);
    }
  } else if (comp.location) {
    badges.push(`<span class="lt-drawer-badge"><i class="bi bi-geo-alt-fill"></i> ${escapeHtml(comp.location)}</span>`);
  }

  box.innerHTML = badges.length
    ? `<div class="d-flex align-items-center gap-1 flex-wrap"><span class="small text-body-secondary me-1">Local:</span>${badges.join("")}</div>`
    : `<span class="small text-body-secondary">Local não informado</span>`;
}

function setupMovementReasonOptions() {
  const select = document.getElementById("movement-reason");
  select.innerHTML = STOCK_MOVEMENT_REASONS.map(
    (r) => `<option value="${r.value}" ${r.value === "AULA_PRATICA" ? "selected" : ""}>${r.label}</option>`
  ).join("");
}

async function onRegisterMovement(e) {
  e.preventDefault();
  const errorBox = document.getElementById("movement-error");
  errorBox.classList.add("d-none");

  const type = document.getElementById("movement-type").value;
  const reason = document.getElementById("movement-reason").value;
  const quantity = Number(document.getElementById("movement-quantity").value);
  const notes = document.getElementById("movement-notes").value.trim();

  try {
    await registerMovement(componentId, { type, reason, quantity, notes }, user);
    showSuccess(type === "SAIDA" ? "Baixa de estoque registrada." : "Entrada de estoque registrada.");
    document.getElementById("movement-notes").value = "";
    document.getElementById("movement-quantity").value = 1;
    existingComponent = await getComponent(componentId);
    document.getElementById("quantity").value = existingComponent.quantity;
    await loadMovements();
  } catch (err) {
    errorBox.textContent = err.message || "Não foi possível registrar a movimentação.";
    errorBox.classList.remove("d-none");
  }
}

async function loadMovements() {
  const container = document.getElementById("movements-list");
  const reasonLabels = Object.fromEntries(STOCK_MOVEMENT_REASONS.map((r) => [r.value, r.label]));
  try {
    const movements = await listMovementsByComponent(componentId, 20);
    if (movements.length === 0) {
      container.innerHTML = `<p class="text-body-secondary small mb-0">Nenhuma movimentação registrada ainda.</p>`;
      return;
    }
    container.innerHTML = movements
      .map(
        (m) => `
        <div class="d-flex justify-content-between small border-bottom pb-2">
          <span>
            <i class="bi ${m.type === "ENTRADA" ? "bi-arrow-down-circle text-success" : "bi-arrow-up-circle text-danger"}"></i>
            ${m.quantity} un. — ${escapeHtml(reasonLabels[m.reason] || m.reason)}
            ${m.notes ? `— <span class="text-body-secondary">${escapeHtml(m.notes)}</span>` : ""}
          </span>
          <span class="text-body-secondary">${escapeHtml(m.userName)} · ${timeAgo(m.occurredAt)}</span>
        </div>`
      )
      .join("");
  } catch (err) {
    container.innerHTML = `<p class="text-danger small mb-0">Erro ao carregar histórico.</p>`;
  }
}
