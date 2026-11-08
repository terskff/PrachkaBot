import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import LaundryPreview from "./LaundryPreview";
import "./preview.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode><LaundryPreview local /></StrictMode>,
);
