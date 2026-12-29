import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import ErrorBoundary from "./ErrorBoundary";
import "./index.css";

// When a new version takes over, reload the next time the app is in the
// background so nobody loses what they are typing.
if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
  let updateReady = false;
  const reloadIfHidden = () => {
    if (updateReady && document.visibilityState === "hidden") window.location.reload();
  };
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    updateReady = true;
    reloadIfHidden();
  });
  document.addEventListener("visibilitychange", reloadIfHidden);
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);