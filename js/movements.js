import { requireAuth } from "./auth-guard.js";
import { renderLayout } from "./nav.js";
import { listRecentMovements } from "./data.js";
import {
  escapeHtml,
  formatDateTime,
  STOCK_MOVEMENT_REASONS,
  normalizeSearch,
  formatComponentDisplayName,
} from "./utils.js";

const user = await requireAuth({ requireWrite: true });
renderLayout(user, "movements");

const reasonLabels = Object.fromEntries(
  STOCK_MOVEMENT_REASONS.map((r) => [r.value, r.label])
);

const tbody = document.getElementById("movements-tbody");
const searchInput = document.getElementById("search-user");

let allMovements = [];

function renderTable(movements) {
  if (movements.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td class="ps-3 py-3 text-body-secondary small" colspan="6">
          Nenhuma movimentação encontrada.
        </td>
      </tr>`;
    return;
  }

  tbody.innerHTML = movements
    .map((m) => {
      const title = formatComponentDisplayName({
        componentTypeName: m.componentTypeName,
        name: m.componentName,
      });
      const subParts = [
        m.componentLocation ? `<i class="bi bi-inboxes me-1"></i>${escapeHtml(m.componentLocation)}` : "",
        m.componentInternalCode ? `Cód: ${escapeHtml(m.componentInternalCode)}` : "",
      ].filter(Boolean);

      return `
      <tr>
        <td class="ps-3">
          <div class="fw-medium">${escapeHtml(title)}</div>
          ${subParts.length ? `<div class="text-body-secondary" style="font-size: 0.74rem;">${subParts.join(" · ")}</div>` : ""}
        </td>

        <td>
          <span class="badge text-bg-${m.type === "ENTRADA" ? "success" : "danger"}">
            ${m.type === "ENTRADA" ? "Entrada" : "Saída"}
          </span>
        </td>

        <td class="text-body-secondary">
          ${escapeHtml(reasonLabels[m.reason] || m.reason)}
        </td>

        <td class="fw-semibold">${m.quantity}</td>

        <td class="text-body-secondary">
          ${escapeHtml(m.userName)}
        </td>

        <td class="pe-3 text-body-secondary">
          ${formatDateTime(m.occurredAt)}
        </td>
      </tr>
    `;
    })
    .join("");
}

try {
  allMovements = await listRecentMovements(100);

  renderTable(allMovements);

  searchInput.addEventListener("input", () => {
    const search = normalizeSearch(searchInput.value.trim());

    const filtered = allMovements.filter((m) => {
      const hay = normalizeSearch(
        [m.userName, m.componentTypeName, m.componentName, m.componentLocation, m.componentInternalCode, m.reason]
          .filter(Boolean)
          .join(" ")
      );
      return hay.includes(search);
    });

    renderTable(filtered);
  });
} catch (err) {
  console.error(err);

  tbody.innerHTML = `
    <tr>
      <td class="ps-3 py-3 text-danger small" colspan="6">
        Erro ao carregar movimentações.
      </td>
    </tr>`;
}