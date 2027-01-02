// Starts the site: sign-in first, then the tool the address asks for. Shared plans open without signing in.
import { initStore } from "./services/store.js";
import { signInThen } from "./ui/auth.js";
import { initSheetView, showSharedPlan } from "../tools/dpv/ui/sheet-view.js";
import { startTools } from "./ui/tool-menu.js";

const shareToken = new URLSearchParams(location.search).get("share");

initSheetView();
await initStore();
if (shareToken !== null) showSharedPlan(shareToken);
else signInThen(startTools);
