/*
 * Shared by the shop's server page, which puts the script in its HTML, and
 * ShopExplorer, which clears the attribute. Not in the explorer's own file:
 * that one is a client module, and the server needs the script as a string.
 */

/**
 * Set on <html> by SHOP_PENDING_SCRIPT, before the first paint of a shop URL
 * whose query string narrows the page: it hides the prerendered products and
 * shows the skeleton until ShopExplorer has applied the filters. The
 * explorer's Tailwind classes spell this name out ([html[data-shop-pending]_&]).
 */
export const PENDING = "data-shop-pending";

/**
 * How long the script waits for ShopExplorer before it removes the attribute
 * itself. An explorer that has not taken over by then probably never will
 * (its scripts failed to load, or threw), and the landing's products are
 * better than a skeleton that never ends.
 */
const PENDING_LIMIT = 10 * 1000;

/**
 * Runs as the page's HTML is parsed. The prerendered page shows its landing
 * shelf whatever the query string says, so a direct visit to
 * /products/indoor?brand=balcom would paint every indoor product first and
 * swap them a moment later. A family or type that only repeats the path (an
 * old ?family= link after its redirect) narrows nothing. Without JavaScript
 * this never runs, and the prerendered products show. Nor do they stay
 * hidden for good: see PENDING_LIMIT.
 */
export const SHOP_PENDING_SCRIPT = `(function(){try{var p=new URLSearchParams(location.search),s=location.pathname.split("/");if(["brand","sale","min","max","sort","q","page"].some(function(k){return p.has(k)})||p.getAll("family").concat(p.getAll("type")).join(",").split(",").some(function(v){return v&&s.indexOf(v)<0})){var d=document.documentElement;d.setAttribute("${PENDING}","");setTimeout(function(){d.removeAttribute("${PENDING}")},${PENDING_LIMIT})}}catch(e){}})()`;
