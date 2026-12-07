const socket = io();
const $ = id => document.getElementById(id);

const ui = {
  overviewTab: $("overviewTab"), controlTab: $("controlTab"), rouletteTab: $("rouletteTab"), overlayTab: $("overlayTab"),
  overviewView: $("overviewView"), controlView: $("controlView"), rouletteView: $("rouletteView"), overlayView: $("overlayView"),
  pageTitle: $("pageTitle"),
  accountPill: $("accountPill"), username: $("username"), title: $("title"),
  duration: $("durationSec"), minimum: $("minGiftCoins"), snipe: $("snipeSec"),
  noMinimumEnabled: $("noMinimumEnabled"), vouchesEnabled: $("vouchesEnabled"), vouchesCount: $("vouchesCount"),
  connect: $("connectBtn"), disconnect: $("disconnectBtn"), start: $("startBtn"), pause: $("pauseBtn"),
  end: $("endBtn"), reset: $("resetBtn"), message: $("connectionMessage"),
  cooldown: $("cooldownMessage"), pill: $("connectionPill"),
  manualProfileUsername: $("manualProfileUsername"), lookupProfileBtn: $("lookupProfileBtn"),
  manualProfileResult: $("manualProfileResult"), manualAvatar: $("manualAvatar"),
  manualNickname: $("manualNickname"), manualHandle: $("manualHandle"),
  manualFollowers: $("manualFollowers"), manualCustomCoins: $("manualCustomCoins"),
  manualCustomAddBtn: $("manualCustomAddBtn"),
  publicOverlayUrl: $("publicOverlayUrl"), copyPublicOverlay: $("copyPublicOverlayBtn"),
  openPublicOverlay: $("openPublicOverlayBtn"),
  controlPreviewFrame: $("controlPreviewFrame"), controlOpenOverlayBtn: $("controlOpenOverlayBtn"),
  autoTieEnabled: $("autoTieEnabled"),
  rouletteWorkspace: $("rouletteWorkspace"), rouletteUsername: $("rouletteUsername"),
  rouletteConnectBtn: $("rouletteConnectBtn"), rouletteDisconnectBtn: $("rouletteDisconnectBtn"),
  rouletteConnectionMessage: $("rouletteConnectionMessage"), rouletteCoinsPerEntry: $("rouletteCoinsPerEntry"),
  rouletteRoundSec: $("rouletteRoundSec"), rouletteStartBtn: $("rouletteStartBtn"),
  rouletteSpinBtn: $("rouletteSpinBtn"), roulettePauseBtn: $("roulettePauseBtn"), rouletteEndBtn: $("rouletteEndBtn"),
  rouletteResetBtn: $("rouletteResetBtn"), rouletteRunStatus: $("rouletteRunStatus"),
  rouletteCountdown: $("rouletteCountdown"), rouletteSetupCountdown: $("rouletteSetupCountdown"), roulettePeopleStat: $("roulettePeopleStat"),
  rouletteEntriesStat: $("rouletteEntriesStat"), rouletteRoundStat: $("rouletteRoundStat"),
  rouletteProfileUsername: $("rouletteProfileUsername"), rouletteLookupProfileBtn: $("rouletteLookupProfileBtn"),
  rouletteProfileResult: $("rouletteProfileResult"), rouletteAvatar: $("rouletteAvatar"),
  rouletteNickname: $("rouletteNickname"), rouletteHandle: $("rouletteHandle"),
  rouletteFollowers: $("rouletteFollowers"), rouletteCustomEntries: $("rouletteCustomEntries"),
  rouletteCustomAddBtn: $("rouletteCustomAddBtn"), rouletteForceWinBtn: $("rouletteForceWinBtn"),
  rouletteForceWinNote: $("rouletteForceWinNote"), roulettePreviewFrame: $("roulettePreviewFrame"),
  rouletteOpenOverlayBtn: $("rouletteOpenOverlayBtn"), publicRouletteUrl: $("publicRouletteUrl"),
  copyPublicRouletteBtn: $("copyPublicRouletteBtn"), openPublicRouletteBtn: $("openPublicRouletteBtn"),
  statLiveStatus: $("statLiveStatus"), statChannel: $("statChannel"), statViewers: $("statViewers"),
  statPeakViewers: $("statPeakViewers"), statCurrentCoins: $("statCurrentCoins"),
  statCurrentUsd: $("statCurrentUsd"), statTotalCoins: $("statTotalCoins"),
  statTotalUsd: $("statTotalUsd"), statCurrentGifts: $("statCurrentGifts"),
  statCoinsPerMinute: $("statCoinsPerMinute"), statTotalGifts: $("statTotalGifts"),
  statTrackedLives: $("statTrackedLives"), statBestLiveCoins: $("statBestLiveCoins"),
  statBestPeak: $("statBestPeak"), statLiveDuration: $("statLiveDuration"),
  statAvgCoins: $("statAvgCoins"), statRoomId: $("statRoomId"), statStartedAt: $("statStartedAt"),
  profileTrackingNote: $("profileTrackingNote"),
  dailyCoins: $("dailyCoins"), dailyUsd: $("dailyUsd"), weeklyCoins: $("weeklyCoins"),
  weeklyUsd: $("weeklyUsd"), monthlyCoins: $("monthlyCoins"), monthlyUsd: $("monthlyUsd"),
  bestDaily: $("bestDaily"), bestWeekly: $("bestWeekly"), bestMonthly: $("bestMonthly"),
  coinsChart: $("coinsChart"), chartWrap: $("chartWrap"), chartTooltip: $("chartTooltip"),
  chartRangeTotal: $("chartRangeTotal"), toast: $("toast")
};

let currentState = null;
let selectedManualProfile = null;
let currentChartRange = "7d";
let chartGeometry = [];
let toastTimer = null;
let cooldownTimer = null;
let overlayUrl = "";
let rouletteUrl = "";
let selectedRouletteProfile = null;

function setButtonLabel(button, text) {
  if (!button) return;
  const label = button.querySelector?.(".btn-label");
  if (label) label.textContent = text;
  else button.textContent = text;
}

function setPauseButton(button, paused) {
  if (!button) return;
  setButtonLabel(button, paused ? "Resume" : "Pause");
  const icon = button.querySelector?.(".btn-svg");
  if (icon) {
    icon.innerHTML = paused
      ? '<path d="M8 5v14l11-7z"></path>'
      : '<rect x="7" y="5" width="3" height="14" rx="1"></rect><rect x="14" y="5" width="3" height="14" rx="1"></rect>';
  }
}

function showToast(text) {
  ui.toast.textContent = text;
  ui.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove("show"), 1750);
}

function showView(name) {
  const titles = {
    overview: "Overview",
    control: "Auction Board",
    roulette: "Roulette",
    overlay: "Overlay Sources"
  };
  for (const item of ["overview", "control", "roulette", "overlay"]) {
    const active = item === name;
    ui[`${item}View`].classList.toggle("active-view", active);
    ui[`${item}Tab`].classList.toggle("active", active);
  }
  if (ui.pageTitle) ui.pageTitle.textContent = titles[name] || "GiftGavel";
  document.body.dataset.view = name;
  if (name === "overview") requestAnimationFrame(renderActiveChart);
}

function ack(event, payload = {}) {
  return new Promise(resolve => socket.emit(event, payload, resolve));
}

function settingsPayload() {
  return {
    title: ui.title.value,
    durationSec: Number(ui.duration.value),
    minGiftCoins: ui.noMinimumEnabled?.checked ? 0 : Number(ui.minimum.value),
    snipeSec: Number(ui.snipe.value),
    vouchesEnabled: Boolean(ui.vouchesEnabled.checked),
    vouchesCount: Number(ui.vouchesCount.value)
  };
}

function integer(value) {
  return Math.round(Number(value) || 0).toLocaleString();
}

function compactNumber(value) {
  const n = Number(value) || 0;
  return Intl.NumberFormat(undefined, {
    notation: n >= 10000 ? "compact" : "standard",
    maximumFractionDigits: 1
  }).format(n);
}

function moneyEstimate(value) {
  const n = Math.max(0, Number(value) || 0);
  if (n === 0) return "$0.00000";
  if (n < 0.01) return `$${n.toFixed(5)}`;
  if (n < 1) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}

function moneyRange(low, high) {
  const a = Math.max(0, Number(low) || 0);
  const b = Math.max(0, Number(high) || 0);
  if (Math.abs(a - b) < 0.0000001) return moneyEstimate(a);
  return `${moneyEstimate(a)}–${moneyEstimate(b)}`;
}

function formatDuration(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours > 0
    ? `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    : `${mins}:${String(secs).padStart(2, "0")}`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

function dateLabel(timestamp, range) {
  const date = new Date(Number(timestamp));
  if (range === "1d") {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function tooltipDate(point, range) {
  const start = new Date(point.startAt);
  const end = new Date(point.endAt);
  if (range === "1d") {
    return `${start.toLocaleDateString([], { month: "short", day: "numeric" })} · ${start.toLocaleTimeString([], { hour: "numeric" })}–${end.toLocaleTimeString([], { hour: "numeric" })}`;
  }
  if (range === "all" && point.endAt - point.startAt > 2 * 86400000) {
    return `${start.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })} – ${end.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}`;
  }
  return start.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

function renderActiveChart() {
  const points = currentState?.overview?.chartRanges?.[currentChartRange] || [];
  drawCoinsChart(points, currentChartRange);
}

function drawCoinsChart(points = [], range = "7d") {
  const canvas = ui.coinsChart;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const width = rect.width;
  const height = rect.height;
  ctx.clearRect(0, 0, width, height);
  const pad = { left: 47, right: 18, top: 18, bottom: 35 };
  const chartW = width - pad.left - pad.right;
  const chartH = height - pad.top - pad.bottom;
  const values = points.map(point => Math.max(0, Number(point.coins) || 0));
  const max = Math.max(1, ...values);
  const total = values.reduce((sum, value) => sum + value, 0);
  ui.chartRangeTotal.textContent = `${integer(total)} Coins`;

  for (let i = 0; i < 4; i++) {
    const y = pad.top + chartH * i / 3;
    ctx.strokeStyle = "rgba(255,255,255,.055)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(width - pad.right, y);
    ctx.stroke();
  }

  if (!points.length) {
    chartGeometry = [];
    return;
  }

  const coords = points.map((point, index) => ({
    x: points.length === 1 ? pad.left + chartW / 2 : pad.left + chartW * index / (points.length - 1),
    y: pad.top + chartH - (Math.max(0, Number(point.coins) || 0) / max) * chartH,
    point
  }));

  const gradient = ctx.createLinearGradient(0, pad.top, 0, pad.top + chartH);
  gradient.addColorStop(0, "rgba(152,126,198,.36)");
  gradient.addColorStop(.62, "rgba(107,88,146,.13)");
  gradient.addColorStop(1, "rgba(107,88,146,0)");
  ctx.beginPath();
  ctx.moveTo(coords[0].x, pad.top + chartH);
  coords.forEach(coord => ctx.lineTo(coord.x, coord.y));
  ctx.lineTo(coords[coords.length - 1].x, pad.top + chartH);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.strokeStyle = "rgba(211,197,236,.95)";
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  coords.forEach((coord, index) => index === 0 ? ctx.moveTo(coord.x, coord.y) : ctx.lineTo(coord.x, coord.y));
  ctx.stroke();

  coords.forEach(coord => {
    if (Number(coord.point.coins) <= 0) return;
    ctx.fillStyle = "#ddd0f0";
    ctx.beginPath();
    ctx.arc(coord.x, coord.y, 3.2, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = "rgba(255,255,255,.47)";
  ctx.font = '14px Inter, system-ui, sans-serif';
  ctx.textAlign = "right";
  ctx.fillText(integer(max), pad.left - 7, pad.top + 4);
  ctx.fillText("0", pad.left - 7, pad.top + chartH + 4);
  ctx.textAlign = "center";
  const labels = Math.min(6, points.length);
  for (let i = 0; i < labels; i++) {
    const index = labels === 1 ? 0 : Math.round(i * (points.length - 1) / (labels - 1));
    ctx.fillText(dateLabel(points[index].startAt, range), coords[index].x, height - 10);
  }
  chartGeometry = coords;
}

function showChartTooltip(event) {
  if (!chartGeometry.length) return;
  const rect = ui.coinsChart.getBoundingClientRect();
  const x = event.clientX - rect.left;
  let nearest = chartGeometry[0];
  for (const coord of chartGeometry) {
    if (Math.abs(coord.x - x) < Math.abs(nearest.x - x)) nearest = coord;
  }
  const point = nearest.point;
  ui.chartTooltip.innerHTML = `
    <strong>${integer(point.coins)} coins</strong>
    <span>${tooltipDate(point, currentChartRange)}</span>
    <small>~${moneyRange(Number(point.coins || 0) * 0.00525, Number(point.coins || 0) * 0.00525)}</small>`;
  ui.chartTooltip.classList.remove("hidden");
  const wrapRect = ui.chartWrap.getBoundingClientRect();
  const tooltipWidth = 180;
  const left = Math.max(8, Math.min(wrapRect.width - tooltipWidth - 8, event.clientX - wrapRect.left - tooltipWidth / 2));
  ui.chartTooltip.style.left = `${left}px`;
  ui.chartTooltip.style.top = `${Math.max(8, nearest.y - 70)}px`;
}

function hideChartTooltip() {
  ui.chartTooltip.classList.add("hidden");
}

function renderPeriod(coinsEl, usdEl, bestEl, period = {}) {
  coinsEl.textContent = `${integer(period.coins)} coins`;
  usdEl.textContent = `~${moneyRange(period.estimatedUsd, period.estimatedUsdHigh)}`;
  bestEl.textContent = integer(period.best);
}

function renderOverview(overview = {}) {
  ui.statLiveStatus.textContent = overview.isLive ? "Live" : "Offline";
  ui.statLiveStatus.classList.toggle("live-value", Boolean(overview.isLive));
  ui.statChannel.textContent = overview.username ? `@${overview.username}` : "@—";
  ui.statViewers.textContent = integer(overview.currentViewers);
  ui.statPeakViewers.textContent = `Peak ${integer(overview.peakViewers)}`;
  ui.statCurrentCoins.textContent = integer(overview.currentLiveCoins);
  ui.statTotalCoins.textContent = integer(overview.totalRealCoins);
  ui.statCurrentUsd.textContent = `~${moneyRange(overview.currentEstimatedUsd, overview.currentEstimatedUsdHigh)}`;
  ui.statTotalUsd.textContent = `~${moneyRange(overview.totalEstimatedUsd, overview.totalEstimatedUsdHigh)}`;
  ui.statCurrentGifts.textContent = integer(overview.currentLiveGifts);
  ui.statCoinsPerMinute.textContent = (Number(overview.coinsPerMinute) || 0).toFixed(1);
  ui.statTotalGifts.textContent = integer(overview.totalRealGifts);
  ui.statTrackedLives.textContent = `${integer(overview.trackedLives)} tracked lives`;
  ui.statBestLiveCoins.textContent = integer(overview.bestLiveCoins);
  ui.statBestPeak.textContent = integer(overview.bestPeakViewers);
  ui.statLiveDuration.textContent = formatDuration(overview.currentDurationMs);
  ui.statAvgCoins.textContent = integer(overview.averageCoinsPerLive);
  ui.statRoomId.textContent = overview.roomId || "—";
  ui.statStartedAt.textContent = overview.currentStartedAt || "—";
  ui.profileTrackingNote.textContent = overview.trackedProfileMessage || "Connect a TikTok username";
  renderPeriod(ui.dailyCoins, ui.dailyUsd, ui.bestDaily, overview.periods?.daily);
  renderPeriod(ui.weeklyCoins, ui.weeklyUsd, ui.bestWeekly, overview.periods?.weekly);
  renderPeriod(ui.monthlyCoins, ui.monthlyUsd, ui.bestMonthly, overview.periods?.monthly);
  if (ui.overviewView.classList.contains("active-view")) requestAnimationFrame(renderActiveChart);
}

function updateCooldown(until) {
  clearInterval(cooldownTimer);
  function render() {
    const left = Number(until || 0) - Date.now();
    if (left <= 0) {
      ui.cooldown.classList.add("hidden");
      if (!["connecting", "reconnecting"].includes(currentState?.connection?.status)) ui.connect.disabled = false;
      clearInterval(cooldownTimer);
      return;
    }
    ui.cooldown.textContent = `Wait ${Math.ceil(left / 1000)}s`;
    ui.cooldown.classList.remove("hidden");
    ui.connect.disabled = true;
  }
  render();
  cooldownTimer = setInterval(render, 250);
}


function formatRouletteTimer(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function rouletteProfileKey(value = "") {
  return String(value || "").trim().replace(/^@+/, "").toLowerCase();
}

function updateRouletteCountdown() {
  if (!ui.rouletteCountdown && !ui.rouletteSetupCountdown) return;
  const roulette = currentState?.roulette || {};
  let text;
  if (roulette.spinning) {
    text = "Spin";
  } else if (roulette.paused) {
    text = formatRouletteTimer(Math.max(0, Number(roulette.remainingMs) || 0));
  } else if (roulette.running && roulette.roundEndAt) {
    text = formatRouletteTimer(Math.max(0, Number(roulette.roundEndAt) - Date.now()));
  } else {
    const fallback = roulette.ended ? 0 : (Number(roulette.roundSec) || 15) * 1000;
    text = formatRouletteTimer(fallback);
  }
  if (ui.rouletteCountdown) ui.rouletteCountdown.textContent = text;
  if (ui.rouletteSetupCountdown) ui.rouletteSetupCountdown.textContent = text;
}

function renderRouletteProfile(profile) {
  selectedRouletteProfile = profile;
  ui.rouletteProfileResult?.classList.remove("empty-profile");
  if (ui.rouletteNickname) ui.rouletteNickname.textContent = profile.nickname || profile.uniqueId;
  if (ui.rouletteHandle) ui.rouletteHandle.textContent = `@${profile.uniqueId}`;
  if (ui.rouletteFollowers) {
    const followers = Number(profile.followerCount);
    ui.rouletteFollowers.textContent = Number.isFinite(followers)
      ? `${compactNumber(followers)} followers${profile.verified ? " · Verified" : ""}`
      : "";
  }
  if (ui.rouletteAvatar) {
    ui.rouletteAvatar.replaceChildren();
    if (profile.avatar) {
      const img = document.createElement("img");
      img.src = profile.avatar;
      img.alt = "";
      img.onerror = () => { ui.rouletteAvatar.textContent = "?"; };
      ui.rouletteAvatar.append(img);
    } else {
      ui.rouletteAvatar.textContent = "?";
    }
  }
  renderRouletteForceWin(currentState?.roulette || {});
}

function renderRouletteForceWin(roulette = {}) {
  const forced = roulette.forceWinner || null;
  const selectedKey = rouletteProfileKey(selectedRouletteProfile?.uniqueId);
  const forcedKey = rouletteProfileKey(forced?.uniqueId);
  const selectedIsForced = Boolean(selectedKey && forcedKey && selectedKey === forcedKey);

  if (ui.rouletteForceWinBtn) {
    ui.rouletteForceWinBtn.classList.toggle("active", selectedIsForced);
    setButtonLabel(ui.rouletteForceWinBtn, selectedIsForced ? "Force Win: On" : "Force Win");
  }
  if (ui.rouletteForceWinNote) {
    if (selectedIsForced) {
      ui.rouletteForceWinNote.textContent = "Protected Until Final";
    } else if (forced?.uniqueId) {
      ui.rouletteForceWinNote.textContent = `Protecting @${forced.uniqueId}`;
    } else {
      ui.rouletteForceWinNote.textContent = "";
    }
  }
}

async function addRouletteManualEntries(amount) {
  if (!selectedRouletteProfile) return showToast("Search and select a TikTok profile first.");
  const entries = Math.max(1, Math.round(Number(amount) || 1));
  const result = await ack("rouletteManualAdd", {
    username: selectedRouletteProfile.uniqueId,
    entries
  });
  showToast(result?.ok
    ? `Added ${integer(result.added || entries)} ${Number(result.added || entries) === 1 ? "entry" : "entries"} for @${selectedRouletteProfile.uniqueId}.`
    : result?.error || "Could not add Roulette entries.");
}

function renderRouletteState(roulette = {}, connection = {}) {
  if (ui.rouletteConnectionMessage) ui.rouletteConnectionMessage.textContent = connection.message || "Not connected.";
  if (ui.rouletteUsername && document.activeElement !== ui.rouletteUsername && connection.username) ui.rouletteUsername.value = connection.username;

  if (!roulette.running) {
    if (ui.rouletteCoinsPerEntry && document.activeElement !== ui.rouletteCoinsPerEntry) ui.rouletteCoinsPerEntry.value = roulette.coinsPerEntry ?? 10;
    if (ui.rouletteRoundSec && document.activeElement !== ui.rouletteRoundSec) ui.rouletteRoundSec.value = roulette.roundSec ?? 15;
  }

  if (ui.roulettePeopleStat) ui.roulettePeopleStat.textContent = integer(roulette.participantCount);
  if (ui.rouletteEntriesStat) ui.rouletteEntriesStat.textContent = integer(roulette.entryCount);
  if (ui.rouletteRoundStat) ui.rouletteRoundStat.textContent = roulette.roundNumber ? integer(roulette.roundNumber) : "—";
  updateRouletteCountdown();

  if (!selectedRouletteProfile && roulette.forceWinner?.uniqueId) renderRouletteProfile(roulette.forceWinner);
  else renderRouletteForceWin(roulette);

  if (ui.rouletteRunStatus) {
    if (roulette.winner) ui.rouletteRunStatus.textContent = `${roulette.winner.nickname || roulette.winner.uniqueId} won the Roulette.`;
    else if (roulette.spinning) ui.rouletteRunStatus.textContent = "Selecting one entry to eliminate…";
    else if (roulette.paused) ui.rouletteRunStatus.textContent = "Roulette paused.";
    else if (roulette.running) ui.rouletteRunStatus.textContent = "Join window open — paid gifts create entries live.";
    else if (roulette.entryCount > 0) ui.rouletteRunStatus.textContent = "Entries are ready. Start when you want the countdown to begin.";
    else ui.rouletteRunStatus.textContent = "Ready to start.";
  }

  if (ui.rouletteStartBtn) ui.rouletteStartBtn.disabled = Boolean(roulette.running);
  if (ui.rouletteSpinBtn) ui.rouletteSpinBtn.disabled = !roulette.running || roulette.paused || roulette.spinning || Number(roulette.participantCount || 0) < 2;
  if (ui.roulettePauseBtn) {
    ui.roulettePauseBtn.disabled = !roulette.running || roulette.spinning;
    setPauseButton(ui.roulettePauseBtn, Boolean(roulette.paused));
    ui.roulettePauseBtn.classList.toggle("is-paused", Boolean(roulette.paused));
  }
  if (ui.rouletteEndBtn) ui.rouletteEndBtn.disabled = !roulette.running;
  if (ui.rouletteResetBtn) ui.rouletteResetBtn.disabled = Boolean(roulette.spinning);
  if (ui.rouletteCoinsPerEntry) ui.rouletteCoinsPerEntry.disabled = Boolean(roulette.running);
  if (ui.rouletteRoundSec) ui.rouletteRoundSec.disabled = Boolean(roulette.running);
}

function renderManualProfile(profile) {
  selectedManualProfile = profile;
  ui.manualProfileResult.classList.remove("empty-profile");
  ui.manualNickname.textContent = profile.nickname || profile.uniqueId;
  ui.manualHandle.textContent = `@${profile.uniqueId}`;
  ui.manualFollowers.textContent = `${compactNumber(profile.followerCount || 0)} followers${profile.verified ? " · Verified" : ""}`;
  ui.manualAvatar.replaceChildren();
  if (profile.avatar) {
    const img = document.createElement("img");
    img.src = profile.avatar;
    img.alt = "";
    img.onerror = () => { ui.manualAvatar.textContent = "?"; };
    ui.manualAvatar.append(img);
  } else {
    ui.manualAvatar.textContent = "?";
  }
}

async function addManualCoins(amount) {
  if (!selectedManualProfile) return showToast("Search and select a TikTok profile first.");
  const result = await ack("manualAddBid", {
    username: selectedManualProfile.uniqueId,
    coins: Number(amount)
  });
  showToast(result?.ok
    ? `Added ${integer(amount)} coins to @${selectedManualProfile.uniqueId}.`
    : result?.error || "Could not add coins.");
}

ui.overviewTab.addEventListener("click", () => showView("overview"));
ui.controlTab.addEventListener("click", () => showView("control"));
ui.rouletteTab.addEventListener("click", () => showView("roulette"));
ui.overlayTab.addEventListener("click", () => showView("overlay"));

document.querySelectorAll(".range-btn").forEach(button => {
  button.addEventListener("click", () => {
    currentChartRange = button.dataset.range;
    document.querySelectorAll(".range-btn").forEach(item => item.classList.toggle("active", item === button));
    hideChartTooltip();
    renderActiveChart();
  });
});

ui.chartWrap.addEventListener("mousemove", showChartTooltip);
ui.chartWrap.addEventListener("mouseleave", hideChartTooltip);

ui.connect.addEventListener("click", async () => {
  const username = ui.username.value.trim().replace(/^@+/, "");
  if (!username) return showToast("Enter your TikTok username.");
  ui.connect.disabled = true;
  const result = await ack("connectTikTok", { username });
  showToast(result?.ok ? "Connected." : result?.error || "Connection failed.");
});

ui.disconnect.addEventListener("click", async () => {
  const result = await ack("disconnectTikTok");
  showToast(result?.ok ? "Disconnected." : result?.error || "Could not disconnect.");
});

ui.start.addEventListener("click", async () => {
  const result = await ack("startAuction", settingsPayload());
  showToast(result?.ok ? "Auction started." : result?.error || "Could not start.");
});

ui.pause?.addEventListener("click", async () => {
  const result = await ack("pauseAuction");
  if (!result?.ok) return showToast(result?.error || "Could not pause Auction.");
  showToast(result.paused ? "Auction paused." : "Auction resumed.");
});

ui.end.addEventListener("click", async () => {
  const result = await ack("endAuction");
  showToast(result?.ok ? "Auction ended." : result?.error || "Could not end.");
});

ui.reset.addEventListener("click", async () => {
  const result = await ack("resetAuction");
  showToast(result?.ok ? "Board reset." : result?.error || "Could not reset.");
});

for (const id of ["title", "durationSec", "minGiftCoins", "snipeSec", "vouchesEnabled", "vouchesCount"]) {
  $(id).addEventListener("change", async () => {
    if (currentState?.auction?.running) return;
    await ack("saveSettings", settingsPayload());
  });
}

ui.lookupProfileBtn.addEventListener("click", async () => {
  const username = ui.manualProfileUsername.value.trim().replace(/^@+/, "");
  if (!username) return showToast("Enter a TikTok username.");
  ui.lookupProfileBtn.disabled = true;
  ui.lookupProfileBtn.textContent = "Searching…";
  const result = await ack("lookupTikTokProfile", { username });
  ui.lookupProfileBtn.disabled = false;
  ui.lookupProfileBtn.textContent = "Search";
  if (!result?.ok) return showToast(result?.error || "Could not find that TikTok profile.");
  renderManualProfile(result.profile);
  showToast(`Selected @${result.profile.uniqueId}.`);
});

ui.manualProfileUsername.addEventListener("keydown", event => {
  if (event.key === "Enter") {
    event.preventDefault();
    ui.lookupProfileBtn.click();
  }
});

ui.noMinimumEnabled?.addEventListener("change", async () => {
  if (ui.noMinimumEnabled.checked) {
    ui.minimum.value = 0;
    ui.minimum.disabled = true;
  } else {
    if (Number(ui.minimum.value) <= 0) ui.minimum.value = 1;
    ui.minimum.disabled = Boolean(currentState?.auction?.running);
  }
  if (!currentState?.auction?.running) await ack("saveSettings", settingsPayload());
});

ui.minimum?.addEventListener("input", () => {
  if (Number(ui.minimum.value) > 0 && ui.noMinimumEnabled) ui.noMinimumEnabled.checked = false;
});

ui.autoTieEnabled.addEventListener("change", async () => {
  if (ui.autoTieEnabled.checked && !selectedManualProfile) {
    ui.autoTieEnabled.checked = false;
    return showToast("Search and select a TikTok profile first.");
  }

  const result = await ack("setAutoTie", {
    enabled: ui.autoTieEnabled.checked,
    username: selectedManualProfile?.uniqueId || ""
  });

  if (!result?.ok) {
    ui.autoTieEnabled.checked = false;
    return showToast(result?.error || "Could not change Auto Tie.");
  }

  showToast(
    result.enabled
      ? `Auto Tie armed for @${selectedManualProfile.uniqueId}.`
      : "Auto Tie off."
  );
});

document.querySelectorAll(".quick-add").forEach(button => {
  button.addEventListener("click", () => addManualCoins(button.dataset.coins));
});

ui.manualCustomAddBtn.addEventListener("click", () => addManualCoins(ui.manualCustomCoins.value));


ui.rouletteConnectBtn?.addEventListener("click", async () => {
  const username = ui.rouletteUsername.value.trim().replace(/^@+/, "");
  if (!username) return showToast("Enter your TikTok username.");
  ui.rouletteConnectBtn.disabled = true;
  const result = await ack("connectTikTok", { username });
  ui.rouletteConnectBtn.disabled = false;
  showToast(result?.ok ? "Connected." : result?.error || "Connection failed.");
});

ui.rouletteDisconnectBtn?.addEventListener("click", async () => {
  const result = await ack("disconnectTikTok");
  showToast(result?.ok ? "Disconnected." : result?.error || "Could not disconnect.");
});

async function saveRouletteSettings() {
  const result = await ack("saveRouletteSettings", {
    coinsPerEntry: Number(ui.rouletteCoinsPerEntry?.value || 10),
    roundSec: Number(ui.rouletteRoundSec?.value || 15)
  });
  if (!result?.ok) showToast(result?.error || "Could not save Roulette settings.");
}

ui.rouletteCoinsPerEntry?.addEventListener("change", saveRouletteSettings);
ui.rouletteRoundSec?.addEventListener("change", saveRouletteSettings);

ui.rouletteStartBtn?.addEventListener("click", async () => {
  await saveRouletteSettings();
  const result = await ack("startRoulette");
  showToast(result?.ok ? "Roulette started." : result?.error || "Could not start Roulette.");
});

ui.rouletteSpinBtn?.addEventListener("click", async () => {
  const result = await ack("spinRoulette");
  showToast(result?.ok ? "Spinning…" : result?.error || "Could not spin Roulette.");
});

ui.roulettePauseBtn?.addEventListener("click", async () => {
  const result = await ack("pauseRoulette");
  if (!result?.ok) return showToast(result?.error || "Could not pause Roulette.");
  showToast(result.paused ? "Roulette paused." : "Roulette resumed.");
});

ui.rouletteEndBtn?.addEventListener("click", async () => {
  const result = await ack("endRoulette");
  showToast(result?.ok ? "Roulette ended." : result?.error || "Could not end Roulette.");
});

ui.rouletteResetBtn?.addEventListener("click", async () => {
  const result = await ack("resetRoulette");
  showToast(result?.ok ? "Roulette reset." : result?.error || "Could not reset Roulette.");
});

ui.rouletteLookupProfileBtn?.addEventListener("click", async () => {
  const username = ui.rouletteProfileUsername.value.trim().replace(/^@+/, "");
  if (!username) return showToast("Enter a TikTok username.");
  ui.rouletteLookupProfileBtn.disabled = true;
  ui.rouletteLookupProfileBtn.textContent = "Searching…";
  const result = await ack("lookupTikTokProfile", { username });
  ui.rouletteLookupProfileBtn.disabled = false;
  ui.rouletteLookupProfileBtn.textContent = "Search";
  if (!result?.ok) return showToast(result?.error || "Could not find that TikTok profile.");
  renderRouletteProfile(result.profile);
  showToast(`Selected @${result.profile.uniqueId}.`);
});

ui.rouletteProfileUsername?.addEventListener("keydown", event => {
  if (event.key === "Enter") {
    event.preventDefault();
    ui.rouletteLookupProfileBtn?.click();
  }
});

document.querySelectorAll(".roulette-quick-add").forEach(button => {
  button.addEventListener("click", () => addRouletteManualEntries(button.dataset.entries));
});

ui.rouletteCustomAddBtn?.addEventListener("click", () => addRouletteManualEntries(ui.rouletteCustomEntries?.value));

ui.rouletteForceWinBtn?.addEventListener("click", async () => {
  if (!selectedRouletteProfile) return showToast("Search and select a TikTok profile first.");
  const currentForced = currentState?.roulette?.forceWinner;
  const selectedIsForced = rouletteProfileKey(currentForced?.uniqueId) === rouletteProfileKey(selectedRouletteProfile.uniqueId);
  const result = await ack("setRouletteForceWinner", {
    enabled: !selectedIsForced,
    username: selectedRouletteProfile.uniqueId
  });
  if (!result?.ok) return showToast(result?.error || "Could not change Force Win.");
  showToast(result.enabled
    ? `Force Win armed for @${selectedRouletteProfile.uniqueId}.`
    : "Force Win off.");
});

ui.copyPublicRouletteBtn?.addEventListener("click", async () => {
  if (!rouletteUrl) return;
  showToast((await copyText(rouletteUrl)) ? "Roulette link copied." : "Copy failed.");
});

ui.openPublicRouletteBtn?.addEventListener("click", () => {
  if (rouletteUrl) window.open(rouletteUrl, "_blank");
});

ui.rouletteOpenOverlayBtn?.addEventListener("click", () => {
  if (rouletteUrl) window.open(rouletteUrl, "_blank");
});

ui.copyPublicOverlay.addEventListener("click", async () => {
  if (!overlayUrl) return;
  showToast((await copyText(overlayUrl)) ? "Overlay link copied." : "Copy failed.");
});

ui.openPublicOverlay.addEventListener("click", () => {
  if (overlayUrl) window.open(overlayUrl, "_blank");
});

ui.controlOpenOverlayBtn?.addEventListener("click", () => {
  if (overlayUrl) window.open(overlayUrl, "_blank");
});

window.addEventListener("resize", () => {
  if (currentState?.overview && ui.overviewView.classList.contains("active-view")) renderActiveChart();
});

socket.on("state", state => {
  currentState = state;
  const accountLabel = ui.accountPill?.querySelector?.(".account-pill-label");
  if (accountLabel) accountLabel.textContent = `@${state.account?.username || "account"}`;
  if (document.activeElement !== ui.username && state.connection.username) ui.username.value = state.connection.username;
  if (!state.auction.running) {
    if (document.activeElement !== ui.title) ui.title.value = state.auction.title;
    if (document.activeElement !== ui.duration) ui.duration.value = state.auction.durationSec;
    if (document.activeElement !== ui.minimum) ui.minimum.value = state.auction.minGiftCoins;
    if (document.activeElement !== ui.snipe) ui.snipe.value = state.auction.snipeSec;
    if (document.activeElement !== ui.vouchesCount) {
      ui.vouchesCount.value = state.auction.vouchesCount ?? 0;
    }
    ui.vouchesEnabled.checked = Boolean(state.auction.vouchesEnabled);
    if (ui.noMinimumEnabled) ui.noMinimumEnabled.checked = Number(state.auction.minGiftCoins || 0) <= 0;
  }
  ui.autoTieEnabled.checked = Boolean(state.autoTie?.enabled);
  document.body.classList.toggle("auto-tie-armed", Boolean(state.autoTie?.enabled));
  renderRouletteState(state.roulette || {}, state.connection || {});

  ui.message.textContent = state.connection.message;
  ui.pill.textContent = state.connection.status.replace(/^./, c => c.toUpperCase());
  ui.pill.className = `status-pill ${state.connection.status}`;
  ui.start.disabled = state.auction.running;
  if (ui.pause) {
    ui.pause.disabled = !state.auction.running;
    setPauseButton(ui.pause, Boolean(state.auction.paused));
    ui.pause.classList.toggle("is-paused", Boolean(state.auction.paused));
  }
  ui.end.disabled = !state.auction.running;
  for (const el of [
    ui.title,
    ui.duration,
    ui.minimum,
    ui.snipe,
    ui.vouchesEnabled,
    ui.vouchesCount
  ]) el.disabled = state.auction.running;
  if (ui.minimum) ui.minimum.disabled = state.auction.running || Boolean(ui.noMinimumEnabled?.checked);
  if (ui.noMinimumEnabled) ui.noMinimumEnabled.disabled = state.auction.running;

  const key = state.account?.overlayKey;
  if (key) {
    overlayUrl = `${location.origin}/overlay-source/${encodeURIComponent(key)}`;
    ui.publicOverlayUrl.textContent = overlayUrl;

    const preview = `${overlayUrl}?preview=1&build=38`;
    if (ui.controlPreviewFrame && ui.controlPreviewFrame.getAttribute("src") !== preview) {
      ui.controlPreviewFrame.setAttribute("src", preview);
    }

    rouletteUrl = `${location.origin}/roulette-source/${encodeURIComponent(key)}`;
    if (ui.publicRouletteUrl) ui.publicRouletteUrl.textContent = rouletteUrl;
    const roulettePreview = `${rouletteUrl}?preview=1&build=38`;
    if (ui.roulettePreviewFrame && ui.roulettePreviewFrame.getAttribute("src") !== roulettePreview) {
      ui.roulettePreviewFrame.setAttribute("src", roulettePreview);
    }
  }

  renderOverview(state.overview || {});
  updateCooldown(state.connection.cooldownUntil || 0);
});

socket.on("fatal", data => {
  const message = data?.message || "Account connection failed.";
  showToast(message);
  if (/license inactive|license could not be verified/i.test(message)) {
    setTimeout(() => location.replace("/license"), 900);
  }
});

showView("overview");


setInterval(updateRouletteCountdown, 100);
