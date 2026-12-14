// js/dashboard.js
import { requireAuth } from "./auth-guard.js";
import { renderLayout } from "./nav.js";
import {
  dashboardSummary,
  listCriticalComponents,
  listRecentMovements,
  listActiveAndOverdueLoans,
} from "./data.js";
import {
  escapeHtml,
  timeAgo,
  formatDate,
  STOCK_MOVEMENT_REASONS,
  formatComponentDisplayName,
} from "./utils.js";

const user = await requireAuth();
renderLayout(user, "dashboard");

const isVisitor = user.role === "VISITANTE";

loadSummary();
loadActiveLoans();
loadCritical();
loadRecentMovements();

async function loadSummary() {
  try {
    const summary = await dashboardSummary(user.role);
    document.getElementById("stat-critical").textContent = summary.componentsCriticalCount;
    if (document.getElementById("stat-micro-borrowed")) {
      document.getElementById("stat-micro-borrowed").textContent =
        `${summary.microcontrollersBorrowedCount} de ${summary.microcontrollersTotalCount}`;
    }
    document.getElementById("stat-tools-borrowed").textContent =
      `${summary.toolsBorrowedCount} de ${summary.toolsTotalCount}`;
    document.getElementById("stat-components-total").textContent = summary.componentsTotalCount;
    document.getElementById("stat-movements-7d").textContent =
      summary.movementsLast7Days === null ? "—" : summary.movementsLast7Days;
  } catch (err) {
    console.error(err);
  }
}

async function loadActiveLoans() {
  const container = document.getElementById("active-loans-list");
  const overdueAlertContainer = document.getElementById("overdue-alert-container");
  const overdueAlertTitle = document.getElementById("overdue-alert-title");
  const overdueAlertDesc = document.getElementById("overdue-alert-desc");
  const overdueAlertLink = document.getElementById("overdue-alert-link");

  try {
    const items = await listActiveAndOverdueLoans(user.role);
    const overdueItems = items.filter((i) => i.isOverdue);

    // 1. Alerta de atraso no topo (apenas para perfis operacionais)
    if (!isVisitor && overdueItems.length > 0) {
      overdueAlertContainer.classList.remove("d-none");
      overdueAlertTitle.textContent = `Atenção: ${overdueItems.length} empréstimo(s) com devolução em atraso!`;
      const namesList = overdueItems
        .slice(0, 3)
        .map((i) => `${i.name} (com ${i.userName})`)
        .join(", ");
      overdueAlertDesc.textContent = `Itens vencidos: ${namesList}${overdueItems.length > 3 ? ` e mais ${overdueItems.length - 3}...` : ""}.`;

      if (user.role === "ADMIN") {
        overdueAlertLink.href = "admin-history.html";
        overdueAlertLink.innerHTML = `Ver na Auditoria <i class="bi bi-arrow-right ms-1"></i>`;
      } else if (overdueItems[0].itemType === "KIT") {
        overdueAlertLink.href = "kits.html";
        overdueAlertLink.innerHTML = `Ver Kits de Aula <i class="bi bi-arrow-right ms-1"></i>`;
      } else if (overdueItems[0].itemType === "MICROCONTROLLER") {
        overdueAlertLink.href = "microcontrollers.html";
        overdueAlertLink.innerHTML = `Ver Microcontroladores <i class="bi bi-arrow-right ms-1"></i>`;
      } else {
        overdueAlertLink.href = "tools.html";
        overdueAlertLink.innerHTML = `Ver Equipamentos <i class="bi bi-arrow-right ms-1"></i>`;
      }
    } else {
      overdueAlertContainer.classList.add("d-none");
    }

    // 2. Card de Empréstimos em Aberto
    if (items.length === 0) {
      container.innerHTML = `<p class="text-body-secondary small mb-0">Nenhum equipamento ou kit emprestado no momento.</p>`;
      return;
    }

    container.innerHTML = items
      .slice(0, 8)
      .map(
        (i) => `
        <div class="d-flex justify-content-between align-items-center small border-bottom pb-2">
          <div>
            <div class="d-flex align-items-center gap-1">
              <i class="bi ${i.icon} text-primary"></i>
              <span class="fw-medium">${escapeHtml(i.name)}</span>
            </div>
            <div class="text-body-secondary" style="font-size: 0.75rem;">
              ${isVisitor ? "Em uso no laboratório" : `Com ${escapeHtml(i.userName)}`}
            </div>
          </div>
          <div class="text-end">
            ${
              i.isOverdue && !isVisitor
                ? `<span class="badge text-bg-danger" style="font-size: 0.7rem;">Atrasado (${formatDate(i.expectedReturnAt)})</span>`
                : `<span class="badge text-bg-secondary" style="font-size: 0.7rem;">Previsto: ${formatDate(i.expectedReturnAt)}</span>`
            }
          </div>
        </div>`
      )
      .join("");
  } catch (err) {
    console.error("Erro ao carregar empréstimos no dashboard:", err);
    container.innerHTML = `<p class="text-danger small mb-0">Não foi possível carregar os empréstimos ativos.</p>`;
  }
}

async function loadCritical() {
  const container = document.getElementById("critical-list");
  try {
    const items = await listCriticalComponents(8);
    if (items.length === 0) {
      container.innerHTML = `<p class="text-body-secondary small mb-0">Nenhum item em estoque crítico.</p>`;
      return;
    }
    container.innerHTML = items
      .map(
        (c) => `
        <a href="component-form.html?id=${encodeURIComponent(c.id)}" class="d-flex justify-content-between align-items-center gap-2 small text-decoration-none border-bottom pb-2">
          <div>
            <div class="fw-medium text-body">${escapeHtml(formatComponentDisplayName(c))}</div>
            ${c.location ? `<div class="text-body-secondary" style="font-size: 0.74rem;"><i class="bi bi-inboxes me-1"></i>${escapeHtml(c.location)}</div>` : ""}
          </div>
          <span class="text-danger fw-semibold text-nowrap">${c.quantity} / mín. ${c.minQuantity}</span>
        </a>`
      )
      .join("");
  } catch (err) {
    container.innerHTML = `<p class="text-danger small mb-0">Não foi possível carregar o estoque crítico.</p>`;
  }
}

async function loadRecentMovements() {
  const container = document.getElementById("recent-movements-list");
  if (isVisitor) {
    container.innerHTML = `<p class="text-body-secondary small mb-0">Histórico disponível apenas para membros autorizados do laboratório.</p>`;
    return;
  }

  try {
    const reasonLabels = Object.fromEntries(STOCK_MOVEMENT_REASONS.map((r) => [r.value, r.label]));
    const items = await listRecentMovements(8);
    if (items.length === 0) {
      container.innerHTML = `<p class="text-body-secondary small mb-0">Nenhuma movimentação registrada ainda.</p>`;
      return;
    }
    container.innerHTML = items
      .map((m) => {
        const label = formatComponentDisplayName({
          componentTypeName: m.componentTypeName,
          name: m.componentName,
        });
        return `
        <div class="d-flex justify-content-between align-items-start gap-2 small border-bottom pb-2">
          <span>
            <i class="bi ${m.type === "ENTRADA" ? "bi-arrow-down-circle text-success" : "bi-arrow-up-circle text-danger"}"></i>
            ${escapeHtml(label)} — <strong>${m.quantity}un</strong> — ${escapeHtml(reasonLabels[m.reason] || m.reason)}
          </span>
          <span class="text-body-secondary text-nowrap">${timeAgo(m.occurredAt)}</span>
        </div>`;
      })
      .join("");
  } catch (err) {
    container.innerHTML = `<p class="text-danger small mb-0">Não foi possível carregar as movimentações.</p>`;
  }
}
