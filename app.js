const DB_NAME = "garagem-pessoal";
const DB_VERSION = 1;
const STORE_VEHICLES = "vehicles";
const STORE_RECORDS = "records";
const LEGACY_CLOUD_CONFIG_KEY = "garagem-cloud-config";
const CLOUD_SESSION_KEY = "garagem-cloud-session";
const CLOUD_OWNER_KEY = "garagem-cloud-owner";
const DASHBOARD_VEHICLE_KEY = "garagem-dashboard-vehicle";
const SUPABASE_URL = "https://itadqpfmqspcjfhinmga.supabase.co";
const SUPABASE_PUBLIC_KEY = "sb_publishable_zTJnPvzJ_ODHhT0088g70w_mn-B_YVc";
const THEME_PREFERENCE_KEY = "garagem-theme-preference";
const THEME_MODES = ["system", "light", "dark"];
const systemThemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
const MAINTENANCE_ALERT_ADVANCE_KM = 500;
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dateFormat = new Intl.DateTimeFormat("pt-BR");
const categories = ["Abastecimento", "Manutenção", "Impostos e documentação", "Peças", "Acessórios", "Compra do veículo", "Outros"];
const icons = { Abastecimento: "⛽", Manutenção: "🔧", "Impostos e documentação": "▧", Peças: "⚙", Acessórios: "✳", "Compra do veículo": "▱", Outros: "↗" };

let db;
let databaseReady;
let vehicles = [];
let records = [];
let pendingSpreadsheet = null;
let spreadsheetImportInProgress = false;
let cloudSyncInProgress = false;
let cloudSyncTimer = null;

const byId = (id) => document.getElementById(id);
const readThemePreference = () => {
  const preference = localStorage.getItem(THEME_PREFERENCE_KEY);
  return THEME_MODES.includes(preference) ? preference : "system";
};
function applyThemePreference(preference = readThemePreference()) {
  const themeNames = { system: "sistema", light: "claro", dark: "escuro" };
  const themeIcons = { system: "◐", light: "☀", dark: "☾" };
  const theme = preference === "system" ? (systemThemeQuery.matches ? "dark" : "light") : preference;
  const nextPreference = THEME_MODES[(THEME_MODES.indexOf(preference) + 1) % THEME_MODES.length];
  const description = `Tema atual: ${themeNames[preference]}. Clique para mudar para ${themeNames[nextPreference]}.`;
  document.documentElement.dataset.theme = theme;
  byId("theme-icon").textContent = themeIcons[preference];
  byId("theme-button").setAttribute("aria-label", description);
  byId("theme-button").title = description;
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#111713" : "#12251f";
}
applyThemePreference();
byId("theme-button").addEventListener("click", () => {
  const preference = readThemePreference();
  const nextPreference = THEME_MODES[(THEME_MODES.indexOf(preference) + 1) % THEME_MODES.length];
  localStorage.setItem(THEME_PREFERENCE_KEY, nextPreference);
  applyThemePreference(nextPreference);
});
systemThemeQuery.addEventListener("change", () => {
  if (readThemePreference() === "system") applyThemePreference("system");
});
const localDate = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const openDatabase = () => new Promise((resolve, reject) => {
  const request = indexedDB.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = () => {
    const database = request.result;
    if (!database.objectStoreNames.contains(STORE_VEHICLES)) database.createObjectStore(STORE_VEHICLES, { keyPath: "id" });
    if (!database.objectStoreNames.contains(STORE_RECORDS)) {
      const recordStore = database.createObjectStore(STORE_RECORDS, { keyPath: "id" });
      recordStore.createIndex("vehicleId", "vehicleId", { unique: false });
    }
  };
  request.onsuccess = () => {
    request.result.onversionchange = () => request.result.close();
    resolve(request.result);
  };
  request.onerror = () => reject(request.error);
});
async function ensureDatabase() {
  if (db) return db;
  if (!databaseReady) throw new Error("O armazenamento local ainda não foi inicializado.");
  db = await databaseReady;
  return db;
}
const readAll = async (storeName) => {
  const database = await ensureDatabase();
  return new Promise((resolve, reject) => {
  const request = database.transaction(storeName, "readonly").objectStore(storeName).getAll();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  });
};
const write = async (storeName, value) => {
  const database = await ensureDatabase();
  return new Promise((resolve, reject) => {
  const request = database.transaction(storeName, "readwrite").objectStore(storeName).put(value);
  request.onsuccess = () => resolve();
  request.onerror = () => reject(request.error);
  });
};
const remove = async (storeName, key) => {
  const database = await ensureDatabase();
  return new Promise((resolve, reject) => {
  const request = database.transaction(storeName, "readwrite").objectStore(storeName).delete(key);
  request.onsuccess = () => resolve();
  request.onerror = () => reject(request.error);
  });
};
const vehicleName = (id) => vehicles.find((vehicle) => vehicle.id === id)?.name ?? "Veículo removido";
const formatDate = (value) => value ? dateFormat.format(new Date(`${value}T12:00:00`)) : "—";
const formatKm = (value) => value !== "" && value !== null && value !== undefined ? `${Number(value).toLocaleString("pt-BR")} km` : "—";
const formatMoney = (value) => value !== "" && value !== null && value !== undefined ? currency.format(Number(value)) : "—";
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const normalizeText = (value) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
function recordCategory(record) {
  if (categories.includes(record.category)) return record.category;
  const legacy = { Despesa: "Outros", "Acessório": "Acessórios" };
  if (categories.includes(record.type)) return record.type;
  if (legacy[record.type]) return legacy[record.type];
  const description = normalizeText(record.description);
  if (/combust|gasolina|etanol|diesel/.test(description)) return "Abastecimento";
  if (/motocicleta|compra do veiculo/.test(description)) return "Compra do veículo";
  if (/ipva|licenciamento|taxa|vistoria|placa|document/.test(description)) return "Impostos e documentação";
  if (/reparo|camara|pneu|peca|pastilha/.test(description)) return "Peças";
  if (/revis|oleo|chain lub|manutenc|troca|corrente|freio/.test(description)) return "Manutenção";
  if (/luvas|capacete|capa|suporte|elastico|cavalete|bomba|protetor|alforge|bota|intercomunicador|afastador|acessor/.test(description)) return "Acessórios";
  return "Outros";
}
const orderedRecords = () => [...records].sort((a, b) => b.date.localeCompare(a.date) || (b.sourceRow ?? 0) - (a.sourceRow ?? 0) || String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));

function showView(name) {
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === `${name}-view`));
  document.querySelectorAll("[data-view]").forEach((button) => button.classList.toggle("active", button.dataset.view === name));
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (name === "records") renderRecords();
  if (name === "reports") renderReports();
  if (name === "vehicles") renderVehicles();
}

function renderDashboard() {
  const selectedVehicleId = byId("dashboard-vehicle-filter").value;
  const dashboardRecords = selectedVehicleId ? records.filter((record) => record.vehicleId === selectedVehicleId) : records;
  const month = localDate().slice(0, 7);
  const monthRecords = dashboardRecords.filter((record) => record.date.startsWith(month) && record.amount !== "" && record.amount !== null);
  const total = monthRecords.reduce((sum, record) => sum + Number(record.amount), 0);
  byId("month-total").textContent = currency.format(total);
  byId("month-caption").textContent = monthRecords.length ? `${monthRecords.length} lançamento${monthRecords.length === 1 ? "" : "s"} neste mês` : "Nenhum gasto registrado";
  byId("dashboard-count-label").textContent = selectedVehicleId ? "Lançamentos registrados" : "Veículos cadastrados";
  byId("dashboard-count-note").textContent = selectedVehicleId ? "Neste veículo" : "Na sua garagem";
  byId("vehicle-total").textContent = String(selectedVehicleId ? dashboardRecords.length : vehicles.length);

  const lastOdometer = orderedRecords().find((record) => (!selectedVehicleId || record.vehicleId === selectedVehicleId) && record.odometer !== "" && record.odometer !== null);
  byId("latest-odometer").textContent = lastOdometer ? formatKm(lastOdometer.odometer) : "—";
  byId("latest-vehicle").textContent = lastOdometer ? (selectedVehicleId ? "Último registro" : vehicleName(lastOdometer.vehicleId)) : "Registre seu hodômetro";

  const fuelRecords = monthRecords.filter((record) => recordCategory(record) === "Abastecimento");
  const fuelAmount = fuelRecords.reduce((sum, record) => sum + Number(record.amount || 0), 0);
  const fuelLiters = fuelRecords.reduce((sum, record) => sum + Number(record.liters || 0), 0);
  byId("month-fuel-price").textContent = fuelLiters > 0 ? currency.format(fuelAmount / fuelLiters) : "—";
  byId("month-fuel-liters").textContent = fuelLiters > 0 ? `${fuelLiters.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} L neste mês` : "Sem litros registrados neste mês";
  renderCategoryChart(byId("dashboard-categories"), monthRecords);
  byId("category-period").textContent = monthRecords.length ? "Neste mês" : "Sem lançamentos neste mês";

  const recent = orderedRecords().filter((record) => !selectedVehicleId || record.vehicleId === selectedVehicleId).slice(0, 5);
  byId("recent-records").innerHTML = recent.map((record) => recordRow(record)).join("");
  byId("recent-empty").hidden = recent.length > 0;
  document.querySelector(".content-panel").classList.toggle("has-records", recent.length > 0);
  if (selectedVehicleId) {
    const selectedVehicle = vehicles.find((vehicle) => vehicle.id === selectedVehicleId);
    byId("recent-empty").querySelector("strong").textContent = `Nenhum lançamento para ${selectedVehicle?.name ?? "este veículo"}`;
    byId("recent-empty").querySelector("p").textContent = "Registre gastos e quilometragem para acompanhar este veículo.";
  } else {
    byId("recent-empty").querySelector("strong").textContent = "Sua garagem começa aqui";
    byId("recent-empty").querySelector("p").textContent = "Cadastre um veículo e registre o primeiro gasto ou abastecimento.";
  }
  renderMaintenanceAlerts(selectedVehicleId);
  byId("today-label").textContent = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" }).format(new Date()).toLocaleUpperCase("pt-BR");
}

function renderMaintenanceAlerts(selectedVehicleId = "") {
  const ordered = orderedRecords();
  const alerts = vehicles.flatMap((vehicle) => {
    if (selectedVehicleId && vehicle.id !== selectedVehicleId) return [];
    const interval = Number(vehicle.maintenanceIntervalKm);
    if (!Number.isFinite(interval) || interval <= 0) return [];
    const base = Number(vehicle.maintenanceBaseOdometerKm || 0);
    const vehicleRecords = ordered.filter((record) => record.vehicleId === vehicle.id);
    const lastOdometer = vehicleRecords.find((record) => record.odometer !== "" && record.odometer !== null && record.odometer !== undefined);
    if (!lastOdometer || !Number.isFinite(base) || base < 0) return [];
    const currentOdometer = Number(lastOdometer.odometer);
    if (!Number.isFinite(currentOdometer)) return [];
    const schedule = vehicle.maintenanceSchedule === "base_mais_intervalo" ? "base_mais_intervalo" : "multiplos_globais";
    const intervalIndex = schedule === "base_mais_intervalo"
      ? Math.floor((currentOdometer + MAINTENANCE_ALERT_ADVANCE_KM - base) / interval)
      : Math.floor((currentOdometer + MAINTENANCE_ALERT_ADVANCE_KM) / interval);
    if (intervalIndex < 1) return [];
    const reachedInterval = schedule === "base_mais_intervalo"
      ? base + intervalIndex * interval
      : intervalIndex * interval;
    if (schedule === "multiplos_globais" && reachedInterval <= base) return [];
    const warningOdometer = reachedInterval - MAINTENANCE_ALERT_ADVANCE_KM;
    const lastMaintenance = vehicleRecords.find((record) => recordCategory(record) === "Manutenção" && record.odometer !== "" && record.odometer !== null && record.odometer !== undefined);
    if (lastMaintenance && Number(lastMaintenance.odometer) >= warningOdometer) return [];
    return [{ vehicle, interval, currentOdometer, reachedInterval, warningOdometer }];
  });
  const container = byId("maintenance-alerts");
  container.hidden = alerts.length === 0;
  container.innerHTML = alerts.map(({ vehicle, interval, currentOdometer, reachedInterval, warningOdometer }) => `
    <article class="maintenance-alert">
      <span class="maintenance-alert-icon" aria-hidden="true">!</span>
      <div class="maintenance-alert-copy">
        <strong>Manutenção recomendada · ${escapeHtml(vehicle.name)}</strong>
        <p>Hodômetro ${formatKm(currentOdometer)} · aviso a partir de ${formatKm(warningOdometer)} · limite ${formatKm(reachedInterval)} (intervalo ${formatKm(interval)})</p>
      </div>
      <button class="button button-quiet" type="button" data-maintenance-vehicle="${escapeHtml(vehicle.id)}">Registrar manutenção</button>
    </article>`).join("");
}

function recordRow(record, includeAction = false) {
  const description = record.description?.trim() || record.type;
  const category = recordCategory(record);
  const details = [];
  if (record.liters !== "" && record.liters !== null && record.liters !== undefined) details.push(`${Number(record.liters).toLocaleString("pt-BR", { maximumFractionDigits: 3 })} L`);
  const unitPrice = Number(record.unitPrice || (record.liters ? Number(record.amount || 0) / Number(record.liters) : 0));
  if (unitPrice > 0 && category === "Abastecimento") details.push(`${currency.format(unitPrice)}/L`);
  if (record.tripKm !== "" && record.tripKm !== null && record.tripKm !== undefined) details.push(`Trip: ${formatKm(record.tripKm)}`);
  if (record.notes?.trim()) details.push(record.notes.trim());
  return `<tr>
    <td><span class="record-title"><span class="record-icon" aria-hidden="true">${icons[category] ?? "•"}</span><span>${escapeHtml(description)}${details.length ? `<span class="record-sub">${escapeHtml(details.join(" · "))}</span>` : ""}</span></span></td>
    ${includeAction ? `<td><span class="type-badge">${escapeHtml(category)}</span></td>` : ""}
    <td class="vehicle-name">${escapeHtml(vehicleName(record.vehicleId))}</td>
    <td>${formatDate(record.date)}</td><td>${formatKm(record.odometer)}</td>
    <td class="align-right money">${formatMoney(record.amount)}</td>
    ${includeAction ? `<td><div class="row-actions"><button class="row-action" type="button" data-edit-record="${escapeHtml(record.id)}" aria-label="Editar lançamento">✎</button><button class="row-action" type="button" data-delete-record="${escapeHtml(record.id)}" aria-label="Excluir lançamento">×</button></div></td>` : ""}
  </tr>`;
}

function renderRecords() {
  const search = byId("record-search").value.trim().toLocaleLowerCase("pt-BR");
  const type = byId("type-filter").value;
  const vehicle = byId("vehicle-filter").value;
  const matching = orderedRecords().filter((record) => {
    const category = recordCategory(record);
    const text = normalizeText(`${record.description ?? ""} ${record.notes ?? ""} ${category} ${vehicleName(record.vehicleId)}`);
    return (!search || text.includes(normalizeText(search))) && (!type || category === type) && (!vehicle || record.vehicleId === vehicle);
  });
  byId("all-records").innerHTML = matching.map((record) => recordRow(record, true)).join("");
  byId("records-empty").hidden = matching.length > 0;
}

function renderCategoryChart(element, entries) {
  const totals = new Map();
  for (const record of entries) {
    if (record.amount === "" || record.amount === null || record.amount === undefined) continue;
    const category = recordCategory(record);
    totals.set(category, (totals.get(category) ?? 0) + Number(record.amount));
  }
  const items = [...totals].sort((a, b) => b[1] - a[1]);
  const grandTotal = items.reduce((sum, [, amount]) => sum + amount, 0);
  if (!items.length) {
    element.innerHTML = '<div class="chart-empty">Ainda não há gastos neste período.</div>';
    return;
  }
  const max = Math.max(...items.map(([, amount]) => amount), 1);
  element.innerHTML = items.map(([category, amount]) => {
    const share = grandTotal > 0 ? Math.round(amount / grandTotal * 100) : 0;
    return `<div class="category-row"><span class="category-name">${escapeHtml(category)}</span><span class="category-track"><span class="category-fill" style="display:block;width:${Math.max(3, amount / max * 100)}%"></span></span><span class="category-amount">${currency.format(amount)}<span class="category-share">${share}% do total</span></span></div>`;
  }).join("");
}

function reportRecords() {
  const period = byId("report-period").value;
  const vehicleId = byId("report-vehicle").value;
  const today = localDate();
  return records.filter((record) => {
    const inPeriod = period === "all" || (period === "year" ? record.date.startsWith(today.slice(0, 4)) : record.date.startsWith(today.slice(0, 7)));
    return inPeriod && (!vehicleId || record.vehicleId === vehicleId);
  });
}

function renderReports() {
  const entries = reportRecords();
  const total = entries.reduce((sum, record) => sum + Number(record.amount || 0), 0);
  const fuel = entries.filter((record) => recordCategory(record) === "Abastecimento");
  const fuelTotal = fuel.reduce((sum, record) => sum + Number(record.amount || 0), 0);
  const fuelLiters = fuel.reduce((sum, record) => sum + Number(record.liters || 0), 0);
  byId("report-total").textContent = currency.format(total);
  byId("report-count").textContent = `${entries.length} lançamento${entries.length === 1 ? "" : "s"}`;
  byId("report-fuel-total").textContent = currency.format(fuelTotal);
  byId("report-fuel-details").textContent = `${fuelLiters.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} L registrados`;
  byId("report-fuel-price").textContent = fuelLiters > 0 ? currency.format(fuelTotal / fuelLiters) : "—";
  renderCategoryChart(byId("report-categories"), entries);

  const now = new Date();
  const months = Array.from({ length: 12 }, (_, index) => new Date(now.getFullYear(), now.getMonth() - 11 + index, 1));
  const monthlyTotals = months.map((month) => {
    const key = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;
    return {
      key,
      label: new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(month).replace(".", ""),
      total: records.filter((record) => record.date.startsWith(key) && (!byId("report-vehicle").value || record.vehicleId === byId("report-vehicle").value))
        .reduce((sum, record) => sum + Number(record.amount || 0), 0),
    };
  });
  const maxMonth = Math.max(...monthlyTotals.map((month) => month.total), 1);
  byId("monthly-chart").innerHTML = monthlyTotals.some((month) => month.total > 0)
    ? monthlyTotals.map((month) => `<div class="month-column" title="${escapeHtml(month.label)}: ${currency.format(month.total)}"><div class="month-bar-area"><span class="month-amount">${month.total ? currency.format(month.total) : ""}</span><span class="month-bar" style="height:${month.total ? Math.max(5, month.total / maxMonth * 78) : 0}px"></span></div><span class="month-label">${escapeHtml(month.label)}</span></div>`).join("")
    : '<div class="chart-empty">Ainda não há gastos nos últimos 12 meses.</div>';
}

function renderVehicles() {
  byId("vehicle-grid").innerHTML = vehicles.map((vehicle) => {
    const count = records.filter((record) => record.vehicleId === vehicle.id).length;
    const vehicleType = vehicle.vehicleType === "motorcycle" ? "Moto" : "Carro";
    const vehicleIcon = vehicle.vehicleType === "motorcycle" ? "🏍️" : "🚗";
    const details = [vehicleType, vehicle.model, vehicle.year].filter(Boolean).join(" · ");
    return `<article class="vehicle-card">
      <div class="vehicle-card-top"><span class="vehicle-avatar" aria-hidden="true">${vehicleIcon}</span><div class="vehicle-card-actions"><button type="button" data-edit-vehicle="${escapeHtml(vehicle.id)}">Editar</button><button type="button" data-delete-vehicle="${escapeHtml(vehicle.id)}">Excluir</button></div></div>
      <h3>${escapeHtml(vehicle.name)}</h3><span class="vehicle-detail">${escapeHtml(details)}${vehicle.plate ? ` · ${escapeHtml(vehicle.plate)}` : ""}</span>
      <div class="vehicle-meta"><span>${count} registro${count === 1 ? "" : "s"}</span><span>${escapeHtml(vehicle.plate || "Sem placa")}</span></div>
    </article>`;
  }).join("");
  byId("vehicles-empty").hidden = vehicles.length > 0;
}

function updateVehicleOptions() {
  const dashboardFilter = byId("dashboard-vehicle-filter");
  const savedDashboardFilter = dashboardFilter.value || localStorage.getItem(DASHBOARD_VEHICLE_KEY) || "";
  dashboardFilter.innerHTML = `<option value="">Todos os veículos</option>${vehicles.map((vehicle) => `<option value="${escapeHtml(vehicle.id)}">${escapeHtml(vehicle.name)}</option>`).join("")}`;
  if (vehicles.some((vehicle) => vehicle.id === savedDashboardFilter)) {
    dashboardFilter.value = savedDashboardFilter;
  } else {
    dashboardFilter.value = "";
    localStorage.removeItem(DASHBOARD_VEHICLE_KEY);
  }

  const recordSelect = byId("record-vehicle");
  const previous = recordSelect.value;
  recordSelect.innerHTML = vehicles.map((vehicle) => `<option value="${escapeHtml(vehicle.id)}">${escapeHtml(vehicle.name)}</option>`).join("");
  recordSelect.disabled = vehicles.length === 0;
  const selected = vehicles.some((vehicle) => vehicle.id === previous) ? previous : vehicles[0]?.id;
  if (selected) recordSelect.value = selected;
  const filter = byId("vehicle-filter");
  const filterValue = filter.value;
  filter.innerHTML = `<option value="">Todos os veículos</option>${vehicles.map((vehicle) => `<option value="${escapeHtml(vehicle.id)}">${escapeHtml(vehicle.name)}</option>`).join("")}`;
  if (vehicles.some((vehicle) => vehicle.id === filterValue)) filter.value = filterValue;
  const reportFilter = byId("report-vehicle");
  const reportValue = reportFilter.value;
  reportFilter.innerHTML = `<option value="">Todos os veículos</option>${vehicles.map((vehicle) => `<option value="${escapeHtml(vehicle.id)}">${escapeHtml(vehicle.name)}</option>`).join("")}`;
  if (vehicles.some((vehicle) => vehicle.id === reportValue)) reportFilter.value = reportValue;
}

async function refresh() {
  const [allVehicles, allRecords] = await Promise.all([readAll(STORE_VEHICLES), readAll(STORE_RECORDS)]);
  vehicles = allVehicles.filter((vehicle) => !vehicle.deletedAt);
  records = allRecords.filter((record) => !record.deletedAt);
  updateVehicleOptions();
  renderDashboard();
  renderRecords();
  renderReports();
  renderVehicles();
  scheduleCloudSync();
}

function openRecordDialog(vehicleId = "", category = "") {
  if (!vehicles.length) {
    openVehicleDialog();
    return;
  }
  const form = byId("record-form");
  form.reset();
  form.dataset.editId = "";
  form.classList.remove("record-form-fuel");
  if (vehicles.some((vehicle) => vehicle.id === vehicleId)) form.elements.vehicleId.value = vehicleId;
  if (categories.includes(category)) form.elements.category.value = category;
  form.elements.date.value = localDate();
  updateFuelFields();
  byId("record-dialog-title").textContent = "Novo lançamento";
  byId("record-dialog").showModal();
}

function editRecordDialog(record) {
  if (!record) return;
  const form = byId("record-form");
  form.reset();
  form.dataset.editId = record.id;
  form.elements.vehicleId.value = record.vehicleId;
  form.elements.category.value = recordCategory(record);
  form.elements.date.value = record.date;
  form.elements.odometer.value = record.odometer ?? "";
  form.elements.tripKm.value = record.tripKm ?? "";
  form.elements.amount.value = record.amount ?? "";
  form.elements.liters.value = record.liters ?? "";
  form.elements.description.value = record.description ?? "";
  form.elements.notes.value = record.notes ?? "";
  form.classList.toggle("record-form-fuel", recordCategory(record) === "Abastecimento");
  updateUnitPrice();
  byId("record-dialog-title").textContent = "Editar lançamento";
  byId("record-dialog").showModal();
}

function openVehicleDialog(vehicle) {
  const form = byId("vehicle-form");
  form.reset();
  form.dataset.editId = vehicle?.id ?? "";
  byId("vehicle-dialog-title").textContent = vehicle ? "Editar veículo" : "Adicionar veículo";
  if (vehicle) {
    for (const field of ["name", "model", "year", "plate", "maintenanceIntervalKm"]) form.elements[field].value = vehicle[field] ?? "";
    form.elements.vehicleType.value = vehicle.vehicleType ?? "car";
    form.elements.maintenanceBaseOdometerKm.value = vehicle.maintenanceBaseOdometerKm ?? 0;
    form.elements.maintenanceSchedule.value = vehicle.maintenanceSchedule ?? "multiplos_globais";
  } else {
    form.elements.vehicleType.value = "car";
    form.elements.maintenanceBaseOdometerKm.value = "0";
    form.elements.maintenanceSchedule.value = "multiplos_globais";
  }
  byId("vehicle-dialog").showModal();
}

function downloadFile(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCsv() {
  const rows = [["Data", "Veículo", "Categoria", "Descrição", "Quilometragem", "Km do trip", "Litros", "Preço por litro", "Valor (R$)", "Observações"]];
  for (const record of orderedRecords()) {
    rows.push([record.date, vehicleName(record.vehicleId), recordCategory(record), record.description ?? "", record.odometer ?? "", record.tripKm ?? "", record.liters ?? "", record.unitPrice ?? "", record.amount ?? "", record.notes ?? ""]);
  }
  const csv = "\uFEFF" + rows.map((row) => row.map((field) => `"${String(field).replaceAll('"', '""')}"`).join(";")).join("\r\n");
  downloadFile(`garagem-lancamentos-${localDate()}.csv`, csv, "text/csv;charset=utf-8");
}

function exportBackup() {
  downloadFile(`garagem-backup-${localDate()}.json`, JSON.stringify({ version: 2, vehicles, records }, null, 2), "application/json");
}

async function importBackup(file) {
  await ensureDatabase();
  const data = JSON.parse(await file.text());
  if (![1, 2].includes(data.version) || !Array.isArray(data.vehicles) || !Array.isArray(data.records)) {
    throw new Error("O arquivo não é um backup válido da Garagem.");
  }
  if (!data.vehicles.every((item) => item?.id && item?.name) || !data.records.every((item) => item?.id && item?.vehicleId && item?.date && (item?.category || item?.type))) {
    throw new Error("O arquivo de backup contém registros inválidos.");
  }
  const vehicleIds = new Set(data.vehicles.map((item) => item.id));
  if (!data.records.every((item) => vehicleIds.has(item.vehicleId))) throw new Error("Há lançamentos ligados a veículos ausentes no backup.");
  const transaction = db.transaction([STORE_VEHICLES, STORE_RECORDS], "readwrite");
  const vehicleStore = transaction.objectStore(STORE_VEHICLES);
  const recordStore = transaction.objectStore(STORE_RECORDS);
  data.vehicles.forEach((item) => vehicleStore.put(item));
  data.records.forEach((item) => recordStore.put({ ...item, category: recordCategory(item) }));
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
  await refresh();
}

function openSpreadsheetImport() {
  byId("spreadsheet-file").click();
}

function validateSpreadsheetImport(data) {
  if (data.format !== "garagem-spreadsheet-import" || data.version !== 1 || !Array.isArray(data.records) || !data.records.length) {
    throw new Error("Arquivo de importação inválido. Gere o JSON usando tools/importar-xlsm.py.");
  }
  for (const [index, record] of data.records.entries()) {
    if (!record?.id || !/^\d{4}-\d{2}-\d{2}$/.test(record.date) || !record.description?.trim()) {
      throw new Error(`O lançamento ${index + 1} não tem data, descrição ou identificador válido.`);
    }
    for (const field of ["amount", "liters", "unitPrice", "odometer", "tripKm"]) {
      const value = record[field];
      if (value !== null && value !== undefined && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
        throw new Error(`O lançamento ${index + 1} tem um valor inválido em ${field}.`);
      }
    }
  }
}

function categoryForDescription(description) {
  return recordCategory({ description });
}

async function importSpreadsheet() {
  if (!pendingSpreadsheet || spreadsheetImportInProgress) return;
  spreadsheetImportInProgress = true;
  const submitButton = byId("spreadsheet-import-form").querySelector('[type="submit"]');
  submitButton.disabled = true;
  try {
    await ensureDatabase();
    const selectedVehicle = byId("spreadsheet-vehicle").value;
    let vehicle = vehicles.find((item) => item.id === selectedVehicle);
    let newVehicle = null;
    if (selectedVehicle === "new") {
      const name = byId("spreadsheet-vehicle-name").value.trim();
      if (!name) {
        alert("Informe o nome do veículo para associar ao histórico.");
        return;
      }
      const normalizedName = normalizeText(name);
      vehicle = vehicles.find((item) => normalizeText(item.name) === normalizedName);
      if (!vehicle) {
        newVehicle = { id: crypto.randomUUID(), name, model: "", year: "", plate: "", createdAt: new Date().toISOString() };
        vehicle = newVehicle;
      }
    }
    if (!vehicle) {
      alert("Selecione um veículo válido para importar os lançamentos.");
      return;
    }
    const existingRecords = new Map((await readAll(STORE_RECORDS)).map((record) => [record.id, record]));
    const transaction = db.transaction([STORE_VEHICLES, STORE_RECORDS], "readwrite");
    const vehicleStore = transaction.objectStore(STORE_VEHICLES);
    const recordStore = transaction.objectStore(STORE_RECORDS);
    if (newVehicle) vehicleStore.put(newVehicle);
    for (const imported of pendingSpreadsheet.records) {
      const existing = existingRecords.get(imported.id);
      recordStore.put({
        ...existing,
        id: imported.id,
        vehicleId: vehicle.id,
        date: imported.date,
        category: categoryForDescription(imported.description),
        description: imported.description.trim(),
        amount: imported.amount ?? "",
        liters: imported.liters ?? "",
        unitPrice: imported.unitPrice ?? "",
        odometer: imported.odometer ?? "",
        tripKm: imported.tripKm ?? "",
        notes: imported.notes ?? "",
        sourceRow: imported.sourceRow,
        createdAt: `${imported.date}T12:00:00.000Z`,
        updatedAt: new Date().toISOString(),
        ...(existing?.deletedAt ? { deletedAt: existing.deletedAt } : {}),
      });
    }
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    byId("spreadsheet-import-dialog").close();
    pendingSpreadsheet = null;
    await refresh();
    showView("dashboard");
  } finally {
    spreadsheetImportInProgress = false;
    submitButton.disabled = false;
  }
}

function updateUnitPrice() {
  const form = byId("record-form");
  const amount = Number(form.elements.amount.value);
  const liters = Number(form.elements.liters.value);
  byId("record-unit-price").value = amount > 0 && liters > 0 ? currency.format(amount / liters) : "";
}

function updateFuelFields() {
  const form = byId("record-form");
  const isFuel = form.elements.category.value === "Abastecimento";
  form.classList.toggle("record-form-fuel", isFuel);
  if (!isFuel) {
    form.elements.liters.value = "";
    form.elements.tripKm.value = "";
  }
  updateUnitPrice();
}

document.addEventListener("click", async (event) => {
  const target = event.target.closest("button");
  if (!target) return;
  if (target.dataset.view) showView(target.dataset.view);
  if (target.id === "top-add-button" || target.id === "heading-add-button" || target.id === "empty-add-button" || target.id === "records-add-button") {
    const dashboardVehicleId = byId("dashboard-view").classList.contains("active") ? byId("dashboard-vehicle-filter").value : "";
    openRecordDialog(dashboardVehicleId);
  }
  if (target.id === "vehicle-add-button" || target.id === "vehicle-empty-add") openVehicleDialog();
  if (target.dataset.maintenanceVehicle) openRecordDialog(target.dataset.maintenanceVehicle, "Manutenção");
  if (target.id === "export-button") exportCsv();
  if (target.id === "backup-button") exportBackup();
  if (target.id === "import-button") byId("import-file").click();
  if (target.id === "spreadsheet-import-button") openSpreadsheetImport();
  if (target.dataset.editRecord) editRecordDialog(records.find((record) => record.id === target.dataset.editRecord));
  if (target.dataset.close) byId(target.dataset.close).close();
  if (target.dataset.deleteRecord) {
    if (confirm("Excluir este lançamento?")) {
      const record = records.find((item) => item.id === target.dataset.deleteRecord);
      if (record) {
        const timestamp = new Date().toISOString();
        await write(STORE_RECORDS, { ...record, deletedAt: timestamp, updatedAt: timestamp });
      }
      await refresh();
    }
  }
  if (target.dataset.editVehicle) openVehicleDialog(vehicles.find((vehicle) => vehicle.id === target.dataset.editVehicle));
  if (target.dataset.deleteVehicle) {
    await ensureDatabase();
    const vehicle = vehicles.find((item) => item.id === target.dataset.deleteVehicle);
    const linked = records.filter((record) => record.vehicleId === vehicle.id);
    const message = linked.length
      ? `Excluir ${vehicle.name} e seus ${linked.length} lançamento(s)? Esta ação não pode ser desfeita.`
      : `Excluir ${vehicle.name}?`;
    if (confirm(message)) {
      const transaction = db.transaction([STORE_VEHICLES, STORE_RECORDS], "readwrite");
      const timestamp = new Date().toISOString();
      transaction.objectStore(STORE_VEHICLES).put({ ...vehicle, deletedAt: timestamp, updatedAt: timestamp });
      linked.forEach((record) => transaction.objectStore(STORE_RECORDS).put({ ...record, deletedAt: timestamp, updatedAt: timestamp }));
      transaction.oncomplete = refresh;
      transaction.onerror = () => alert("Não foi possível excluir o veículo.");
    }
  }
});

byId("record-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const editId = event.currentTarget.dataset.editId;
  const existing = records.find((record) => record.id === editId);
  const amount = form.get("amount") === "" ? "" : Number(form.get("amount"));
  const liters = form.get("liters") === "" ? "" : Number(form.get("liters"));
  await write(STORE_RECORDS, {
    ...existing,
    id: editId || crypto.randomUUID(),
    vehicleId: form.get("vehicleId"),
    category: form.get("category"),
    date: form.get("date"),
    odometer: form.get("odometer") === "" ? "" : Number(form.get("odometer")),
    tripKm: form.get("tripKm") === "" ? "" : Number(form.get("tripKm")),
    amount,
    liters,
    unitPrice: amount !== "" && liters !== "" && liters > 0 ? amount / liters : "",
    description: form.get("description").trim(),
    notes: form.get("notes").trim(),
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  byId("record-dialog").close();
  await refresh();
});

byId("vehicle-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const id = event.currentTarget.dataset.editId || crypto.randomUUID();
  const existing = vehicles.find((vehicle) => vehicle.id === id);
  await write(STORE_VEHICLES, {
    id, name: form.get("name").trim(), model: form.get("model").trim(),
    year: form.get("year"), plate: form.get("plate").trim().toUpperCase(),
    vehicleType: form.get("vehicleType"),
    maintenanceIntervalKm: form.get("maintenanceIntervalKm") === "" ? null : Number(form.get("maintenanceIntervalKm")),
    maintenanceBaseOdometerKm: form.get("maintenanceBaseOdometerKm") === "" ? 0 : Number(form.get("maintenanceBaseOdometerKm")),
    maintenanceSchedule: form.get("maintenanceSchedule"),
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  byId("vehicle-dialog").close();
  await refresh();
});

byId("record-search").addEventListener("input", renderRecords);
byId("type-filter").addEventListener("change", renderRecords);
byId("vehicle-filter").addEventListener("change", renderRecords);
byId("report-period").addEventListener("change", renderReports);
byId("report-vehicle").addEventListener("change", renderReports);
byId("record-form").elements.category.addEventListener("change", updateFuelFields);
byId("record-form").elements.amount.addEventListener("input", updateUnitPrice);
byId("record-form").elements.liters.addEventListener("input", updateUnitPrice);
byId("spreadsheet-vehicle").addEventListener("change", () => {
  byId("spreadsheet-new-vehicle").hidden = byId("spreadsheet-vehicle").value !== "new";
});
byId("spreadsheet-import-form").addEventListener("submit", (event) => {
  event.preventDefault();
  importSpreadsheet().catch((error) => alert(error.message || "Não foi possível importar os lançamentos."));
});
byId("import-file").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    await importBackup(file);
    alert("Backup importado. Os registros foram adicionados ou atualizados.");
  } catch (error) {
    alert(error.message || "Não foi possível importar o backup.");
  } finally {
    event.target.value = "";
  }
});
byId("spreadsheet-file").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    validateSpreadsheetImport(data);
    pendingSpreadsheet = data;
    const existingIds = new Set((await readAll(STORE_RECORDS)).map((record) => record.id));
    const duplicateCount = data.records.filter((record) => existingIds.has(record.id)).length;
    const fuelRecords = data.records.filter((record) => categoryForDescription(record.description) === "Abastecimento");
    const liters = fuelRecords.reduce((sum, record) => sum + Number(record.liters || 0), 0);
    const missingAmount = data.records.filter((record) => record.amount === null || record.amount === undefined).length;
    const lowOdometer = data.records.filter((record) => record.odometer !== null && record.odometer !== undefined && Number(record.odometer) < 1000).length;
    byId("spreadsheet-preview").textContent = `${data.records.length} lançamentos · ${fuelRecords.length} abastecimentos · ${liters.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} L · ${missingAmount} sem valor · ${lowOdometer} hodômetros abaixo de 1.000 km · ${duplicateCount} já importados`;
    const select = byId("spreadsheet-vehicle");
    select.innerHTML = `<option value="new">Cadastrar veículo da planilha</option>${vehicles.map((vehicle) => `<option value="${escapeHtml(vehicle.id)}">${escapeHtml(vehicle.name)}</option>`).join("")}`;
    select.value = "new";
    byId("spreadsheet-vehicle-name").value = data.vehicleName || "Minha moto";
    byId("spreadsheet-new-vehicle").hidden = false;
    byId("spreadsheet-import-dialog").showModal();
  } catch (error) {
    alert(error.message || "Não foi possível ler o arquivo de importação.");
  } finally {
    event.target.value = "";
  }
});

document.querySelectorAll(".modal").forEach((dialog) => {
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
});

function readCloudConfig() {
  return { url: SUPABASE_URL, key: SUPABASE_PUBLIC_KEY };
}

function readCloudSession() {
  try {
    return JSON.parse(localStorage.getItem(CLOUD_SESSION_KEY) || "null");
  } catch {
    return null;
  }
}

function migrateLegacyCloudConfig() {
  const storedConfig = localStorage.getItem(LEGACY_CLOUD_CONFIG_KEY);
  if (!storedConfig) return;
  let previousConfig;
  try {
    previousConfig = JSON.parse(storedConfig);
  } catch {
    previousConfig = null;
  }
  const previousUrl = typeof previousConfig?.url === "string" ? previousConfig.url.replace(/\/+$/, "") : null;
  if (previousUrl !== SUPABASE_URL) {
    localStorage.removeItem(CLOUD_SESSION_KEY);
    localStorage.removeItem(CLOUD_OWNER_KEY);
  }
  localStorage.removeItem(LEGACY_CLOUD_CONFIG_KEY);
}

migrateLegacyCloudConfig();

function setCloudStatus(message, isError = false) {
  byId("connection-status").querySelector("span:last-child").textContent = message;
  byId("cloud-dialog-status").textContent = message;
  byId("cloud-dialog-status").classList.toggle("error", isError);
}

function updateCloudUi() {
  const session = readCloudSession();
  byId("cloud-button").querySelector("span").textContent = session ? "Sincronizar" : "Entrar na nuvem";
  byId("cloud-session-actions").hidden = !session?.access_token;
  byId("cloud-login-button").hidden = Boolean(session?.access_token);
  if (session?.user?.email) byId("cloud-email").value = session.user.email;
  byId("cloud-dialog-title").textContent = session?.user?.email ? "Nuvem conectada" : "Conectar sua nuvem";
  if (session?.user?.email) byId("cloud-dialog-status").textContent = `Conectado como ${session.user.email}`;
}

async function readApiResponse(response) {
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!response.ok) {
    throw new Error(data?.msg || data?.message || data?.error_description || `Falha na nuvem (${response.status}).`);
  }
  return data;
}

async function refreshCloudSession(config, session) {
  if (!session?.refresh_token) throw new Error("Sua sessão expirou. Entre novamente.");
  const response = await fetch(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { apikey: config.key, "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  const refreshed = await readApiResponse(response);
  const nextSession = {
    ...refreshed,
    expires_at: refreshed.expires_at ?? Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600),
  };
  localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(nextSession));
  return nextSession;
}

async function cloudRequest(path, options = {}, retry = true) {
  const config = readCloudConfig();
  let session = readCloudSession();
  if (!config?.url || !config?.key || !session?.access_token) throw new Error("Conecte sua conta antes de sincronizar.");
  if (Number(session.expires_at || 0) * 1000 < Date.now() + 30_000) {
    session = await refreshCloudSession(config, session);
  }
  const response = await fetch(`${config.url}${path}`, {
    ...options,
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${session.access_token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  if (response.status === 401 && retry) {
    const refreshed = await refreshCloudSession(config, session);
    localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(refreshed));
    return cloudRequest(path, options, false);
  }
  return readApiResponse(response);
}

async function signInToCloud() {
  const config = readCloudConfig();
  const email = byId("cloud-email").value.trim();
  const password = byId("cloud-password").value;
  if (!email || !password) throw new Error("Informe o e-mail e a senha da sua conta.");
  const response = await fetch(`${config.url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: config.key, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const session = await readApiResponse(response);
  if (!session.user?.id) throw new Error("A autenticação não retornou o identificador da conta.");
  const ownerId = localStorage.getItem(CLOUD_OWNER_KEY);
  if (ownerId && ownerId !== session.user?.id) {
    throw new Error("Este aparelho já está vinculado a outra conta. Encerre a sessão anterior e mantenha os dados locais separados.");
  }
  localStorage.setItem(CLOUD_OWNER_KEY, session.user.id);
  session.expires_at = session.expires_at ?? Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600);
  localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(session));
  byId("cloud-password").value = "";
  updateCloudUi();
  await syncCloud();
}

function scheduleCloudSync() {
  if (!readCloudSession()?.access_token || !navigator.onLine || cloudSyncInProgress) return;
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => {
    syncCloud().catch((error) => setCloudStatus(`Sincronização pendente: ${error.message}`, true));
  }, 800);
}

async function syncCloud() {
  if (cloudSyncInProgress) return;
  if (!navigator.onLine) {
    setCloudStatus("Sem internet. Os dados continuam salvos neste aparelho.");
    return;
  }
  const session = readCloudSession();
  if (!session?.access_token) throw new Error("Entre na sua conta para sincronizar.");
  if (!session.user?.id) throw new Error("A sessão não contém o identificador da conta.");
  cloudSyncInProgress = true;
  try {
    setCloudStatus("Sincronizando com sua nuvem…");
    await ensureDatabase();
    const [localVehicles, localRecords] = await Promise.all([readAll(STORE_VEHICLES), readAll(STORE_RECORDS)]);
    const remote = [];
    for (let offset = 0; ; offset += 1000) {
      const batch = await cloudRequest(`/rest/v1/garage_sync?select=id,entity,data,updated_at&limit=1000&offset=${offset}`);
      if (!Array.isArray(batch)) throw new Error("A nuvem retornou uma lista inválida.");
      remote.push(...batch);
      if (batch.length < 1000) break;
    }

    const merged = new Map();
    for (const [entity, items] of [["vehicle", localVehicles], ["record", localRecords]]) {
      for (const item of items) {
        const data = { ...item, updatedAt: item.updatedAt || item.createdAt || new Date(0).toISOString() };
        merged.set(`${entity}:${item.id}`, { entity, id: item.id, data, updatedAt: data.updatedAt });
      }
    }
    for (const row of remote) {
      if (!row?.id || !["vehicle", "record"].includes(row.entity) || !row.data || typeof row.data !== "object") {
        throw new Error("A nuvem contém um registro inválido; a sincronização foi interrompida.");
      }
      const key = `${row.entity}:${row.id}`;
      const local = merged.get(key);
      const remoteUpdated = row.updated_at || row.data.updatedAt || new Date(0).toISOString();
      if (!local || Date.parse(remoteUpdated) > Date.parse(local.updatedAt)) {
        merged.set(key, {
          entity: row.entity,
          id: row.id,
          data: { ...row.data, id: row.id, updatedAt: remoteUpdated },
          updatedAt: remoteUpdated,
        });
      }
    }

    const transaction = db.transaction([STORE_VEHICLES, STORE_RECORDS], "readwrite");
    for (const item of merged.values()) {
      transaction.objectStore(item.entity === "vehicle" ? STORE_VEHICLES : STORE_RECORDS).put(item.data);
    }
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });

    const payload = [...merged.values()].map((item) => ({
      user_id: session.user.id,
      entity: item.entity,
      id: item.id,
      data: item.data,
      updated_at: item.updatedAt,
    }));
    for (let offset = 0; offset < payload.length; offset += 500) {
      await cloudRequest("/rest/v1/garage_sync?on_conflict=user_id,entity,id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(payload.slice(offset, offset + 500)),
      });
    }
    await refresh();
    setCloudStatus(`Sincronizado · ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`);
  } finally {
    cloudSyncInProgress = false;
  }
}

byId("cloud-button").addEventListener("click", () => {
  byId("cloud-password").value = "";
  updateCloudUi();
  byId("cloud-dialog").showModal();
});
byId("dashboard-vehicle-filter").addEventListener("change", (event) => {
  const vehicleId = event.currentTarget.value;
  if (vehicleId) localStorage.setItem(DASHBOARD_VEHICLE_KEY, vehicleId);
  else localStorage.removeItem(DASHBOARD_VEHICLE_KEY);
  renderDashboard();
});
byId("cloud-form").addEventListener("submit", (event) => {
  event.preventDefault();
  signInToCloud().catch((error) => setCloudStatus(error.message, true));
});
byId("cloud-sync-now").addEventListener("click", () => {
  syncCloud().catch((error) => setCloudStatus(error.message, true));
});
byId("cloud-logout-button").addEventListener("click", () => {
  const config = readCloudConfig();
  const session = readCloudSession();
  localStorage.removeItem(CLOUD_SESSION_KEY);
  updateCloudUi();
  if (!navigator.onLine || !config || !session?.access_token) {
    setCloudStatus("Sessão encerrada neste aparelho. Os dados locais foram mantidos.");
    return;
  }
  fetch(`${config.url}/auth/v1/logout`, { method: "POST", headers: { apikey: config.key, Authorization: `Bearer ${session.access_token}` } })
    .then(readApiResponse)
    .then(() => setCloudStatus("Sessão encerrada. Os dados locais foram mantidos."))
    .catch((error) => setCloudStatus(`Sessão encerrada neste aparelho, mas não foi possível revogá-la na nuvem: ${error.message}`, true));
});
window.addEventListener("online", () => {
  if (readCloudSession()?.access_token) {
    syncCloud().catch((error) => setCloudStatus(`Sincronização pendente: ${error.message}`, true));
  }
});

async function start() {
  try {
    databaseReady = openDatabase();
    db = await databaseReady;
    await refresh();
    updateCloudUi();
    if (readCloudSession()?.access_token && !navigator.onLine) setCloudStatus("Sem internet. Os dados continuam salvos neste aparelho.");
  } catch (error) {
    console.error("Falha ao abrir o armazenamento local:", error);
    alert("Não foi possível abrir o armazenamento local deste navegador.");
  }
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("./service-worker.js").catch((error) => console.error("Falha ao registrar o modo offline:", error));
  }
}
start();
