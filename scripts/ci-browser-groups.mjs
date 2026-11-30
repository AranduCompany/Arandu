// Four disjoint groups balanced by measured test time (#378: Chromium desktop
// + mobile 1.294 s, Firefox 1.038 s, WebKit 1.555 s, Safari mobile 1.413 s).
// With the seed no longer dominating, the former Chromium+Firefox runner
// (2.332 s, ~10 min) was the browser critical path. One execution of every
// existing project; no sharding by a guessed risk label.
export const BROWSER_GROUPS=Object.freeze({
  chromium:Object.freeze(['chromium-desktop','mobile-chrome']),
  firefox:Object.freeze(['firefox-desktop']),
  webkit:Object.freeze(['webkit-desktop']),
  safari:Object.freeze(['mobile-safari'])
});
export function browserProjects(group) {
  if(!Object.hasOwn(BROWSER_GROUPS,group))throw new Error('Unknown CI browser group');
  return BROWSER_GROUPS[group];
}

// Presentation splits its five projects by engine, balanced by measured time
// (#378: WebKit 1.075 s, Chromium+Firefox 1.101 s of test time). Together the
// parts are exactly the five projects of playwright.presentation.config.js.
export const PRESENTATION_PARTS=Object.freeze({
  webkit:Object.freeze(['webkit-desktop','mobile-safari']),
  chromium_firefox:Object.freeze(['chromium-desktop','firefox-desktop','mobile-chrome'])
});
const engineOf=project=>project==='firefox-desktop'?'firefox':project==='webkit-desktop'||project==='mobile-safari'?'webkit':'chromium';
export function browserEngines(group) {
  // Presentation has a separate full five-project config and receipt stream.
  if(group==='presentation')return ['chromium','firefox','webkit'];
  const part=String(group).match(/^presentation_(.+)$/)?.[1];
  if(part!==undefined){if(!Object.hasOwn(PRESENTATION_PARTS,part))throw new Error('Unknown presentation part');return [...new Set(PRESENTATION_PARTS[part].map(engineOf))];}
  return [...new Set(browserProjects(group).map(project=>project==='firefox-desktop'?'firefox':project==='webkit-desktop'||project==='mobile-safari'?'webkit':'chromium'))];
}
