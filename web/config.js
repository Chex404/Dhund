// Set API_URL to the ApiUrl output of `sam deploy` (no trailing slash).
// Left empty, the app still runs: warnings use the browser's own voice and
// questions show a "not connected" note.
window.DHUND_CONFIG = {
  API_URL: 'https://6h73fnbd9b.execute-api.ap-southeast-2.amazonaws.com',
  // Seconds the driver has to answer "Are you okay?" before the family is emailed.
  CHECKIN_SECONDS: 30,
};
