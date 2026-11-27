// What you can ask, named by what you get: the cards on the Connect page (each with Copy prompt) and the same prompts on the
// MCP server (prompts/list), so Claude offers them as commands. One list, so the page and the server never drift apart.
// `args`: name -> [what to type, the example the page's prompt uses]. `solo`: Free gets less here (the Solo badge).
export const USES = [
  { name: 'map_landscape', title: 'Map a disease or target', what: 'Every drug in a disease, target or company, with stage and next milestone.',
    args: { area: ['A disease, target, mechanism or company', 'amylin'] },
    text: a => `Use OpenLandscape to map every ${a.area} drug in Phase 2 or later: company, how it works, stage and next milestone, with sources.` },
  { name: 'upcoming_readouts', title: 'See what reads out next', what: 'Readouts and regulator decisions due in the coming months.',
    args: { area: ['A disease, target or drug class', 'oral GLP-1'] },
    text: a => `Use OpenLandscape to list the ${a.area} readouts and regulator decisions due in the next six months, soonest first, with sources.` },
  { name: 'drug_profile', title: 'Everything about one drug', what: 'Its other names, company, stage, approvals, dates and trials.',
    args: { drug: ['A drug name or code', 'mazdutide'] },
    text: a => `Use OpenLandscape to tell me everything about ${a.drug}: its other names, company, how it works, stage, approvals, upcoming dates and active trials.` },
  { name: 'find_trials', title: 'Find trials', what: 'Trials by drug, company, phase, country or date, each linked to its registry record.',
    args: { area: ['A disease, target or drug', 'obesity'], country: ['A country', 'China'] },
    text: a => `Use OpenLandscape to list Phase 3 ${a.area} trials running in ${a.country}, with sponsor, status and registry link.` },
  { name: 'top_sponsors', title: 'See who runs the trials', what: 'Companies and trial sites ranked by how many active trials they run.',
    args: { area: ['A disease, target or drug class', 'lung cancer'], country: ['A country', 'Germany'] },
    text: a => `Use OpenLandscape to show which companies and trial sites run the most ${a.area} trials in ${a.country}.` },
  { name: 'look_up', title: 'Look up any name', what: 'Finds a drug or company under any of its names, codes or brand names.',
    args: { name: ['A drug or company name, code or brand', 'HRS9531'] },
    text: a => `Use OpenLandscape to look up ${a.name}: what it is, who makes it and how far along it is.` },
  { name: 'weekly_changes', title: 'Keep up with changes', what: 'What changed this week in the landscapes, drugs and companies you follow.', solo: true,
    args: {},
    text: () => 'Use OpenLandscape to tell me what changed this week in the landscapes, drugs and companies I follow, most important first.' },
];
// The prompt with the page's example filled in.
export const exampleText = u => u.text(Object.fromEntries(Object.entries(u.args).map(([k, [, ex]]) => [k, ex])));
