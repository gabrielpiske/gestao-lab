// js/tools.js
import { requireAuth } from "./auth-guard.js";
import { renderLayout } from "./nav.js";
import {
  listCabinets,
  listTools,
  getTool,
  createTool,
  updateTool,
  deleteTool,
  listLoanHistory,
  createLoan,
  returnLoan,
} from "./data.js";
import {
  escapeHtml,
  debounce,
  getQueryParam,
  showSuccess,
  showError,
  formatDate,
  formatDateTime,
  TOOL_CONDITIONS,
  TOOL_STATUS_LABELS,
  TOOL_CATEGORIES,
  getToolCategoryLabel,
  formatToolLocation,
  parseSlotToken,
} from "./utils.js";

const user = await requireAuth();
renderLayout(user, "tools");

const isFaculty = ["ADMIN", "DOCENTE"].includes(user.role);
const canOperate = ["ADMIN", "DOCENTE", "ALUNO"].includes(user.role);
const isVisitor = user.role === "VISITANTE";

if (isFaculty) {
  document.getElementById("new-tool-btn").classList.remove("d-none");
}

document.getElementById("tool-condition").innerHTML = TOOL_CONDITIONS.map(
  (c) => `<option value="${c.value}">${c.label}</option>`
).join("");

const categoryOptionsHtml = TOOL_CATEGORIES.map(
  (c) => `<option value="${c.value}">${escapeHtml(c.label)}</option>`
).join("");
document.getElementById("tool-category").innerHTML = categoryOptionsHtml;
document.getElementById("filter-category").insertAdjacentHTML("beforeend", categoryOptionsHtml);

const searchInput = document.getElementById("filter-search");
const categoryFilterSelect = document.getElementById("filter-category");
const statusSelect = document.getElementById("filter-status");
const toolStatusSelect = document.getElementById("tool-status");
const toolSaveCloseBtn = document.getElementById("tool-save-close-btn");
const toolSubmitBtn = document.getElementById("tool-submit-btn");
const toolForm = document.getElementById("tool-form");
const grid = document.getElementById("tools-grid");

let loanTargetToolId = null;
let toolSaveMode = "NEXT";

await populateCabinetDatalist();
await loadTools();

if (isFaculty && getQueryParam("new") === "1") {
  openNewToolModal({
    cabinet: getQueryParam("cabinet") || "",
    shelf: getQueryParam("shelf") || "",
  });
}

searchInput.addEventListener("input", debounce(loadTools, 250));
categoryFilterSelect.addEventListener("change", loadTools);
statusSelect.addEventListener("change", loadTools);
document.getElementById("new-tool-btn").addEventListener("click", () => openNewToolModal());
toolSaveCloseBtn?.addEventListener("click", () => {
  toolSaveMode = "CLOSE";
  toolForm.requestSubmit();
});
toolSubmitBtn?.addEventListener("click", () => {
  const isEditing = !!document.getElementById("tool-id").value;
  toolSaveMode = isEditing ? "CLOSE" : "NEXT";
});
toolForm.addEventListener("submit", onSaveTool);
document.getElementById("loan-form").addEventListener("submit", onConfirmLoan);

function resetOperationalStatusSelect(currentStatus = "DISPONIVEL") {
  if (currentStatus === "EMPRESTADA") {
    toolStatusSelect.innerHTML = `<option value="EMPRESTADA" selected>Emprestada (devolva para alterar)</option>`;
    toolStatusSelect.disabled = true;
  } else {
    toolStatusSelect.innerHTML = `
      <option value="DISPONIVEL">Disponível</option>
      <option value="MANUTENCAO">Em manutenção</option>
      <option value="INDISPONIVEL">Indisponível</option>`;
    toolStatusSelect.value = currentStatus || "DISPONIVEL";
    toolStatusSelect.disabled = false;
  }
}

async function loadTools() {
  grid.innerHTML = `<div class="col-12"><p class="text-body-secondary small">Carregando...</p></div>`;
  try {
    const tools = await listTools({
      status: statusSelect.value || undefined,
      category: categoryFilterSelect.value || undefined,
      q: searchInput.value.trim() || undefined,
    });

    if (tools.length === 0) {
      grid.innerHTML = `<div class="col-12"><p class="text-body-secondary small">Nenhuma ferramenta encontrada.</p></div>`;
      return;
    }

    grid.innerHTML = tools.map((tool) => renderToolCard(tool)).join("");

    grid.querySelectorAll("[data-action='borrow']").forEach((btn) =>
      btn.addEventListener("click", () => openLoanModal(btn.dataset.id, btn.dataset.name))
    );
    grid.querySelectorAll("[data-action='return']").forEach((btn) =>
      btn.addEventListener("click", () => onReturnLoan(btn.dataset.id, btn.dataset.loanId))
    );
    grid.querySelectorAll("[data-action='history']").forEach((btn) =>
      btn.addEventListener("click", () => openHistoryModal(btn.dataset.id, btn.dataset.name))
    );
    grid.querySelectorAll("[data-action='edit']").forEach((btn) =>
      btn.addEventListener("click", () => onEditTool(btn.dataset.id))
    );
    grid.querySelectorAll("[data-action='delete']").forEach((btn) =>
      btn.addEventListener("click", () => onDeleteTool(btn.dataset.id, btn.dataset.name))
    );
  } catch (err) {
    console.error(err);
    grid.innerHTML = `<div class="col-12"><p class="text-danger small">Erro ao carregar ferramentas: ${escapeHtml(err.message)}</p></div>`;
  }
}

function renderToolCard(tool) {
  const statusInfo = TOOL_STATUS_LABELS[tool.status] || { label: tool.status, badge: "secondary" };
  const conditionInfo = TOOL_CONDITIONS.find((c) => c.value === tool.condition)?.label || tool.condition || "Não informado";
  const categoryLabel = getToolCategoryLabel(tool.category);
  const subtitle = [tool.manufacturer, tool.model].filter(Boolean).join(" · ");

  const loanInfo = tool.currentLoan
    ? `<div class="p-2 my-2 rounded bg-body-tertiary border border-subtle">
         <p class="small text-body mb-0">
           <i class="bi bi-person-fill text-primary me-1"></i>${
             isVisitor
               ? "<strong>Em uso no laboratório</strong>"
               : `<strong>Com:</strong> ${escapeHtml(tool.currentLoan.userName)}`
           }
         </p>
         <p class="small text-body-secondary mb-0">
           Desde: ${formatDate(tool.currentLoan.borrowedAt)}
           ${tool.currentLoan.expectedReturnAt ? ` · Previsão: <strong>${formatDate(tool.currentLoan.expectedReturnAt)}</strong>` : ""}
         </p>
       </div>`
    : "";

  const tags = [];
  if (categoryLabel) {
    tags.push(
      `<span class="badge bg-primary-subtle text-primary border border-primary-subtle">${escapeHtml(categoryLabel)}</span>`
    );
  }
  if (tool.patrimonio) {
    tags.push(`<span class="badge bg-secondary-subtle text-body border">${escapeHtml(tool.patrimonio)}</span>`);
  }
  tags.push(
    `<span class="badge bg-info-subtle text-info-emphasis border border-info-subtle"><i class="bi bi-shield-check me-1"></i>${escapeHtml(conditionInfo)}</span>`
  );
  if (tool.location) {
    const params = new URLSearchParams();
    const cabName = tool.cabinet || (tool.location.includes("·") ? tool.location.split("·")[0].trim() : tool.location);
    const slotTok = parseSlotToken(tool.shelfOrDrawer || "");
    if (cabName) params.set("cabinet", cabName);
    if (slotTok) params.set("slot", slotTok);
    tags.push(
      `<a href="cabinets.html?${params.toString()}" class="lt-drawer-badge" style="font-size: 0.72rem; padding: 0.14rem 0.5rem;" title="Abrir na visão de armários"><i class="bi bi-geo-alt-fill"></i>${escapeHtml(tool.location)}</a>`
    );
  }

  const actionBtns = [];
  if (canOperate) {
    if (tool.status === "DISPONIVEL") {
      actionBtns.push(
        `<button class="btn btn-sm btn-primary" data-action="borrow" data-id="${tool.id}" data-name="${escapeHtml(tool.name)}">
           <i class="bi bi-box-arrow-up-right me-1"></i> Emprestar
         </button>`
      );
    } else if (
      tool.status === "EMPRESTADA" &&
      tool.currentLoan &&
      (isFaculty || tool.currentLoan.userId === user.uid)
    ) {
      actionBtns.push(
        `<button class="btn btn-sm btn-outline-success" data-action="return" data-id="${tool.id}" data-loan-id="${tool.currentLoan.loanId}">
           <i class="bi bi-check2-circle me-1"></i> Registrar devolução
         </button>`
      );
    }

    actionBtns.push(
      `<button class="btn btn-sm btn-outline-secondary" data-action="history" data-id="${tool.id}" data-name="${escapeHtml(tool.name)}" title="Histórico de empréstimos">
         <i class="bi bi-clock-history"></i>
       </button>`
    );
  }

  if (isFaculty) {
    actionBtns.push(
      `<button class="btn btn-sm btn-outline-secondary" data-action="edit" data-id="${tool.id}" title="Editar ferramenta">
         <i class="bi bi-pencil"></i>
       </button>`
    );
    const isBorrowed = tool.status === "EMPRESTADA";
    actionBtns.push(
      `<button class="btn btn-sm btn-outline-danger" data-action="delete" data-id="${tool.id}" data-name="${escapeHtml(tool.name)}" ${
        isBorrowed ? "disabled title='Devolva a ferramenta antes de excluir'" : "title='Excluir ferramenta'"
      }>
         <i class="bi bi-trash"></i>
       </button>`
    );
  }

  return `
    <div class="col-12 col-md-6">
      <div class="lt-card p-3 h-100 d-flex flex-column justify-content-between">
        <div>
          <div class="d-flex justify-content-between align-items-start mb-2 gap-2">
            <div>
              <p class="fw-semibold small mb-0 text-body fs-6">${escapeHtml(tool.name)}</p>
              ${subtitle ? `<p class="small text-body-secondary mb-0">${escapeHtml(subtitle)}</p>` : ""}
            </div>
            <span class="badge text-bg-${statusInfo.badge}">${statusInfo.label}</span>
          </div>

          <div class="d-flex flex-wrap gap-1 mb-2">
            ${tags.join("")}
          </div>

          ${tool.notes ? `<p class="small text-body-secondary mb-2 fst-italic"><i class="bi bi-info-circle me-1"></i>${escapeHtml(tool.notes)}</p>` : ""}
          ${loanInfo}
        </div>

        ${
          actionBtns.length > 0
            ? `<div class="d-flex justify-content-end gap-2 mt-3 pt-2 border-top flex-wrap">${actionBtns.join("")}</div>`
            : ""
        }
      </div>
    </div>`;
}

async function populateCabinetDatalist() {
  try {
    const cabinets = await listCabinets();
    const datalist = document.getElementById("tool-cabinet-list");
    if (!datalist || cabinets.length === 0) return;
    const existing = new Set(
      Array.from(datalist.querySelectorAll("option")).map((o) => o.value.trim().toLowerCase())
    );
    for (const cab of cabinets) {
      if (cab.name && !existing.has(cab.name.trim().toLowerCase())) {
        datalist.insertAdjacentHTML("beforeend", `<option value="${escapeHtml(cab.name)}"></option>`);
      }
    }
  } catch (err) {
    console.warn("Não foi possível carregar lista de armários:", err);
  }
}

function openNewToolModal(prefill = {}) {
  toolForm.reset();
  document.getElementById("tool-id").value = "";
  document.getElementById("tool-condition").value = "BOM";
  if (prefill.cabinet) document.getElementById("tool-cabinet").value = prefill.cabinet;
  if (prefill.shelf) document.getElementById("tool-shelf").value = prefill.shelf;
  document.getElementById("tool-modal-title").textContent = "Nova ferramenta";
  toolSaveCloseBtn?.classList.remove("d-none");
  toolSubmitBtn.innerHTML = `<i class="bi bi-check2-circle me-1"></i> Salvar e cadastrar próxima`;
  document.getElementById("tool-form-error").classList.add("d-none");
  resetOperationalStatusSelect("DISPONIVEL");
  bootstrap.Modal.getOrCreateInstance(document.getElementById("tool-modal")).show();
}

async function onEditTool(id) {
  try {
    const tool = await getTool(id);
    if (!tool) {
      showError("Ferramenta não encontrada.");
      return;
    }

    document.getElementById("tool-id").value = id;
    document.getElementById("tool-category").value = tool.category || "INSTRUMENTACAO";
    document.getElementById("tool-name").value = tool.name || "";
    document.getElementById("tool-patrimonio").value = tool.patrimonio || "";
    document.getElementById("tool-condition").value = tool.condition || "BOM";
    document.getElementById("tool-manufacturer").value = tool.manufacturer || "";
    document.getElementById("tool-model").value = tool.model || "";
    document.getElementById("tool-serial").value = tool.serialNumber || "";

    if (tool.cabinet || tool.shelfOrDrawer) {
      document.getElementById("tool-cabinet").value = tool.cabinet || "";
      document.getElementById("tool-shelf").value = tool.shelfOrDrawer || "";
    } else if (tool.location) {
      const parts = tool.location.split("·").map((s) => s.trim());
      document.getElementById("tool-cabinet").value = parts[0] || "";
      document.getElementById("tool-shelf").value = parts.slice(1).join(" · ") || "";
    } else {
      document.getElementById("tool-cabinet").value = "";
      document.getElementById("tool-shelf").value = "";
    }

    document.getElementById("tool-notes").value = tool.notes || "";
    resetOperationalStatusSelect(tool.status);

    document.getElementById("tool-modal-title").textContent = "Editar ferramenta";
    toolSaveCloseBtn?.classList.add("d-none");
    toolSubmitBtn.textContent = "Salvar alterações";
    document.getElementById("tool-form-error").classList.add("d-none");

    bootstrap.Modal.getOrCreateInstance(document.getElementById("tool-modal")).show();
  } catch (err) {
    showError(err.message || "Erro ao carregar dados da ferramenta.");
  }
}

async function onSaveTool(e) {
  e.preventDefault();
  const errorBox = document.getElementById("tool-form-error");
  errorBox.classList.add("d-none");

  const id = document.getElementById("tool-id").value;
  const isEditing = !!id;

  const cabinet = document.getElementById("tool-cabinet").value.trim() || null;
  const shelfOrDrawer = document.getElementById("tool-shelf").value.trim() || null;
  const formattedLoc = formatToolLocation({ cabinet, shelfOrDrawer }) || null;

  const data = {
    category: document.getElementById("tool-category").value || "OUTROS",
    name: document.getElementById("tool-name").value.trim(),
    patrimonio: document.getElementById("tool-patrimonio").value.trim() || null,
    condition: document.getElementById("tool-condition").value,
    manufacturer: document.getElementById("tool-manufacturer").value.trim() || null,
    model: document.getElementById("tool-model").value.trim() || null,
    serialNumber: document.getElementById("tool-serial").value.trim() || null,
    cabinet,
    shelfOrDrawer,
    location: formattedLoc,
    notes: document.getElementById("tool-notes").value.trim() || null,
  };

  if (!toolStatusSelect.disabled) {
    data.status = toolStatusSelect.value;
  }

  toolSubmitBtn.disabled = true;
  if (toolSaveCloseBtn) toolSaveCloseBtn.disabled = true;

  try {
    if (isEditing) {
      await updateTool(id, data);
      showSuccess("Ferramenta atualizada com sucesso.");
      bootstrap.Modal.getOrCreateInstance(document.getElementById("tool-modal")).hide();
      await loadTools();
      return;
    }

    await createTool(data);
    showSuccess(
      `Ferramenta cadastrada: ${data.name}${data.patrimonio ? ` (${data.patrimonio})` : ""}`
    );
    await loadTools();

    if (toolSaveMode === "CLOSE") {
      bootstrap.Modal.getOrCreateInstance(document.getElementById("tool-modal")).hide();
      return;
    }

    // Modo contínuo: mantém Categoria, Nome, Marca, Modelo, Conservação e Localização; limpa Patrimônio e Nº de Série
    document.getElementById("tool-patrimonio").value = "";
    document.getElementById("tool-serial").value = "";
    document.getElementById("tool-notes").value = "";
    document.getElementById("tool-patrimonio").focus();
  } catch (err) {
    errorBox.textContent = err.message || "Não foi possível salvar a ferramenta.";
    errorBox.classList.remove("d-none");
  } finally {
    toolSubmitBtn.disabled = false;
    if (toolSaveCloseBtn) toolSaveCloseBtn.disabled = false;
  }
}

async function onDeleteTool(id, name) {
  if (!confirm(`Tem certeza que deseja excluir a ferramenta "${name}"?`)) return;
  try {
    await deleteTool(id);
    showSuccess("Ferramenta excluída com sucesso.");
    await loadTools();
  } catch (err) {
    showError(err.message || "Não foi possível excluir a ferramenta.");
  }
}

function openLoanModal(toolId, toolName) {
  loanTargetToolId = toolId;
  document.getElementById("loan-tool-name").innerHTML = `<i class="bi bi-tools me-1 text-primary"></i> ${escapeHtml(toolName)}`;
  document.getElementById("loan-form").reset();
  document.getElementById("loan-form-error").classList.add("d-none");
  bootstrap.Modal.getOrCreateInstance(document.getElementById("loan-modal")).show();
}

async function onConfirmLoan(e) {
  e.preventDefault();
  const errorBox = document.getElementById("loan-form-error");
  errorBox.classList.add("d-none");

  const expectedReturnAt = document.getElementById("loan-expected-return").value || null;
  const notes = document.getElementById("loan-notes").value.trim();

  try {
    await createLoan(loanTargetToolId, { expectedReturnAt, notes }, user);
    showSuccess("Empréstimo registrado.");
    bootstrap.Modal.getOrCreateInstance(document.getElementById("loan-modal")).hide();
    await loadTools();
  } catch (err) {
    errorBox.textContent = err.message || "Não foi possível registrar o empréstimo.";
    errorBox.classList.remove("d-none");
  }
}

async function onReturnLoan(toolId, loanId) {
  if (!confirm("Confirmar a devolução desta ferramenta?")) return;
  try {
    await returnLoan(toolId, loanId, user);
    showSuccess("Devolução registrada.");
    await loadTools();
  } catch (err) {
    showError(err.message || "Não foi possível registrar a devolução.");
  }
}

async function openHistoryModal(toolId, toolName) {
  const titleEl = document.getElementById("tool-history-title");
  const bodyEl = document.getElementById("tool-history-body");
  titleEl.textContent = `Histórico — ${toolName}`;
  bodyEl.innerHTML = `<p class="text-body-secondary mb-0">Carregando histórico...</p>`;
  bootstrap.Modal.getOrCreateInstance(document.getElementById("tool-history-modal")).show();

  try {
    const loans = await listLoanHistory(toolId, 20);
    if (loans.length === 0) {
      bodyEl.innerHTML = `<p class="text-body-secondary mb-0">Nenhum empréstimo registrado para este item.</p>`;
      return;
    }

    bodyEl.innerHTML = `
      <div class="table-responsive">
        <table class="table table-sm align-middle mb-0">
          <thead>
            <tr class="text-body-secondary">
              <th>Responsável</th>
              <th>Retirada</th>
              <th>Previsão</th>
              <th>Devolução</th>
              <th>Observações</th>
            </tr>
          </thead>
          <tbody>
            ${loans
              .map(
                (l) => `
              <tr>
                <td class="fw-medium">${escapeHtml(l.userName)}</td>
                <td>${formatDateTime(l.borrowedAt)}</td>
                <td>${formatDate(l.expectedReturnAt)}</td>
                <td>${
                  l.returnedAt
                    ? `<span class="text-success">${formatDateTime(l.returnedAt)}</span>${
                        l.returnedByName && l.returnedByUid !== l.userId
                          ? `<div class="text-body-secondary" style="font-size: 0.72rem;">por ${escapeHtml(l.returnedByName)}</div>`
                          : ""
                      }`
                    : `<span class="badge text-bg-primary">Em aberto</span>`
                }</td>
                <td class="text-body-secondary">${escapeHtml(l.notes || "—")}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>`;
  } catch (err) {
    bodyEl.innerHTML = `<p class="text-danger mb-0">Erro ao carregar histórico: ${escapeHtml(err.message)}</p>`;
  }
}
