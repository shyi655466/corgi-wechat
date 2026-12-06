const sheets = [
  require("../assets/sheet-1.data.js"),
  require("../assets/sheet-2.data.js"),
  require("../assets/sheet-3.data.js")
];
const pending = new Map();

function getSheetPath(index) {
  if (pending.has(index)) return pending.get(index);
  const filePath = wx.env.USER_DATA_PATH + "/corgi-sheet-" + index + ".webp";
  const write = new Promise((resolve, reject) => wx.getFileSystemManager().writeFile({
    filePath,
    data: sheets[index - 1],
    encoding: "base64",
    success: () => resolve(filePath),
    fail: reject
  }));
  pending.set(index, write);
  write.catch(() => pending.delete(index));
  return write;
}

module.exports = { getSheetPath, sheetCount: sheets.length };
