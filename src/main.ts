import "./style.css";

// Navigation lives outside #app so individual labs can replace their own content.
const labs = [
  ["Physical", ""], ["Gravity", "gravity"], ["Matrix", "matrix"],
  ["Geometric", "geometric"], ["Internal Geometry", "internal-geometry"],
  ["Chemical Field", "chemical-field"], ["Compartment", "compartment"],
  ["Chemistry", "chemistry"], ["Planet", "planet"],
  ["Protocell", "protocell"], ["Collision", "collision"], ["Surface", "surface"],
  ["World", "world"],
] as const;
const experiment = new URLSearchParams(window.location.search).get("experiment") ?? "";
const nav = document.createElement("nav");
nav.setAttribute("aria-label", "EXEGESIS laboratories");
nav.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;padding:12px 16px;background:#101b2c;border-bottom:1px solid #40516b;";
for (const [label, id] of labs) {
  const link = document.createElement("a");
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("experiment", id);
  else url.searchParams.delete("experiment");
  link.href = url.toString();
  link.textContent = label;
  if (experiment === id) link.setAttribute("aria-current", "page");
  link.style.cssText = `padding:7px 10px;border-radius:6px;border:1px solid ${experiment === id ? "#ffc857" : "#526580"};color:#f4f7ff;background:${experiment === id ? "#394e69" : "#1b2a40"};text-decoration:none;font:14px system-ui,sans-serif;`;
  nav.appendChild(link);
}
document.body.prepend(nav);

if (experiment === "gravity") {
  void import("./gravity/view");
} else if (experiment === "matrix") {
  void import("./matrix/view");
} else if (experiment === "geometric") {
  void import("./geometric/view");
} else if (experiment === "internal-geometry") {
  void import("./geometric/internal-lab");
} else if (experiment === "chemical-field") {
  void import("./geometric/chemical-field-lab");
} else if (experiment === "compartment") {
  void import("./geometric/compartment-lab");
} else if (experiment === "chemistry") {
  void import("./chemistry/view");
} else if (experiment === "planet") {
  void import("./planet/view");
} else if (experiment === "protocell") {
  void import("./protocell/view");
} else if (experiment === "collision") {
  void import("./collision/view");
} else if (experiment === "surface") {
  void import("./surface/view");
} else if (experiment === "world") {
  void import("./world/view");
} else {
  void import("./cloud");
}
