// Runs inside Maestro. Asks run.mjs to carry out this flow's `gesture` from
// scenarios.mjs, and fails the flow if it did not work.
const response = http.get(`http://localhost:55330/gesture/${FLOW}`);
if (!response.ok) throw new Error(json(response.body).error);
