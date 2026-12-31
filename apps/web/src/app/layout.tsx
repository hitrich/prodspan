import type { Metadata } from "next";
import type { ReactNode } from "react";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "@loreanai/chrome-ui/styles.css";
import "@prodspan/ui/theme.css";
import "./styles.css";
import "../core/overview.css";
import "../core/signals.css";
import "../core/evidence.css";
import "../product/controls.css";
import "../helpers/character.css";
import "../helpers/companions.css";
import "./interactions.css";
import "../workspace-tools.css";
import "../guidance.css";
import "../onboarding.css";
import "../journey-choice.css";
import "../product/studio.css";
import "./workspace-finish.css";

export const metadata: Metadata = {
  title: "ProdSpan",
  description: "Find customer problems and decide what to improve next",
  icons: { icon: "/mark.png", apple: "/mark.png" },
};
// Run before hydration. A failed Next stylesheet can report its error before the
// body script exists. At window load, check the links that missed the listener.
// Reusing the link keeps stylesheet order and leaves the user's draft intact.
const bootstrap = `(() => {
  const root = document.documentElement;
  const retried = new WeakSet();
  // Chromium can leave an unreadable CSSStyleSheet attached after a network error.
  function loaded(link) {
    try { return !!link.sheet?.cssRules; } catch { return false; }
  }
  function recover(link) {
    if (!(link instanceof HTMLLinkElement) || link.rel !== 'stylesheet' || link.disabled || retried.has(link)) return;
    const href = link.getAttribute('href');
    if (!href?.startsWith('/_next/static/') || loaded(link)) return;
    retried.add(link);
    setTimeout(() => {
      if (!link.isConnected || link.disabled || link.getAttribute('href') !== href || loaded(link)) return;
      link.removeAttribute('href');
      link.setAttribute('href', href);
    }, 250);
  }
  addEventListener('error', e => {
    if (e.target instanceof HTMLScriptElement && e.target.src.includes('/_next/static/')) root.dataset.bootError = '';
    else recover(e.target);
  }, true);
  addEventListener('load', () => document.querySelectorAll('link[rel="stylesheet"]').forEach(recover), { once: true });
  setTimeout(() => { if (document.querySelector('.boot')) root.dataset.bootError = ''; }, 10000);
  try {
    const params = new URLSearchParams(location.search);
    for (const key of ['theme', 'density']) {
      const options = key === 'theme' ? ['dark', 'light'] : ['compact', 'brief'];
      const saved = localStorage.getItem('prodspan.' + key);
      root.dataset[key] = [params.get(key), saved].find(value => options.includes(value)) || options[0];
    }
  } catch {}
})();`;

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: bootstrap }} />
        <NuqsAdapter>{children}</NuqsAdapter>
      </body>
    </html>
  );
}
