"use strict";
const desktop = window.prodspanDesktop;
const byId = (id) => document.getElementById(id);
const field = byId("server");
const useOrigin = byId("use-origin");
const localHelp = byId("local-help");
const copyCommand = byId("copy-command");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let initial;
let current;
let busy = false;
let switching = false;

function display(id) {
  current = id;
  byId("forget").hidden = !(initial?.server && ["address", "offline"].includes(id));
  byId(id).hidden = false;
  window.scrollTo(0, 0);
  if (id === "address") {
    byId("cancel").textContent = initial.view === "change" ? "Cancel" : "Back";
    if (localHelp.open) {
      localHelp.querySelector("summary").focus();
      return;
    }
    field.focus({ preventScroll: true });
    field.select();
  } else {
    byId(id).querySelector("h1").focus({ preventScroll: true });
  }
}

async function move(id) {
  if (busy || switching) return;
  switching = true;
  const old = byId(current);
  old.inert = true;
  const fadeOnly = reduced.matches;
  const animation = old.animate(
    [
      { opacity: 1 },
      fadeOnly ? { opacity: 0 } : { opacity: 0, transform: "translateY(-12px)", filter: "blur(4px)" },
    ],
    { duration: fadeOnly ? 100 : 150, easing: "ease-out", fill: "forwards" },
  );
  await animation.finished.catch(() => {});
  animation.cancel();
  old.hidden = true;
  old.inert = false;
  display(id);
  switching = false;
}

function resetError() {
  field.removeAttribute("aria-invalid");
  byId("failure").textContent = "";
  useOrigin.hidden = true;
  useOrigin.textContent = "";
}
function back() {
  if (busy || switching) return;
  if (initial.view === "change") return desktop.cancel();
  resetError();
  localHelp.open = false;
  move(initial.view);
}

async function connect(url) {
  if (busy || switching) return;
  busy = true;
  resetError();
  const offline = current === "offline";
  const button = byId(offline ? "retry" : "connect");
  const caption = button.textContent;
  button.textContent = "Connecting…";
  document.querySelectorAll("button,input").forEach((control) => {
    control.disabled = true;
  });
  byId(current).setAttribute("aria-busy", "true");
  try {
    const result = await desktop.connect(url);
    if (!result.ok) {
      const error = result.message || "Check your server address and try again.";
      byId(offline ? "reason" : "failure").textContent = error;
      if (!offline) {
        field.setAttribute("aria-invalid", "true");
        offerOrigin();
      }
    }
  } catch {
    byId(offline ? "reason" : "failure").textContent = "The connection was interrupted. Please try again.";
  } finally {
    busy = false;
    button.textContent = caption;
    byId(current).removeAttribute("aria-busy");
    document.querySelectorAll("button,input").forEach((control) => {
      control.disabled = false;
    });
    (offline ? button : field).focus();
  }
}

byId("get-started").onclick = byId("change").onclick = () => move("address");
byId("need-link").onclick = () => {
  localHelp.open = true;
  move("address");
};
byId("cancel").onclick = back;
byId("retry").onclick = () => connect(initial.server);
byId("forget").onclick = () => desktop.forget();
byId("reload").onclick = () => location.reload();
byId("local").onclick = () => {
  field.value = "http://localhost:3000";
  resetError();
  localHelp.open = false;
  field.focus();
};
// Offer an edit for a pasted deep link. Never submit it or follow a link
// automatically. The main process still validates the chosen address.
function offerOrigin() {
  const value = field.value.trim();
  if (!/^https?:\/\//i.test(value) || /[\\\s]/.test(value)) return;
  try {
    const address = new URL(value);
    if (address.username || address.password || /^https?:\/\/[^/]*@/i.test(value)) return;
    if (!address.search && !address.hash && /^\/(overview\/?)?$/.test(address.pathname)) return;
    useOrigin.textContent = "Use " + address.origin;
    useOrigin.hidden = false;
    useOrigin.onclick = () => {
      field.value = address.origin;
      resetError();
      field.focus();
    };
  } catch {
    /* The main process handles invalid addresses on submit. */
  }
}
field.oninput = () => {
  resetError();
  offerOrigin();
};
let copiedTimer;
copyCommand.onclick = async () => {
  if (busy) return;
  clearTimeout(copiedTimer);
  try {
    await desktop.copyLocalCommand();
    copyCommand.dataset.copied = "true";
    copyCommand.querySelector("span").textContent = "Copied";
    byId("copy-status").textContent = "Command copied";
  } catch {
    const selection = window.getSelection();
    selection.selectAllChildren(document.querySelector(".command code"));
    byId("copy-status").textContent = "Use your keyboard to copy the selected command.";
  }
  copiedTimer = setTimeout(() => {
    delete copyCommand.dataset.copied;
    copyCommand.querySelector("span").textContent = "Copy";
    byId("copy-status").textContent = "";
  }, 2400);
};
field.form.onsubmit = (event) => {
  event.preventDefault();
  if (!useOrigin.hidden) {
    field.setAttribute("aria-invalid", "true");
    byId("failure").textContent = "This link opens a page. Check the workspace address below before using it.";
    useOrigin.focus();
    return;
  }
  connect(field.value.trim());
};
document.addEventListener("keydown", (event) => {
  if (event.isComposing || event.defaultPrevented) return;
  if (current === "address" && event.key === "Escape") {
    if (localHelp.open) {
      localHelp.open = false;
      localHelp.querySelector("summary").focus();
    } else back();
  } else if (event.key === "Enter" && event.target.tagName === "H1") {
    if (current === "welcome") byId("get-started").click();
    if (current === "offline") byId("retry").click();
  }
});

// The local welcome uses the same 3D poses and facial animation as the workspace.
for (const figure of document.querySelectorAll(".actor")) {
  figure.append(byId("actor").content.cloneNode(true));
  let pending = 0;
  async function perform() {
    if (reduced.matches || figure.closest("[hidden]")) return;
    const image = new Image();
    image.src = "../assets/" + figure.dataset.figure + "-act.webp";
    try {
      await image.decode();
    } catch {
      return;
    }
    if (reduced.matches || figure.closest("[hidden]")) return;
    figure.style.setProperty("--gesture", 'url("' + image.src + '")');
    figure.dataset.reaction = "play";
  }
  function cancel() {
    clearTimeout(pending);
  }
  figure.addEventListener("pointerenter", (e) => {
    if (e.pointerType !== "touch" && !reduced.matches) pending = setTimeout(perform, 165);
  });
  figure.addEventListener("pointerleave", cancel);
  figure.addEventListener("pointercancel", cancel);
  figure.addEventListener("click", () => {
    cancel();
    void perform();
  });
  figure.addEventListener("animationend", (event) => {
    if (event.animationName === "crew-sculpt") delete figure.dataset.reaction;
  });
  reduced.addEventListener("change", () => {
    cancel();
    delete figure.dataset.reaction;
  });
}

// Coalesce pointer motion and paint the pre-rendered angles only on the local welcome screen.
const group = document.querySelector(".ensemble");
const actors = Array.from(group.querySelectorAll(".helper-body"));
let frame = 0;
function follow(event) {
  cancelAnimationFrame(frame);
  if (reduced.matches || event.pointerType === "touch" || event.type !== "pointermove") {
    for (const actor of actors) actor.removeAttribute("style");
    return;
  }
  frame = requestAnimationFrame(() => {
    const bounds = actors.map((actor) => actor.getBoundingClientRect());
    bounds.forEach(({ x, y, width, height }, index) => {
      if (!width) return;
      const dx = Math.tanh((event.clientX - x - width / 2) / width);
      const dy = Math.tanh((event.clientY - y - height / 2) / height);
      const actor = actors[index];
      actor.style.backgroundPosition = (Math.round(6 + dx * 6) * 100) / 12 + "% 50%";
      actor.style.setProperty("--look-x", dx * 22 + "%");
      actor.style.setProperty("--look-y", dy * 14 + "%");
    });
  });
}
for (const event of ["pointermove", "pointerleave", "pointercancel"]) group.addEventListener(event, follow);
reduced.addEventListener("change", follow);

async function boot() {
  try {
    initial = await desktop.state();
    byId("terminal").textContent = initial.platform === "win32" ? "PowerShell" : "Terminal";
    document.querySelector("footer").textContent = "ProdSpan " + initial.version;
    field.value = initial.server;
    document.querySelectorAll(".host").forEach((p) => {
      p.textContent = initial.server;
    });
    byId("reason").textContent = initial.message || "Check your network or VPN, then try again.";
    display(initial.view === "change" ? "address" : initial.view);
  } catch {
    display("unavailable");
  }
}
boot();
