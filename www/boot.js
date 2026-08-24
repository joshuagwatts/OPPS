import { boot } from "./app.js";

boot().catch((e) => {
  const v = document.getElementById("view");
  if (v) v.textContent = String(e.message || e);
});
