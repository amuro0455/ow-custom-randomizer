const { MATCHES, MAPS, ROLE_META, HERO_PORTRAITS, HERO_ROLES } = window.OW_DATA;

// ==========================================
// 1. Stats Aggregation & OP Score Engine
// ==========================================
const TIER_META = {
  CHALLENGER: { label: "챌린저", defaultScore: 94 },
  GM: { label: "그마", defaultScore: 88 },
  MASTER: { label: "마스터", defaultScore: 79 },
  DIAMOND: { label: "다이아", defaultScore: 70 },
  PLATINUM: { label: "플래티넘", defaultScore: 63 },
  GOLD: { label: "골드", defaultScore: 56 },
  SILVER: { label: "실버", defaultScore: 46 },
  BRONZE: { label: "브론즈", defaultScore: 38 }
};

function getTier(score) {
  if (score >= 92) return "CHALLENGER";
  if (score >= 85) return "GM";
  if (score >= 75) return "MASTER";
  if (score >= 65) return "DIAMOND";
  if (score >= 60) return "PLATINUM";
  if (score >= 50) return "GOLD";
  if (score >= 40) return "SILVER";
  return "BRONZE";
}

function tierLabel(tier) {
  return (TIER_META[tier] && TIER_META[tier].label) || tier;
}

function computePlayers() {
  const map = new Map();

  for (const match of MATCHES) {
    const minutes = match.durationSec / 60;
    const processTeam = (teamPlayers, side) => {
      const won = match.winner === side;
      for (const p of teamPlayers) {
        if (!map.has(p.name)) {
          map.set(p.name, {
            name: p.name,
            games: 0,
            wins: 0,
            losses: 0,
            elim: 0,
            assist: 0,
            death: 0,
            dmg: 0,
            heal: 0,
            mit: 0,
            totalMinutes: 0,
            roles: { tank: 0, dps: 0, support: 0 },
            heroes: new Map(),
            history: []
          });
        }
        const st = map.get(p.name);
        st.games += 1;
        if (won) st.wins += 1;
        else st.losses += 1;
        st.elim += p.elim;
        st.assist += p.assist;
        st.death += p.death;
        st.dmg += p.dmg;
        st.heal += p.heal;
        st.mit += p.mit;
        st.totalMinutes += minutes;
        st.roles[p.role] += 1;
        st.heroes.set(p.hero, (st.heroes.get(p.hero) || 0) + 1);
        st.history.push({
          matchId: match.id,
          map: match.map,
          mode: match.mode,
          format: match.format,
          duration: match.duration,
          won,
          ...p
        });
      }
    };
    processTeam(match.blue, "blue");
    processTeam(match.red, "red");
  }

  const players = [...map.values()].map((p) => {
    const winRate = (p.wins / p.games) * 100;
    const kda = (p.elim + p.assist) / Math.max(1, p.death);
    const avgElim = p.elim / p.games;
    const dmgPerMin = p.dmg / p.totalMinutes;
    const healPerMin = p.heal / p.totalMinutes;
    const mitPerMin = p.mit / p.totalMinutes;

    const mainRole = Object.entries(p.roles).sort((a, b) => b[1] - a[1])[0][0];
    const topHeroes = [...p.heroes.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([h]) => h);

    return {
      ...p,
      winRate,
      kda,
      avgElim,
      dmgPerMin,
      healPerMin,
      mitPerMin,
      mainRole,
      topHeroes,
      isGuest: false
    };
  });

  const avgKda = players.reduce((s, p) => s + p.kda, 0) / players.length;
  const avgDmg = players.reduce((s, p) => s + p.dmgPerMin, 0) / players.length;
  const avgHeal = players.reduce((s, p) => s + p.healPerMin, 0) / players.length;
  const avgMit = players.reduce((s, p) => s + p.mitPerMin, 0) / players.length;

  for (const p of players) {
    const kdaScore = (p.kda / avgKda) * 24;
    const winScore = (p.winRate / 100) * 28;
    const impactScore =
      (p.dmgPerMin / Math.max(1, avgDmg)) * 12 +
      (p.healPerMin / Math.max(1, avgHeal)) * 10 +
      (p.mitPerMin / Math.max(1, avgMit)) * 8;

    const raw = 22 + kdaScore * 0.72 + winScore * 0.85 + impactScore * 0.7;
    p.opScore = Math.round(Math.min(99, Math.max(40, raw)) * 10) / 10;
    p.tier = getTier(p.opScore);
  }

  players.sort((a, b) => b.opScore - a.opScore);
  return players;
}

function getMatchMvpName(teamPlayers, durationSec) {
  const mins = Math.max(1, durationSec / 60);
  let best = null;
  let bestScore = -1;
  for (const p of teamPlayers) {
    const kda = (p.elim + p.assist) / Math.max(1, p.death);
    const s = kda * 8 + (p.dmg / mins) * 0.01 + (p.heal / mins) * 0.01 + (p.mit / mins) * 0.008;
    if (s > bestScore) {
      bestScore = s;
      best = p.name;
    }
  }
  return best;
}

// ==========================================
// 2. App State
// ==========================================
const state = {
  players: computePlayers(),
  selectedNames: new Set(),
  locks: new Map(),
  format: "6v6",
  balanceMode: "balanced",
  lastResult: null,
  roleFilter: "all",
  activeMapModes: new Set(["쟁탈", "호위", "혼합", "밀기", "플래시포인트", "격돌"]),
  bannedMaps: new Set(),
  excludePlayed: false,
  mapHistory: [],
  currentMap: MAPS.find((m) => m.name === "왕의 길") || MAPS[0],
  searchedPlayerName: "돌리가제일좋아",
  isAdmin: sessionStorage.getItem("purudang-admin") === "1"
};

state.players.forEach((p) => state.selectedNames.add(p.name));

// ==========================================
// 3. DOM Helpers & Toast
// ==========================================
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

let toastTimer = null;
function showToast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}

function roleBadgeHTML(role) {
  const m = ROLE_META[role] || ROLE_META.dps;
  return `<span class="role-badge role-${role}">${m.label}</span>`;
}

function heroAvatarHTML(heroName, size = "") {
  const src = (HERO_PORTRAITS && HERO_PORTRAITS[heroName]) || "assets/pachimari.png";
  return `<img class="hero-avatar ${size}" src="${src}" alt="${heroName || "플레이어"}" loading="lazy" onerror="this.src='assets/pachimari.png'" />`;
}

function getHeroRole(heroName) {
  if (!heroName || !HERO_ROLES) return null;
  const trimmed = String(heroName).trim();
  if (HERO_ROLES[trimmed]) return HERO_ROLES[trimmed];
  const lower = trimmed.toLowerCase();
  for (const [k, v] of Object.entries(HERO_ROLES)) {
    if (k.toLowerCase() === lower) return v;
  }
  return null;
}

function buildHeroSelectHTML(selectedHero, extraAttrs = "") {
  const allHeroes = Object.keys(HERO_ROLES || HERO_PORTRAITS || {});
  const seen = new Set();
  const list = [];
  if (selectedHero && !allHeroes.includes(selectedHero)) {
    seen.add(selectedHero);
    list.push(selectedHero);
  }
  for (const h of allHeroes) {
    if (h === "디바" || h === "솔저76") continue;
    if (!seen.has(h)) {
      seen.add(h);
      list.push(h);
    }
  }
  const options = list
    .map((h) => `<option value="${h}" ${h === selectedHero ? "selected" : ""}>${h}</option>`)
    .join("");
  return `<select class="inline-hero-select" ${extraAttrs}>${options}</select>`;
}

function updateAdminUI() {
  const authBtn = $("#btn-admin-auth");
  const authLabel = $("#admin-auth-label");
  const rollBtn = $("#btn-roll-teams");
  const addForm = $("#add-guest-form");

  if (state.isAdmin) {
    authBtn.classList.add("logged-in");
    authLabel.textContent = "🔓 관리자 (로그아웃)";
    rollBtn.textContent = "⇄ 팀 랜덤 돌리기";
    rollBtn.classList.remove("admin-locked-area");
    addForm.classList.remove("admin-locked-area");
    addForm.querySelectorAll("input, select, button").forEach((el) => (el.disabled = false));
  } else {
    authBtn.classList.remove("logged-in");
    authLabel.textContent = "🔒 관리자 로그인";
    rollBtn.textContent = "🔒 팀 랜덤 돌리기 (관리자)";
    rollBtn.classList.add("admin-locked-area");
    addForm.classList.add("admin-locked-area");
    addForm.querySelectorAll("input, select, button").forEach((el) => (el.disabled = true));
  }
}

function requireAdmin(actionName) {
  if (state.isAdmin) return true;
  showToast(`${actionName}은(는) 관리자 로그인 후 이용할 수 있습니다.`);
  openAdminModal();
  return false;
}

function openAdminModal() {
  const dialog = $("#admin-login-modal");
  $("#admin-login-error").hidden = true;
  $("#admin-id").value = "";
  $("#admin-pw").value = "";
  dialog.showModal();
  $("#admin-id").focus();
}

function initAdminAuth() {
  const dialog = $("#admin-login-modal");
  updateAdminUI();

  $("#btn-admin-auth").addEventListener("click", () => {
    if (state.isAdmin) {
      state.isAdmin = false;
      sessionStorage.removeItem("purudang-admin");
      updateAdminUI();
      renderSubmissions();
      renderMatches();
      showToast("관리자 로그아웃되었습니다.");
    } else {
      openAdminModal();
    }
  });

  $("#btn-close-admin-modal").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });

  $("#admin-login-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const id = $("#admin-id").value.trim();
    const pw = $("#admin-pw").value.trim();
    if (id === "0103" && pw === "0103") {
      state.isAdmin = true;
      sessionStorage.setItem("purudang-admin", "1");
      updateAdminUI();
      renderSubmissions();
      renderMatches();
      dialog.close();
      showToast("관리자 로그인 성공! 팀 랜덤 및 팀원 추가가 활성화되었습니다.");
    } else {
      $("#admin-login-error").hidden = false;
    }
  });

  // Clicking disabled add-guest area prompts admin login
  $("#add-guest-form").addEventListener("click", () => {
    if (!state.isAdmin) requireAdmin("팀원 추가");
  });
}

function initThemeToggle() {
  const root = document.documentElement;
  const btn = $("#btn-theme-toggle");
  const label = $("#theme-toggle-label");

  const applyTheme = (theme) => {
    root.setAttribute("data-theme", theme);
    label.textContent = theme === "light" ? "다크" : "라이트";
  };

  const saved = localStorage.getItem("purudang-theme") || "dark";
  applyTheme(saved);

  btn.addEventListener("click", () => {
    const next = root.getAttribute("data-theme") === "light" ? "dark" : "light";
    localStorage.setItem("purudang-theme", next);
    applyTheme(next);
  });
}

// ==========================================
// 4. Tabs
// ==========================================
function switchTab(tabId) {
  const tabs = $$('[role="tab"]');
  const panels = $$('[role="tabpanel"]');
  tabs.forEach((t) => t.setAttribute("aria-selected", String(t.id === tabId)));
  const targetId = `panel-${tabId.replace("tab-", "")}`;
  panels.forEach((p) => {
    p.hidden = p.id !== targetId;
  });
}

function initTabs() {
  $$('[role="tab"]').forEach((tab) => {
    tab.addEventListener("click", () => switchTab(tab.id));
  });
  $("#btn-goto-leaderboard").addEventListener("click", () => {
    switchTab("tab-leaderboard");
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

// ==========================================
// 5. Season MVP Bento Tile
// ==========================================
function renderMvpTile() {
  const real = state.players.filter((p) => !p.isGuest);
  const top = real[0];
  if (!top) return;

  const topHero = top.topHeroes[0];
  $("#mvp-avatar").src = (HERO_PORTRAITS && HERO_PORTRAITS[topHero]) || "assets/pachimari.png";
  $("#mvp-avatar").alt = topHero || top.name;
  $("#mvp-name").textContent = top.name;
  $("#mvp-tier").className = `tier-badge tier-${top.tier}`;
  $("#mvp-tier").textContent = tierLabel(top.tier);
  $("#mvp-sub").textContent = `${ROLE_META[top.mainRole].label} (${topHero}) · ${top.games}전 ${top.wins}승 ${top.losses}패`;
  $("#mvp-op").textContent = top.opScore.toFixed(1);
  $("#mvp-wr").textContent = `${top.winRate.toFixed(1)}%`;

  $("#mvp-runners").innerHTML = real
    .slice(1, 4)
    .map(
      (p, i) => `
      <div class="mvp-runner-row">
        <div class="mvp-runner-left">
          <span class="mvp-rank-num">${i + 2}</span>
          ${heroAvatarHTML(p.topHeroes[0], "sm")}
          <strong>${p.name}</strong>
          <span class="tier-badge tier-${p.tier}">${tierLabel(p.tier)}</span>
        </div>
        <strong style="font-variant-numeric: tabular-nums;">${p.opScore.toFixed(1)}</strong>
      </div>
    `
    )
    .join("");
}

// ==========================================
// 6. 3x4 Player Matrix & Team Randomizer
// ==========================================
function renderPlayerPool() {
  const container = $("#player-pool-list");
  const selected = state.players.filter((p) => state.selectedNames.has(p.name));
  $("#selected-count-badge").textContent = `${selected.length}명 참가 중`;

  const counts = { tank: 0, dps: 0, support: 0 };
  selected.forEach((p) => counts[p.mainRole]++);
  $("#pool-role-summary").textContent = `돌격 ${counts.tank} · 공격 ${counts.dps} · 지원 ${counts.support}`;

  container.innerHTML = state.players
    .map((p) => {
      const checked = state.selectedNames.has(p.name);
      const lock = state.locks.get(p.name);
      return `
        <div class="matrix-card ${checked ? "" : "excluded"}" data-player="${p.name}" tabindex="0">
          <div class="matrix-top">
            ${roleBadgeHTML(p.mainRole)}
            <span class="matrix-op">${p.opScore.toFixed(1)}</span>
          </div>
          <div class="matrix-mid">
            <div class="matrix-name-wrap">
              ${heroAvatarHTML(p.topHeroes[0], "sm")}
              <span class="matrix-name">${p.name}</span>
              <span class="tier-badge tier-${p.tier}">${tierLabel(p.tier)}</span>
            </div>
            <div class="matrix-locks">
              ${p.isGuest ? `<button type="button" class="pool-remove-btn" data-remove="${p.name}" title="삭제">✕</button>` : ""}
              <button type="button" class="lock-btn ${lock === "blue" ? "active-blue" : ""}" data-lock="blue" title="블루팀 고정">B</button>
              <button type="button" class="lock-btn ${lock === "red" ? "active-red" : ""}" data-lock="red" title="레드팀 고정">R</button>
            </div>
          </div>
          <div class="matrix-bar-track">
            <div class="matrix-bar-fill" style="width: ${Math.min(100, p.opScore)}%"></div>
          </div>
        </div>
      `;
    })
    .join("");
}

function initPoolEvents() {
  const list = $("#player-pool-list");

  list.addEventListener("click", (e) => {
    const removeBtn = e.target.closest(".pool-remove-btn");
    if (removeBtn) {
      e.stopPropagation();
      const name = removeBtn.dataset.remove;
      state.players = state.players.filter((p) => p.name !== name);
      state.selectedNames.delete(name);
      state.locks.delete(name);
      renderPlayerPool();
      showToast(`${name} 팀원이 삭제되었습니다.`);
      return;
    }

    const lockBtn = e.target.closest(".lock-btn");
    if (lockBtn) {
      e.stopPropagation();
      const card = lockBtn.closest(".matrix-card");
      const name = card.dataset.player;
      const side = lockBtn.dataset.lock;
      if (!state.selectedNames.has(name)) state.selectedNames.add(name);
      if (state.locks.get(name) === side) state.locks.delete(name);
      else state.locks.set(name, side);
      renderPlayerPool();
      return;
    }

    const card = e.target.closest(".matrix-card");
    if (!card) return;
    const name = card.dataset.player;
    if (state.selectedNames.has(name)) {
      state.selectedNames.delete(name);
      state.locks.delete(name);
    } else {
      state.selectedNames.add(name);
    }
    renderPlayerPool();
  });

  $$('[data-format]').forEach((btn) => {
    btn.addEventListener("click", () => {
      $$('[data-format]').forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.format = btn.dataset.format;
      $("#balance-format-sub").textContent = state.format === "6v6" ? "6v6 · 2돌 2딜 2힐" : "5v5 · 1돌 2딜 2힐";
      renderPlayerPool();
    });
  });

  $$('input[name="balance-mode"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      state.balanceMode = radio.value;
    });
  });

  $("#btn-select-all").addEventListener("click", () => {
    state.players.forEach((p) => state.selectedNames.add(p.name));
    renderPlayerPool();
  });

  $("#btn-select-none").addEventListener("click", () => {
    state.selectedNames.clear();
    state.locks.clear();
    renderPlayerPool();
  });

  $("#btn-reset-locks").addEventListener("click", () => {
    state.locks.clear();
    renderPlayerPool();
  });

  $("#add-guest-form").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!requireAdmin("팀원 추가")) return;
    const nameInput = $("#guest-name");
    const name = nameInput.value.trim();
    if (!name) return;
    if (state.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      showToast("이미 존재하는 닉네임입니다.");
      return;
    }
    const role = $("#guest-role").value;
    const tierChoice = $("#guest-tier").value;
    const tierKey = tierChoice === "AUTO" ? "PLATINUM" : tierChoice;
    const opScore = TIER_META[tierKey].defaultScore;

    state.players.push({
      name,
      games: 0,
      wins: 0,
      losses: 0,
      winRate: 50,
      kda: 2.5,
      avgElim: 0,
      dmgPerMin: 0,
      healPerMin: 0,
      mitPerMin: 0,
      mainRole: role,
      topHeroes: ["신규/임의"],
      opScore,
      tier: tierKey,
      roles: { tank: 0, dps: 0, support: 0, [role]: 1 },
      history: [],
      isGuest: true
    });
    state.selectedNames.add(name);
    nameInput.value = "";
    renderPlayerPool();
    showToast(`${name} (${ROLE_META[role].label} · ${tierLabel(tierKey)}) 팀원이 추가되었습니다.`);
  });
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function generateTeams() {
  const teamSize = state.format === "6v6" ? 6 : 5;
  const totalNeeded = teamSize * 2;
  const selected = state.players.filter((p) => state.selectedNames.has(p.name));

  if (selected.length < totalNeeded) {
    showToast(`${state.format} 경기를 위해 최소 ${totalNeeded}명을 선택해주세요. (현재 ${selected.length}명)`);
    return;
  }

  const lockedBlue = selected.filter((p) => state.locks.get(p.name) === "blue");
  const lockedRed = selected.filter((p) => state.locks.get(p.name) === "red");

  if (lockedBlue.length > teamSize || lockedRed.length > teamSize) {
    showToast(`한 팀에 최대 ${teamSize}명까지만 고정할 수 있습니다.`);
    return;
  }

  const unlocked = shuffle(selected.filter((p) => !state.locks.has(p.name)));
  const needBlue = teamSize - lockedBlue.length;
  const needRed = teamSize - lockedRed.length;

  const activeUnlocked = unlocked.slice(0, needBlue + needRed);
  const bench = unlocked.slice(needBlue + needRed);

  let bestBlue = [];
  let bestRed = [];

  if (state.balanceMode === "pure") {
    bestBlue = [...lockedBlue, ...activeUnlocked.slice(0, needBlue)];
    bestRed = [...lockedRed, ...activeUnlocked.slice(needBlue)];
  } else {
    const candidates = [];
    const roleQuota = state.format === "6v6" ? { tank: 2, dps: 2, support: 2 } : { tank: 1, dps: 2, support: 2 };

    for (let iter = 0; iter < 800; iter++) {
      const pool = shuffle(activeUnlocked);
      const blue = [...lockedBlue, ...pool.slice(0, needBlue)];
      const red = [...lockedRed, ...pool.slice(needBlue)];

      const blueAvg = blue.reduce((s, p) => s + p.opScore, 0) / teamSize;
      const redAvg = red.reduce((s, p) => s + p.opScore, 0) / teamSize;
      const scoreDiff = Math.abs(blueAvg - redAvg);

      let penalty = scoreDiff * 10;
      if (state.balanceMode === "role") {
        const countRoles = (team) => {
          const c = { tank: 0, dps: 0, support: 0 };
          team.forEach((p) => c[p.mainRole]++);
          return (
            Math.abs(c.tank - roleQuota.tank) +
            Math.abs(c.dps - roleQuota.dps) +
            Math.abs(c.support - roleQuota.support)
          );
        };
        penalty += (countRoles(blue) + countRoles(red)) * 18;
      }

      candidates.push({ blue, red, penalty });
    }

    candidates.sort((a, b) => a.penalty - b.penalty);
    const topPool = candidates.slice(0, 6);
    const chosen = topPool[Math.floor(Math.random() * topPool.length)];
    bestBlue = chosen.blue;
    bestRed = chosen.red;
  }

  const roleOrder = { tank: 0, dps: 1, support: 2 };
  bestBlue.sort((a, b) => roleOrder[a.mainRole] - roleOrder[b.mainRole]);
  bestRed.sort((a, b) => roleOrder[a.mainRole] - roleOrder[b.mainRole]);

  state.lastResult = { blue: bestBlue, red: bestRed, bench };
  renderTeamsResult();
}

function renderTeamsResult() {
  const res = state.lastResult;
  if (!res) return;

  const blueSum = res.blue.reduce((s, p) => s + p.opScore, 0);
  const redSum = res.red.reduce((s, p) => s + p.opScore, 0);
  const blueAvg = blueSum / res.blue.length;
  const redAvg = redSum / res.red.length;
  const diff = Math.abs(blueAvg - redAvg);

  const blueProb = ((1 / (1 + Math.pow(10, (redAvg - blueAvg) / 14))) * 100);
  const redProb = 100 - blueProb;

  $("#blue-win-prob").textContent = `${blueProb.toFixed(1)}%`;
  $("#red-win-prob").textContent = `${redProb.toFixed(1)}%`;
  $("#balance-diff-pill").textContent = `격차 ${diff.toFixed(1)}점 · ${diff <= 2 ? "매우 균형" : "밸런스 양호"}`;
  $("#prob-bar-blue").style.width = `${blueProb.toFixed(1)}%`;
  $("#prob-bar-red").style.width = `${redProb.toFixed(1)}%`;

  $("#blue-team-meta").textContent = `평균 ${blueAvg.toFixed(1)}`;
  $("#red-team-meta").textContent = `평균 ${redAvg.toFixed(1)}`;
  $("#blue-team-sum").textContent = blueSum.toFixed(1);
  $("#red-team-sum").textContent = redSum.toFixed(1);

  const renderRoster = (team) =>
    team
      .map(
        (p) => `
      <div class="roster-row">
        <div class="roster-left">
          ${heroAvatarHTML(p.topHeroes[0], "sm")}
          <span class="roster-name">${p.name}</span>
          <span class="tier-badge tier-${p.tier}">${tierLabel(p.tier)}</span>
        </div>
        <span class="roster-op">${p.opScore.toFixed(1)}</span>
      </div>
    `
      )
      .join("");

  $("#blue-team-roster").innerHTML = renderRoster(res.blue);
  $("#red-team-roster").innerHTML = renderRoster(res.red);

  if (res.bench.length > 0) {
    $("#bench-card").hidden = false;
    $("#bench-count").textContent = String(res.bench.length);
    $("#bench-list").innerHTML = res.bench
      .map((p) => `<span class="bench-chip">${roleBadgeHTML(p.mainRole)} ${p.name} <span class="tier-badge tier-${p.tier}">${tierLabel(p.tier)}</span></span>`)
      .join("");
  } else {
    $("#bench-card").hidden = true;
  }

  $("#btn-copy-teams").disabled = false;
}

function initTeamRandomizer() {
  $("#btn-roll-teams").addEventListener("click", () => {
    if (!requireAdmin("팀 랜덤 돌리기")) return;
    generateTeams();
  });

  $("#btn-copy-teams").addEventListener("click", async () => {
    if (!state.lastResult) return;
    const { blue, red, bench } = state.lastResult;
    const fmt = (p) => `[${ROLE_META[p.mainRole].label}] ${p.name} (${tierLabel(p.tier)} · ${p.opScore.toFixed(1)})`;
    const blueAvg = (blue.reduce((s, p) => s + p.opScore, 0) / blue.length).toFixed(1);
    const redAvg = (red.reduce((s, p) => s + p.opScore, 0) / red.length).toFixed(1);

    const lines = [
      `🎮 **푸르당.GG (인생은푸르당) 내전 팀 추첨 (${state.format})**`,
      `🔵 **블루 팀 (평균 OP ${blueAvg})**`,
      ...blue.map((p) => `  - ${fmt(p)}`),
      `🔴 **레드 팀 (평균 OP ${redAvg})**`,
      ...red.map((p) => `  - ${fmt(p)}`)
    ];
    if (bench.length > 0) {
      lines.push(`👀 **대기/관전**: ${bench.map((p) => p.name).join(", ")}`);
    }

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      showToast("팀 구성이 클립보드에 복사되었습니다!");
    } catch {
      showToast("복사 권한이 없어 텍스트를 복사하지 못했습니다.");
    }
  });
}

// ==========================================
// 7. Map Randomizer (Bento Tile + Full Map Tab with Images)
// ==========================================
const MODE_LIST = ["쟁탈", "호위", "혼합", "밀기", "플래시포인트", "격돌"];

function getAvailableMaps() {
  return MAPS.filter(
    (m) =>
      state.activeMapModes.has(m.mode) &&
      !state.bannedMaps.has(m.name) &&
      !(state.excludePlayed && m.played)
  );
}

function renderBentoModes() {
  const grid = $("#bento-mode-grid");
  const pool = getAvailableMaps();
  $("#bento-map-count").textContent = `${state.activeMapModes.size}개 모드 · ${pool.length}개 맵 후보`;

  grid.innerHTML = MODE_LIST.map((mode) => {
    const active = state.activeMapModes.has(mode);
    const mapsInMode = MAPS.filter((m) => m.mode === mode);
    const previewNames = mapsInMode.slice(0, 3).map((m) => m.name).join(", ") + (mapsInMode.length > 3 ? ` 외 ${mapsInMode.length - 3}` : "");
    return `
      <button type="button" class="bento-mode-card ${active ? "active" : ""}" data-bento-mode="${mode}">
        <div class="bento-mode-top">
          <span>${mode}</span>
          <span class="bento-mode-check">${active ? "✓" : ""}</span>
        </div>
        <span class="bento-mode-desc">${previewNames}</span>
      </button>
    `;
  }).join("");
}

function syncMapModeUI() {
  renderBentoModes();
  $$("#map-mode-pills .mode-pill").forEach((pill) => {
    pill.classList.toggle("active", state.activeMapModes.has(pill.dataset.mode));
  });
  renderMapPool(state.currentMap ? state.currentMap.name : null);
}

function applyDisplayedMap(mapObj) {
  state.currentMap = mapObj;
  // Bento preview
  $("#quick-map-img").src = mapObj.image || "";
  $("#quick-map-img").alt = mapObj.name;
  $("#quick-map-mode").textContent = mapObj.mode;
  $("#quick-map-kicker").textContent = `${mapObj.mode} · 이번 판 맵`;
  $("#quick-map-result").textContent = mapObj.name;
  $("#quick-map-en").textContent = mapObj.en;

  // Full Map tab spotlight
  $("#spotlight-img").src = mapObj.image || "";
  $("#spotlight-mode").textContent = mapObj.mode;
  $("#spotlight-name").textContent = mapObj.name;
  $("#spotlight-en").textContent = mapObj.en;
}

function renderMapPool(pickedName = null) {
  const grid = $("#map-pool-grid");
  const filtered = MAPS.filter((m) => state.activeMapModes.has(m.mode));

  grid.innerHTML = filtered
    .map((m) => {
      const isBanned = state.bannedMaps.has(m.name) || (state.excludePlayed && m.played);
      const isPicked = pickedName === m.name;
      return `
        <button type="button" class="map-chip ${isBanned ? "banned" : ""} ${isPicked ? "picked" : ""}" data-map="${m.name}" title="클릭하여 제외/복원">
          <img class="map-chip-img" src="${m.image || ""}" alt="${m.name}" loading="lazy" referrerpolicy="no-referrer" />
          <div class="map-chip-info">
            <span class="map-chip-mode">${m.mode}${m.played ? " · 오늘 플레이" : ""}</span>
            <span class="map-chip-name">${m.name}</span>
          </div>
        </button>
      `;
    })
    .join("");
}

let mapSpinInterval = null;
function spinMap(quick = false) {
  const pool = getAvailableMaps();
  if (pool.length === 0) {
    showToast("추첨 가능한 맵이 없습니다. 필터나 제외 설정을 확인하세요.");
    return;
  }

  clearInterval(mapSpinInterval);
  const spotlight = $("#map-spotlight");
  spotlight.classList.add("spinning");

  let ticks = quick ? 8 : 12;
  mapSpinInterval = setInterval(() => {
    const temp = pool[Math.floor(Math.random() * pool.length)];
    applyDisplayedMap(temp);
    ticks -= 1;

    if (ticks <= 0) {
      clearInterval(mapSpinInterval);
      spotlight.classList.remove("spinning");
      const finalMap = pool[Math.floor(Math.random() * pool.length)];
      applyDisplayedMap(finalMap);
      state.mapHistory.unshift(finalMap);
      renderMapPool(finalMap.name);
      renderMapHistory();
    }
  }, 60);
}

function renderMapHistory() {
  const list = $("#map-history-list");
  if (state.mapHistory.length === 0) {
    list.innerHTML = `<li class="empty-state">아직 추첨된 맵이 없습니다.</li>`;
    return;
  }
  list.innerHTML = state.mapHistory
    .slice(0, 15)
    .map((m) => `<li><strong>${m.name}</strong> <span class="card-sub">(${m.mode})</span></li>`)
    .join("");
}

function toggleMapMode(mode) {
  if (state.activeMapModes.has(mode)) {
    if (state.activeMapModes.size === 1) {
      showToast("최소 1개 이상의 모드를 선택해야 합니다.");
      return;
    }
    state.activeMapModes.delete(mode);
  } else {
    state.activeMapModes.add(mode);
  }
  syncMapModeUI();
}

function initMapRandomizer() {
  applyDisplayedMap(state.currentMap);
  syncMapModeUI();

  $("#btn-spin-map").addEventListener("click", () => spinMap(false));
  $("#btn-quick-map").addEventListener("click", () => spinMap(true));

  $("#bento-mode-grid").addEventListener("click", (e) => {
    const card = e.target.closest("[data-bento-mode]");
    if (card) toggleMapMode(card.dataset.bentoMode);
  });

  $$("#map-mode-pills .mode-pill").forEach((pill) => {
    pill.addEventListener("click", () => toggleMapMode(pill.dataset.mode));
  });

  $("#chk-exclude-played").addEventListener("change", (e) => {
    state.excludePlayed = e.target.checked;
    syncMapModeUI();
  });

  $("#btn-clear-map-bans").addEventListener("click", () => {
    state.bannedMaps.clear();
    state.excludePlayed = false;
    $("#chk-exclude-played").checked = false;
    syncMapModeUI();
  });

  $("#btn-clear-map-history").addEventListener("click", () => {
    state.mapHistory = [];
    renderMapHistory();
  });

  $("#map-pool-grid").addEventListener("click", (e) => {
    const chip = e.target.closest(".map-chip");
    if (!chip) return;
    const name = chip.dataset.map;
    if (state.bannedMaps.has(name)) state.bannedMaps.delete(name);
    else state.bannedMaps.add(name);
    syncMapModeUI();
  });
}

// ==========================================
// 8. Sortable Leaderboard Table
// ==========================================
const collator = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });

function renderLeaderboard() {
  const tbody = $("#leaderboard-tbody");
  const filtered = state.players
    .filter((p) => !p.isGuest)
    .filter((p) => state.roleFilter === "all" || p.mainRole === state.roleFilter);

  tbody.innerHTML = filtered
    .map(
      (p, idx) => `
    <tr data-player="${p.name}" tabindex="0">
      <td data-value="${idx + 1}">${idx + 1}</td>
      <td data-value="${p.name}">
        <span class="player-cell">
          ${heroAvatarHTML(p.topHeroes[0], "sm")}
          <span>${p.name}</span>
          <span class="tier-badge tier-${p.tier}">${tierLabel(p.tier)}</span>
        </span>
      </td>
      <td data-value="${ROLE_META[p.mainRole].label}">${roleBadgeHTML(p.mainRole)}</td>
      <td data-value="${p.opScore}"><strong>${p.opScore.toFixed(1)}</strong></td>
      <td data-value="${p.winRate}">
        <div class="winrate-bar-wrap">
          <div class="winrate-bar"><div class="winrate-bar-fill" style="width:${p.winRate}%"></div></div>
          <span>${p.wins}승 ${p.losses}패 (${p.winRate.toFixed(0)}%)</span>
        </div>
      </td>
      <td data-value="${p.kda}"><strong>${p.kda.toFixed(2)}</strong></td>
      <td data-value="${p.avgElim}">${p.avgElim.toFixed(1)}</td>
      <td data-value="${p.dmgPerMin}">${Math.round(p.dmgPerMin).toLocaleString()}</td>
      <td data-value="${p.healPerMin}">${Math.round(p.healPerMin).toLocaleString()}</td>
      <td data-value="${p.mitPerMin}">${Math.round(p.mitPerMin).toLocaleString()}</td>
    </tr>
  `
    )
    .join("");
}

function initLeaderboard() {
  renderLeaderboard();

  const table = $("#leaderboard-table");
  const tbody = $("#leaderboard-tbody");
  const status = $("#table-sort-status");

  function sortBy(button) {
    const th = button.closest("th");
    const direction = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";
    for (const header of table.tHead.rows[0].cells) header.removeAttribute("aria-sort");
    th.setAttribute("aria-sort", direction);

    const index = th.cellIndex;
    const type = th.dataset.type;
    const factor = direction === "ascending" ? 1 : -1;
    const val = (row) => row.cells[index].dataset.value ?? row.cells[index].textContent.trim();

    const rows = [...tbody.rows].sort((a, b) =>
      factor * (type === "number" ? Number(val(a)) - Number(val(b)) : collator.compare(val(a), val(b)))
    );

    const applyReorder = () => {
      for (const row of rows) {
        if (typeof tbody.moveBefore === "function") tbody.moveBefore(row, null);
        else tbody.appendChild(row);
      }
    };

    if (typeof table.startViewTransition === "function") {
      table.startViewTransition(applyReorder);
    } else {
      applyReorder();
    }

    status.textContent = `${button.textContent.trim()} 기준 ${direction === "ascending" ? "오름차순" : "내림차순"} 정렬됨`;
  }

  table.addEventListener("command", (e) => {
    if (e.command === "--sort") sortBy(e.source);
  });

  if (!("commandForElement" in HTMLButtonElement.prototype)) {
    for (const btn of table.tHead.querySelectorAll('button[command="--sort"]')) {
      btn.addEventListener("click", () => sortBy(btn));
    }
  }

  $$("#leaderboard-role-filter .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$("#leaderboard-role-filter .seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.roleFilter = btn.dataset.role;
      renderLeaderboard();
    });
  });

  // Also clicking leaderboard rows opens the full Player Search tab for that player
  tbody.addEventListener("click", (e) => {
    const row = e.target.closest("tr");
    if (row) openPlayerProfile(row.dataset.player);
  });

  tbody.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      const row = e.target.closest("tr");
      if (row) {
        e.preventDefault();
        openPlayerProfile(row.dataset.player);
      }
    }
  });
}

// ==========================================
// 9. Match History Renderer
// ==========================================
function renderMatches() {
  const container = $("#matches-container");
  container.innerHTML = MATCHES.map((m) => {
    const blueMvp = getMatchMvpName(m.blue, m.durationSec);
    const redMvp = getMatchMvpName(m.red, m.durationSec);
    const blueWon = m.winner === "blue";

    const renderSide = (players, sideKey, sideName, won, mvpName) => `
      <div class="match-team-block ${won ? "win" : "lose"}">
        <div class="match-team-label ${won ? "win-text" : "lose-text"}">
          <span>${sideName} (${won ? "승리" : "패배"})</span>
          <span>총 피해 ${players.reduce((s, p) => s + p.dmg, 0).toLocaleString()}</span>
        </div>
        <table class="match-player-table">
          <thead>
            <tr>
              <th>플레이어</th>
              <th>영웅</th>
              <th>K/A/D</th>
              <th>피해</th>
              <th>치유</th>
              <th>경감</th>
            </tr>
          </thead>
          <tbody>
            ${players
              .map((p, idx) => {
                const playerObj = state.players.find((x) => x.name === p.name);
                const tBadge = playerObj ? `<span class="tier-badge tier-${playerObj.tier}">${tierLabel(playerObj.tier)}</span>` : "";
                const badge = p.name === mvpName ? (won ? `<span class="mvp-badge">MVP</span>` : `<span class="ace-badge">ACE</span>`) : "";
                const heroCell = state.isAdmin
                  ? buildHeroSelectHTML(p.hero, `data-match-hero-edit="1" data-match-id="${m.id}" data-team="${sideKey}" data-idx="${idx}" title="영웅 변경 (포지션 자동 반영)"`)
                  : p.hero;
                return `
                <tr>
                  <td>${roleBadgeHTML(p.role)} <strong>${p.name}</strong> ${tBadge} ${badge}</td>
                  <td><span class="player-cell">${heroAvatarHTML(p.hero, "sm")} ${heroCell}</span></td>
                  <td>${p.elim}/${p.assist}/${p.death}</td>
                  <td>${p.dmg.toLocaleString()}</td>
                  <td>${p.heal.toLocaleString()}</td>
                  <td>${p.mit.toLocaleString()}</td>
                </tr>
              `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    const dirtyMap = pendingMatchEdits.get(String(m.id));
    const dirtyCount = dirtyMap ? dirtyMap.size : 0;
    const saveBtn = state.isAdmin
      ? `<button type="button" class="${dirtyCount > 0 ? "btn-amber" : "btn-secondary"} btn-xs" data-save-match="${m.id}">${dirtyCount > 0 ? `저장 (${dirtyCount})` : "저장"}</button>`
      : "";

    return `
      <article class="card match-card">
        <div class="match-header">
          <div class="match-title-group">
            <span class="match-map">#${m.id} ${m.map}</span>
            <span class="match-pill">${m.mode}</span>
            <span class="match-pill">${m.format}</span>
            <span class="match-pill">${m.duration}</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            ${saveBtn}
            <span class="match-pill">${blueWon ? "🔵 블루팀 승리" : "🔴 레드팀 승리"}</span>
          </div>
        </div>
        <div class="match-teams">
          ${renderSide(m.blue, "blue", "블루팀", blueWon, blueMvp)}
          ${renderSide(m.red, "red", "레드팀", !blueWon, redMvp)}
        </div>
      </article>
    `;
  }).join("");
}

// ==========================================
// 10. Player Search, Position Stats & Most Heroes
// ==========================================
function buildPlayerDetailedStats(player) {
  const byRole = {
    tank: { games: 0, wins: 0, elim: 0, assist: 0, death: 0, dmg: 0, heal: 0, mit: 0, mins: 0, heroes: new Map() },
    dps: { games: 0, wins: 0, elim: 0, assist: 0, death: 0, dmg: 0, heal: 0, mit: 0, mins: 0, heroes: new Map() },
    support: { games: 0, wins: 0, elim: 0, assist: 0, death: 0, dmg: 0, heal: 0, mit: 0, mins: 0, heroes: new Map() }
  };

  for (const h of player.history) {
    const match = MATCHES.find((m) => m.id === h.matchId);
    const mins = match ? match.durationSec / 60 : 10;
    const r = byRole[h.role];
    if (!r) continue;
    r.games += 1;
    if (h.won) r.wins += 1;
    r.elim += h.elim;
    r.assist += h.assist;
    r.death += h.death;
    r.dmg += h.dmg;
    r.heal += h.heal;
    r.mit += h.mit;
    r.mins += mins;

    if (!r.heroes.has(h.hero)) {
      r.heroes.set(h.hero, { hero: h.hero, games: 0, wins: 0, elim: 0, assist: 0, death: 0, dmg: 0, heal: 0, mit: 0 });
    }
    const hs = r.heroes.get(h.hero);
    hs.games += 1;
    if (h.won) hs.wins += 1;
    hs.elim += h.elim;
    hs.assist += h.assist;
    hs.death += h.death;
    hs.dmg += h.dmg;
    hs.heal += h.heal;
    hs.mit += h.mit;
  }

  return byRole;
}

function renderSearchPills() {
  const real = state.players.filter((p) => !p.isGuest);
  const datalist = $("#player-datalist");
  if (datalist) {
    datalist.innerHTML = real.map((p) => `<option value="${p.name}"></option>`).join("");
  }

  const pills = $("#search-player-pills");
  if (!pills) return;
  pills.innerHTML = real
    .map(
      (p) => `
      <button type="button" class="search-pill-btn ${state.searchedPlayerName === p.name ? "active" : ""}" data-search-player="${p.name}">
        ${heroAvatarHTML(p.topHeroes[0], "sm")}
        <span>${p.name}</span>
        <span class="tier-badge tier-${p.tier}">${tierLabel(p.tier)}</span>
      </button>
    `
    )
    .join("");
}

function renderPlayerProfile(name) {
  const real = state.players.filter((p) => !p.isGuest);
  const p = real.find((x) => x.name.toLowerCase() === String(name).trim().toLowerCase()) || real[0];
  if (!p) return;

  state.searchedPlayerName = p.name;
  renderSearchPills();

  const container = $("#player-profile-view");
  const byRole = buildPlayerDetailedStats(p);
  const mainHero = p.topHeroes[0];
  const mainPortrait = (HERO_PORTRAITS && HERO_PORTRAITS[mainHero]) || "assets/pachimari-ana.png";

  const roleCardsHTML = ["tank", "dps", "support"]
    .map((roleKey) => {
      const r = byRole[roleKey];
      const meta = ROLE_META[roleKey];
      if (r.games === 0) {
        return `
          <article class="card role-most-card">
            <div class="role-most-head">
              ${roleBadgeHTML(roleKey)}
              <span class="card-sub">0경기</span>
            </div>
            <div class="empty-state">플레이한 경기 기록이 없습니다.</div>
          </article>
        `;
      }
      const wr = ((r.wins / r.games) * 100).toFixed(0);
      const kda = ((r.elim + r.assist) / Math.max(1, r.death)).toFixed(2);
      const heroesList = [...r.heroes.values()]
        .sort((a, b) => b.games - a.games || b.wins - a.wins)
        .slice(0, 3);
      const keyStatLabel = roleKey === "tank" ? "분당 경감" : roleKey === "support" ? "분당 치유" : "분당 피해";
      const keyStatVal =
        roleKey === "tank"
          ? Math.round(r.mit / r.mins).toLocaleString()
          : roleKey === "support"
          ? Math.round(r.heal / r.mins).toLocaleString()
          : Math.round(r.dmg / r.mins).toLocaleString();

      return `
        <article class="card role-most-card">
          <div class="role-most-head">
            <div style="display:flex;align-items:center;gap:6px;">
              ${roleBadgeHTML(roleKey)}
              <strong>${meta.label} 포지션</strong>
            </div>
            <span class="card-sub">${r.games}전 ${r.wins}승 ${r.games - r.wins}패</span>
          </div>
          <div class="role-most-stats">
            <div><span>승률</span><strong>${wr}%</strong></div>
            <div><span>KDA</span><strong>${kda}</strong></div>
            <div><span>${keyStatLabel}</span><strong>${keyStatVal}</strong></div>
          </div>
          <div class="most-hero-list">
            <span class="card-sub" style="font-size:0.7rem;">포지션 모스트 TOP 3</span>
            ${heroesList
              .map((h) => {
                const hWr = ((h.wins / h.games) * 100).toFixed(0);
                const hKda = ((h.elim + h.assist) / Math.max(1, h.death)).toFixed(2);
                return `
                  <div class="most-hero-row">
                    <div class="most-hero-left">
                      ${heroAvatarHTML(h.hero, "sm")}
                      <div>
                        <div class="most-hero-name">${h.hero}</div>
                        <div class="most-hero-sub">${h.games}경기 · ${h.wins}승 ${h.games - h.wins}패</div>
                      </div>
                    </div>
                    <div class="most-hero-right">
                      <strong>${hWr}%</strong>
                      <div class="most-hero-sub">KDA ${hKda}</div>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </article>
      `;
    })
    .join("");

  const historyHTML = [...p.history]
    .reverse()
    .map((h) => {
      const m = MATCHES.find((x) => x.id === h.matchId);
      const mapObj = MAPS.find((x) => x.name === h.map);
      const kda = ((h.elim + h.assist) / Math.max(1, h.death)).toFixed(2);
      return `
        <div class="profile-match-row ${h.won ? "win" : "lose"}">
          <div class="pm-map-info">
            <img class="pm-map-thumb" src="${(mapObj && mapObj.image) || ""}" alt="${h.map}" />
            <div>
              <strong style="font-size:0.82rem;">#${h.matchId} ${h.map}</strong>
              <div class="most-hero-sub">${h.mode} · ${h.format} · ${h.duration}</div>
            </div>
          </div>
          <div class="pm-hero-info">
            ${heroAvatarHTML(h.hero)}
            <div>
              <div style="display:flex;align-items:center;gap:5px;">
                ${roleBadgeHTML(h.role)}
                <strong style="font-size:0.84rem;">${h.hero}</strong>
                <strong style="font-size:0.74rem;color:${h.won ? "var(--op-blue-team)" : "var(--op-red)"};">${h.won ? "승리" : "패배"}</strong>
              </div>
              <div class="most-hero-sub">${m ? `매치 #${m.id}` : ""}</div>
            </div>
          </div>
          <div class="pm-kda">
            <strong style="font-size:0.86rem;">${h.elim} / ${h.assist} / ${h.death}</strong>
            <div class="most-hero-sub">KDA ${kda}</div>
          </div>
          <div class="pm-numbers">
            <div class="pm-stat-col"><span>피해</span><strong>${h.dmg.toLocaleString()}</strong></div>
            <div class="pm-stat-col"><span>치유</span><strong>${h.heal.toLocaleString()}</strong></div>
            <div class="pm-stat-col"><span>경감</span><strong>${h.mit.toLocaleString()}</strong></div>
          </div>
        </div>
      `;
    })
    .join("");

  container.innerHTML = `
    <article class="card profile-hero-card">
      <div class="profile-identity">
        <img class="profile-avatar" src="${mainPortrait}" alt="${mainHero}" />
        <div>
          <div class="profile-name-line">
            <h3>${p.name}</h3>
            <span class="tier-badge tier-${p.tier}">${tierLabel(p.tier)}</span>
            ${roleBadgeHTML(p.mainRole)}
          </div>
          <p class="card-sub">주력 영웅: ${p.topHeroes.join(" · ")} (통계 기준: 경기 기록 스샷 기준)</p>
        </div>
      </div>

      <div class="profile-kpi-strip">
        <div class="profile-kpi-box"><span>OP Score</span><strong style="color:var(--amber)">${p.opScore.toFixed(1)}</strong></div>
        <div class="profile-kpi-box"><span>전적 / 승률</span><strong>${p.wins}승 ${p.losses}패 (${p.winRate.toFixed(0)}%)</strong></div>
        <div class="profile-kpi-box"><span>평균 KDA</span><strong>${p.kda.toFixed(2)}</strong></div>
        <div class="profile-kpi-box"><span>분당 피해 / 치유</span><strong>${Math.round(p.dmgPerMin).toLocaleString()} / ${Math.round(p.healPerMin).toLocaleString()}</strong></div>
        <div class="profile-kpi-box"><span>분당 경감</span><strong>${Math.round(p.mitPerMin).toLocaleString()}</strong></div>
      </div>
    </article>

    <div class="role-most-grid">
      ${roleCardsHTML}
    </div>

    <article class="card">
      <div class="card-header">
        <div>
          <h3>최근 내전 경기 기록 (${p.history.length}경기)</h3>
          <p class="card-sub">통계 기준: 경기 기록 스샷 기준</p>
        </div>
      </div>
      <div class="profile-history-list">
        ${historyHTML}
      </div>
    </article>
  `;
}

function openPlayerProfile(name) {
  const real = state.players.filter((p) => !p.isGuest);
  const found = real.find((p) => p.name.toLowerCase() === String(name).trim().toLowerCase());
  if (!found) {
    showToast(`'${name}' 플레이어를 찾을 수 없습니다.`);
    return;
  }
  switchTab("tab-search");
  renderPlayerProfile(found.name);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function initPlayerSearch() {
  renderPlayerProfile(state.searchedPlayerName);

  $("#search-player-pills").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-search-player]");
    if (btn) renderPlayerProfile(btn.dataset.searchPlayer);
  });

  $("#profile-search-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const val = $("#profile-search-input").value.trim();
    if (!val) return;
    const match = state.players.find((p) => !p.isGuest && p.name.toLowerCase().includes(val.toLowerCase()));
    if (!match) {
      showToast(`'${val}' 플레이어를 찾을 수 없습니다.`);
      return;
    }
    renderPlayerProfile(match.name);
  });

  $("#topbar-search-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const val = $("#topbar-search-input").value.trim();
    if (!val) return;
    const match = state.players.find((p) => !p.isGuest && p.name.toLowerCase().includes(val.toLowerCase()));
    if (!match) {
      showToast(`'${val}' 플레이어를 찾을 수 없습니다.`);
      return;
    }
    openPlayerProfile(match.name);
    $("#topbar-search-input").value = "";
  });

  $("#topbar-search-input").addEventListener("change", (e) => {
    const val = e.target.value.trim();
    const exact = state.players.find((p) => !p.isGuest && p.name === val);
    if (exact) {
      openPlayerProfile(exact.name);
      e.target.value = "";
    }
  });
}

// ==========================================
// 11. Screenshot Upload & Admin Approval Queue (Test Server)
// ==========================================
const STATUS_LABELS = {
  pending_parse: "자정 AI 분석 대기",
  pending_approval: "관리자 승인 대기",
  approved: "승인 완료 (반영됨)",
  rejected: "반려됨"
};

let cachedSubmissions = [];
let cachedMatchHistoryLog = [];
const pendingMatchEdits = new Map();

async function loadExtraMatchesAndRefresh() {
  try {
    const res = await fetch("/api/matches");
    if (!res.ok) return;
    const data = await res.json();
    cachedMatchHistoryLog = Array.isArray(data.historyLog) ? data.historyLog : [];
    const baseLen = window.OW_DATA.MATCHES.length;
    let changed = false;

    if (Array.isArray(data.matches) && data.matches.length > 0) {
      const existingIds = new Set(MATCHES.map((m) => m.id));
      for (const m of data.matches) {
        if (!existingIds.has(m.id)) {
          MATCHES.push(m);
          changed = true;
        }
      }
    }

    if (data.overrides && typeof data.overrides === "object") {
      for (const [mId, patchMap] of Object.entries(data.overrides)) {
        const target = MATCHES.find((m) => String(m.id) === String(mId));
        if (!target || !patchMap) continue;
        for (const [key, val] of Object.entries(patchMap)) {
          const [team, idxStr] = key.split(":");
          const idx = Number(idxStr);
          if (target[team] && target[team][idx] && val) {
            if (val.hero) target[team][idx].hero = val.hero;
            if (val.role) target[team][idx].role = val.role;
            changed = true;
          }
        }
      }
    }

    if (changed || MATCHES.length !== baseLen) {
      state.players = computePlayers();
      state.players.forEach((p) => state.selectedNames.add(p.name));
      renderMvpTile();
      renderPlayerPool();
      renderLeaderboard();
      renderPlayerProfile(state.searchedPlayerName);
      renderMatches();
    }
  } catch {
    // Static mode fallback
  }
}

function renderSubmissions() {
  const list = $("#submission-queue-list");
  if (!list) return;
  if (cachedSubmissions.length === 0) {
    list.innerHTML = `<div class="empty-state">첨부된 스크린샷이 없습니다.</div>`;
    return;
  }

  list.innerHTML = cachedSubmissions
    .map((s) => {
      const dt = new Date(s.createdAt).toLocaleString("ko-KR");
      const canApprove = state.isAdmin && s.status === "pending_approval";
      const canReject = state.isAdmin && (s.status === "pending_parse" || s.status === "pending_approval");
      const canEditSubHero = state.isAdmin && (s.status === "pending_approval" || s.status === "pending_parse");
      const renderParsedTable = (players, sideKey, label, won) => `
        <div class="match-team-block ${won ? "win" : "lose"}" style="border-radius:var(--radius-sm);padding:8px 10px;">
          <div class="match-team-label ${won ? "win-text" : "lose-text"}">
            <span>${label} (${won ? "승리" : "패배"})</span>
          </div>
          <table class="match-player-table">
            <thead>
              <tr><th>플레이어</th><th>영웅</th><th>K/A/D</th><th>피해</th><th>치유</th><th>경감</th></tr>
            </thead>
            <tbody>
              ${players
                .map((p, idx) => {
                  const heroCell = canEditSubHero
                    ? buildHeroSelectHTML(p.hero, `data-sub-hero-edit="1" data-sub-id="${s.id}" data-team="${sideKey}" data-idx="${idx}" title="영웅 변경 (포지션 자동 반영)"`)
                    : p.hero;
                  return `
                <tr>
                  <td>${roleBadgeHTML(p.role)} <strong>${p.name}</strong></td>
                  <td><span class="player-cell">${heroAvatarHTML(p.hero, "sm")} ${heroCell}</span></td>
                  <td>${p.elim}/${p.assist}/${p.death}</td>
                  <td>${p.dmg.toLocaleString()}</td>
                  <td>${p.heal.toLocaleString()}</td>
                  <td>${p.mit.toLocaleString()}</td>
                </tr>
              `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `;

      const parsedDetails = s.parsedMatch
        ? `
          <details class="parsed-preview-details" ${s.status === "pending_approval" ? "open" : ""}>
            <summary>분석된 경기 데이터 확인 (${s.parsedMatch.map} · ${s.parsedMatch.mode} · ${s.parsedMatch.format} · ${s.parsedMatch.duration} · ${s.parsedMatch.winner === "blue" ? "블루팀 승" : "레드팀 승"})</summary>
            <div class="parsed-teams-grid">
              ${renderParsedTable(s.parsedMatch.blue, "blue", "블루팀", s.parsedMatch.winner === "blue")}
              ${renderParsedTable(s.parsedMatch.red, "red", "레드팀", s.parsedMatch.winner === "red")}
            </div>
          </details>
        `
        : "";

      return `
        <div class="submission-item" data-sub-id="${s.id}">
          <div class="submission-top-row">
            <img class="submission-thumb" src="${s.imageUrl}" alt="${s.filename}" title="클릭하여 크게 보기" data-zoom-src="${s.imageUrl}" data-zoom-title="${s.filename}" />
            <div class="submission-meta">
              <div class="submission-title">
                <strong>${s.filename}</strong>
                <span class="status-pill status-${s.status}">${STATUS_LABELS[s.status] || s.status}</span>
              </div>
              <div class="most-hero-sub">제출자: ${s.uploader} · ${dt}${s.note ? ` · ${s.note}` : ""}</div>
            </div>
            <div class="submission-actions">
              ${state.isAdmin && (s.status === "pending_parse" || s.status === "pending_approval") ? `<button type="button" class="btn-amber btn-xs" data-sub-action="ai_parse">AI 자동 분석</button>` : ""}
              ${state.isAdmin && (s.status === "pending_parse" || s.status === "pending_approval") ? `<button type="button" class="btn-secondary btn-xs" data-sub-action="manual_parse">수동 입력</button>` : ""}
              ${canApprove ? `<button type="button" class="btn-amber btn-xs" data-sub-action="approve">승인 (반영)</button>` : ""}
              ${canReject ? `<button type="button" class="btn-ghost btn-xs" data-sub-action="reject">반려</button>` : ""}
              ${state.isAdmin ? `<button type="button" class="btn-ghost btn-xs" data-sub-action="delete">삭제</button>` : ""}
            </div>
          </div>
          ${parsedDetails}
        </div>
      `;
    })
    .join("");
}

async function fetchSubmissions() {
  const pill = $("#server-mode-pill");
  try {
    const res = await fetch("/api/submissions");
    if (!res.ok) throw new Error("not ok");
    const data = await res.json();
    cachedSubmissions = data.submissions || [];
    if (pill) pill.textContent = "서버 연결됨";
    renderSubmissions();
  } catch {
    if (pill) pill.textContent = "정적 모드 (업로드 비활성)";
  }
}

function initMatchUploads() {
  const fileInput = $("#match-upload-file");
  const fileLabel = $("#upload-file-label");
  const form = $("#match-upload-form");
  if (!form) return;

  fileInput.addEventListener("change", () => {
    const f = fileInput.files[0];
    fileLabel.textContent = f ? `선택됨: ${f.name}` : "클릭해서 오버워치 결과 화면 스크린샷을 선택하세요 (PNG, JPG, WEBP)";
  });

  function compressImageForUpload(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        if (file.size <= 900 * 1024) {
          resolve(reader.result);
          return;
        }
        const img = new Image();
        img.onerror = () => resolve(reader.result);
        img.onload = () => {
          const maxW = 1920;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.88));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = fileInput.files[0];
    if (!f) return;

    const submitBtn = $("#btn-upload-submit");
    const origBtnText = submitBtn ? submitBtn.textContent : "";
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "업로드 중...";
    }

    try {
      const imageDataUrl = await compressImageForUpload(f);
      const res = await fetch("/api/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: f.name,
          imageDataUrl,
          uploader: $("#upload-uploader").value.trim(),
          note: $("#upload-note").value.trim()
        })
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "업로드에 실패했습니다.");
        return;
      }
      if (data.submission) {
        cachedSubmissions.unshift(data.submission);
        renderSubmissions();
      }
      fileInput.value = "";
      fileLabel.textContent = "클릭해서 오버워치 결과 화면 스크린샷을 선택하세요 (PNG, JPG, WEBP)";
      $("#upload-note").value = "";
      showToast("스크린샷이 첨부되었습니다!");
    } catch {
      showToast("서버 연결 중 오류가 발생했습니다.");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = origBtnText || "스크린샷 첨부";
      }
    }
  });

  $("#btn-refresh-queue").addEventListener("click", fetchSubmissions);

  const exportBtn = $("#btn-export-matches-json");
  if (exportBtn) {
    exportBtn.addEventListener("click", () => {
      const kstDate = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
      const payload = {
        exportedAt: new Date().toISOString(),
        date: kstDate,
        totalMatches: MATCHES.length,
        matches: MATCHES,
        editHistory: cachedMatchHistoryLog
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `purudang-matches-${kstDate}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`purudang-matches-${kstDate}.json 다운로드 완료`);
    });
  }

  const lightbox = $("#image-lightbox-modal");
  if (lightbox) {
    $("#btn-close-lightbox").addEventListener("click", () => lightbox.close());
    lightbox.addEventListener("click", (e) => {
      if (e.target === lightbox) lightbox.close();
    });
  }

  let activeManualSubId = null;
  const manualModal = $("#manual-parse-modal");

  function buildManualRows(teamKey, count, existing = []) {
    return Array.from({ length: count }, (_, i) => {
      const p = existing[i] || {};
      return `
        <tr data-mp-team="${teamKey}">
          <td><input type="text" data-f="name" list="player-datalist" value="${p.name || ""}" placeholder="닉네임" required /></td>
          <td>
            <select data-f="role">
              <option value="tank" ${p.role === "tank" ? "selected" : ""}>돌격</option>
              <option value="dps" ${!p.role || p.role === "dps" ? "selected" : ""}>공격</option>
              <option value="support" ${p.role === "support" ? "selected" : ""}>지원</option>
            </select>
          </td>
          <td><input type="text" data-f="hero" list="hero-datalist" value="${p.hero || ""}" placeholder="영웅" required /></td>
          <td><input type="number" data-f="elim" min="0" value="${p.elim ?? 0}" required /></td>
          <td><input type="number" data-f="assist" min="0" value="${p.assist ?? 0}" required /></td>
          <td><input type="number" data-f="death" min="0" value="${p.death ?? 0}" required /></td>
          <td><input type="number" data-f="dmg" min="0" value="${p.dmg ?? 0}" required /></td>
          <td><input type="number" data-f="heal" min="0" value="${p.heal ?? 0}" required /></td>
          <td><input type="number" data-f="mit" min="0" value="${p.mit ?? 0}" required /></td>
        </tr>
      `;
    }).join("");
  }

  function renderManualRosters(format, parsed) {
    const count = format === "5v5" ? 5 : 6;
    const blueExisting = parsed ? parsed.blue : [];
    const redExisting = parsed ? parsed.red : [];
    $("#mp-rosters-wrap").innerHTML = `
      <div class="manual-team-box">
        <h4 style="color:var(--op-blue-team)">블루팀 (${count}명)</h4>
        <table class="manual-table">
          <thead><tr><th>플레이어</th><th>포지션</th><th>영웅</th><th>처치</th><th>도움</th><th>죽음</th><th>피해</th><th>치유</th><th>경감</th></tr></thead>
          <tbody>${buildManualRows("blue", count, blueExisting)}</tbody>
        </table>
      </div>
      <div class="manual-team-box">
        <h4 style="color:var(--op-red)">레드팀 (${count}명)</h4>
        <table class="manual-table">
          <thead><tr><th>플레이어</th><th>포지션</th><th>영웅</th><th>처치</th><th>도움</th><th>죽음</th><th>피해</th><th>치유</th><th>경감</th></tr></thead>
          <tbody>${buildManualRows("red", count, redExisting)}</tbody>
        </table>
      </div>
    `;
  }

  function openManualParseModal(sub) {
    activeManualSubId = sub.id;
    $("#manual-parse-img").src = sub.imageUrl;
    $("#mp-map").innerHTML = MAPS.map((m) => `<option value="${m.name}">${m.name} (${m.mode})</option>`).join("");
    $("#hero-datalist").innerHTML = Object.keys(HERO_PORTRAITS || {}).map((h) => `<option value="${h}"></option>`).join("");

    const pm = sub.parsedMatch;
    if (pm) {
      $("#mp-map").value = pm.map;
      $("#mp-format").value = pm.format;
      $("#mp-duration").value = pm.duration;
      $("#mp-winner").value = pm.winner;
    } else {
      $("#mp-format").value = "6v6";
      $("#mp-duration").value = "12:00";
      $("#mp-winner").value = "blue";
    }
    renderManualRosters($("#mp-format").value, pm);
    manualModal.showModal();
  }

  if (manualModal) {
    $("#mp-rosters-wrap").addEventListener("input", (e) => {
      const heroInput = e.target.closest('input[data-f="hero"]');
      if (!heroInput) return;
      const detected = getHeroRole(heroInput.value);
      if (detected) {
        const row = heroInput.closest("tr");
        const roleSelect = row?.querySelector('select[data-f="role"]');
        if (roleSelect) roleSelect.value = detected;
      }
    });

    $("#mp-format").addEventListener("change", () => renderManualRosters($("#mp-format").value, null));
    $("#btn-close-manual-modal").addEventListener("click", () => manualModal.close());
    $("#btn-cancel-manual").addEventListener("click", () => manualModal.close());

    $("#manual-parse-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!activeManualSubId || !requireAdmin("수동 분석 저장")) return;
      const mapName = $("#mp-map").value;
      const mapObj = MAPS.find((m) => m.name === mapName) || MAPS[0];
      const dur = $("#mp-duration").value.trim();
      const [mm, ss] = dur.split(":").map(Number);
      const durationSec = (mm || 0) * 60 + (ss || 0);

      const collectTeam = (teamKey) =>
        [...document.querySelectorAll(`tr[data-mp-team="${teamKey}"]`)].map((tr) => ({
          name: tr.querySelector('[data-f="name"]').value.trim(),
          role: tr.querySelector('[data-f="role"]').value,
          hero: tr.querySelector('[data-f="hero"]').value.trim(),
          elim: Number(tr.querySelector('[data-f="elim"]').value) || 0,
          assist: Number(tr.querySelector('[data-f="assist"]').value) || 0,
          death: Number(tr.querySelector('[data-f="death"]').value) || 0,
          dmg: Number(tr.querySelector('[data-f="dmg"]').value) || 0,
          heal: Number(tr.querySelector('[data-f="heal"]').value) || 0,
          mit: Number(tr.querySelector('[data-f="mit"]').value) || 0
        }));

      const parsedMatch = {
        map: mapObj.name,
        mode: mapObj.mode,
        format: $("#mp-format").value,
        duration: dur,
        durationSec,
        winner: $("#mp-winner").value,
        blue: collectTeam("blue"),
        red: collectTeam("red")
      };

      try {
        const res = await fetch("/api/submissions/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: activeManualSubId, action: "set_parsed", parsedMatch, adminId: "0103", adminPw: "0103" })
        });
        const data = await res.json();
        if (!res.ok) {
          showToast(data.error || "저장에 실패했습니다.");
          return;
        }
        manualModal.close();
        showToast("분석 결과가 저장되었습니다! 승인 버튼을 눌러 반영하세요.");
        await fetchSubmissions();
      } catch {
        showToast("서버 요청 중 오류가 발생했습니다.");
      }
    });
  }

  $("#submission-queue-list").addEventListener("click", async (e) => {
    const zoomImg = e.target.closest("[data-zoom-src]");
    if (zoomImg && lightbox) {
      $("#lightbox-img").src = zoomImg.dataset.zoomSrc;
      $("#lightbox-title").textContent = zoomImg.dataset.zoomTitle || "스크린샷 원본 보기";
      lightbox.showModal();
      return;
    }

    const btn = e.target.closest("[data-sub-action]");
    if (!btn) return;
    if (!requireAdmin("승인/반려/수동분석")) return;
    const item = btn.closest("[data-sub-id]");
    const id = item.dataset.subId;
    const action = btn.dataset.subAction;

    if (action === "ai_parse") {
      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = "AI 분석 중...";
      try {
        const res = await fetch("/api/submissions/ai-parse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, adminId: "0103", adminPw: "0103" })
        });
        const data = await res.json();
        if (!res.ok) {
          showToast(data.error || "AI 분석에 실패했습니다.");
          btn.disabled = false;
          btn.textContent = origText;
          return;
        }
        if (data.submission) {
          const i = cachedSubmissions.findIndex((x) => x.id === id);
          if (i !== -1) cachedSubmissions[i] = data.submission;
          renderSubmissions();
        }
        showToast("AI 분석 완료! 아래 결과를 확인한 뒤 승인 버튼을 눌러주세요.");
      } catch {
        showToast("AI 분석 요청 중 오류가 발생했습니다.");
        btn.disabled = false;
        btn.textContent = origText;
      }
      return;
    }

    if (action === "manual_parse") {
      const sub = cachedSubmissions.find((x) => x.id === id);
      if (sub && manualModal) openManualParseModal(sub);
      return;
    }

    const prevSubmissions = cachedSubmissions.map((x) => ({ ...x }));
    if (action === "delete") {
      cachedSubmissions = cachedSubmissions.filter((x) => x.id !== id);
      renderSubmissions();
    } else if (action === "reject") {
      const target = cachedSubmissions.find((x) => x.id === id);
      if (target) target.status = "rejected";
      renderSubmissions();
    } else if (action === "approve") {
      btn.disabled = true;
      btn.textContent = "승인 중...";
    }

    try {
      const res = await fetch("/api/submissions/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action, adminId: "0103", adminPw: "0103" })
      });
      const data = await res.json();
      if (!res.ok) {
        cachedSubmissions = prevSubmissions;
        renderSubmissions();
        showToast(data.error || "처리에 실패했습니다.");
        return;
      }

      if (action === "approve") {
        if (data.submission) {
          const i = cachedSubmissions.findIndex((x) => x.id === id);
          if (i !== -1) cachedSubmissions[i] = data.submission;
        }
        if (data.match && !MATCHES.some((m) => m.id === data.match.id)) {
          MATCHES.push(data.match);
          state.players = computePlayers();
          state.players.forEach((p) => state.selectedNames.add(p.name));
          renderMvpTile();
          renderPlayerPool();
          renderLeaderboard();
          renderPlayerProfile(state.searchedPlayerName);
          renderMatches();
        }
        renderSubmissions();
      }
      showToast(action === "approve" ? "승인 완료! 전적에 반영되었습니다." : action === "reject" ? "반려 처리되었습니다." : "삭제되었습니다.");
    } catch {
      cachedSubmissions = prevSubmissions;
      renderSubmissions();
      showToast("서버 요청 중 오류가 발생했습니다.");
    }
  });

  $("#submission-queue-list").addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-sub-hero-edit]");
    if (!sel) return;
    if (!requireAdmin("영웅 수정")) return;
    const sub = cachedSubmissions.find((x) => x.id === sel.dataset.subId);
    const teamKey = sel.dataset.team;
    const idx = Number(sel.dataset.idx);
    const player = sub?.parsedMatch?.[teamKey]?.[idx];
    if (!player) return;

    const newHero = sel.value;
    const newRole = getHeroRole(newHero) || player.role;
    player.hero = newHero;
    player.role = newRole;

    try {
      const res = await fetch("/api/submissions/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: sub.id,
          action: "set_parsed",
          parsedMatch: sub.parsedMatch,
          adminId: "0103",
          adminPw: "0103"
        })
      });
      if (!res.ok) {
        showToast("영웅 수정 저장에 실패했습니다.");
        return;
      }
      renderSubmissions();
      showToast(`${player.name}: ${newHero} (${ROLE_META[newRole]?.label || newRole}) 변경됨`);
    } catch {
      showToast("서버 요청 중 오류가 발생했습니다.");
    }
  });

  $("#matches-container").addEventListener("change", (e) => {
    const sel = e.target.closest("[data-match-hero-edit]");
    if (!sel) return;
    if (!requireAdmin("경기 영웅 수정")) return;
    const matchId = sel.dataset.matchId;
    const teamKey = sel.dataset.team;
    const idx = Number(sel.dataset.idx);
    const matchObj = MATCHES.find((m) => String(m.id) === String(matchId));
    const player = matchObj?.[teamKey]?.[idx];
    if (!player) return;

    const newHero = sel.value;
    const newRole = getHeroRole(newHero) || player.role;
    player.hero = newHero;
    player.role = newRole;

    const mKey = String(matchId);
    if (!pendingMatchEdits.has(mKey)) pendingMatchEdits.set(mKey, new Map());
    pendingMatchEdits.get(mKey).set(`${teamKey}:${idx}`, {
      team: teamKey,
      playerIndex: idx,
      hero: newHero,
      role: newRole
    });

    renderMatches();
  });

  $("#matches-container").addEventListener("click", async (e) => {
    const saveBtn = e.target.closest("[data-save-match]");
    if (!saveBtn) return;
    if (!requireAdmin("경기 저장")) return;
    const matchId = String(saveBtn.dataset.saveMatch);
    const matchObj = MATCHES.find((m) => String(m.id) === matchId);
    if (!matchObj) return;

    const dirtyMap = pendingMatchEdits.get(matchId);
    const changes = dirtyMap
      ? Array.from(dirtyMap.values())
      : [
          ...matchObj.blue.map((p, idx) => ({ team: "blue", playerIndex: idx, hero: p.hero, role: p.role })),
          ...matchObj.red.map((p, idx) => ({ team: "red", playerIndex: idx, hero: p.hero, role: p.role }))
        ];

    saveBtn.disabled = true;
    saveBtn.textContent = "저장 중...";

    try {
      const res = await fetch("/api/matches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          matchId,
          changes,
          adminId: "0103",
          adminPw: "0103"
        })
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "저장에 실패했습니다.");
        saveBtn.disabled = false;
        saveBtn.textContent = `저장 (${changes.length})`;
        return;
      }

      if (Array.isArray(data.historyLog)) {
        cachedMatchHistoryLog = data.historyLog;
      }
      pendingMatchEdits.delete(matchId);

      state.players = computePlayers();
      state.players.forEach((p) => state.selectedNames.add(p.name));
      renderMvpTile();
      renderPlayerPool();
      renderLeaderboard();
      renderPlayerProfile(state.searchedPlayerName);
      renderMatches();

      showToast(`#${matchId} ${matchObj.map} 저장 완료! (${data.date || "오늘"} 데이터 누적 저장됨)`);
    } catch {
      showToast("서버 요청 중 오류가 발생했습니다.");
      saveBtn.disabled = false;
      saveBtn.textContent = "저장";
    }
  });

  fetchSubmissions();
  loadExtraMatchesAndRefresh();
}

// ==========================================
// 12. Player Detail Modal (Legacy fallback)
// ==========================================
function openPlayerModal(name) {
  const p = state.players.find((x) => x.name === name);
  if (!p) return;

  const dialog = $("#player-modal");
  $("#modal-player-tier").className = `tier-badge tier-${p.tier}`;
  $("#modal-player-tier").textContent = tierLabel(p.tier);
  $("#modal-player-name").textContent = p.name;
  $("#modal-player-sub").textContent = `${ROLE_META[p.mainRole].label} 주력 · 모스트: ${p.topHeroes.join(", ")}`;

  $("#modal-player-body").innerHTML = `
    <div class="modal-stat-grid">
      <div class="modal-stat-box"><span>OP Score</span><strong>${p.opScore.toFixed(1)}</strong></div>
      <div class="modal-stat-box"><span>전적 (승률)</span><strong>${p.wins}승 ${p.losses}패 (${p.winRate.toFixed(0)}%)</strong></div>
      <div class="modal-stat-box"><span>평균 KDA</span><strong>${p.kda.toFixed(2)}</strong></div>
      <div class="modal-stat-box"><span>분당 피해 / 치유</span><strong>${Math.round(p.dmgPerMin).toLocaleString()} / ${Math.round(p.healPerMin).toLocaleString()}</strong></div>
    </div>
    <div class="table-wrapper">
      <table class="match-player-table">
        <thead>
          <tr>
            <th>전장</th>
            <th>결과</th>
            <th>영웅</th>
            <th>K/A/D</th>
            <th>피해</th>
            <th>치유</th>
            <th>경감</th>
          </tr>
        </thead>
        <tbody>
          ${p.history
            .map(
              (h) => `
            <tr>
              <td><strong>${h.map}</strong> (${h.duration})</td>
              <td><strong style="color: ${h.won ? "var(--op-blue-team)" : "var(--op-red)"}">${h.won ? "승" : "패"}</strong></td>
              <td>${roleBadgeHTML(h.role)} ${h.hero}</td>
              <td>${h.elim}/${h.assist}/${h.death}</td>
              <td>${h.dmg.toLocaleString()}</td>
              <td>${h.heal.toLocaleString()}</td>
              <td>${h.mit.toLocaleString()}</td>
            </tr>
          `
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;

  dialog.showModal();
}

function initModal() {
  const dialog = $("#player-modal");
  $("#btn-close-modal").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
}

// ==========================================
// Boot
// ==========================================
initThemeToggle();
initAdminAuth();
initTabs();
renderMvpTile();
renderPlayerPool();
initPoolEvents();
initTeamRandomizer();
initMapRandomizer();
initLeaderboard();
initPlayerSearch();
renderMatches();
initMatchUploads();
initModal();
// Run initial balanced preview on boot so Bento looks populated immediately
generateTeams();
