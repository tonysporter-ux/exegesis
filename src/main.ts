import "./style.css";

const experiment = new URLSearchParams(window.location.search).get("experiment");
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
} else {
  void import("./cloud");
}
