// Runs the tempo and key analysis off the page's main thread, so the app stays responsive while files are analyzed.
importScripts('camelot.js', 'analyze.js');
onmessage = (e) => {
  const { id, samples, rate, range } = e.data;
  try { postMessage({ id, result: Analyze.fromSamples(samples, rate, range) }); } catch (err) { postMessage({ id, error: err.message }); }
};
