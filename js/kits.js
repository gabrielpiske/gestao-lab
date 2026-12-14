// js/kits.js
import { requireAuth } from "./auth-guard.js";
import { renderLayout } from "./nav.js";
import {
  listKits,
  getKitLoan,
  createKit,
  updateKit,
  deleteKit,
  borrowKit,
  returnKitLoan,
  listComponents,
  getMyActiveKitLoans,
  listAllKitLoans,
} from "./data.js";
import {
  escapeHtml,
  formatDate,
  formatDateTime,
  showSuccess,
  showError,
  debounce,
  normalizeSearch,
  formatComponentDisplayName,
} from "./utils.js";

const user = await requireAuth();
renderLayout(user, "kits");

const isFaculty = ["ADMIN", "DOCENTE"].includes(user.role);
const canOperate = ["ADMIN", "DOCENTE", "ALUNO"].includes(user.role);

// Elementos da UI
const newKitBtn = document.getElementById("new-kit-btn");
const tabManageLi = document.getElementById("tab-manage-li");
const tabMyKitsLi = document.getElementById("tab-my-kits-li");
const tabHistoryLi = document.getElementById("tab-history-li");
const catalogSearch = document.getElementById("catalog-search");
const kitsCatalogGrid = document.getElementById("kits-catalog-grid");
const myKitsList = document.getElementById("my-kits-list");
const myKitsBadge = document.getElementById("my-kits-badge");
const manageKitsTbody = document.getElementById("manage-kits-tbody");
const kitHistoryTbody = document.getElementById("kit-history-tbody");

// Form do Modal Criar/Editar Kit
const kitModalEl = document.getElementById("kit-modal");
const kitForm = document.getElementById("kit-form");
const kitModalTitle = document.getElementById("kit-modal-title");
const kitIdInput = document.getElementById("kit-id");
const kitNameInput = document.getElementById("kit-name");
const kitTargetClassInput = document.getElementById("kit-target-class");
const kitDescriptionInput = document.getElementById("kit-description");
const selectComponentEl = document.getElementById("select-component");
const selectComponentQtyEl = document.getElementById("select-component-qty");
const addComponentBtn = document.getElementById("add-component-btn");
const kitItemsTbody = document.getElementById("kit-items-tbody");
const kitComponentsCountEl = document.getElementById("kit-components-count");
const kitFormError = document.getElementById("kit-form-error");
const saveKitBtn = document.getElementById("save-kit-btn");

// Form do Modal Retirar Kit (1-Clique)
const borrowKitModalEl = document.getElementById("borrow-kit-modal");
const borrowKitForm = document.getElementById("borrow-kit-form");
const borrowKitIdInput = document.getElementById("borrow-kit-id");
const borrowKitTitle = document.getElementById("borrow-kit-title");
const borrowKitClass = document.getElementById("borrow-kit-class");
const borrowKitDesc = document.getElementById("borrow-kit-desc");
const borrowKitItemsList = document.getElementById("borrow-kit-items-list");
const borrowKitReturnDate = document.getElementById("borrow-kit-return-date");
const borrowKitNotes = document.getElementById("borrow-kit-notes");
const borrowKitError = document.getElementById("borrow-kit-error");
const confirmBorrowBtn = document.getElementById("confirm-borrow-btn");

// Form do Modal Devolver Kit com Baixa / Avaria
const lossModalEl = document.getElementById("return-kit-loss-modal");
const lossForm = document.getElementById("return-kit-loss-form");
const lossLoanIdInput = document.getElementById("loss-loan-id");
const lossKitNameEl = document.getElementById("loss-kit-name");
const lossKitBorrowerEl = document.getElementById("loss-kit-borrower");
const lossSummaryBadge = document.getElementById("loss-summary-badge");
const lossItemsTbody = document.getElementById("loss-items-tbody");
const lossReturnNotesInput = document.getElementById("loss-return-notes");
const lossReturnError = document.getElementById("loss-return-error");
const confirmLossReturnBtn = document.getElementById("confirm-loss-return-btn");

// Estado local
let allKits = [];
let allComponents = [];
let draftKitItems = [];
let activeLossLoan = null;

function getKitModal() {
  if (kitModalEl && window.bootstrap?.Modal) {
    return bootstrap.Modal.getOrCreateInstance(kitModalEl);
  }
  return null;
}

function getBorrowKitModal() {
  if (borrowKitModalEl && window.bootstrap?.Modal) {
    return bootstrap.Modal.getOrCreateInstance(borrowKitModalEl);
  }
  return null;
}

function getLossModal() {
  if (lossModalEl && window.bootstrap?.Modal) {
    return bootstrap.Modal.getOrCreateInstance(lossModalEl);
  }
  return null;
}

// Exibir controles de docente/admin
if (isFaculty) {
  newKitBtn?.classList.remove("d-none");
  tabManageLi?.classList.remove("d-none");
}

// Ocultar abas operacionais/históricos sensíveis para VISITANTE
if (!canOperate) {
  tabMyKitsLi?.classList.add("d-none");
  tabHistoryLi?.classList.add("d-none");
}

// Resetar form ao clicar em "Criar Novo Kit"
newKitBtn?.addEventListener("click", resetKitForm);
document.querySelectorAll('[data-bs-target="#kit-modal"]').forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!btn.classList.contains("edit-kit-btn")) resetKitForm();
  });
});

// Event Listeners
catalogSearch.addEventListener("input", debounce(renderCatalog, 200));

addComponentBtn.addEventListener("click", () => {
  const componentId = selectComponentEl.value;
  const qty = Number(selectComponentQtyEl.value || 1);

  if (!componentId) {
    showError("Selecione um componente da lista.");
    return;
  }

  const comp = allComponents.find((c) => c.id === componentId);
  if (!comp) return;

  const existingIdx = draftKitItems.findIndex((i) => i.componentId === componentId);
  if (existingIdx >= 0) {
    draftKitItems[existingIdx].quantity += qty;
  } else {
    draftKitItems.push({
      componentId: comp.id,
      componentTypeName: comp.componentTypeName || "Componente",
      componentName: comp.name || "",
      location: comp.location || "",
      internalCode: comp.internalCode || "",
      quantity: qty,
    });
  }

  renderDraftKitItems();
  selectComponentEl.value = "";
  selectComponentQtyEl.value = 1;
});

kitForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  kitFormError.classList.add("d-none");

  const name = kitNameInput.value.trim();
  const targetClass = kitTargetClassInput.value.trim();
  const description = kitDescriptionInput.value.trim();
  const id = kitIdInput.value;

  if (!name) {
    showFormError(kitFormError, "O nome do kit é obrigatório.");
    return;
  }

  if (draftKitItems.length === 0) {
    showFormError(kitFormError, "Adicione pelo menos um componente ao kit.");
    return;
  }

  saveKitBtn.disabled = true;
  saveKitBtn.innerHTML = `<span class="spinner-border spinner-border-sm me-1" role="status"></span> Salvando...`;

  try {
    if (id) {
      await updateKit(id, { name, targetClass, description, items: draftKitItems });
      showSuccess("Kit atualizado com sucesso!");
    } else {
      await createKit({ name, targetClass, description, items: draftKitItems }, user);
      showSuccess("Kit de aula criado com sucesso!");
    }

    getKitModal()?.hide();
    resetKitForm();
    await loadInitialData();
  } catch (err) {
    console.error("Erro ao salvar kit:", err);
    showFormError(kitFormError, "Erro ao salvar kit: " + err.message);
  } finally {
    saveKitBtn.disabled = false;
    saveKitBtn.textContent = "Salvar Kit";
  }
});

borrowKitForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  borrowKitError.classList.add("d-none");

  const kitId = borrowKitIdInput.value;
  const expectedReturnAt = borrowKitReturnDate.value;
  const notes = borrowKitNotes.value.trim();

  if (!kitId) return;

  confirmBorrowBtn.disabled = true;
  confirmBorrowBtn.innerHTML = `<span class="spinner-border spinner-border-sm me-1" role="status"></span> Processando...`;

  try {
    await borrowKit(kitId, { expectedReturnAt, notes }, user);
    showSuccess("Kit retirado com sucesso! Todos os componentes foram baixados do estoque em 1-clique.");
    getBorrowKitModal()?.hide();
    await loadInitialData();
  } catch (err) {
    console.error("Erro ao retirar kit:", err);
    showFormError(borrowKitError, err.message);
  } finally {
    confirmBorrowBtn.disabled = false;
    confirmBorrowBtn.innerHTML = `<i class="bi bi-check-circle me-1"></i> Confirmar Retirada em 1-Clique`;
  }
});

lossForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  lossReturnError.classList.add("d-none");

  const loanId = lossLoanIdInput.value;
  if (!loanId || !activeLossLoan) return;

  const returnedQuantities = {};
  let totalLost = 0;

  for (const input of lossItemsTbody.querySelectorAll(".loss-return-qty")) {
    const compId = input.dataset.componentId;
    const maxQty = Number(input.dataset.borrowedQty);
    const val = Number(input.value);
    if (!Number.isInteger(val) || val < 0 || val > maxQty) {
      showFormError(lossReturnError, `Informe uma quantidade válida entre 0 e ${maxQty}.`);
      return;
    }
    returnedQuantities[compId] = val;
    totalLost += maxQty - val;
  }

  const returnNotes = lossReturnNotesInput.value.trim();
  if (totalLost > 0 && !returnNotes) {
    showFormError(lossReturnError, "Informe brevemente o motivo da baixa/avaria para registro na auditoria.");
    return;
  }

  confirmLossReturnBtn.disabled = true;
  confirmLossReturnBtn.innerHTML = `<span class="spinner-border spinner-border-sm me-1"></span> Registrando...`;

  try {
    await returnKitLoan(loanId, user, { returnedQuantities, returnNotes });
    showSuccess(
      totalLost > 0
        ? `Devolução registrada com baixa de ${totalLost} componente(s).`
        : "Kit devolvido integralmente ao estoque!"
    );
    getLossModal()?.hide();
    await loadInitialData();
  } catch (err) {
    console.error("Erro na devolução com baixa:", err);
    showFormError(lossReturnError, err.message || "Erro ao registrar devolução.");
  } finally {
    confirmLossReturnBtn.disabled = false;
    confirmLossReturnBtn.innerHTML = `<i class="bi bi-box-arrow-in-left me-1"></i> Confirmar Devolução Ajustada`;
  }
});

// Inicialização de dados
await loadInitialData();

async function loadInitialData() {
  try {
    const [kits, components] = await Promise.all([listKits(), listComponents()]);
    allKits = kits;
    allComponents = components;

    if (isFaculty) populateComponentSelectOptions();
    renderCatalog();
    if (canOperate) {
      await renderMyKits();
      await renderHistoryTable();
    }
    if (isFaculty) renderManageTable();
  } catch (err) {
    console.error("Erro ao carregar dados dos kits:", err);
    showError("Erro ao carregar dados: " + err.message);
  }
}

function populateComponentSelectOptions() {
  selectComponentEl.innerHTML =
    `<option value="">Selecione um componente...</option>` +
    allComponents
      .map((c) => {
        const title = formatComponentDisplayName(c);
        const loc = c.location ? ` [${c.location}]` : c.internalCode ? ` [${c.internalCode}]` : "";
        const qtyInfo = ` (Disp.: ${c.quantity})`;
        return `<option value="${escapeHtml(c.id)}">${escapeHtml(title)}${escapeHtml(loc)}${qtyInfo}</option>`;
      })
      .join("");
}

/* =========================== CATÁLOGO DE KITS =========================== */

function renderCatalog() {
  const q = normalizeSearch(catalogSearch.value.trim());

  let list = allKits;
  if (q) {
    list = list.filter(
      (k) =>
        normalizeSearch(k.name).includes(q) ||
        normalizeSearch(k.targetClass).includes(q) ||
        normalizeSearch(k.description).includes(q) ||
        (k.items &&
          k.items.some(
            (i) =>
              normalizeSearch(i.componentTypeName).includes(q) ||
              normalizeSearch(i.componentName).includes(q) ||
              normalizeSearch(i.location).includes(q)
          ))
    );
  }

  if (list.length === 0) {
    kitsCatalogGrid.innerHTML = `
      <div class="col-12">
        <div class="lt-card p-4 text-center text-body-secondary">
          <i class="bi bi-box-seam fs-2 d-block mb-2"></i>
          <p class="mb-0 fw-medium">Nenhum kit de aula encontrado.</p>
          ${isFaculty ? `<p class="small text-body-secondary mt-1">Clique em "Criar Novo Kit" para cadastrar o primeiro kit de aula.</p>` : ""}
        </div>
      </div>`;
    return;
  }

  const compMap = new Map(allComponents.map((c) => [c.id, c]));

  kitsCatalogGrid.innerHTML = list
    .map((kit) => {
      let isAvailable = true;
      const itemsListHtml = (kit.items || [])
        .map((item) => {
          const comp = compMap.get(item.componentId);
          const currentQty = comp ? comp.quantity : 0;
          const hasEnough = currentQty >= item.quantity;
          if (!hasEnough) isAvailable = false;

          const itemLabel = formatComponentDisplayName({
            componentTypeName: comp?.componentTypeName || item.componentTypeName,
            name: comp?.name || item.componentName,
          });
          const itemLoc = comp?.location || item.location || "";

          return `
            <li class="d-flex justify-content-between align-items-start gap-2 mb-1 pb-1 border-bottom border-light-subtle">
              <div>
                <div>
                  <i class="bi bi-cpu text-secondary me-1"></i>
                  <span class="fw-medium">${escapeHtml(itemLabel)}</span>
                </div>
                ${
                  itemLoc
                    ? `<span class="lt-drawer-badge mt-1" style="font-size: 0.7rem; padding: 0.12rem 0.45rem;"><i class="bi bi-inboxes-fill"></i> ${escapeHtml(itemLoc)}</span>`
                    : ""
                }
              </div>
              <span class="text-nowrap text-end">
                <span class="badge ${hasEnough ? "bg-primary-subtle text-primary" : "bg-danger-subtle text-danger"}">
                  ${item.quantity} un.
                </span>
                <small class="text-body-secondary d-block" style="font-size: 0.72rem;">Estoque: ${currentQty}</small>
              </span>
            </li>`;
        })
        .join("");

      const actionBtnHtml = canOperate
        ? `<button
            class="btn btn-sm ${isAvailable ? "btn-primary" : "btn-outline-warning"} w-100 borrow-kit-btn mt-auto"
            data-id="${kit.id}"
          >
            <i class="bi bi-box-arrow-right me-1"></i> Retirar Kit em 1-Clique
          </button>`
        : `<button class="btn btn-sm btn-outline-secondary w-100 mt-auto" disabled>
            <i class="bi bi-eye me-1"></i> Somente Consulta
          </button>`;

      return `
        <div class="col-12 col-md-6 col-lg-4">
          <div class="lt-card h-100 d-flex flex-column p-3">
            <div class="d-flex justify-content-between align-items-start mb-2">
              <div>
                <h6 class="fw-bold mb-0 text-body">${escapeHtml(kit.name)}</h6>
                ${
                  kit.targetClass
                    ? `<span class="badge bg-secondary-subtle text-body border mt-1" style="font-size: 0.7rem;">${escapeHtml(kit.targetClass)}</span>`
                    : ""
                }
              </div>
              <span class="badge ${isAvailable ? "bg-success-subtle text-success border border-success-subtle" : "bg-warning-subtle text-warning border border-warning-subtle"}">
                <i class="bi ${isAvailable ? "bi-check-circle" : "bi-exclamation-triangle"} me-1"></i>
                ${isAvailable ? "Estoque ok" : "Estoque baixo"}
              </span>
            </div>

            ${kit.description ? `<p class="small text-body-secondary mb-3">${escapeHtml(kit.description)}</p>` : ""}

            <div class="border rounded p-2 bg-body-tertiary mb-3 flex-grow-1">
              <div class="small fw-semibold text-body-secondary mb-1">Componentes inclusos (${kit.items ? kit.items.length : 0}):</div>
              <ul class="list-unstyled small mb-0">
                ${itemsListHtml || `<li class="text-body-secondary small">Nenhum componente vinculado.</li>`}
              </ul>
            </div>

            ${actionBtnHtml}
          </div>
        </div>`;
    })
    .join("");

  kitsCatalogGrid.querySelectorAll(".borrow-kit-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.id;
      const kit = allKits.find((k) => k.id === id);
      if (kit) openBorrowModal(kit);
    });
  });
}

function openBorrowModal(kit) {
  borrowKitIdInput.value = kit.id;
  borrowKitTitle.textContent = kit.name;
  borrowKitClass.textContent = kit.targetClass || "Aula prática";
  borrowKitDesc.textContent = kit.description || "Sem descrição disponível.";

  const compMap = new Map(allComponents.map((c) => [c.id, c]));

  borrowKitItemsList.innerHTML = (kit.items || [])
    .map((item) => {
      const comp = compMap.get(item.componentId);
      const currentQty = comp ? comp.quantity : 0;
      const hasEnough = currentQty >= item.quantity;
      const itemLabel = formatComponentDisplayName({
        componentTypeName: comp?.componentTypeName || item.componentTypeName,
        name: comp?.name || item.componentName,
      });
      const itemLoc = comp?.location || item.location || "";
      return `
        <li class="d-flex justify-content-between align-items-center gap-2 py-1 border-bottom">
          <div>
            <div class="fw-medium">${escapeHtml(itemLabel)}</div>
            ${
              itemLoc
                ? `<span class="lt-drawer-badge mt-1" style="font-size: 0.72rem; padding: 0.12rem 0.48rem;"><i class="bi bi-inboxes-fill"></i> ${escapeHtml(itemLoc)}</span>`
                : ""
            }
          </div>
          <span class="text-nowrap">
            <strong>${item.quantity} un.</strong>
            ${!hasEnough ? `<span class="badge bg-danger ms-1">Indisponível (Estoque: ${currentQty})</span>` : ""}
          </span>
        </li>`;
    })
    .join("");

  borrowKitReturnDate.value = "";
  borrowKitNotes.value = "";
  borrowKitError.classList.add("d-none");

  getBorrowKitModal()?.show();
}

/* =========================== MEUS KITS RETIRADOS =========================== */

async function renderMyKits() {
  try {
    const myLoans = await getMyActiveKitLoans(user.uid);
    const count = myLoans.length;

    if (count > 0) {
      myKitsBadge.textContent = count;
      myKitsBadge.classList.remove("d-none");
    } else {
      myKitsBadge.classList.add("d-none");
    }

    if (count === 0) {
      myKitsList.innerHTML = `
        <div class="text-center py-4 text-body-secondary">
          <i class="bi bi-check2-circle fs-3 text-success d-block mb-2"></i>
          <p class="mb-0 fw-medium">Você não possui nenhum kit de aula pendente de devolução.</p>
        </div>`;
      return;
    }

    const now = new Date();

    myKitsList.innerHTML = `
      <div class="list-group gap-2">
        ${myLoans
          .map((loan) => {
            const itemsCount = loan.items ? loan.items.reduce((acc, i) => acc + Number(i.quantity || 1), 0) : 0;
            const expDate = loan.expectedReturnAt?.toDate
              ? loan.expectedReturnAt.toDate()
              : loan.expectedReturnAt
              ? new Date(loan.expectedReturnAt)
              : null;
            const isOverdue = !!(expDate && expDate < now);

            return `
            <div class="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2 p-3 rounded-3 border">
              <div>
                <div class="d-flex align-items-center gap-2 mb-1 flex-wrap">
                  <i class="bi bi-box-seam-fill text-primary"></i>
                  <span class="fw-bold">${escapeHtml(loan.kitName)}</span>
                  ${loan.targetClass ? `<span class="badge bg-secondary-subtle text-body border" style="font-size: 0.7rem;">${escapeHtml(loan.targetClass)}</span>` : ""}
                  ${isOverdue ? `<span class="badge text-bg-danger" style="font-size: 0.7rem;">Em atraso</span>` : ""}
                </div>
                <div class="small text-body-secondary mb-1">
                  Componentes retirados: <strong>${itemsCount} un.</strong> ${loan.notes ? `| Observação: ${escapeHtml(loan.notes)}` : ""}
                </div>
                <div class="small text-body-secondary">
                  Retirado em: ${formatDateTime(loan.borrowedAt)}
                  ${expDate ? ` · Previsão: <strong>${formatDate(expDate)}</strong>` : ""}
                </div>
              </div>
              <div class="d-flex flex-wrap gap-2">
                <button
                  class="btn btn-sm btn-primary return-kit-btn d-flex align-items-center gap-1"
                  data-loan-id="${loan.id}"
                >
                  <i class="bi bi-box-arrow-in-left"></i> Devolver 100% (1-Clique)
                </button>
                <button
                  class="btn btn-sm btn-outline-warning return-kit-loss-btn d-flex align-items-center gap-1"
                  data-loan-id="${loan.id}"
                  title="Informar componentes queimados ou consumidos na aula"
                >
                  <i class="bi bi-exclamation-triangle"></i> Devolver com baixa/avaria
                </button>
              </div>
            </div>`;
          })
          .join("")}
      </div>`;

    wireReturnButtons(myKitsList);
  } catch (err) {
    console.error("Erro ao renderizar meus kits:", err);
  }
}

function wireReturnButtons(rootEl) {
  rootEl.querySelectorAll(".return-kit-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const loanId = btn.dataset.loanId;
      const originalHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner-border spinner-border-sm me-1"></span> Devolvendo...`;

      try {
        await returnKitLoan(loanId, user);
        showSuccess("Kit devolvido com sucesso! Todos os componentes retornaram ao estoque.");
        await loadInitialData();
      } catch (err) {
        console.error("Erro ao devolver kit:", err);
        showError("Erro ao devolver kit: " + err.message);
        btn.disabled = false;
        btn.innerHTML = originalHtml;
      }
    });
  });

  rootEl.querySelectorAll(".return-kit-loss-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const loanId = btn.dataset.loanId;
      await openLossReturnModal(loanId);
    });
  });
}

async function openLossReturnModal(loanId) {
  try {
    const loan = await getKitLoan(loanId);
    if (!loan) {
      showError("Empréstimo de kit não encontrado.");
      return;
    }

    activeLossLoan = loan;
    lossLoanIdInput.value = loan.id;
    lossKitNameEl.textContent = loan.kitName || "Kit de Aula";
    lossKitBorrowerEl.textContent = `Retirado por: ${loan.userName || "Usuário"} em ${formatDateTime(loan.borrowedAt)}`;
    lossReturnNotesInput.value = "";
    lossReturnError.classList.add("d-none");

    const compMap = new Map(allComponents.map((c) => [c.id, c]));
    lossItemsTbody.innerHTML = (loan.items || [])
      .map((item) => {
        const comp = compMap.get(item.componentId);
        const borrowedQty = Number(item.quantity || 1);
        const itemLabel = formatComponentDisplayName({
          componentTypeName: comp?.componentTypeName || item.componentTypeName,
          name: comp?.name || item.componentName,
        });
        const itemLoc = comp?.location || item.location || "";
        return `
          <tr>
            <td class="ps-3 py-2 small">
              <div class="fw-medium">${escapeHtml(itemLabel)}</div>
              <div class="d-flex flex-wrap gap-1 mt-1">
                ${itemLoc ? `<span class="lt-drawer-badge" style="font-size: 0.7rem; padding: 0.1rem 0.45rem;"><i class="bi bi-inboxes-fill"></i> ${escapeHtml(itemLoc)}</span>` : ""}
                ${item.internalCode ? `<span class="text-body-secondary" style="font-size: 0.75rem;">Cód: ${escapeHtml(item.internalCode)}</span>` : ""}
              </div>
            </td>
            <td class="py-2 text-center small fw-semibold">${borrowedQty} un.</td>
            <td class="py-2 text-center">
              <input
                type="number"
                class="form-control form-control-sm text-center mx-auto loss-return-qty"
                style="max-width: 90px;"
                min="0"
                max="${borrowedQty}"
                value="${borrowedQty}"
                data-component-id="${escapeHtml(item.componentId)}"
                data-borrowed-qty="${borrowedQty}"
              />
            </td>
            <td class="pe-3 py-2 text-end small">
              <span class="badge bg-secondary-subtle text-body border loss-delta-badge">0 baixa</span>
            </td>
          </tr>`;
      })
      .join("");

    const updateLossSummary = () => {
      let totalLost = 0;
      lossItemsTbody.querySelectorAll("tr").forEach((row) => {
        const input = row.querySelector(".loss-return-qty");
        const badge = row.querySelector(".loss-delta-badge");
        if (!input || !badge) return;
        const maxQty = Number(input.dataset.borrowedQty);
        const val = Math.max(0, Math.min(maxQty, Number(input.value || 0)));
        const lost = maxQty - val;
        totalLost += lost;
        if (lost > 0) {
          badge.className = "badge bg-danger-subtle text-danger border border-danger-subtle loss-delta-badge";
          badge.textContent = `-${lost} baixa`;
        } else {
          badge.className = "badge bg-secondary-subtle text-body border loss-delta-badge";
          badge.textContent = "0 baixa";
        }
      });
      lossSummaryBadge.textContent = `${totalLost} unidade(s) com baixa`;
      lossSummaryBadge.className =
        totalLost > 0
          ? "badge bg-danger-subtle text-danger border border-danger-subtle"
          : "badge bg-success-subtle text-success border border-success-subtle";
    };

    lossItemsTbody.querySelectorAll(".loss-return-qty").forEach((input) => {
      input.addEventListener("input", updateLossSummary);
    });
    updateLossSummary();

    getLossModal()?.show();
  } catch (err) {
    console.error("Erro ao abrir modal de baixa/avaria:", err);
    showError("Não foi possível abrir a devolução detalhada: " + err.message);
  }
}

/* =========================== GERENCIAR KITS (DOCENTE / ADMIN) =========================== */

function renderManageTable() {
  if (allKits.length === 0) {
    manageKitsTbody.innerHTML = `
      <tr>
        <td class="ps-3 py-3 text-body-secondary small" colspan="5">Nenhum kit cadastrado até o momento.</td>
      </tr>`;
    return;
  }

  manageKitsTbody.innerHTML = allKits
    .map((kit) => {
      const count = kit.items ? kit.items.length : 0;
      return `
      <tr>
        <td class="ps-3 py-2 fw-semibold">${escapeHtml(kit.name)}</td>
        <td class="py-2 small">${escapeHtml(kit.targetClass || "-")}</td>
        <td class="py-2">
          <span class="badge bg-secondary-subtle text-body border">${count} componente(s)</span>
        </td>
        <td class="py-2 small text-body-secondary">${escapeHtml(kit.createdByName || "Docente")}</td>
        <td class="pe-3 py-2 text-end">
          <button class="btn btn-sm btn-outline-secondary edit-kit-btn me-1" data-id="${kit.id}" title="Editar Kit">
            <i class="bi bi-pencil"></i>
          </button>
          <button class="btn btn-sm btn-outline-danger delete-kit-btn" data-id="${kit.id}" title="Excluir Kit">
            <i class="bi bi-trash"></i>
          </button>
        </td>
      </tr>`;
    })
    .join("");

  manageKitsTbody.querySelectorAll(".edit-kit-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kit = allKits.find((k) => k.id === btn.dataset.id);
      if (kit) openEditModal(kit);
    });
  });

  manageKitsTbody.querySelectorAll(".delete-kit-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      if (confirm("Tem certeza que deseja excluir este kit de aula?")) {
        try {
          await deleteKit(id);
          showSuccess("Kit excluído com sucesso.");
          await loadInitialData();
        } catch (err) {
          console.error("Erro ao excluir kit:", err);
          showError(err.message);
        }
      }
    });
  });
}

function openEditModal(kit) {
  kitIdInput.value = kit.id;
  kitNameInput.value = kit.name;
  kitTargetClassInput.value = kit.targetClass || "";
  kitDescriptionInput.value = kit.description || "";
  draftKitItems = (kit.items || []).map((i) => ({ ...i }));

  kitModalTitle.innerHTML = `<i class="bi bi-pencil text-primary me-1"></i> Editar Kit de Aula Prática`;
  renderDraftKitItems();
  getKitModal()?.show();
}

function resetKitForm() {
  kitIdInput.value = "";
  kitNameInput.value = "";
  kitTargetClassInput.value = "";
  kitDescriptionInput.value = "";
  draftKitItems = [];
  kitFormError.classList.add("d-none");
  kitModalTitle.innerHTML = `<i class="bi bi-box-seam-fill text-primary me-1"></i> Criar Kit de Aula Prática`;
  renderDraftKitItems();
}

function renderDraftKitItems() {
  kitComponentsCountEl.textContent = `${draftKitItems.length} componente(s)`;

  if (draftKitItems.length === 0) {
    kitItemsTbody.innerHTML = `
      <tr>
        <td colspan="4" class="ps-2 py-3 text-body-secondary small text-center">Nenhum componente adicionado ainda.</td>
      </tr>`;
    return;
  }

  const compMap = new Map(allComponents.map((c) => [c.id, c]));
  kitItemsTbody.innerHTML = draftKitItems
    .map((item, idx) => {
      const comp = compMap.get(item.componentId);
      const label = formatComponentDisplayName({
        componentTypeName: comp?.componentTypeName || item.componentTypeName,
        name: comp?.name || item.componentName,
      });
      const loc = comp?.location || item.location || item.internalCode || "—";
      return `
      <tr>
        <td class="ps-2 py-1 fw-medium small">${escapeHtml(label)}</td>
        <td class="py-1 small text-body-secondary">${escapeHtml(loc)}</td>
        <td class="py-1">
          <input
            type="number"
            class="form-control form-control-sm py-0 qty-input"
            style="width: 70px;"
            min="1"
            value="${item.quantity}"
            data-index="${idx}"
          >
        </td>
        <td class="pe-2 py-1 text-end">
          <button type="button" class="btn btn-sm btn-link text-danger p-0 remove-item-btn" data-index="${idx}">
            <i class="bi bi-trash"></i>
          </button>
        </td>
      </tr>`;
    })
    .join("");

  kitItemsTbody.querySelectorAll(".qty-input").forEach((input) => {
    input.addEventListener("change", () => {
      const idx = Number(input.dataset.index);
      const val = Number(input.value);
      if (val > 0 && draftKitItems[idx]) {
        draftKitItems[idx].quantity = val;
      }
    });
  });

  kitItemsTbody.querySelectorAll(".remove-item-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.index);
      draftKitItems.splice(idx, 1);
      renderDraftKitItems();
    });
  });
}

/* =========================== HISTÓRICO GERAL =========================== */

async function renderHistoryTable() {
  try {
    const history = await listAllKitLoans(50);
    if (history.length === 0) {
      kitHistoryTbody.innerHTML = `
        <tr>
          <td class="ps-3 py-3 text-body-secondary small" colspan="6">Nenhuma movimentação de kit registrada ainda.</td>
        </tr>`;
      return;
    }

    const now = new Date();

    kitHistoryTbody.innerHTML = history
      .map((item) => {
        const isReturned = item.status === "DEVOLVIDO" || !!item.returnedAt;
        const expDate = item.expectedReturnAt?.toDate
          ? item.expectedReturnAt.toDate()
          : item.expectedReturnAt
          ? new Date(item.expectedReturnAt)
          : null;
        const isOverdue = !isReturned && expDate && expDate < now;
        const canReturnThis = !isReturned && (isFaculty || item.userId === user.uid);

        let statusBadgeHtml = "";
        if (isReturned) {
          statusBadgeHtml = `<span class="badge bg-secondary-subtle text-body border">Devolvido</span>`;
          if (item.hasLoss) {
            statusBadgeHtml += ` <span class="badge bg-warning-subtle text-warning border border-warning-subtle" title="${escapeHtml(item.returnNotes || "Baixa/avaria registrada")}">${item.totalLostCount} baixa(s)</span>`;
          }
        } else if (isOverdue) {
          statusBadgeHtml = `<span class="badge text-bg-danger">Em atraso (${formatDate(expDate)})</span>`;
        } else {
          statusBadgeHtml = `<span class="badge bg-primary-subtle text-primary border border-primary-subtle">Ativo (Em posse)</span>`;
        }

        const returnedInfoHtml = isReturned
          ? `<div>${formatDateTime(item.returnedAt)}</div>
             ${
               item.returnedByName && item.returnedByUid !== item.userId
                 ? `<div class="text-body-secondary" style="font-size: 0.72rem;">por ${escapeHtml(item.returnedByName)}</div>`
                 : ""
             }`
          : "-";

        const actionBtnsHtml = canReturnThis
          ? `<div class="d-inline-flex gap-1">
               <button class="btn btn-sm btn-outline-primary py-0 px-2 return-kit-btn" data-loan-id="${item.id}" title="Devolver 100% em 1-clique">
                 <i class="bi bi-box-arrow-in-left"></i> 100%
               </button>
               <button class="btn btn-sm btn-outline-warning py-0 px-2 return-kit-loss-btn" data-loan-id="${item.id}" title="Devolver informando baixa/avaria">
                 <i class="bi bi-exclamation-triangle"></i>
               </button>
             </div>`
          : `<span class="text-body-secondary small">—</span>`;

        return `
        <tr>
          <td class="ps-3 py-2 fw-semibold">${escapeHtml(item.kitName)}</td>
          <td class="py-2 small">${escapeHtml(item.userName)}</td>
          <td class="py-2">${statusBadgeHtml}</td>
          <td class="py-2 small text-body-secondary">${formatDateTime(item.borrowedAt)}</td>
          <td class="py-2 small text-body-secondary">${returnedInfoHtml}</td>
          <td class="pe-3 py-2 text-end">${actionBtnsHtml}</td>
        </tr>`;
      })
      .join("");

    wireReturnButtons(kitHistoryTbody);
  } catch (err) {
    console.error("Erro ao carregar histórico de kits:", err);
  }
}

function showFormError(el, msg) {
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("d-none");
}
