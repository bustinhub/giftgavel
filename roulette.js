const overlayMatch = location.pathname.match(/\/(?:roulette-source|roulette)\/([^/?#]+)/);
const overlayKey = overlayMatch ? decodeURIComponent(overlayMatch[1]) : "";
const socket = io({ auth: { overlayKey } });

const ui = {
  connection: document.getElementById("rouletteConnection"),
  rule: document.getElementById("rouletteEntryRule"),
  timer: document.getElementById("rouletteTimer"),
  status: document.getElementById("rouletteStatus"),
  grid: document.getElementById("rouletteGrid"),
  people: document.getElementById("roulettePeople"),
  entries: document.getElementById("rouletteEntries"),
  round: document.getElementById("rouletteRound"),
  popup: document.getElementById("rouletteEliminationPopup"),
  popupAvatar: document.getElementById("roulettePopupAvatar"),
  popupName: document.getElementById("roulettePopupName"),
  popupHandle: document.getElementById("roulettePopupHandle")
};

let currentRoulette = null;
let lastSpinSeq = 0;
let lastGridSignature = "";
let animationTimer = null;
let popupTimer = null;
let popupHideTimer = null;
let activeCard = null;

function avatarElement(user, className = "roulette-entry-avatar") {
  if (!user?.avatar) {
    const div = document.createElement("div");
    div.className = `${className} roulette-avatar-placeholder`;
    div.textContent = "?";
    return div;
  }
  const img = document.createElement("img");
  img.className = className;
  img.src = user.avatar;
  img.alt = "";
  img.referrerPolicy = "no-referrer";
  img.onerror = () => {
    const fallback = document.createElement("div");
    fallback.className = `${className} roulette-avatar-placeholder`;
    fallback.textContent = "?";
    img.replaceWith(fallback);
  };
  return img;
}

function densityClass(count) {
  if (count <= 8) return "roulette-density-open";
  if (count <= 20) return "roulette-density-medium";
  if (count <= 42) return "roulette-density-dense";
  return "roulette-density-ultra";
}

function formatTimer(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function ticketSignature(entries, priorityId = "") {
  return `${priorityId}|${entries.map(entry => `${entry.id}:${entry.avatar || ""}:${entry.nickname || ""}`).join("|")}`;
}

function visibleTickets(entries, priorityId = "") {
  const maxVisible = 49;
  if (entries.length <= maxVisible) return entries;
  const visible = entries.slice(0, maxVisible);
  if (priorityId && !visible.some(entry => entry.id === priorityId)) {
    const priority = entries.find(entry => entry.id === priorityId);
    if (priority) visible[visible.length - 1] = priority;
  }
  return visible;
}

function renderGrid(roulette) {
  const entries = Array.isArray(roulette.entries) ? roulette.entries : [];
  const priorityId = roulette.spinning ? roulette.lastSpin?.target?.id || "" : "";
  const signature = ticketSignature(entries, priorityId);
  if (signature === lastGridSignature) return;
  lastGridSignature = signature;

  ui.grid.className = `roulette-entry-grid ${densityClass(entries.length)}`;
  ui.grid.replaceChildren();

  const shown = visibleTickets(entries, priorityId);
  for (const entry of shown) {
    const card = document.createElement("div");
    card.className = "roulette-entry-card";
    card.dataset.ticketId = entry.id || "";
    card.title = `@${entry.uniqueId}`;
    card.append(avatarElement(entry));

    const name = document.createElement("span");
    name.className = "roulette-entry-name";
    name.textContent = entry.nickname || entry.uniqueId;
    card.append(name);
    const ticket = document.createElement("small"); ticket.className = "gg-ticket-number"; ticket.textContent = `#${entry.ticketNumber || 1}`; card.append(ticket);
    ui.grid.append(card);
  }

  if (entries.length > shown.length) {
    const more = document.createElement("div");
    more.className = "roulette-more-card";
    more.textContent = `+${entries.length - shown.length}`;
    ui.grid.append(more);
  }

  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "roulette-empty-state";
    empty.innerHTML = `<div class="roulette-empty-mark"><span></span><span></span><span></span></div><strong>WAITING FOR ENTRIES</strong><span>Send the entry gift to join</span>`;
    ui.grid.append(empty);
  }
}

function renderStatus(roulette) {
  ui.status.classList.toggle("has-winner", Boolean(roulette.winner));
  ui.status.classList.toggle("is-spinning", Boolean(roulette.spinning));
  if (roulette.winner) {
    ui.status.textContent = `${roulette.winner.nickname || roulette.winner.uniqueId} WINS`;
  } else if (roulette.spinning) {
    ui.status.textContent = "ENTRIES LOCKED · SELECTING…";
  } else if (roulette.paused) {
    ui.status.textContent = "PAUSED";
  } else if (roulette.running) {
    ui.status.textContent = "ENTRIES OPEN";
  } else if (roulette.entryCount > 0) {
    ui.status.textContent = "ENTRIES READY";
  } else {
    ui.status.textContent = "WAITING TO START";
  }
}

function clearFocus() {
  if (activeCard) activeCard.classList.remove("is-roulette-focus", "is-roulette-target", "is-roulette-settle", "is-roulette-eliminating");
  activeCard = null;
  document.querySelectorAll(".roulette-entry-card.is-roulette-focus,.roulette-entry-card.is-roulette-target")
    .forEach(card => card.classList.remove("is-roulette-focus", "is-roulette-target", "is-roulette-settle", "is-roulette-eliminating"));
}

function focusCard(card, target = false) {
  if (!card) return;
  if (activeCard && activeCard !== card) activeCard.classList.remove("is-roulette-focus", "is-roulette-target", "is-roulette-settle", "is-roulette-eliminating");
  activeCard = card;
  card.classList.add("is-roulette-focus");
  card.classList.toggle("is-roulette-target", target);
}

function showElimination(target) {
  if (!target) return;
  clearTimeout(popupTimer);
  clearTimeout(popupHideTimer);
  ui.popupAvatar.replaceChildren(avatarElement(target, "roulette-popup-avatar-img"));
  ui.popupName.textContent = target.nickname || target.uniqueId || "PLAYER";
  ui.popupHandle.textContent = `@${target.uniqueId || "player"}`;
  ui.popup.classList.remove("hidden");
  requestAnimationFrame(() => ui.popup.classList.add("show"));
  popupTimer = setTimeout(() => {
    ui.popup.classList.remove("show");
    popupHideTimer = setTimeout(() => ui.popup.classList.add("hidden"), 300);
  }, 1650);
}

function animateElimination(lastSpin) {
  if (!lastSpin?.seq || lastSpin.seq === lastSpinSeq) return;
  lastSpinSeq = lastSpin.seq;
  clearTimeout(animationTimer);
  clearFocus();

  const target = lastSpin.target;
  const cards = () => Array.from(ui.grid.querySelectorAll(".roulette-entry-card"));
  let step = 0;
  const totalSteps = 31;
  let previous = null;

  const runStep = () => {
    const available = cards();
    if (!available.length) return showElimination(target);

    if (step >= totalSteps) {
      const targetCard = target?.id
        ? ui.grid.querySelector(`.roulette-entry-card[data-ticket-id="${CSS.escape(target.id)}"]`)
        : null;
      if (!targetCard) return showElimination(target);
      const landedCard = targetCard;
      focusCard(landedCard, true);
      landedCard.classList.add("is-roulette-settle");

      // Give the selected ticket a clear landing/settle beat before the popup.
      animationTimer = setTimeout(() => {
        landedCard.classList.remove("is-roulette-settle");
        landedCard.classList.add("is-roulette-eliminating");
        animationTimer = setTimeout(() => showElimination(target), 360);
      }, 650);
      return;
    }

    let candidate = available[Math.floor(Math.random() * available.length)];
    if (available.length > 1 && candidate === previous) {
      candidate = available[(available.indexOf(candidate) + 1 + Math.floor(Math.random() * (available.length - 1))) % available.length];
    }
    previous = candidate;
    focusCard(candidate, false);
    step += 1;

    const progress = step / totalSteps;
    const delay = progress < .62 ? 48 : Math.round(58 + Math.pow((progress - .62) / .38, 1.8) * 155);
    animationTimer = setTimeout(runStep, delay);
  };

  runStep();
}

function updateTimer() {
  if (!currentRoulette) return;
  if (currentRoulette.spinning) {
    ui.timer.textContent = "SPIN";
    return;
  }
  if (currentRoulette.paused) {
    ui.timer.textContent = formatTimer(Math.max(0, Number(currentRoulette.remainingMs) || 0));
    return;
  }
  if (currentRoulette.running && currentRoulette.roundEndAt) {
    ui.timer.textContent = formatTimer(Math.max(0, Number(currentRoulette.roundEndAt) - Date.now()));
    return;
  }
  const fallback = currentRoulette.ended ? 0 : (Number(currentRoulette.roundSec) || 15) * 1000;
  ui.timer.textContent = formatTimer(fallback);
}

function render(roulette) {
  currentRoulette = roulette;
  ui.rule.textContent = `${Number(roulette.coinsPerEntry || 10).toLocaleString()} COINS`;
  ui.people.textContent = Number(roulette.participantCount || 0).toLocaleString();
  ui.entries.textContent = Number(roulette.entryCount || 0).toLocaleString();
  ui.round.textContent = roulette.roundNumber ? Number(roulette.roundNumber).toLocaleString() : "—";
  renderStatus(roulette);
  renderGrid(roulette);
  updateTimer();
  if (roulette.spinning) animateElimination(roulette.lastSpin);
  else if (roulette.lastSpin?.seq > lastSpinSeq) lastSpinSeq = roulette.lastSpin.seq;

  if (!roulette.spinning && lastSpinSeq && !ui.popup.classList.contains("show")) clearFocus();
}

socket.on("state", state => { const live = state.connection?.status === "connected"; ui.connection.textContent = live ? "LIVE" : "OFFLINE"; ui.connection.classList.toggle("gg-live", live); render(state.roulette || {}); });
socket.on("disconnect", () => { ui.connection.textContent = "OFFLINE"; ui.connection.classList.remove("gg-live"); });

socket.on("fatal", data => {
  currentRoulette = null;
  ui.status.textContent = data?.message || "ROULETTE UNAVAILABLE";
  ui.timer.textContent = "—";
});

setInterval(updateTimer, 100);
