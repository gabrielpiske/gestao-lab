// js/components.js
import { requireAuth } from "./auth-guard.js";
import { renderLayout } from "./nav.js";
import { listComponents, listComponentTypes, registerMovement } from "./data.js";
import {
  escapeHtml,
  debounce,
  showSuccess,
  STOCK_MOVEMENT_REASONS,
  parseDrawersInput,
  formatComponentDisplayName,
} from "./utils.js";

const user = await requireAuth();
renderLayout(user, "components");

const isFaculty = ["ADMIN", "DOCENTE"].includes(user.role);
const canMoveStock = ["ADMIN", "DOCENTE", "ALUNO"].includes(user.role);

if (isFaculty) {
  document.getElementById("new-component-link").classList.remove("d-none");
}

const searchInput = document.getElementById("filter-search");
const typeSelect = document.getElementById("filter-type");
const drawerSelect = document.getElementById("filter-drawer");
const availabilitySelect = document.getElementById("filter-availability");
const sortSelect = document.getElementById("filter-sort");
const tbody = document.getElementById("components-tbody");

// Modal de baixa rápida
const qmModalEl = document.getElementById("quick-movement-modal");
const qmForm = document.getElementById("quick-movement-form");
const qmComponentIdInput = document.getElementById("qm-component-id");
const qmComponentTitle = document.getElementById("qm-component-title");
const qmCurrentStock = document.getElementById("qm-current-stock");
const qmLocationBadges = document.getElementById("qm-location-badges");
const qmTypeSelect = document.getElementById("qm-type");
const qmQuantityInput = document.getElementById("qm-quantity");
const qmReasonSelect = document.getElementById("qm-reason");
const qmNotesInput = document.getElementById("qm-notes");
const qmErrorBox = document.getElementById("qm-error");
const qmSubmitBtn = document.getElementById("qm-submit-btn");

let currentItems = [];

qmReasonSelect.innerHTML = STOCK_MOVEMENT_REASONS.map(
  (r) => `<option value="${r.value}" ${r.value === "AULA_PRATICA" ? "selected" : ""}>${r.label}</option>`
).join("");

await loadTypeOptions();
await refreshDrawerOptions();
await loadComponents();

searchInput.addEventListener("input", debounce(loadComponents, 220));
typeSelect.addEventListener("change", loadComponents);
drawerSelect.addEventListener("change", loadComponents);
availabilitySelect.addEventListener("change", loadComponents);
sortSelect.addEventListener("change", loadComponents);
qmForm.addEventListener("submit", onSubmitQuickMovement);

async function loadTypeOptions() {
  try {
    const types = await listComponentTypes();
    typeSelect.insertAdjacentHTML(
      "beforeend",
      types.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join("")
    );
  } catch (err) {
    console.error(err);
  }
}

async function refreshDrawerOptions() {
  try {
    const all = await listComponents();
    const drawerSet = new Set();
    for (const comp of all) {
      const drawers = Array.isArray(comp.drawers) && comp.drawers.length > 0
        ? comp.drawers
        : parseDrawersInput(comp.location || "").drawers;
      for (const d of drawers) drawerSet.add(d);
    }
    const sortedDrawers = Array.from(drawerSet).sort((a, b) => {
      const nA = /^\d+/.test(a) ? parseInt(a, 10) : Number.POSITIVE_INFINITY;
      const nB = /^\d+/.test(b) ? parseInt(b, 10) : Number.POSITIVE_INFINITY;
      if (nA !== nB) return nA - nB;
      return a.localeCompare(b, "pt-BR");
    });

    const previous = drawerSelect.value;
    drawerSelect.innerHTML =
      `<option value="">Todas as gavetas</option>` +
      sortedDrawers
        .map((d) => {
          const label = /^\d+[A-Z]?$/.test(d) ? `Gaveta ${d}` : d;
          return `<option value="${escapeHtml(d)}">${escapeHtml(label)}</option>`;
        })
        .join("");
    if (previous && sortedDrawers.includes(previous)) {
      drawerSelect.value = previous;
    }
  } catch (err) {
    console.error("Erro ao listar gavetas:", err);
  }
}

function buildCabinetDeepLink(cabinetName, slotToken) {
  const params = new URLSearchParams();
  if (cabinetName) params.set("cabinet", cabinetName);
  if (slotToken) params.set("slot", slotToken);
  const qs = params.toString();
  return qs ? `cabinets.html?${qs}` : "cabinets.html";
}

function renderLocationBadgesHtml(comp, { interactive = false } = {}) {
  const drawers = Array.isArray(comp.drawers) && comp.drawers.length > 0
    ? comp.drawers
    : /gav/i.test(comp.location || "")
    ? parseDrawersInput(comp.location || "").drawers
    : [];

  const badges = [];
  if (comp.cabinet) {
    if (interactive) {
      const href = buildCabinetDeepLink(comp.cabinet, drawers[0] || "");
      badges.push(
        `<a href="${href}" class="lt-cabinet-badge" title="Abrir ${escapeHtml(comp.cabinet)} na visão de armários"><i class="bi bi-archive"></i> ${escapeHtml(comp.cabinet)}</a>`
      );
    } else {
      badges.push(`<span class="lt-cabinet-badge"><i class="bi bi-archive"></i> ${escapeHtml(comp.cabinet)}</span>`);
    }
  }
  if (drawers.length > 0) {
    for (const d of drawers) {
      const label = /^\d+[A-Z]?$/.test(d) ? `Gaveta ${d}` : d;
      if (interactive) {
        const href = buildCabinetDeepLink(comp.cabinet || "", d);
        badges.push(
          `<a href="${href}" class="lt-drawer-badge" title="Abrir ${escapeHtml(label)} na visão de armários"><i class="bi bi-inboxes-fill"></i> ${escapeHtml(label)}</a>`
        );
      } else {
        badges.push(`<span class="lt-drawer-badge"><i class="bi bi-inboxes-fill"></i> ${escapeHtml(label)}</span>`);
      }
    }
  } else if (comp.location) {
    if (interactive) {
      const href = buildCabinetDeepLink(comp.location, "");
      badges.push(
        `<a href="${href}" class="lt-cabinet-badge" title="Ver na visão de armários"><i class="bi bi-geo-alt"></i> ${escapeHtml(comp.location)}</a>`
      );
    } else {
      badges.push(`<span class="lt-cabinet-badge"><i class="bi bi-geo-alt"></i> ${escapeHtml(comp.location)}</span>`);
    }
  }

  return badges.length > 0 ? `<div class="d-flex flex-wrap gap-1">${badges.join("")}</div>` : `<span class="text-body-secondary">—</span>`;
}

async function loadComponents() {
  tbody.innerHTML = `<tr><td class="ps-3 py-3 text-body-secondary small" colspan="4">Carregando...</td></tr>`;
  try {
    currentItems = await listComponents({
      typeId: typeSelect.value || undefined,
      drawer: drawerSelect.value || undefined,
      availability: availabilitySelect.value || undefined,
      sortBy: sortSelect.value || "TYPE_ASC",
      q: searchInput.value.trim() || undefined,
    });

    if (currentItems.length === 0) {
      tbody.innerHTML = `<tr><td class="ps-3 py-3 text-body-secondary small" colspan="4">Nenhum componente encontrado para os filtros selecionados.</td></tr>`;
      return;
    }

    tbody.innerHTML = currentItems
      .map((c) => {
        const primarySpec = c.name || c.componentTypeName || "Componente";
        const showTypeBadge = Boolean(c.name && c.componentTypeName);
        const metaParts = [];
        if (c.internalCode) metaParts.push(`Cód: ${escapeHtml(c.internalCode)}`);
        if (c.manufacturer) metaParts.push(escapeHtml(c.manufacturer));

        const qtyBadge = c.critical
          ? `<span class="text-danger fw-bold">${c.quantity} un.</span> <span class="badge bg-danger-subtle text-danger border border-danger-subtle ms-1" style="font-size: 0.68rem;">Crítico (mín. ${c.minQuantity})</span>`
          : `<span class="fw-semibold">${c.quantity} un.</span> <span class="text-body-secondary small">(mín. ${c.minQuantity})</span>`;

        const quickBtn = canMoveStock
          ? `<button
               type="button"
               class="btn btn-sm btn-outline-primary quick-move-btn text-nowrap"
               data-id="${escapeHtml(c.id)}"
               title="Dar baixa ou repor estoque vendo a gaveta"
             >
               <i class="bi bi-box-arrow-up-right me-1"></i> Dar baixa
             </button>`
          : "";

        return `
        <tr class="lt-clickable-row" data-href="component-form.html?id=${encodeURIComponent(c.id)}">
          <td class="ps-3">
            <div class="d-flex align-items-center flex-wrap gap-2">
              ${showTypeBadge ? `<span class="badge bg-secondary-subtle text-body border fw-medium" style="font-size: 0.72rem;">${escapeHtml(c.componentTypeName)}</span>` : ""}
              <span class="fw-semibold text-body">${escapeHtml(primarySpec)}</span>
            </div>
            ${metaParts.length > 0 ? `<div class="text-body-secondary" style="font-size: 0.75rem;">${metaParts.join(" · ")}</div>` : ""}
          </td>
          <td>${renderLocationBadgesHtml(c, { interactive: true })}</td>
          <td>${qtyBadge}</td>
          <td class="pe-3 text-end">
            <div class="d-inline-flex align-items-center gap-1">
              ${quickBtn}
              <a
                href="component-form.html?id=${encodeURIComponent(c.id)}"
                class="btn btn-sm btn-outline-secondary"
                title="${isFaculty ? "Editar / Ver detalhes" : "Ver detalhes"}"
              >
                <i class="bi ${isFaculty ? "bi-pencil" : "bi-eye"}"></i>
              </a>
            </div>
          </td>
        </tr>`;
      })
      .join("");

    // Clique na linha abre detalhes (ignorando cliques nos botões de ação)
    tbody.querySelectorAll("tr.lt-clickable-row").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("button, a")) return;
        window.location.href = row.dataset.href;
      });
    });

    tbody.querySelectorAll(".quick-move-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const comp = currentItems.find((c) => c.id === btn.dataset.id);
        if (comp) openQuickMovementModal(comp);
      });
    });
  } catch (err) {
    console.error(err);
    tbody.innerHTML = `<tr><td class="ps-3 py-3 text-danger small" colspan="4">Erro ao carregar componentes: ${escapeHtml(err.message)}</td></tr>`;
  }
}

function openQuickMovementModal(comp) {
  qmComponentIdInput.value = comp.id;
  qmComponentTitle.textContent = formatComponentDisplayName(comp);
  qmCurrentStock.textContent = `Estoque atual: ${comp.quantity} un.`;
  qmLocationBadges.innerHTML = renderLocationBadgesHtml(comp);

  qmTypeSelect.value = "SAIDA";
  qmReasonSelect.value = "AULA_PRATICA";
  qmQuantityInput.value = 1;
  qmNotesInput.value = "";
  qmErrorBox.classList.add("d-none");

  bootstrap.Modal.getOrCreateInstance(qmModalEl).show();
  setTimeout(() => qmQuantityInput.select(), 180);
}

async function onSubmitQuickMovement(e) {
  e.preventDefault();
  qmErrorBox.classList.add("d-none");

  const componentId = qmComponentIdInput.value;
  const type = qmTypeSelect.value;
  const quantity = Number(qmQuantityInput.value);
  const reason = qmReasonSelect.value;
  const notes = qmNotesInput.value.trim();

  qmSubmitBtn.disabled = true;
  try {
    await registerMovement(componentId, { type, reason, quantity, notes }, user);
    bootstrap.Modal.getOrCreateInstance(qmModalEl).hide();
    showSuccess(
      type === "SAIDA"
        ? `Baixa de ${quantity} un. registrada com sucesso.`
        : `Entrada de ${quantity} un. registrada com sucesso.`
    );
    await loadComponents();
  } catch (err) {
    qmErrorBox.textContent = err.message || "Não foi possível registrar a movimentação.";
    qmErrorBox.classList.remove("d-none");
  } finally {
    qmSubmitBtn.disabled = false;
  }
}
