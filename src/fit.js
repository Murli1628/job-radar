// TEER (Canada's occupation skill level) comes from the NOC code itself: the SECOND digit of the 5-digit
// NOC 2021 code (21221 -> TEER 1). The AI's own "teer" field is never used. Works on old rows too, because it
// is derived whenever it is read.
export const nocTeer = (noc) => (/^\d{5}$/.test(String(noc ?? '')) ? Number(String(noc)[1]) : null);

// "Target fit": NOC is TEER 0-3, the job is permanent full-time and the company is not a startup.
export const isTargetFit = (a) => { const t = nocTeer(a?.noc); return t !== null && t <= 3 && a.permanent_ft === true && !a.startup; };

// The same rules as SQL, so the dashboard views and the landing-page count agree with isTargetFit for every row.
export const TEER_SQL = "(CASE WHEN json_extract(ai,'$.noc') GLOB '[0-9][0-9][0-9][0-9][0-9]' THEN CAST(substr(json_extract(ai,'$.noc'),2,1) AS INTEGER) END)";
export const FIT_SQL = `(${TEER_SQL} <= 3 AND json_extract(ai,'$.permanent_ft') = 1 AND coalesce(json_extract(ai,'$.startup'),0) = 0)`;
