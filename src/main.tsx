import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { startBrainOS } from "./core/runtime";
import "./index.css";
import { registerBuiltinModules } from "./modules";

registerBuiltinModules();
startBrainOS();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
