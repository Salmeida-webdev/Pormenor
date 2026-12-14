window.PORMENOR_API_BASE = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? "http://127.0.0.1:8787"
  : "https://pormenor-api.aresta-mobilidade.workers.dev";
