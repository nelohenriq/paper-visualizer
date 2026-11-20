// Readable names for arXiv category codes, shared by build-site.mjs and fetch-discover.mjs.
// shortcut: common categories only; unknown codes show as-is. Extend when new fields appear.
export const CATEGORY_NAMES = {
  "cs.AI": "Artificial Intelligence", "cs.CL": "Computation and Language", "cs.CV": "Computer Vision",
  "cs.LG": "Machine Learning", "cs.NE": "Neural and Evolutionary Computing", "cs.IR": "Information Retrieval",
  "cs.RO": "Robotics", "cs.CR": "Cryptography and Security", "cs.DS": "Data Structures and Algorithms",
  "cs.HC": "Human-Computer Interaction", "cs.SE": "Software Engineering", "cs.DB": "Databases",
  "cs.DC": "Distributed Computing", "cs.MA": "Multiagent Systems", "cs.SD": "Sound", "eess.AS": "Audio and Speech",
  "eess.IV": "Image and Video Processing", "stat.ML": "Machine Learning (Statistics)", "math.OC": "Optimization and Control",
  "q-bio.QM": "Quantitative Methods (Biology)", "q-bio.NC": "Neurons and Cognition", "physics.comp-ph": "Computational Physics",
  "quant-ph": "Quantum Physics", "hep-th": "High Energy Physics (Theory)", "astro-ph": "Astrophysics", "econ.EM": "Econometrics"
};
export const categoryName = code => CATEGORY_NAMES[code] || code;
