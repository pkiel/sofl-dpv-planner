// "Generate pragmatic tables": asks for the range of depths and times, shows the cards and saves them as a PDF.
import { html, nothing } from "../../../shared/lib/dom.js";
import { layoutCards } from "../core/card.js";
import { pdfFile } from "../core/pdf.js";
import { gasLabel, readSetup, readTables } from "../core/setup.js";
import { pragmaticTables } from "../core/tables.js";
import { cardPreview } from "./card-preview.js";
import { numberField, selectField } from "./fields.js";

let cards = null; // { pages, name } once generated
let error = "";

/** Call when the dialog opens: the cards may be from other gases. */
export function resetTables() {
  cards = null;
  error = "";
}

function generate(setup) {
  resetTables();
  try {
    const plan = readSetup(setup);
    const options = readTables(setup.tables);
    const pages = layoutCards(pragmaticTables(plan, options), options);
    const mix = gasLabel(plan.dives[0].bottomGas).replace("/", "-").replace("%", "");
    const depths = [options.depths[0], options.depths.at(-1)].join("-");
    cards = { pages, name: `deco-${plan.ccr ? "ccr" : "oc"}-${mix}-${depths}ft.pdf` };
  } catch (err) {
    error = err.message;
  }
}

/** Phones get the share sheet (Save to Files, Print, Messages...), computers a download. */
async function savePdf({ pages, name }) {
  const file = new File([pdfFile(pages, name.replace(".pdf", ""))], name, { type: "application/pdf" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file] });
    } catch (err) {
      if (err.name === "AbortError") return; // closed the share sheet
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** setup.tables is edited in place. changed() redraws the page. */
export function tablesDialog(setup, changed) {
  const { tables } = setup;
  const edited = () => {
    resetTables(); // the cards on screen no longer match
    changed();
  };
  const field = (label, key) => numberField(label, tables, key, edited);
  const ccr = setup.rig === "ccr";
  const submit = e => {
    e.preventDefault();
    generate(setup);
    changed();
  };
  return html`
    <dialog id="deco-tables" class="share-dialog">
      <button type="button" class="icon-x share-close" aria-label="Close" @click=${e => e.target.closest("dialog").close()}>×</button>
      <h2>Pragmatic tables</h2>
      <p class="muted small">Printable A6 cards with the stops evened out into a few rows, the same total deco, min gas and deco gas. They use the gases and settings of ${setup.dives.length > 1 ? "dive 1" : "your dive"}, as a first dive, with 10 ft stops and the last one at 20 ft.</p>
      <form @submit=${submit}>
        <div class="row deco-range">${field("Depth from (ft)", "depthFrom")} ${field("to", "depthTo")} ${field("every", "depthStep")}</div>
        <div class="row deco-range">${field("Time from (min)", "timeFrom")} ${field("to", "timeTo")} ${field("every", "timeStep")}</div>
        ${ccr ? html`<div class="row">${selectField("Cards", tables, "print", { both: "Loop and bailout", loop: "Loop only", bailout: "Bailout only" }, edited)}</div>` : nothing}
        <details>
          <summary>Card options</summary>
          <div class="row">
            ${field("Depths per page", "perPage")}
            ${selectField("Page", tables, "orientation", { portrait: "Portrait", landscape: "Landscape" }, edited)}
            ${field("Extra deep row after (min)", "deepLimit")}
            ${field("Circle up to (cu ft)", "smallBottle")} ${field("Diamond over (cu ft)", "largeBottle")}
            ${field("Ascent to first stop (ft/min)", "fastRate")} ${field("Ascent from last stop (ft/min)", "slowRate")}
          </div>
        </details>
        <div class="actions-row">
          <button class="btn ${cards ? "ghost" : ""}" type="submit">Generate</button>
          ${cards ? html`<button class="btn" type="button" @click=${() => savePdf(cards)}>Save PDF</button>` : nothing}
          <span class="msg">${error}</span>
        </div>
      </form>
      ${
        cards
          ? html`
            <p class="hint deco-hint">Each row is the minutes at every stop in it. MG is min gas${ccr ? " (deep bailout)" : " for two divers"} in cu ft. A circle means that deco gas fits ${tables.smallBottle} cu ft, a diamond that it needs more than ${tables.largeBottle}.</p>
            <div class="deco-cards">${cards.pages.map(cardPreview)}</div>`
          : nothing
      }
    </dialog>`;
}
