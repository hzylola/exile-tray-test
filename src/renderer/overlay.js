const layer = document.getElementById("layer");

window.exileOverlay.onUpdate((payload) => {
  if (payload && payload.keepBadges) {
    if (Object.prototype.hasOwnProperty.call(payload, "hint")) {
      const old = layer.querySelector(".target-hint");
      if (old) old.remove();
      if (payload.hint) {
        const hint = document.createElement("div");
        hint.className = "pill target-hint";
        hint.textContent = payload.hint;
        layer.appendChild(hint);
      }
    }
    if (Object.prototype.hasOwnProperty.call(payload, "notice")) {
      const oldNotice = layer.querySelector(".state-notice");
      if (oldNotice) oldNotice.remove();
      if (payload.notice) {
        const notice = document.createElement("div");
        notice.className = "pill state-notice";
        notice.textContent = payload.notice;
        layer.appendChild(notice);
      }
    }
    const paintId = payload.paintId;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.exileOverlay.painted(paintId);
      });
    });
    return;
  }
  layer.innerHTML = "";
  if (payload && !payload.clear) {
    if (payload.scanning) {
      const pill = document.createElement("div");
      pill.className = "pill scanning";
      pill.textContent = "Scanning…";
      layer.appendChild(pill);
    }
    if (!payload.scanning && (!payload.found || !payload.badges || payload.badges.length === 0)) {
      const pill = document.createElement("div");
      pill.className = "pill";
      pill.textContent = payload.status || "Runeshape panel not found";
      layer.appendChild(pill);
    }
    const drawn = [];
    for (const badge of payload.badges || []) {
      const node = renderBadge(badge);
      layer.appendChild(node);
      drawn.push({ node, badge });
    }
    separateBottomBadges(drawn);
  }
  const paintId = payload && payload.paintId;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      window.exileOverlay.painted(paintId);
    });
  });
});

function renderBadge(badge) {
  const anchor = document.createElement("div");
  anchor.className = "anchor";
  anchor.style.left = `${Math.max(0, badge.x * 100)}%`;
  anchor.style.top = `${Math.max(0, badge.y * 100)}%`;
  if (badge.placement === "bottom") anchor.classList.add("bottom");
  if (badge.rumour) anchor.classList.add("rumour");
  const range = Boolean(badge.low && badge.high && !badge.placeholder);
  const unsure = badge.placement === "bottom" && badge.priceText === "?";
  const label = !unsure && !badge.placeholder && (badge.label || badge.priceText === "No poe.ninja data" || badge.priceText === "Not tradeable" || badge.priceText === "?");
  const plain = badge.placeholder || label || unsure;
  const sizePx = range || plain ? 13 : (badge.sizePx || 13);
  if (range) {
    const node = document.createElement("div");
    node.className = "gamble";
    node.appendChild(endBadge(badge.low, sizePx, false));
    const dash = document.createElement("span");
    dash.className = "dash";
    dash.textContent = "–";
    node.appendChild(dash);
    node.appendChild(endBadge(badge.high, sizePx, false));
    if (badge.recommended) {
      node.classList.add("recommended");
      const star = document.createElement("span");
      star.className = "star";
      star.textContent = "★";
      node.appendChild(star);
    }
    anchor.appendChild(node);
    return anchor;
  }
  const node = document.createElement("div");
  if (unsure) {
    node.className = "badge placeholder";
    node.textContent = "?";
    anchor.appendChild(node);
    return anchor;
  }
  if (label) {
    const kind = badge.label === "not-tradeable" || badge.priceText === "Not tradeable" ? "not-tradeable" : "no-data";
    node.className = `badge label label-${kind}${badge.recommended ? " recommended" : ""}`;
    node.textContent = kind === "not-tradeable" ? "Not tradeable" : "No poe.ninja data";
    if (badge.recommended) {
      const star = document.createElement("span");
      star.className = "star";
      star.textContent = "★";
      node.appendChild(star);
    }
    anchor.appendChild(node);
    return anchor;
  }
  const tier = badge.tier && badge.tier !== "plain" ? ` tier-${badge.tier}` : "";
  const pending = badge.placeholder ? " placeholder" : "";
  const size = sizePx === 13 ? "" : ` size-${sizePx}`;
  node.className = `badge${tier}${pending}${size}${badge.recommended ? " recommended" : ""}${badge.rumour ? " rumour" : ""}`;
  node.textContent = badge.placeholder ? "…" : badge.priceText;
  if (badge.recommended) {
    const star = document.createElement("span");
    star.className = "star";
    star.textContent = "★";
    node.appendChild(star);
  }
  anchor.appendChild(node);
  if (!plain && badge.trend) {
    const mark = document.createElement("span");
    mark.className = `t ${badge.trend}`;
    mark.textContent = badge.trend === "up" ? "▲" : badge.trend === "down" ? "▼" : "–";
    anchor.appendChild(mark);
  }
  return anchor;
}

function separateBottomBadges(drawn) {
  const bottoms = drawn.filter((entry) => entry.badge.placement === "bottom");
  if (!bottoms.length) return;
  const apply = () => {
    const hostWidth = layer.clientWidth || window.innerWidth;
    const hostHeight = layer.clientHeight || window.innerHeight;
    const boxes = bottoms.map((entry) => {
      const rect = entry.node.getBoundingClientRect();
      const host = layer.getBoundingClientRect();
      return {
        entry,
        x: rect.left - host.left + rect.width / 2,
        y: rect.bottom - host.top,
        width: rect.width,
        height: rect.height,
      };
    });
    boxes.sort((a, b) => a.y - b.y || a.x - b.x);
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 1; i < boxes.length; i++) {
        const prev = boxes[i - 1];
        const current = boxes[i];
        if (Math.abs(prev.y - current.y) > Math.max(prev.height, current.height)) continue;
        const overlap = prev.x + prev.width / 2 + 4 - (current.x - current.width / 2);
        if (overlap <= 0) continue;
        prev.x -= overlap / 2;
        current.x += overlap / 2;
      }
      for (const box of boxes) {
        const half = box.width / 2;
        box.x = Math.min(hostWidth - half - 2, Math.max(half + 2, box.x));
        box.y = Math.min(hostHeight - 2, Math.max(box.height + 2, box.y));
        box.entry.node.style.left = `${(box.x / hostWidth) * 100}%`;
        box.entry.node.style.top = `${(box.y / hostHeight) * 100}%`;
        box.entry.node.style.transform = "translate(-50%, calc(-100% - 1px))";
      }
    }
  };
  apply();
  requestAnimationFrame(apply);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(apply);
}

function endBadge(end, sizePx, compact) {
  const node = document.createElement("span");
  const tier = end.tier && end.tier !== "plain" ? ` tier-${end.tier}` : "";
  node.className = `badge${tier}`;
  if (compact && sizePx) node.style.fontSize = `${sizePx}px`;
  node.textContent = end.text;
  return node;
}
