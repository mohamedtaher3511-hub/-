import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App.tsx";
import "./index.css";
import { isNativeApp } from "./lib/apiConfig.ts";
import { configureNativeChrome } from "./lib/native.ts";

// Only register the web Service Worker outside the bundled Capacitor WebView.
if (!isNativeApp()) {
  registerSW({ immediate: true });
} else {
  void configureNativeChrome();
}

createRoot(document.getElementById("root")!).render(<App />);
