import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { apps } from "./core/apps";
import { startBrainOS } from "./core/runtime";
import "./index.css";
import { registerBuiltinModules } from "./modules";

registerBuiltinModules();
// After the built-in ones, so an installed app can never take a built-in id.
void apps.loadInstalled();
startBrainOS();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
