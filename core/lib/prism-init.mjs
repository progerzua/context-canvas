// Initialize Prism core in Node before any language component is evaluated.
// Sets Prism.manual = true so no browser auto-highlight hook can ever attach.
import Prism from "prismjs/components/prism-core.js";

Prism.manual = true;
globalThis.Prism = Prism;

export default Prism;
