import "./style.css";

if (new URLSearchParams(window.location.search).get("experiment") === "gravity") {
  void import("./gravity/view");
} else {
  void import("./cloud");
}
