const overlayMatch = location.pathname.match(/\/(?:overlay-source|overlay)\/([^/?#]+)/);
const overlayKey = overlayMatch ? decodeURIComponent(overlayMatch[1]) : "";
const socket = io({ auth: { overlayKey } });

const els = {
  board: document.getElementById("auctionBoard"),
  title: document.getElementById("auctionTitle"),
  connection: document.getElementById("auctionConnection"),
  lastGift: document.getElementById("auctionLastGift"),
  vouches: document.getElementById("vouchesTag"),
  min: document.getElementById("minimumTag"),
  snipe: document.getElementById("snipeTag"),
  timer: document.getElementById("timer"),
  phaseBanner: document.getElementById("phaseBanner"),
  phaseSubtext: document.getElementById("phaseSubtext"),
  participants: document.getElementById("participants"),
  participantCount: document.getElementById("participantCount"),
  winner: document.getElementById("winnerBanner")
};

function fmtTime(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function coinIconNode() {
  const wrap = document.createElement("span");
  wrap.className = "tt-coin premium-coin";
  wrap.innerHTML = `
    <svg viewBox="0 0 30 30" aria-hidden="true">
      <defs>
        <linearGradient id="ggCoinGold" x1="3" y1="3" x2="27" y2="27">
          <stop offset="0%" stop-color="#ffe79a"/>
          <stop offset="48%" stop-color="#f8c652"/>
          <stop offset="100%" stop-color="#d99b27"/>
        </linearGradient>
      </defs>
      <circle cx="15" cy="15" r="13" fill="url(#ggCoinGold)" stroke="#fff0bd" stroke-width="1"/>
      <path d="M17.7 8.1v8.15a4.15 4.15 0 1 1-2.7-3.9V7.6h3.05c.7 1.65 1.95 2.55 3.8 2.85v2.55c-1.45-.12-2.85-.58-4.15-1.45z"
            fill="#26f4ee" transform="translate(-.65 .55)"/>
      <path d="M17.7 8.1v8.15a4.15 4.15 0 1 1-2.7-3.9V7.6h3.05c.7 1.65 1.95 2.55 3.8 2.85v2.55c-1.45-.12-2.85-.58-4.15-1.45z"
            fill="#fe2c55" transform="translate(.65 -.45)"/>
      <path d="M17.7 8.1v8.15a4.15 4.15 0 1 1-2.7-3.9V7.6h3.05c.7 1.65 1.95 2.55 3.8 2.85v2.55c-1.45-.12-2.85-.58-4.15-1.45z"
            fill="#17161a"/>
    </svg>`;
  return wrap;
}

function placeholderAvatar() {
  const div = document.createElement("div");
  div.className = "leader-avatar placeholder-avatar";
  div.textContent = "?";
  return div;
}

function avatarNode(url) {
  if (!url) return placeholderAvatar();
  const img = document.createElement("img");
  img.className = "leader-avatar";
  img.alt = "";
  img.src = url;
  img.onerror = () => img.replaceWith(placeholderAvatar());
  return img;
}

function participantRow(rank, p = null) {
  const row = document.createElement("div");
  row.className = `leader-row rank-${rank} ${p ? "filled" : "empty-slot"}`;

  const marker = document.createElement("div");
  marker.className = "leader-medal-only";
  marker.textContent = rank === 1 ? "🥇" : rank === 2 ? "🥈" : "🥉";

  const avatar = p ? avatarNode(p.avatar) : placeholderAvatar();

  const meta = document.createElement("div");
  meta.className = "leader-meta";

  const name = document.createElement("div");
  name.className = "leader-name";
  const displayName = p
    ? (p.nickname || p.uniqueId || "TikTok user")
    : "Waiting…";
  name.textContent = displayName;
  if (displayName.length > 14) name.classList.add("long-name");
  if (displayName.length > 20) name.classList.add("very-long-name");
  meta.append(name);
  if (p) { const detail = document.createElement("small"); detail.className = "gg-leader-detail"; detail.textContent = `${Number(p.gifts || 0).toLocaleString()} gifts`; meta.append(detail); }

  const total = document.createElement("div");
  total.className = "leader-total";
  total.append(coinIconNode());

  const amount = document.createElement("span");
  amount.textContent = Number(p?.coins || 0).toLocaleString();
  total.append(amount);

  row.append(marker, avatar, meta, total);
  return row;
}

let lastParticipantsSignature = "";
function renderParticipants(list = []) {
  const signature = JSON.stringify(list.slice(0,3));
  if (signature === lastParticipantsSignature) return;
  lastParticipantsSignature = signature;
  els.participants.replaceChildren();
  const topThree = list.slice(0, 3);
  for (let rank = 1; rank <= 3; rank++) {
    els.participants.append(
      participantRow(rank, topThree[rank - 1] || null)
    );
  }
}

function winnerMessage(state, top) {
  if (state.auction.ended && state.auction.winner) {
    const winner = state.auction.winner;
    return `"${winner.nickname || winner.uniqueId}" wins with ${Number(
      winner.coins || 0
    ).toLocaleString()} coins`;
  }
  if (state.auction.phase === "tie_overtime") {
    return "TIE // OVERTIME";
  }
  if (top) {
    return `${top.nickname || top.uniqueId} is leading`;
  }
  return state.auction.running ? "Waiting for the first gift…" : "Auction board ready";
}

socket.on("state", state => {
  const a = state.auction;
  const top = state.participants[0] || null;
  els.title.textContent = a.title || "LIVE AUCTION";
  const connected = state.connection?.status === "connected";
  els.connection.textContent = connected ? "LIVE" : "OFFLINE";
  els.connection.classList.toggle("gg-live", connected);
  const g = state.lastGift;
  els.lastGift.textContent = g ? `${g.nickname || g.uniqueId || "Gift"} · ${g.giftName || "Coins"} · ${Number(g.coins || 0).toLocaleString()} coins${g.ignored ? " (below minimum)" : ""}` : "Waiting for gifts";

  els.vouches.querySelector("strong").textContent = `${Number(a.vouchesCount || 0).toLocaleString()} VOUCHES`;
  els.vouches.classList.toggle("hidden", !a.vouchesEnabled);

  els.min.querySelector("strong").textContent = a.minGiftCoins > 0 ? `MINIMUM ${Number(a.minGiftCoins).toLocaleString()} COINS` : "NO MINIMUM";

  els.snipe.textContent = `${a.snipeSec}S`;
  els.timer.textContent = fmtTime(a.remainingMs || 0);
  els.participantCount.textContent =
    Number(state.participantCount || 0).toLocaleString();

  const inSnipe = a.phase === "snipe" && a.running;
  const inTieOvertime = a.phase === "tie_overtime" && a.running;
  const isPaused = Boolean(a.paused && a.running);

  els.phaseBanner.textContent = inTieOvertime ? "TIE OVERTIME" : "SNIPE DELAY";
  els.phaseBanner.classList.toggle("hidden", !inSnipe && !inTieOvertime);
  els.phaseBanner.classList.toggle("tie-overtime-banner", inTieOvertime);

  els.timer.classList.toggle("snipe-timer", inSnipe);
  els.timer.classList.toggle("tie-overtime-timer", inTieOvertime);

  els.phaseSubtext.textContent = isPaused ? "PAUSED" : "";
  els.winner.textContent = winnerMessage(state, top);
  renderParticipants(state.participants || []);
});

socket.on("disconnect", () => { els.connection.textContent = "OFFLINE"; els.connection.classList.remove("gg-live"); });
socket.on("fatal", data => {
  els.winner.textContent = data?.message || "Overlay unavailable";
});
