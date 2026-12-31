import { createRoot } from "react-dom/client";
import { NuqsAdapter, enableHistorySync } from "nuqs/adapters/react";
// The web layout owns global fonts, design tokens and stylesheet ordering.
import "../../../apps/web/src/app/layout";
import Workspace from "../../../apps/web/src/workspace";

if (location.pathname === "/") history.replaceState(null, "", "/overview" + location.search + location.hash);
enableHistorySync();
const params = new URLSearchParams(location.search);
for (const [key, options] of Object.entries({ theme: ["dark", "light"], density: ["compact", "brief"] })) {
  const values = [params.get(key), localStorage.getItem("prodspan." + key)];
  document.documentElement.dataset[key] = values.find((v) => options.includes(v)) || options[0];
}

createRoot(document.getElementById("workspace")).render(
  <NuqsAdapter>
    <Workspace />
  </NuqsAdapter>,
);
