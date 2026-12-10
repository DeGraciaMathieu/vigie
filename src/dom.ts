import { t } from "./i18n";

type Child = Node | string | null | undefined | false;

/** Petit utilitaire pour créer des éléments sans framework. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === false || value === null) continue;
    if (key.startsWith("on") && typeof value === "function") {
      element.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key === "class") {
      element.className = String(value);
    } else if (value === true) {
      element.setAttribute(key, "");
    } else {
      element.setAttribute(key, String(value));
    }
  }
  append(element, ...children);
  return element;
}

export function append(parent: Element, ...children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
}

/** Chevron des dossiers, partagé par l'arborescence et la vue Arbo des changements. */
export const chevron = (open: boolean) =>
  `<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="${open ? "M6 9l6 6 6-6" : "M9 6l6 6-6 6"}"/></svg>`;

export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function dirname(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${t.bytes}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${t.kilobytes}`;
  return `${(bytes / 1024 / 1024).toFixed(1)} ${t.megabytes}`;
}

/** Met en évidence `query` (sans tenir compte de la casse) dans `text`. */
export function highlight(text: string, query: string): Node[] {
  if (!query) return [document.createTextNode(text)];
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  const nodes: Node[] = [];
  let from = 0;
  let index = lower.indexOf(needle);
  while (index !== -1) {
    nodes.push(document.createTextNode(text.slice(from, index)));
    nodes.push(h("mark", {}, text.slice(index, index + needle.length)));
    from = index + needle.length;
    index = lower.indexOf(needle, from);
  }
  nodes.push(document.createTextNode(text.slice(from)));
  return nodes;
}

export const isMac = navigator.platform.toUpperCase().includes("MAC");
export const modKey = isMac ? "⌘" : "Ctrl+";

export function isMod(event: KeyboardEvent | MouseEvent): boolean {
  return isMac ? event.metaKey : event.ctrlKey;
}

let toastTimer: number | undefined;

export interface MenuItem {
  label: string;
  disabled?: boolean;
  run: () => void;
}

/** Menu contextuel sous la souris ; se ferme au choix, au clic ailleurs ou avec Échap. */
export function contextMenu(event: MouseEvent, items: MenuItem[]): void {
  event.preventDefault();
  document.querySelector(".context-menu")?.remove();
  const menu = h("div", { class: "context-menu", role: "menu" });
  const close = () => {
    menu.remove();
    document.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("blur", close);
  };
  const onPointerDown = (pointerEvent: PointerEvent) => {
    if (!menu.contains(pointerEvent.target as Node)) close();
  };
  const onKeyDown = (keyEvent: KeyboardEvent) => {
    if (keyEvent.key === "Escape") close();
  };
  for (const item of items) {
    const button = h("button", { class: "menu-option", role: "menuitem", disabled: item.disabled }, item.label);
    button.addEventListener("click", () => {
      close();
      item.run();
    });
    menu.append(button);
  }
  document.body.append(menu);
  // Le menu reste dans la fenêtre même quand on clique près d'un bord.
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(event.clientX, window.innerWidth - width - 4)}px`;
  menu.style.top = `${Math.min(event.clientY, window.innerHeight - height - 4)}px`;
  document.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("blur", close);
}

export function toast(message: string): void {
  let element = document.querySelector<HTMLElement>(".toast");
  if (!element) {
    element = h("div", { class: "toast", role: "status" });
    document.body.append(element);
  }
  element.textContent = message;
  element.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => element?.classList.remove("visible"), 2600);
}
