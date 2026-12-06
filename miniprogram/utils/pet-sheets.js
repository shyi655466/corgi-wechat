// Sprite sheets ship as package images; canvas.createImage and <image> load them directly.
const sheetCount = 3;

function getSheetPath(index) {
  if (!(index >= 1 && index <= sheetCount)) return Promise.reject(new Error("Unknown sheet " + index));
  return Promise.resolve("/assets/sheet-" + index + ".webp");
}

module.exports = { getSheetPath, sheetCount };
